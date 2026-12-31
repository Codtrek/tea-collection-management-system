/**
 * `npm run seed:demo:settle` — the demo's earlier months, already paid: August, September and
 * October 2026 settlements prepared and processed, in that order (each carries into the next),
 * and an owners' bank payment file for each. November is left alone, to prepare and process live.
 * The last step of `npm run demo:rebuild`. LOCAL ONLY.
 *
 * It calls the real SettlementGeneratorService and BankFilesService (built from a DataSource, so
 * nothing else of the app starts: no jobs, no push notifications, no internet), as the seeded
 * factory's Administrator. No settlement or bank-file rule is copied here.
 *
 * Processing can't be undone, so it never runs on `tea_dev`, nor on a database without the demo
 * data; `npm run demo:rebuild` is the way back. A month already processed, or a file already
 * made, is skipped, so running it twice changes nothing.
 */
import 'dotenv/config';
import { join } from 'path';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { GradeRateEntity } from '../admin/grade-rate.entity';
import { AuditService } from '../audit/audit.service';
import { AuditLogEntity } from '../audit/audit-log.entity';
import { BankFilesService } from '../bank-files/bank-files.service';
import { BankPaymentsReader } from '../bank-files/bank-payments.reader';
import { CollectionRecordEntity } from '../collections/collection-record.entity';
import { SettlementAdjustmentEntity } from '../collections/settlement-adjustment.entity';
import { EstateAdvanceRecoveryEntity } from '../estates/estate-advance-recovery.entity';
import { EstateAdvanceSettingsService } from '../estates/estate-advance-settings.service';
import { EstateAdvanceEntity } from '../estates/estate-advance.entity';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import type { Actor } from '../estates/estates.service';
import { SettlementDeliveryExclusionEntity } from '../estates/settlement-delivery-exclusion.entity';
import { SettlementGeneratorService } from '../estates/settlement-generator.service';
import { SettlementEntity } from '../estates/settlement.entity';
import { TransportStatusService } from '../estates/transport-status.service';
import { TransportRateEntity } from '../admin/transport-rate.entity';
import { FactorySettingEntity } from '../admin/factory-setting.entity';
import { FertilizerBatchEntity } from '../fertilizer/fertilizer-batch.entity';
import { FertilizerChargeEntity } from '../fertilizer/fertilizer-charge.entity';
import { FertilizerRequestEntity } from '../fertilizer/fertilizer-request.entity';
import { StockMovementEntity } from '../fertilizer/stock-movement.entity';
import { assertLocalDatabaseUrl, assertLocalServer } from '../local-db-guard';
import { keyToLabel } from '../reports/reports-map';
import { EstateManager } from '../users/estate-manager.entity';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';

/** Processed by this step, in this order (carry-forward). */
export const SETTLE_MONTHS = ['2026-08', '2026-09', '2026-10'] as const;
/** Left as it is, to prepare and process live in the demo. */
export const LIVE_MONTH = '2026-11';

/** What the step needs from the real services (stubbed in the unit test). */
export interface SettleDeps {
  /** the month's run: how many are processed already */
  run(month: string): Promise<{ processed: number }>;
  /** prepare, then the net a Process run would pay */
  prepare(month: string): Promise<{ net: number }>;
  process(
    month: string,
    expectedNet: number,
  ): Promise<{ processed: number; net: number }>;
  /** the month's active owners' bank file, if one was made */
  activeOwnersFile(month: string): Promise<{ number: string } | null>;
  previewOwnersFile(month: string): Promise<{
    blocked: string | null;
    count: number;
    total: number;
    leftOut: { payeeName: string; reason: string }[];
  }>;
  createOwnersFile(
    month: string,
    count: number,
    total: number,
  ): Promise<{ number: string; count: number; total: number }>;
}

export interface SettledMonth {
  month: string;
  /** null = it was already processed and left as it was */
  processed: { count: number; net: number } | null;
  /** null = a file already existed (or nothing to pay) and none was made */
  file: { number: string; count: number; total: number } | null;
  leftOut: string[];
}

/** Rs. 706,234.50 / Rs. 721,311 */
const rs = (n: number) =>
  `Rs. ${n.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

/** Why this database must not be settled, or null when it may. */
export function settleRefusal(
  database: string,
  demoRows: number,
): string | null {
  if (database === 'tea_dev') {
    return 'seed:demo:settle never runs on tea_dev: processing settlements and making bank files can\u2019t be undone. Use `npm run demo:rebuild` (it works on tea_demo).';
  }
  if (demoRows === 0) {
    return `"${database}" has no demo data, so there is nothing of the demo's to settle. Use \`npm run demo:rebuild\`.`;
  }
  return null;
}

