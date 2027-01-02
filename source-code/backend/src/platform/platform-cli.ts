/**
 * Platform jobs — server only (Multi-Factory-Addendum §2). Same guards as break-glass recovery
 * (`scripts/admin-recover.ts`):
 *
 *   docker exec -it -e BREAK_GLASS=1 <backend-container> npm run platform -- <command> …
 *
 * - Compiled (`dist/`), so it runs inside the backend container against the database the
 *   backend uses (`DATABASE_URL`). There is no HTTP endpoint; no factory's staff can do these.
 * - Refuses unless BREAK_GLASS=1 is set, refuses inside CI (`CI` / `GITHUB_ACTIONS`), and needs
 *   an interactive terminal. Every write asks the operator to re-type what it acts on.
 * - Each job is one transaction that includes its audit row ("Platform script").
 *
 * `npm run platform -- help` lists the commands (no guard, no database).
 */
import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { Client } from 'pg';
import { createInterface } from 'readline/promises';
import { generateTemporaryPassword } from '../admin/system-users.service';
import type { Queryable } from '../scripts/admin-recover';
import { SECURITY_RANGES } from '../auth/security-settings';
import {
  addFactory,
  findFactory,
  findHolder,
  PlatformRefusal,
  previewSetting,
  readPlatformSettings,
  releaseIdentity,
  setFactoryStatus,
  setPlatformSetting,
  statusRefusal,
} from './platform-jobs';
import {
  parseCommand,
  type PlatformCommand,
  PlatformUsageError,
  USAGE,
} from './platform-rules';
import { hasNoPrice, startingItemKind } from './factory-defaults';

const BCRYPT_COST = 10;

/** The starting money rates the job will save, or that they start as "not set". */
export function startingRatesText(
  cmd: Extract<PlatformCommand, { kind: 'add-factory' }>,
): string {
  const r = cmd.rates;
  const parts = [
    r?.leafPrice
      ? `leaf price Rs ${r.leafPrice.superRate} super / Rs ${r.leafPrice.normalRate} normal per kg`
      : '',
    r?.transport ? `transport ${r.transport.basis} Rs ${r.transport.rate}` : '',
    r?.itemPrices?.length
      ? `items ${r.itemPrices
          .map((p) => {
            const free = hasNoPrice(p) ? ', no charge' : '';
            return startingItemKind(p) === 'Beneficiary'
              ? `${p.item.trim()} (Beneficiary${free})`
              : p.item.trim();
          })
          .join(', ')}`
      : '',
    r?.rolePay?.length
      ? `pay rates for ${r.rolePay.map((p) => p.role).join(', ')}`
      : '',
  ].filter(Boolean);
  return parts.length
    ? `${parts.join('; ')} (dated today); anything else not set`
    : 'not set (settlements, payroll and fertilizer approvals are refused until they are)';
}

export interface CliDeps {
  argv: string[];
  env: NodeJS.ProcessEnv;
  isTTY: boolean;
  /** Opens the database; `end` closes it. */
  connect: () => Promise<Queryable & { end: () => Promise<void> }>;
  ask: (question: string) => Promise<string>;
  out: (line: string) => void;
  err: (line: string) => void;
  generatePassword?: () => string;
  hash?: (plain: string) => Promise<string>;
}

/** A CI runner: these jobs must never run from a pipeline (logs keep what they print). */
export function inCi(env: NodeJS.ProcessEnv): boolean {
  const ci = (env.CI ?? '').trim().toLowerCase();
  return (
    (ci !== '' && ci !== 'false' && ci !== '0') ||
    (env.GITHUB_ACTIONS ?? '').trim().toLowerCase() === 'true'
  );
}

