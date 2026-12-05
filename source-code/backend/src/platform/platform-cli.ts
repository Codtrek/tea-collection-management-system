/**
 * Platform jobs — server only (Multi-Factory-Addendum §2). Run it on the server from a checkout of
 * the backend, the way migrations run: `npm run platform -- <command>`. There is no HTTP endpoint
 * and no factory's staff can do these jobs. Never point it at a hosted database from a laptop.
 *
 * Usage: `npm run platform -- help`.
 */
import { AuditLogEntity } from '../audit/audit-log.entity';
import { AuditService } from '../audit/audit.service';
import dataSource from '../data-source';
import {
  parseCommand,
  type PlatformCommand,
  PlatformUsageError,
  USAGE,
} from './platform-rules';
import { PlatformRefusal, PlatformService } from './platform.service';

async function main(): Promise<number> {
  let cmd: PlatformCommand;
  try {
    cmd = parseCommand(process.argv.slice(2));
  } catch (err) {
    if (err instanceof PlatformUsageError) {
      console.error(`${err.message}\n\n${USAGE}`);
      return 2;
    }
    throw err;
  }
  if (cmd.kind === 'help') {
    console.log(USAGE);
    return 0;
  }

  await dataSource.initialize();
  try {
    const platform = new PlatformService(
      dataSource,
      new AuditService(dataSource.getRepository(AuditLogEntity)),
    );
    switch (cmd.kind) {
      case 'add-factory': {
        const r = await platform.addFactory(cmd);
        console.log(
          [
            `Added factory #${r.factoryId} "${cmd.name}" (inactive, not accepting new suppliers).`,
            `Administrator login: ${cmd.adminPhone} (user #${r.adminUserId}).`,
            `Temporary password (shown once; they must change it at first sign-in): ${r.temporaryPassword}`,
            `Staff can sign in once the factory is opened: set-factory-status ${r.factoryId} active`,
          ].join('\n'),
        );
        break;
      }
      case 'set-factory-status':
        await platform.setFactoryStatus(cmd);
        console.log(`Factory #${cmd.factoryId} is now ${cmd.status}.`);
        break;
      case 'release-identity': {
        const { applied, summary: s } = await platform.releaseIdentity(cmd);
        console.log(
          [
            `Login #${s.userId}: ${s.name} (${s.role}, ${s.status})`,
            `  phone ${s.phone ?? '—'} · NIC ${s.nic ?? '—'} · ${s.estates} estate(s)`,
            applied
              ? 'Released: the phone number and NIC are free; this login is suspended and signed out.'
              : 'Nothing changed. Add --apply to release this phone number and NIC.',
          ].join('\n'),
        );
        break;
      }
    }
    return 0;
  } finally {
    await dataSource.destroy();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(
      err instanceof PlatformRefusal
        ? `Refused: ${err.message}`
        : `Failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  },
);
