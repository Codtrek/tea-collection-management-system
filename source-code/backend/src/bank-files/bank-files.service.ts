import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager, In, QueryFailedError } from 'typeorm';
import { type AuditActor, AuditService } from '../audit/audit.service';
import type { AuditModuleName } from '../audit/audit-map';
import { actorFactoryId } from '../auth/session-check';
import { loadOwned, loadOwnedForUpdate } from '../common/factory-scope.helpers';
import { lockPeople } from '../common/money-locks';
import { holderIds, toHolders, toRequester } from '../inbox/portal-inbox';
import { PayrollRunEntity } from '../employees/payroll-run.entity';
import { SettlementEntity } from '../estates/settlement.entity';
import { keyToLabel, labelToKey } from '../reports/reports-map';
import { UsersService } from '../users/users.service';
import {
  buildFile,
  CONTENT_TYPES,
  type BankFileFormat,
} from './bank-file-layout';
import {
  toPreviewLeftOut,
  toPreviewPayment,
  toPublicFile,
  toPublicLine,
  type PublicBankFile,
  type PublicBankFileDetail,
  type PublicBankFilePreview,
  type PublicBankFileSettings,
} from './bank-file-map';
import {
  addRefusal,
  centsToAmount,
  formatBankFileId,
  leaveOutText,
  mentionsAccount,
  monthRefusal,
  splitPayments,
  sumCents,
  toCents,
  type PayeeType,
  type PaymentChoice,
} from './bank-file-rules';
import { BankFileSettingsEntity } from './bank-file-settings.entity';
import { BankPaymentFileLineEntity } from './bank-payment-file-line.entity';
import { BankPaymentFileEntity } from './bank-payment-file.entity';
import { BankPaymentChoiceEntity } from './bank-payment-choice.entity';
import { BankPaymentsReader, SOURCES } from './bank-payments.reader';
import type {
  AddByHandDto,
  CreateBankFileDto,
  LeaveOutDto,
} from './dto/bank-file.dto';

/** The caller, from the session check (never from the request). */
export interface BankFileCaller {
  sub: string | number;
  role: AuditActor['role'];
  factoryId?: number;
}

interface Actor extends AuditActor {
  sub: number;
  factoryId: number;
}

export interface BankFileDownload {
  content: Buffer;
  fileName: string;
  contentType: string;
}

const NOT_FOUND = 'No such bank payment file.';
const ACCOUNT_IN_TEXT =
  'Please leave the account number out: this text is shown in the audit log and the left-out list.';