/** August → September → October: process each month, then make its owners' bank file. */
export async function settleDemo(
  deps: SettleDeps,
  log: (line: string) => void = (l) => process.stdout.write(`${l}\n`),
): Promise<SettledMonth[]> {
  const out: SettledMonth[] = [];
  for (const month of SETTLE_MONTHS) {
    const period = keyToLabel(month);
    let processed: SettledMonth['processed'] = null;
    if ((await deps.run(month)).processed > 0) {
      log(`${period}: already processed, left as it is.`);
    } else {
      const { net } = await deps.prepare(month);
      const done = await deps.process(month, net);
      processed = { count: done.processed, net: done.net };
      log(
        `${period}: ${done.processed} settlements processed, net ${rs(done.net)}.`,
      );
    }

    let file: SettledMonth['file'] = null;
    let leftOut: string[] = [];
    const existing = await deps.activeOwnersFile(month);
    if (existing) {
      log(`${period}: owners' bank file ${existing.number} already made.`);
    } else {
      const preview = await deps.previewOwnersFile(month);
      if (preview.blocked) {
        throw new Error(
          `${period}: no owners' bank file can be made: ${preview.blocked}`,
        );
      }
      leftOut = preview.leftOut.map((x) => `${x.payeeName} (${x.reason})`);
      if (preview.count === 0) {
        log(`${period}: nothing to pay by bank, no file made.`);
      } else {
        file = await deps.createOwnersFile(month, preview.count, preview.total);
        log(
          `${period}: owners' bank file ${file.number}, ${file.count} payments, ${rs(file.total)}.` +
            (leftOut.length ? ` Left out: ${leftOut.join('; ')}.` : ''),
        );
      }
    }
    out.push({ month, processed, file, leftOut });
  }
  log(`${keyToLabel(LIVE_MONTH)} is left ready to prepare and process live.`);
  return out;
}

/** The real services, built from a DataSource, acting as `actor`. */
export function realDeps(ds: DataSource, actor: Actor): SettleDeps {
  const r = <T extends object>(e: new () => T) => ds.getRepository(e);
  const audit = new AuditService(r(AuditLogEntity));
  const settlements = new SettlementGeneratorService(
    r(SettlementEntity),
    r(EstateEntity),
    r(EstateOwnerEntity),
    r(CollectionRecordEntity),
    r(SettlementDeliveryExclusionEntity),
    r(SettlementAdjustmentEntity),
    r(FertilizerChargeEntity),
    r(FertilizerRequestEntity),
    r(StockMovementEntity),
    r(FertilizerBatchEntity),
    r(EstateAdvanceEntity),
    r(EstateAdvanceRecoveryEntity),
    r(GradeRateEntity),
    new TransportStatusService(r(TransportRateEntity)),
    new EstateAdvanceSettingsService(r(FactorySettingEntity)),
    audit,
  );
  const users = new UsersService(
    r(User),
    r(FactoryEmployee),
    r(EstateOwnerEntity),
    r(EstateEntity),
    r(EstateManager),
  );
  const files = new BankFilesService(
    ds,
    new BankPaymentsReader(),
    audit,
    users,
  );
  const caller = {
    sub: actor.sub!,
    role: actor.role,
    factoryId: actor.factoryId,
  };
  return {
    run: async (month) => ({
      processed: (await settlements.run(month, actor.factoryId!)).processed,
    }),
    prepare: async (month) => ({
      net: (await settlements.prepare(actor, month)).totals.net,
    }),
    process: async (month, expectedNet) => {
      const res = await settlements.process(actor, month, expectedNet);
      return { processed: res.processed.length, net: res.totals.net };
    },
    activeOwnersFile: async (month) =>
      (await files.list(caller)).find(
        (f) =>
          f.type === 'owners' && f.month === month && f.status === 'active',
      ) ?? null,
    previewOwnersFile: (month) => files.preview(caller, 'owners', month),
    createOwnersFile: (month, count, total) =>
      files.create(caller, {
        type: 'owners',
        month,
        expectedCount: count,
        expectedTotal: total,
      }),
  };
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
  assertLocalDatabaseUrl(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  let ds: DataSource | null = null;
  try {
    await assertLocalServer(db);
    const name = (
      await db.query<{ db: string }>('SELECT current_database() AS db')
    ).rows[0].db;
    const registry = (
      await db.query<{ t: string | null }>(
        `SELECT to_regclass('public.demo_seed_rows') AS t`,
      )
    ).rows[0].t;
    const demoRows = registry
      ? Number(
          (
            await db.query<{ n: string }>(
              'SELECT count(*) AS n FROM demo_seed_rows',
            )
          ).rows[0].n,
        )
      : 0;
    const refusal = settleRefusal(name, demoRows);
    if (refusal) throw new Error(refusal);

    // the seeded factory's Administrator processes and makes the files, as in the demo story
    const admin = (
      await db.query<{
        user_id: number;
        name: string;
        nic: string;
        factory_id: number;
      }>(
        `SELECT fe.user_id, fe.name, fe.nic, fe.factory_id FROM factory_employees fe
          WHERE fe.role = 'factory_admin' AND fe.is_active IS NOT FALSE
            AND fe.factory_id = (SELECT id FROM factories ORDER BY id LIMIT 1)
          ORDER BY fe.id LIMIT 1`,
      )
    ).rows[0];
    if (!admin) {
      throw new Error(
        'No Administrator in the seeded factory. Run `npm run seed` first.',
      );
    }
    const actor: Actor = {
      name: admin.name,
      role: 'Administrator',
      sub: admin.user_id,
      nic: admin.nic,
      factoryId: admin.factory_id,
    };

    ds = new DataSource({
      type: 'postgres',
      url,
      entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
      synchronize: false,
    });
    await ds.initialize();
    process.stdout.write(
      `Settling the demo's earlier months as ${admin.name} (Administrator), on ${name}:\n`,
    );
    await settleDemo(realDeps(ds, actor));
  } finally {
    await ds?.destroy();
    await db.end();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(
      `seed:demo:settle stopped: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
