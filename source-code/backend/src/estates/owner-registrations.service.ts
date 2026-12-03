import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, Not, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { User } from '../users/user.entity';
import type { Actor } from './estates.service';
import { EstateOwnerEntity } from './estate-owner.entity';
import {
  isReleasedPhone,
  maskNic,
  registrationRefusal,
  releasedPhone,
  type RegistrationAction,
} from './owner-registration-rules';

export type RegistrationView = 'pending' | 'rejected' | 'verified';

/** One self-registered estate owner as the Officer queue shows them. */
export interface PublicRegistration {
  /** users.id — what the actions address */
  id: number;
  ownerId: number;
  name: string;
  /** null once released (the phone was freed) */
  phone: string | null;
  nic: string | null;
  status: string;
  registeredAt: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  releasedAt: string | null;
  releasedBy: string | null;
  releaseReason: string | null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * The Officer queue for self-registered estate owners (Users-Roles-Addendum §12): verify, reject,
 * correct details, and release a rejected login's phone & NIC. Every decision is one transaction
 * (the user row locked) followed by an audit entry with before / after (NIC masked).
 */
@Injectable()
export class OwnerRegistrationsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(
    view: RegistrationView = 'pending',
  ): Promise<PublicRegistration[]> {
    const status = view === 'verified' ? 'active' : view;
    const users = await this.db
      .getRepository(User)
      .find({ where: { role: 'estate_owner', status } });
    if (users.length === 0) return [];
    const owners = await this.db
      .getRepository(EstateOwnerEntity)
      .findBy({ userId: In(users.map((u) => u.id)) });
    const byUser = new Map(owners.map((o) => [o.userId, o]));
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const time = (d: Date | null | undefined) => (d ? d.getTime() : 0);
    return users
      .filter((u) => byUser.has(u.id))
      .filter((u) => {
        if (view !== 'verified') return true;
        // only owners who signed up in the app and were verified in the last 30 days
        const o = byUser.get(u.id)!;
        return o.selfRegistered && time(o.verifiedAt) >= since;
      })
      .sort((a, b) => {
        const oa = byUser.get(a.id)!;
        const ob = byUser.get(b.id)!;
        if (view === 'pending') return time(a.created_at) - time(b.created_at);
        if (view === 'rejected')
          return time(ob.rejectedAt) - time(oa.rejectedAt);
        return time(ob.verifiedAt) - time(oa.verifiedAt);
      })
      .map((u) => toPublic(u, byUser.get(u.id)!));
  }

  /** For the dashboard: how many wait, and since when (the oldest registration). */
  async pendingSummary(): Promise<{ count: number; oldest: Date | null }> {
    const rows = await this.db.getRepository(User).find({
      where: { role: 'estate_owner', status: 'pending' },
      select: { id: true, created_at: true },
      order: { created_at: 'ASC' },
    });
    return { count: rows.length, oldest: rows[0]?.created_at ?? null };
  }

  async verify(userId: number, actor: Actor): Promise<PublicRegistration> {
    return this.decide(userId, 'verify', actor, null, (u, o) => {
      u.status = 'active';
      o.verifiedAt = new Date();
      o.verifiedBy = actor.name;
      return 'Verified owner registration';
    });
  }

  async reject(
    userId: number,
    reason: string,
    actor: Actor,
  ): Promise<PublicRegistration> {
    return this.decide(userId, 'reject', actor, reason, (u, o) => {
      u.status = 'rejected';
      o.rejectedAt = new Date();
      o.rejectedBy = actor.name;
      o.rejectionReason = reason.trim();
      return 'Rejected owner registration';
    });
  }