const rs = (cents: number) =>
  `Rs. ${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const auditModule = (type: PayeeType): AuditModuleName =>
  type === 'owners' ? 'Estate Owner' : 'Employee';
const typeLabel = (type: PayeeType) =>
  type === 'owners' ? 'Estate owners' : 'Staff';

/**
 * Bank payment files (Bank-File-Addendum). Creating one pays nobody: it lists final bank
 * payments for the factory to upload to its bank.
 *
 * Nobody is paid twice: a payment is in at most one file that isn't cancelled. Every change
 * takes the money actions' fixed lock order (common/money-locks): the estates or employees, then
 * the settlement or payroll rows; the partial unique indexes on the lines are the backstop.
 *
 * Every read and write is limited to the caller's factory. Account numbers leave this service
 * only inside a downloaded file: never in an answer, an audit entry or a log line.
 */
@Injectable()
export class BankFilesService {
  private readonly logger = new Logger(BankFilesService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly reader: BankPaymentsReader,
    private readonly audit: AuditService,
    private readonly users: UsersService,
  ) {}

  /* ── reading ── */

  async list(caller: BankFileCaller): Promise<PublicBankFile[]> {
    const factoryId = actorFactoryId(caller);
    const files = await this.dataSource
      .getRepository(BankPaymentFileEntity)
      .find({ where: { factoryId }, order: { id: 'DESC' } });
    return files.map((f) => toPublicFile(f, Number(caller.sub)));
  }

  async detail(
    caller: BankFileCaller,
    id: number,
  ): Promise<PublicBankFileDetail> {
    const factoryId = actorFactoryId(caller);
    const m = this.dataSource.manager;
    const file = await loadOwned(
      m.getRepository(BankPaymentFileEntity),
      id,
      factoryId,
      NOT_FOUND,
    );
    const lines = await this.linesOf(m, file);
    const confirmers =
      file.status === 'cancel_requested'
        ? (
            await holderIds(m, factoryId, {
              module: 'bankFilesCancel',
              level: 'approve',
            })
          ).filter((userId) => userId !== file.cancelRequestedByUserId).length
        : null;
    return {
      ...toPublicFile(file, Number(caller.sub)),
      lines: lines.map(toPublicLine),
      leftOut: file.leftOut.map((x) => ({
        name: x.name,
        amount: x.amount === null ? null : Number(x.amount),
        reason: x.reason,
      })),
      confirmers,
    };
  }

  async preview(
    caller: BankFileCaller,
    type: PayeeType,
    month: string,
  ): Promise<PublicBankFilePreview> {
    const factoryId = actorFactoryId(caller);
    const m = this.dataSource.manager;
    const startMonth = await this.startMonth(m, factoryId);
    const blocked = monthRefusal(month, startMonth);
    const { included, leftOut } = splitPayments(
      blocked ? [] : await this.reader.read(m, factoryId, type, month),
    );
    return {
      type,
      month,
      period: keyToLabel(month),
      startMonth,
      blocked,
      payments: included.map(toPreviewPayment),
      leftOut: leftOut.map(toPreviewLeftOut),
      count: included.length,
      total: sumCents(included) / 100,
    };
  }

  /* ── creating ── */

  async create(
    caller: BankFileCaller,
    dto: CreateBankFileDto,
  ): Promise<PublicBankFile> {
    const { type, month } = dto;
    const actor = await this.actor(caller);
    const { factoryId } = actor;
    // Whose payments these are, so the people can be locked first (common/money-locks).
    const seen = await this.reader.read(
      this.dataSource.manager,
      factoryId,
      type,
      month,
    );
    return this.guarded('create', () =>
      this.dataSource.transaction(async (m) => {
        await this.lock(
          m,
          type,
          seen.map((p) => p.personId),
          seen.map((p) => p.sourceId),
        );
        // read under a lock: the start month can't move while a file is being made
        const settings = await m.getRepository(BankFileSettingsEntity).findOne({
          where: { factoryId },
          lock: { mode: 'pessimistic_read' },
        });
        const refusal = monthRefusal(month, settings?.startMonth ?? null);
        if (refusal) throw new ConflictException(refusal);

        // everything is read and checked again on the locked rows
        const { included, leftOut } = splitPayments(
          await this.reader.read(m, factoryId, type, month),
        );
        const locked = new Set(seen.map((p) => p.sourceId));
        const total = sumCents(included);
        if (
          included.some((p) => !locked.has(p.sourceId)) ||
          included.length !== dto.expectedCount ||
          total !== toCents(dto.expectedTotal)
        ) {
          throw new ConflictException(
            'The payments changed since you opened this page. Nothing was created. Refresh and check the list again.',
          );
        }

        const files = m.getRepository(BankPaymentFileEntity);
        const file = await files.save(
          files.create({
            factoryId,
            payeeType: type,
            month,
            status: 'active',
            paymentCount: included.length,
            totalAmount: centsToAmount(total),
            leftOut: leftOut.map((x) => ({
              name: x.payment.payeeName || x.payment.description,
              amount: x.payment.amountKnown
                ? centsToAmount(x.payment.cents)
                : null,
              reason: x.reason,
            })),
            createdByUserId: actor.sub,
            createdBy: actor.name,
          }),
        );
        const { link } = SOURCES[type];
        await m.getRepository(BankPaymentFileLineEntity).insert(
          included.map((p, i) => ({
            fileId: file.id,
            fileStatus: 'active' as const,
            factoryId,
            [link]: p.sourceId,
            position: i + 1,
            payeeName: p.payeeName,
            description: p.description,
            bankName: p.bankName,
            bankBranch: p.bankBranch,
            accountNumber: p.accountNumber,
            amount: centsToAmount(p.cents),
            reference: p.sourceId,
          })),
        );
        await this.auditFile(m, actor, file, 'Created bank payment file');
        return toPublicFile(file, actor.sub);
      }),
    );
  }

  /* ── downloading ── */

  /** Built from the saved lines every time, in memory: the spreadsheet is never stored. */
  async download(
    caller: BankFileCaller,
    id: number,
    format: BankFileFormat,
  ): Promise<BankFileDownload> {
    const actor = await this.actor(caller);
    return this.guarded('download', () =>
      this.dataSource.transaction(async (m) => {
        const file = await loadOwnedForUpdate(
          m,
          BankPaymentFileEntity,
          id,
          actor.factoryId,
          NOT_FOUND,
        );
        if (file.status !== 'active') {
          throw new ConflictException(
            file.status === 'cancelled'
              ? 'This file was cancelled, so it can’t be downloaded.'
              : 'Someone asked to cancel this file. It can’t be downloaded until that is decided.',
          );
        }
        const lines = (await this.linesOf(m, file)).map((l) => ({
          payeeName: l.payeeName,
          bankName: l.bankName,
          bankBranch: l.bankBranch,
          accountNumber: l.accountNumber,
          cents: toCents(l.amount),
          reference: l.reference,
        }));
        if (
          lines.length !== file.paymentCount ||
          sumCents(lines) !== toCents(file.totalAmount)
        ) {
          this.logger.error(
            `${formatBankFileId(file.id)}: the payments don't add up to the file's total; download refused.`,
          );
          throw new ConflictException(
            'The payments in this file don’t add up to its total, so it can’t be downloaded. Please report this.',
          );
        }
        const content = buildFile(
          format,
          lines,
          file.leftOut.map((x) => ({
            name: x.name,
            cents: x.amount === null ? null : toCents(x.amount),
            reason: x.reason,
          })),
        );
        file.downloadCount += 1;
        file.lastDownloadedBy = actor.name;
        file.lastDownloadedAt = new Date();
        await m.getRepository(BankPaymentFileEntity).save(file);
        await this.auditFile(
          m,
          actor,
          file,
          'Downloaded bank payment file',
          format === 'csv' ? 'CSV' : 'Excel',
        );
        return {
          content,
          fileName: `bank-payments-${file.payeeType}-${file.month}-${formatBankFileId(file.id)}.${format}`,
          contentType: CONTENT_TYPES[format],
        };
      }),
    );
  }

  /* ── cancelling: one person asks, another decides ── */

  async requestCancel(
    caller: BankFileCaller,
    id: number,
    reason: string,
  ): Promise<PublicBankFile> {
    const actor = await this.actor(caller);
    return this.guarded('cancel request', () =>
      this.dataSource.transaction(async (m) => {
        const file = await loadOwnedForUpdate(
          m,
          BankPaymentFileEntity,
          id,
          actor.factoryId,
          NOT_FOUND,
        );
        if (file.status === 'cancelled') {
          throw new ConflictException('This file is already cancelled.');
        }
        if (file.status === 'cancel_requested') {
          throw new ConflictException(
            `${file.cancelRequestedBy} already asked to cancel this file.`,
          );
        }
        await this.refuseAccountIn(m, file, reason);
        file.status = 'cancel_requested';
        file.cancelRequestedByUserId = actor.sub;
        file.cancelRequestedBy = actor.name;
        file.cancelRequestedAt = new Date();
        file.cancelReason = reason;
        file.cancelDecidedByUserId = null;
        file.cancelDecidedBy = null;
        file.cancelDecidedAt = null;
        file.cancelRefusalNote = null;
        await m.getRepository(BankPaymentFileEntity).save(file);
        await toHolders(
          m,
          actor,
          { module: 'bankFilesCancel', level: 'approve' },
          {
            type: 'bank_file_cancel_requested',
            title: `Cancel ${formatBankFileId(file.id)}?`,
            body: `${actor.name} asked to cancel the bank payment file for ${typeLabel(file.payeeType).toLowerCase()}, ${keyToLabel(file.month)}. Reason: ${reason}`,
            refType: 'bank_file',
            refKey: String(file.id),
          },
        );
        await this.auditFile(
          m,
          actor,
          file,
          'Asked to cancel bank payment file',
          undefined,
          reason,
        );
        return toPublicFile(file, actor.sub);
      }),
    );
  }

  /** `refusalNote` undefined = confirm the cancel. The person who asked can never decide it. */
  async decideCancel(
    caller: BankFileCaller,
    id: number,
    refusalNote?: string,
  ): Promise<PublicBankFile> {
    const actor = await this.actor(caller);
    const confirmed = refusalNote === undefined;
    return this.guarded('cancel decision', () =>
      this.dataSource.transaction(async (m) => {
        const file = await loadOwnedForUpdate(
          m,
          BankPaymentFileEntity,
          id,
          actor.factoryId,
          NOT_FOUND,
        );
        if (file.status !== 'cancel_requested') {
          throw new ConflictException(
            file.status === 'cancelled'
              ? 'This file is already cancelled.'
              : 'Nobody is asking to cancel this file any more. Refresh to see what happened.',
          );
        }
        if (file.cancelRequestedByUserId === actor.sub) {
          throw new ForbiddenException(
            'You asked for this cancel, so someone else has to decide it.',
          );
        }
        if (refusalNote !== undefined) {
          await this.refuseAccountIn(m, file, refusalNote);
        }
        file.status = confirmed ? 'cancelled' : 'active';
        file.cancelDecidedByUserId = actor.sub;
        file.cancelDecidedBy = actor.name;
        file.cancelDecidedAt = new Date();
        file.cancelRefusalNote = refusalNote ?? null;
        await m.getRepository(BankPaymentFileEntity).save(file);
        await toRequester(m, actor, file.cancelRequestedByUserId, {
          type: 'bank_file_cancel_decided',
          title: `${formatBankFileId(file.id)}: cancel ${confirmed ? 'confirmed' : 'refused'}`,
          body: confirmed
            ? `${actor.name} confirmed the cancel. Its payments can go into a new file.`
            : `${actor.name} refused the cancel, so the file stays as it is. Reason: ${refusalNote}`,
          refType: 'bank_file',
          refKey: String(file.id),
        });
        await this.auditFile(
          m,
          actor,
          file,
          confirmed
            ? 'Cancelled bank payment file'
            : 'Refused to cancel bank payment file',
          `Asked by ${file.cancelRequestedBy}: ${file.cancelReason}`,
          refusalNote,
        );
        return toPublicFile(file, actor.sub);
      }),
    );
  }

  /* ── deciding about one payment by hand ── */

  async leaveOut(caller: BankFileCaller, dto: LeaveOutDto): Promise<void> {
    const note = dto.note || null;
    if (dto.reason === 'other' && !note) {
      throw new BadRequestException('Please say why it is left out.');
    }
    const actor = await this.actor(caller);
    await this.guarded('leave out', () =>
      this.dataSource.transaction(async (m) => {
        const p = await this.lockPayment(m, actor.factoryId, dto.type, dto.id);
        if (p.inFile !== null) {
          throw new ConflictException(
            `This payment is already in file ${formatBankFileId(p.inFile)}. Cancel that file first.`,
          );
        }
        if (p.leftOut) {
          throw new ConflictException(
            `${p.leftOut.by} already left this payment out.`,
          );
        }
        if (p.added) {
          throw new ConflictException(
            `${p.added.by} added this payment by hand. Undo that first.`,
          );
        }
        if (p.state !== 'final') {
          throw new ConflictException(
            'Only a processed payment can be left out.',
          );
        }
        if (note && mentionsAccount(note, [p.accountNumber])) {
          throw new BadRequestException(ACCOUNT_IN_TEXT);
        }
        await this.saveChoice(m, actor, dto.type, p.sourceId, {
          choice: 'left_out',
          reason: dto.reason,
          note,
        });
        await this.audit.recordOrThrow(
          actor,
          {
            action: 'Left a payment out of bank files',
            module: auditModule(dto.type),
            record: p.sourceId,
            recordHref: '/bank-files',
            reason: leaveOutText(dto.reason, note),
          },
          m,
        );
      }),
    );
  }

  /**
   * Lets a payment into the files although nobody recorded how it was meant to be paid. Only that
   * question is answered by hand: a payment recorded as cash, or with any other problem, is refused.
   */
  async addByHand(caller: BankFileCaller, dto: AddByHandDto): Promise<void> {
    const actor = await this.actor(caller);
    await this.guarded('add by hand', () =>
      this.dataSource.transaction(async (m) => {
        const p = await this.lockPayment(m, actor.factoryId, dto.type, dto.id);
        if (p.leftOut) {
          throw new ConflictException(
            `${p.leftOut.by} left this payment out. Put it back first.`,
          );
        }
        if (p.added) {
          throw new ConflictException(
            `${p.added.by} already added this payment by hand.`,
          );
        }
        const refusal = addRefusal(p);
        if (refusal) {
          throw new ConflictException(
            `This payment can’t be added by hand. ${refusal.replace(/\.$/, '')}.`,
          );
        }
        if (mentionsAccount(dto.reason, [p.accountNumber])) {
          throw new BadRequestException(ACCOUNT_IN_TEXT);
        }
        await this.saveChoice(m, actor, dto.type, p.sourceId, {
          choice: 'added',
          reason: null,
          note: dto.reason,
        });
        await this.audit.recordOrThrow(
          actor,
          {
            action: 'Added a payment to bank files by hand',
            module: auditModule(dto.type),
            record: p.sourceId,
            recordHref: '/bank-files',
            details: 'Its payment method was not recorded',
            reason: dto.reason,
          },
          m,
        );
      }),
    );
  }

  /** A left-out payment can go into files again. */
  putBack(caller: BankFileCaller, id: number): Promise<void> {
    return this.undoChoice(caller, id, 'left_out', {
      missing: 'This payment isn’t left out.',
      already: 'put it back',
      action: 'Put a payment back for bank files',
      details: (row) =>
        `Was left out by ${row.madeBy}: ${leaveOutText(row.reason!, row.note)}`,
    });
  }

  /** Takes back an add by hand, unless the payment is in a file. */
  undoAdd(caller: BankFileCaller, id: number): Promise<void> {
    return this.undoChoice(caller, id, 'added', {
      missing: 'This payment wasn’t added by hand.',
      already: 'took it out again',
      action: 'Took back a payment added by hand',
      details: (row) => `Was added by ${row.madeBy}: ${row.note}`,
    });
  }

  private async undoChoice(
    caller: BankFileCaller,
    id: number,
    choice: PaymentChoice,
    text: {
      missing: string;
      already: string;
      action: string;
      details: (row: BankPaymentChoiceEntity) => string;
    },
  ): Promise<void> {
    const actor = await this.actor(caller);
    const { factoryId } = actor;
    const seen = await loadOwned(
      this.dataSource.getRepository(BankPaymentChoiceEntity),
      id,
      factoryId,
      text.missing,
    );
    if (seen.choice !== choice) throw new NotFoundException(text.missing);
    const type: PayeeType = seen.settlementId ? 'owners' : 'staff';
    await this.guarded('undo', () =>
      this.dataSource.transaction(async (m) => {
        const p = await this.lockPayment(
          m,
          factoryId,
          type,
          (seen.settlementId ?? seen.payrollRunId)!,
        );
        const row = await loadOwnedForUpdate(
          m,
          BankPaymentChoiceEntity,
          id,
          factoryId,
          text.missing,
        );
        if (row.undoneAt) {
          throw new ConflictException(
            `${row.undoneBy} already ${text.already}.`,
          );
        }
        if (p.inFile !== null) {
          throw new ConflictException(
            `This payment is already in file ${formatBankFileId(p.inFile)}. Cancel that file first.`,
          );
        }
        row.undoneAt = new Date();
        row.undoneByUserId = actor.sub;
        row.undoneBy = actor.name;
        await m.getRepository(BankPaymentChoiceEntity).save(row);
        await this.audit.recordOrThrow(
          actor,
          {
            action: text.action,
            module: auditModule(type),
            record: p.sourceId,
            recordHref: '/bank-files',
            details: text.details(row),
          },
          m,
        );
      }),
    );
  }

  private async saveChoice(
    m: EntityManager,
    actor: Actor,
    type: PayeeType,
    sourceId: string,
    choice: Pick<BankPaymentChoiceEntity, 'choice' | 'reason' | 'note'>,
  ): Promise<void> {
    const repo = m.getRepository(BankPaymentChoiceEntity);
    await repo.save(
      repo.create({
        ...choice,
        factoryId: actor.factoryId,
        [SOURCES[type].link]: sourceId,
        madeByUserId: actor.sub,
        madeBy: actor.name,
      }),
    );
  }

  /* ── start month ── */

  async settings(caller: BankFileCaller): Promise<PublicBankFileSettings> {
    const row = await this.dataSource
      .getRepository(BankFileSettingsEntity)
      .findOne({ where: { factoryId: actorFactoryId(caller) } });
    return {
      startMonth: row?.startMonth ?? null,
      setBy: row?.setBy ?? null,
      setAt: row ? new Date(row.setAt).toISOString() : null,
    };
  }

  async setStartMonth(
    caller: BankFileCaller,
    startMonth: string,
    reason?: string,
  ): Promise<PublicBankFileSettings> {
    const actor = await this.actor(caller);
    const { factoryId } = actor;
    await this.guarded('start month', () =>
      this.dataSource.transaction(async (m) => {
        const repo = m.getRepository(BankFileSettingsEntity);
        const row = await repo.findOne({
          where: { factoryId },
          lock: { mode: 'pessimistic_write' },
        });
        const before = row?.startMonth ?? null;
        if (before === startMonth) {
          throw new ConflictException(
            `The start month is already ${keyToLabel(startMonth)}.`,
          );
        }
        if (before && startMonth < before && !reason) {
          throw new BadRequestException(
            'Please give a reason for moving the start month earlier: payments from those months may already have been paid.',
          );
        }
        const next = {
          factoryId,
          startMonth,
          setByUserId: actor.sub,
          setBy: actor.name,
          setAt: new Date(),
        };
        if (row) await repo.update({ factoryId }, next);
        // two people setting it for the first time: the second one is refused (409)
        else await repo.insert(next);
        await this.audit.recordOrThrow(
          actor,
          {
            action: before
              ? 'Changed the bank file start month'
              : 'Set the bank file start month',
            module: 'Administration',
            record: keyToLabel(startMonth),
            recordHref: '/bank-files',
            before: { startMonth: before },
            after: { startMonth },
            reason: reason || undefined,
          },
          m,
        );
      }),
    );
    return this.settings(caller);
  }

  /* ── helpers ── */

  private async actor(caller: BankFileCaller): Promise<Actor> {
    const factoryId = actorFactoryId(caller);
    const sub = Number(caller.sub);
    const profile = await this.users.getProfile(sub);
    return {
      name: profile?.name ?? 'Unknown',
      role: caller.role,
      sub,
      factoryId,
    };
  }

  private async startMonth(
    m: EntityManager,
    factoryId: number,
  ): Promise<string | null> {
    const row = await m
      .getRepository(BankFileSettingsEntity)
      .findOne({ where: { factoryId } });
    return row?.startMonth ?? null;
  }

  private linesOf(
    m: EntityManager,
    file: BankPaymentFileEntity,
  ): Promise<BankPaymentFileLineEntity[]> {
    return m.getRepository(BankPaymentFileLineEntity).find({
      where: { fileId: file.id, factoryId: file.factoryId },
      order: { position: 'ASC' },
    });
  }

  /** The fixed lock order: the people, then their settlement or payroll rows, each by id. */
  private async lock(
    m: EntityManager,
    type: PayeeType,
    personIds: number[],
    sourceIds: string[],
  ): Promise<void> {
    await lockPeople(
      m,
      type === 'owners' ? { estateIds: personIds } : { employeeIds: personIds },
    );
    if (sourceIds.length === 0) return;
    const { entity } = SOURCES[type];
    await m.getRepository<{ id: string }>(entity).find({
      where: { id: In(sourceIds) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
  }

  /** One payment of this factory, locked, with where it stands now; 404 for anyone else's. */
  private async lockPayment(
    m: EntityManager,
    factoryId: number,
    type: PayeeType,
    id: string,
  ) {
    // unlocked first: whose payment it is never changes, so the person can be locked first
    const seen =
      type === 'owners'
        ? await m
            .getRepository(SettlementEntity)
            .findOne({ where: { id, factoryId } })
        : await m
            .getRepository(PayrollRunEntity)
            .findOne({ where: { id, factoryId } });
    if (!seen) throw new NotFoundException('No such payment.');
    const personId = 'estateId' in seen ? seen.estateId : seen.employeeId;
    await this.lock(m, type, [personId], [id]);
    const month = await this.reader.read(
      m,
      factoryId,
      type,
      labelToKey(seen.period),
    );
    const payment = month.find((p) => p.sourceId === id);
    if (!payment) throw new NotFoundException('No such payment.');
    return payment;
  }

  private async refuseAccountIn(
    m: EntityManager,
    file: BankPaymentFileEntity,
    text: string,
  ): Promise<void> {
    const accounts = (await this.linesOf(m, file)).map((l) => l.accountNumber);
    if (mentionsAccount(text, accounts)) {
      throw new BadRequestException(ACCOUNT_IN_TEXT);
    }
  }

  /** Number, count and total only: never a name or an account number. */
  private auditFile(
    m: EntityManager,
    actor: Actor,
    file: BankPaymentFileEntity,
    action: string,
    extra?: string,
    reason?: string,
  ): Promise<void> {
    return this.audit.recordOrThrow(
      actor,
      {
        action,
        module: auditModule(file.payeeType),
        record: formatBankFileId(file.id),
        recordHref: `/bank-files/${file.id}`,
        details: [
          `${typeLabel(file.payeeType)}, ${keyToLabel(file.month)}`,
          `${file.paymentCount} payment(s)`,
          rs(toCents(file.totalAmount)),
          extra,
        ]
          .filter(Boolean)
          .join(' · '),
        reason,
      },
      m,
    );
  }

  /**
   * Runs one action and cleans database errors. A failed statement carries its parameters, and
   * PostgreSQL's detail can hold the whole row, account number included, so the error itself is
   * never logged or passed on: only its code and constraint name.
   */
  private async guarded<T>(what: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      const db =
        err instanceof QueryFailedError
          ? (err.driverError as { code?: string; constraint?: string })
          : null;
      if (db?.code === '23505') {
        // the backstop: someone else got there first
        throw new ConflictException(
          'Someone else did this at the same moment. Refresh to see the result.',
        );
      }
      this.logger.error(
        `Bank file ${what} failed: ${db ? `database error ${db.code ?? '?'} ${db.constraint ?? ''}`.trim() : ((err as Error)?.name ?? 'unknown error')}`,
      );
      throw new InternalServerErrorException(
        'Something went wrong, and nothing was changed. Please try again.',
      );
    }
  }
}
