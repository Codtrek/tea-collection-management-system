import * as bcrypt from 'bcrypt';
import type { DataSource } from 'typeorm';
import { generateTemporaryPassword } from '../admin/system-users.service';
import { type AuditService, PLATFORM_ACTOR } from '../audit/audit.service';
import { EstateOwnerEntity } from '../estates/estate-owner.entity';
import { EstateEntity } from '../estates/estate.entity';
import { FactoryEmployee } from '../users/factory-employee.entity';
import { Factory } from '../users/factory.entity';
import { User } from '../users/user.entity';
import {
  isReleasedPhone,
  maskNic,
  maskPhone,
  normNic,
  phoneVariants,
  releasedPhone,
} from './identity-rules';
import { activationRefusal, type PlatformCommand } from './platform-rules';

/** A refusal the operator should read (the script prints it and exits 1). */
export class PlatformRefusal extends Error {}

type AddFactory = Extract<PlatformCommand, { kind: 'add-factory' }>;
type SetStatus = Extract<PlatformCommand, { kind: 'set-factory-status' }>;
type Release = Extract<PlatformCommand, { kind: 'release-identity' }>;

export interface ReleaseSummary {
  userId: number;
  name: string;
  role: string;
  status: string;
  phone: string | null;
  nic: string | null;
  estates: number;
}

const BCRYPT_COST = 10;

/**
 * The platform jobs (Multi-Factory-Addendum §2): adding a factory and releasing a phone / NIC.
 * No factory's staff can do these; they run only from the server-only script
 * (`platform-cli.ts`). Each job is one transaction, audited as `Platform script` (role Platform)
 * under Administration.
 */
export class PlatformService {
  constructor(
    private readonly db: Pick<DataSource, 'transaction'>,
    private readonly audit: Pick<AuditService, 'record'>,
  ) {}

  /** A new factory starts inactive and not accepting suppliers, with its first Administrator. */
  async addFactory(cmd: AddFactory): Promise<{
    factoryId: number;
    adminUserId: number;
    temporaryPassword: string;
  }> {
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_COST);

    const result = await this.db.transaction(async (m) => {
      const factories = m.getRepository(Factory);
      const users = m.getRepository(User);
      const profiles = m.getRepository(FactoryEmployee);

      const sameName = (await factories.find()).find(
        (f) => f.name.trim().toLowerCase() === cmd.name.toLowerCase(),
      );
      if (sameName) {
        throw new PlatformRefusal(
          `A factory with this name already exists (#${sameName.id}).`,
        );
      }
      for (const phone of phoneVariants(cmd.adminPhone)) {
        if (await users.findOne({ where: { phone } })) {
          throw new PlatformRefusal(
            "Another account already uses the Administrator's phone number.",
          );
        }
      }
      // one person = one NIC = one portal login, platform-wide (as in System Users)
      const nicTaken =
        (await profiles.find()).some((p) => normNic(p.nic) === cmd.adminNic) ||
        !!(await users.findOne({ where: { nic: cmd.adminNic } }));
      if (nicTaken) {
        throw new PlatformRefusal(
          "The Administrator's NIC already belongs to a login.",
        );
      }

      const factory = await factories.save(
        factories.create({
          name: cmd.name,
          location: cmd.area,
          status: 'inactive',
          contactPhone: cmd.phone,
          contactEmail: cmd.email,
          acceptingNewSuppliers: false,
        }),
      );
      const admin = await users.save(
        users.create({
          phone: cmd.adminPhone,
          name: cmd.adminName.slice(0, 32),
          password_hash: passwordHash,
          role: 'factory_admin',
          status: 'active',
          must_change_password: true,
          token_version: 0,
          failed_login_count: 0,
          locked_until: null,
        }),
      );
      await profiles.save(
        profiles.create({
          user_id: admin.id,
          factory_id: factory.id,
          name: cmd.adminName,
          nic: cmd.adminNic,
          role: 'factory_admin',
          is_active: true,
        }),
      );
      return { factory, admin };
    });