/** Returns the process exit code. Every refusal happens before anything is written. */
export async function runCli(deps: CliDeps): Promise<number> {
  let db: (Queryable & { end: () => Promise<void> }) | undefined;
  try {
    let cmd: PlatformCommand;
    try {
      cmd = parseCommand(deps.argv);
    } catch (e) {
      if (e instanceof PlatformUsageError) {
        deps.err(`${e.message}\n\n${USAGE}`);
        return 1;
      }
      throw e;
    }
    if (cmd.kind === 'help') {
      deps.out(USAGE);
      return 0;
    }

    if (inCi(deps.env)) {
      throw new PlatformRefusal(
        'Refusing to run inside CI: platform jobs are run by hand on the server, never from a pipeline.',
      );
    }
    if (deps.env.BREAK_GLASS !== '1') {
      throw new PlatformRefusal(
        'Refusing to run: set BREAK_GLASS=1 on this command to confirm a platform job.',
      );
    }
    if (!deps.isTTY) {
      throw new PlatformRefusal(
        'Refusing to run: this needs an interactive terminal (use `docker exec -it`, not a pipe or a script).',
      );
    }

    const confirm = async (prompt: string, expected: string) => {
      const typed = (await deps.ask(prompt)).trim();
      if (typed.toLowerCase() !== expected.trim().toLowerCase()) {
        throw new PlatformRefusal('That does not match. Nothing was changed.');
      }
    };

    db = await deps.connect();
    switch (cmd.kind) {
      case 'add-factory': {
        deps.out('This will add:');
        deps.out(
          `  Factory:       ${cmd.name} (${cmd.area}), ${cmd.phone}, ${cmd.email}`,
        );
        deps.out('                 inactive, not accepting new suppliers');
        deps.out(`  Administrator: ${cmd.adminName}, ${cmd.adminPhone}`);
        deps.out(
          '  Defaults:      permissions, expense categories, holiday types, weekly holiday, settings',
        );
        deps.out(`  Money rates:   ${startingRatesText(cmd)}`);
        await confirm('Re-type the factory name to confirm: ', cmd.name);
        const password = (deps.generatePassword ?? generateTemporaryPassword)();
        const hash = await (deps.hash ?? ((p) => bcrypt.hash(p, BCRYPT_COST)))(
          password,
        );
        const r = await addFactory(db, cmd, hash);
        deps.out('');
        deps.out(
          `Done. Factory #${r.factoryId} added (inactive). Administrator login: ${cmd.adminPhone}. Audit ${r.auditId}.`,
        );
        deps.out(`Temporary password (shown once): ${password}`);
        deps.out(
          'Give it to them in person or by phone — never in chat, email or a ticket. They must change it at sign-in.',
        );
        deps.out(
          `Its staff can sign in once it is opened: set-factory-status ${r.factoryId} active`,
        );
        return 0;
      }

      case 'set-factory-status': {
        const f = await findFactory(db, cmd.factoryId);
        const refusal = await statusRefusal(db, cmd);
        if (refusal) throw new PlatformRefusal(refusal);
        deps.out(
          `Factory #${f.id} ${f.name}: ${f.status} → ${cmd.status}${cmd.status === 'inactive' ? ' (its staff and agents will be signed out and refused)' : ''}`,
        );
        await confirm('Re-type the factory name to confirm: ', f.name);
        const r = await setFactoryStatus(db, cmd);
        deps.out(`Done. ${r.name} is now ${cmd.status}. Audit ${r.auditId}.`);
        return 0;
      }

      case 'release-identity': {
        const s = await findHolder(db, cmd);
        deps.out(`Login #${s.userId}: ${s.name} (${s.role}, ${s.status})`);
        deps.out(
          `  phone ${s.phone ?? '—'} · NIC ${s.nic ?? '—'} · ${s.estates} estate(s)`,
        );
        if (!cmd.apply) {
          deps.out(
            'Nothing changed. Add --apply to release this phone number and NIC.',
          );
          return 0;
        }
        await confirm(
          `Re-type the ${cmd.by === 'phone' ? 'phone number' : 'NIC'} to confirm: `,
          cmd.value,
        );
        const r = await releaseIdentity(db, cmd);
        deps.out(
          `Done. The phone number and NIC are free; this login is suspended and signed out. Audit ${r.auditId}.`,
        );
        return 0;
      }

      case 'settings': {
        const s = await readPlatformSettings(db);
        deps.out('Platform settings (they apply to every factory):');
        deps.out(
          `  Session & security${s.stored ? '' : ' (the defaults: nothing is saved yet)'}`,
        );
        for (const [field, v] of Object.entries(s.security)) {
          const [min, max] =
            SECURITY_RANGES[field as keyof typeof SECURITY_RANGES];
          deps.out(`    ${field.padEnd(18)} ${v}   (${min}–${max})`);
        }
        deps.out(
          'To change one: set-setting security <field>=<number> --reason "<why>"',
        );
        return 0;
      }

      case 'set-setting': {
        const p = await previewSetting(db, cmd);
        deps.out('Session & security, for every factory:');
        for (const f of p.changed) {
          const k = f as keyof typeof p.before;
          deps.out(`  ${f}: ${p.before[k]} → ${p.after[k]}`);
        }
        deps.out(
          "  It applies from each user's next request (within about 10 seconds).",
        );
        await confirm(
          `Re-type the setting name (${cmd.key}) to confirm: `,
          cmd.key,
        );
        const r = await setPlatformSetting(db, cmd);
        deps.out(`Done. ${r.changed.join(', ')} changed. Audit ${r.auditId}.`);
        return 0;
      }
    }
    // every command is handled above; parseCommand never returns another kind
    throw new Error('Unknown platform command.');
  } catch (e) {
    if (e instanceof PlatformRefusal) {
      deps.err(e.message);
      return 1;
    }
    deps.err(`The platform job failed; nothing was changed. ${String(e)}`);
    return 2;
  } finally {
    await db?.end().catch(() => undefined);
  }
}

/**
 * Opens the terminal only when asking, so a line typed before the prompt appears isn't
 * swallowed. Ctrl+D / Ctrl+C at the prompt cancels (a refusal, nothing changed).
 */
async function askOnce(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } catch {
    throw new PlatformRefusal('Cancelled. Nothing was changed.');
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  void runCli({
    argv: process.argv.slice(2),
    env: process.env,
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    connect: async () => {
      const url = process.env.DATABASE_URL;
      if (!url) throw new PlatformRefusal('DATABASE_URL is not set.');
      const client = new Client({
        connectionString: url,
        ssl: url.includes('neon.tech') ? true : undefined,
      });
      await client.connect();
      return client;
    },
    ask: askOnce,
    out: (l) => console.log(l),
    err: (l) => console.error(l),
  }).then((code) => process.exit(code));
}
