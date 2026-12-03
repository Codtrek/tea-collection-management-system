import type { JwtService } from '@nestjs/jwt';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { User } from '../users/user.entity';
import type { UsersService } from '../users/users.service';
import { AuthService, SIGN_IN_FAILED } from './auth.service';

// the real bcrypt, with compare counted (a namespace import can't be spied on)
jest.mock('bcrypt', () => {
  const actual = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  return {
    ...actual,
    compare: jest.fn((data: string, hash: string) =>
      actual.compare(data, hash),
    ),
  };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bcrypt = require('bcrypt') as typeof import('bcrypt') & {
  compare: jest.Mock;
};

/**
 * Same timing for an unknown phone and a wrong password: both cost exactly one bcrypt comparison
 * (an unknown phone is compared against a dummy cost-10 hash). Counted, not timed — wall-clock
 * assertions would be flaky.
 */
describe('sign-in costs the same bcrypt work whether or not the phone has an account', () => {
  function svcFor(user: User | null) {
    const usersService = {
      findByPhone: jest.fn().mockResolvedValue(user),
      setLoginFailures: jest.fn().mockResolvedValue(undefined),
    };
    return new AuthService(
      usersService as unknown as UsersService,
      {} as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );
  }

  it.each(['login', 'mobileLogin', 'agentLogin'] as const)(
    '%s: one comparison for an unknown phone, one for a wrong password',
    async (method) => {
      const known = {
        id: 5,
        phone: '0771111111',
        role: 'estate_owner',
        status: 'active',
        failed_login_count: 0,
        locked_until: null,
        password_hash: await bcrypt.hash('Right-pass-1', 4),
      } as unknown as User;

      bcrypt.compare.mockClear();
      await expect(svcFor(null)[method]('0771111111', 'wrong')).rejects.toThrow(
        SIGN_IN_FAILED,
      );
      expect(bcrypt.compare).toHaveBeenCalledTimes(1);
      // against a real cost-10 hash, like every stored password
      const [[, hash]] = bcrypt.compare.mock.calls as [string, string][];
      expect(hash).toMatch(/^\$2[aby]\$10\$/);

      bcrypt.compare.mockClear();
      await expect(
        svcFor(known)[method]('0771111111', 'wrong'),
      ).rejects.toThrow(SIGN_IN_FAILED);
      expect(bcrypt.compare).toHaveBeenCalledTimes(1);
    },
  );
});