    await this.audit.record(PLATFORM_ACTOR, {
      action: 'Added a factory',
      module: 'Administration',
      record: `Factory #${result.factory.id} ${cmd.name}`.slice(0, 120),
      after: {
        factory: cmd.name,
        area: cmd.area,
        status: 'inactive',
        acceptingNewSuppliers: false,
        administrator: cmd.adminName,
        administratorPhone: maskPhone(cmd.adminPhone),
        administratorNic: maskNic(cmd.adminNic),
      },
    });
    return {
      factoryId: result.factory.id,
      adminUserId: result.admin.id,
      temporaryPassword,
    };
  }

  async setFactoryStatus(cmd: SetStatus): Promise<void> {
    const name = await this.db.transaction(async (m) => {
      const factories = m.getRepository(Factory);
      const all = await factories.find();
      const refusal = activationRefusal(cmd.factoryId, cmd.status, all);
      if (refusal) throw new PlatformRefusal(refusal);
      const target = all.find((f) => f.id === cmd.factoryId)!;
      await factories.update({ id: cmd.factoryId }, { status: cmd.status });
      return target.name;
    });
    await this.audit.record(PLATFORM_ACTOR, {
      action: cmd.status === 'active' ? 'Opened a factory' : 'Closed a factory',
      module: 'Administration',
      record: `Factory #${cmd.factoryId} ${name}`.slice(0, 120),
      before: { status: cmd.status === 'active' ? 'inactive' : 'active' },
      after: { status: cmd.status },
    });
  }

  /**
   * Frees a phone / NIC held by an estate-owner login. Without `apply` nothing changes; the
   * summary shows what would. With it: the login keeps a placeholder phone and no NIC, is
   * suspended and signed out everywhere; the owner profile loses its contact and NIC.
   */
  async releaseIdentity(
    cmd: Release,
  ): Promise<{ applied: boolean; summary: ReleaseSummary }> {
    const out = await this.db.transaction(async (m) => {
      const users = m.getRepository(User);
      const owners = m.getRepository(EstateOwnerEntity);

      let user: User | null = null;
      if (cmd.by === 'phone') {
        for (const phone of phoneVariants(cmd.value)) {
          user = await users.findOne({ where: { phone } });
          if (user) break;
        }
      } else {
        user = await users.findOne({ where: { nic: cmd.value } });
        if (!user) {
          const owner = await owners.findOne({ where: { nic: cmd.value } });
          if (owner) {
            user = await users.findOne({ where: { id: owner.userId } });
          }
        }
      }
      if (!user) {
        throw new PlatformRefusal(
          `No login holds this ${cmd.by === 'phone' ? 'phone number' : 'NIC'}.`,
        );
      }
      if (user.role !== 'estate_owner') {
        throw new PlatformRefusal(
          `This ${cmd.by === 'phone' ? 'phone number' : 'NIC'} belongs to a ${user.role} login. Staff identities are handled by their factory, not the platform.`,
        );
      }
      if (isReleasedPhone(user.phone)) {
        throw new PlatformRefusal('This login was already released.');
      }
      const owner = await owners.findOne({ where: { userId: user.id } });
      const estates = owner
        ? (
            await m
              .getRepository(EstateEntity)
              .find({ where: { ownerId: owner.id } })
          ).length
        : 0;
      const summary: ReleaseSummary = {
        userId: user.id,
        name: owner?.name ?? user.name,
        role: user.role,
        status: user.status,
        phone: maskPhone(user.phone),
        nic: maskNic(user.nic ?? owner?.nic),
        estates,
      };
      if (!cmd.apply) return { applied: false, summary };

      user.phone = releasedPhone(user.id);
      user.nic = null;
      user.status = 'suspended';
      // ends every session at once (the session checks compare token versions)
      user.token_version = (user.token_version ?? 0) + 1;
      await users.save(user);
      if (owner) {
        owner.contact = null;
        owner.nic = null;
        await owners.save(owner);
      }
      return { applied: true, summary };
    });

    if (out.applied) {
      const s = out.summary;
      await this.audit.record(PLATFORM_ACTOR, {
        action: 'Released a phone / NIC',
        module: 'Administration',
        record: `USR-${String(s.userId).padStart(4, '0')} ${s.name}`.slice(
          0,
          120,
        ),
        before: { phone: s.phone, nic: s.nic, status: s.status },
        after: {
          phone: releasedPhone(s.userId),
          nic: null,
          status: 'suspended',
        },
        reason: cmd.reason,
      });
    }
    return out;
  }
}