  async correct(
    userId: number,
    patch: { name?: string; phone?: string; nic?: string; reason: string },
    actor: Actor,
  ): Promise<PublicRegistration> {
    if (
      patch.name === undefined &&
      patch.phone === undefined &&
      patch.nic === undefined
    )
      throw new BadRequestException('Nothing to correct.');
    return this.decide(
      userId,
      'correct',
      actor,
      patch.reason,
      async (u, o, m) => {
        if (patch.phone !== undefined && patch.phone !== u.phone) {
          const taken = await m.findOne(User, {
            where: { phone: patch.phone, id: Not(u.id) },
          });
          if (taken)
            throw new ConflictException(
              'That phone number is already registered to another account.',
            );
          u.phone = patch.phone;
          o.contact = patch.phone;
        }
        if (patch.nic !== undefined && patch.nic !== u.nic) {
          const taken = await m.findOne(User, {
            where: { nic: patch.nic, id: Not(u.id) },
          });
          if (taken)
            throw new ConflictException(
              'That NIC is already registered to another account.',
            );
          u.nic = patch.nic;
          o.nic = patch.nic;
        }
        if (patch.name !== undefined) {
          u.name = patch.name.trim();
          o.name = patch.name.trim();
        }
        return 'Corrected owner registration details';
      },
    );
  }

  async release(
    userId: number,
    reason: string,
    actor: Actor,
  ): Promise<PublicRegistration> {
    return this.decide(userId, 'release', actor, reason, (u, o) => {
      u.phone = releasedPhone(u.id);
      u.nic = null;
      o.contact = null;
      o.nic = null;
      o.releasedAt = new Date();
      o.releasedBy = actor.name;
      o.releaseReason = reason.trim();
      return 'Released phone & NIC of a rejected registration';
    });
  }

  /**
   * Locks the login, checks the action is allowed in its state, applies `change`, saves both rows
   * in one transaction, then writes the audit entry (before / after, NIC masked).
   */
  private async decide(
    userId: number,
    action: RegistrationAction,
    actor: Actor,
    reason: string | null,
    change: (
      u: User,
      o: EstateOwnerEntity,
      m: EntityManager,
    ) => string | Promise<string>,
  ): Promise<PublicRegistration> {
    const { before, after, label, result } = await this.db.transaction(
      async (m) => {
        const u = await m.findOne(User, {
          where: { id: userId, role: 'estate_owner' },
          lock: { mode: 'pessimistic_write' },
        });
        const o = u
          ? await m.findOne(EstateOwnerEntity, { where: { userId } })
          : null;
        if (!u || !o) throw new NotFoundException('Registration not found.');
        const refusal = registrationRefusal(action, {
          status: u.status,
          released: o.releasedAt !== null,
        });
        if (refusal) throw new ConflictException(refusal);
        const before = snapshot(u);
        const label = await change(u, o, m);
        await m.save(User, u);
        await m.save(EstateOwnerEntity, o);
        return { before, after: snapshot(u), label, result: toPublic(u, o) };
      },
    );
    await this.audit.record(
      { name: actor.name, role: actor.role, sub: actor.sub ?? null },
      {
        action: label,
        module: 'Estate Owner',
        record: `USR-${String(userId).padStart(4, '0')} ${before.name}`
          .trim()
          .slice(0, 120),
        recordHref: '/estates/registrations',
        before,
        after,
        reason: reason?.trim() || undefined,
      },
    );
    return result;
  }
}

function snapshot(u: User) {
  return {
    name: u.name,
    phone: isReleasedPhone(u.phone) ? '(released)' : u.phone,
    nic: maskNic(u.nic),
    status: u.status,
  };
}

function toPublic(u: User, o: EstateOwnerEntity): PublicRegistration {
  return {
    id: u.id,
    ownerId: o.id,
    name: u.name,
    phone: isReleasedPhone(u.phone) ? null : u.phone,
    nic: u.nic ?? o.nic ?? null,
    status: u.status,
    registeredAt: iso(u.created_at),
    verifiedAt: iso(o.verifiedAt),
    verifiedBy: o.verifiedBy,
    rejectedAt: iso(o.rejectedAt),
    rejectedBy: o.rejectedBy,
    rejectionReason: o.rejectionReason,
    releasedAt: iso(o.releasedAt),
    releasedBy: o.releasedBy,
    releaseReason: o.releaseReason,
  };
}
