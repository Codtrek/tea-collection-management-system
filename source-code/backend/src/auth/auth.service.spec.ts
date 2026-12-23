import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { User } from '../users/user.entity';
import type { UsersService } from '../users/users.service';
import { AuthService, REGISTER_FAILED, SIGN_IN_FAILED } from './auth.service';

/** Agent auth: the temporary-password flow for newly registered Tea Collecting Agents. */
async function setup(userPatch: Partial<User> = {}) {
  const user = {
    id: 11,
    phone: '0777000016',
    role: 'collection_agent',
    status: 'active',
    must_change_password: true,
    password_hash: await bcrypt.hash('Temp-pass-1', 4),
    ...userPatch,
  } as User;
  const usersService = {
    findByPhone: jest.fn().mockResolvedValue(user),
    findById: jest.fn().mockResolvedValue(user),
    markLogin: jest.fn().mockResolvedValue(undefined),
    setPassword: jest.fn().mockResolvedValue(1),
    getProfile: jest.fn().mockResolvedValue({
      name: 'P. Fernando',
      factory: 'F',
      factoryRef: { id: 1, status: 'active' },
    }),
    setLoginFailures: jest.fn(
      (id: number, count: number, until: Date | null) => {
        user.failed_login_count = count;
        user.locked_until = until;
        return Promise.resolve();
      },
    ),
  };
  const directory = {
    byUserId: jest.fn().mockResolvedValue({ agentId: 6, name: 'P. Fernando' }),
    roleByUserId: jest.fn().mockResolvedValue('Tea Collecting Agent'),
  };
  const sign = jest.fn().mockReturnValue('jwt');
  const svc = new AuthService(
    usersService as unknown as UsersService,
    { sign } as unknown as JwtService,
    {} as Repository<RolePermissionEntity>,
    directory as unknown as AgentDirectoryService,
  );
  return { svc, usersService, directory, user, sign };
}

describe('AuthService — agent sign-in & first password change', () => {
  it('signs a registered agent in with the temporary password and tells the app to force a change', async () => {
    const { svc } = await setup();
    const res = await svc.agentLogin('0777000016', 'Temp-pass-1');
    expect(res).toMatchObject({
      accessToken: 'jwt',
      mustChangePassword: true,
      agent: {
        id: 6,
        name: 'P. Fernando',
        role: 'Tea Collecting Agent',
      },
    });
  });

  it('authenticates Collection Agents through the shared mobile login and preserves their Agent session', async () => {
    const { svc, directory, sign } = await setup({ token_version: 7 });

    const result = await svc.mobileLogin('0777000016', 'Temp-pass-1');

    expect(result).toMatchObject({
      accessToken: 'jwt',
      mustChangePassword: true,
      agent: {
        id: 6,
        name: 'P. Fernando',
        role: 'Tea Collecting Agent',
      },
    });
    expect(directory.byUserId).toHaveBeenCalledWith(11);
    expect(directory.roleByUserId).toHaveBeenCalledWith(11);
    expect(sign).toHaveBeenCalledWith(
      { sub: '11', role: 'CollectionAgent', tv: 7 },
      { expiresIn: '30d' },
    );
  });

  it('validates the JWT subject against the current active Agent and returns a safe profile', async () => {
    const { svc, usersService, directory } = await setup({
      must_change_password: false,
    });
    directory.byUserId.mockResolvedValue({
      agentId: 6,
      name: 'P. Fernando',
    });
    directory.roleByUserId.mockResolvedValue('Tea Collecting Agent');

    await expect(svc.agentSession(11)).resolves.toEqual({
      agent: {
        id: 6,
        name: 'P. Fernando',
        phone: '0777000016',
        role: 'Tea Collecting Agent',
      },
      mustChangePassword: false,
    });
    expect(usersService.findById).toHaveBeenCalledWith(11);
    expect(directory.byUserId).toHaveBeenCalledWith(11);
    expect(directory.roleByUserId).toHaveBeenCalledWith(11);
  });

  it('rejects sessions whose user role or active Agent link has changed', async () => {
    const wrongRole = await setup({ role: 'estate_owner' });
    await expect(wrongRole.svc.agentSession(11)).rejects.toThrow(
      UnauthorizedException,
    );

    const inactive = await setup();
    inactive.directory.byUserId.mockResolvedValue(null);
    await expect(inactive.svc.agentSession(11)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects suspended Agent accounts', async () => {
    const { svc } = await setup({ status: 'suspended' });
    await expect(svc.agentSession(11)).rejects.toThrow(ForbiddenException);
  });

  it('refuses a deactivated agent (no active employee behind the login)', async () => {
    const { svc, directory } = await setup();
    directory.byUserId.mockResolvedValue(null);
    await expect(svc.agentLogin('0777000016', 'Temp-pass-1')).rejects.toThrow(
      /not a collection agent/,
    );
  });

  it('refuses a login when the active employee role is unavailable', async () => {
    const { svc, directory } = await setup();
    directory.roleByUserId.mockResolvedValue(null);
    await expect(svc.agentLogin('0777000016', 'Temp-pass-1')).rejects.toThrow(
      /not a collection agent/,
    );
  });

  it("refuses an agent whose factory isn't open, or who has no factory, and signs no token (Multi-Factory step 2)", async () => {
    const { svc, usersService, sign } = await setup();
    usersService.getProfile.mockResolvedValueOnce({
      name: 'P. Fernando',
      factory: 'F',
      factoryRef: { id: 2, status: 'inactive' },
    });
    await expect(svc.agentLogin('0777000016', 'Temp-pass-1')).rejects.toThrow(
      /isn't open on the platform/,
    );
    usersService.getProfile.mockResolvedValueOnce(null);
    await expect(svc.agentLogin('0777000016', 'Temp-pass-1')).rejects.toThrow(
      /isn't linked to a factory/,
    );
    expect(sign).not.toHaveBeenCalled();
    expect(usersService.markLogin).not.toHaveBeenCalled();
  });

  it('refuses a suspended login and a wrong password', async () => {
    const s1 = await setup({ status: 'suspended' });
    await expect(
      s1.svc.agentLogin('0777000016', 'Temp-pass-1'),
    ).rejects.toThrow(/suspended/);
    const s2 = await setup();
    await expect(s2.svc.agentLogin('0777000016', 'nope')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('changing the password stores a bcrypt hash (never plain text) and clears the flag', async () => {
    const { svc, usersService } = await setup();
    await svc.changeAgentPassword(11, undefined, 'My-own-password-9');
    const [userId, hash] = usersService.setPassword.mock.calls[0] as [
      number,
      string,
    ];
    expect(userId).toBe(11);
    expect(hash).not.toContain('My-own-password-9');
    expect(await bcrypt.compare('My-own-password-9', hash)).toBe(true);
  });

  it('allows a temporary-password change without re-entering the temporary password, but rejects reusing it', async () => {
    const { svc, usersService } = await setup();
    await expect(
      svc.changeAgentPassword(11, undefined, 'Temp-pass-1'),
    ).rejects.toThrow(ConflictException);
    expect(usersService.setPassword).not.toHaveBeenCalled();

    await svc.changeAgentPassword(11, undefined, 'My-own-password-9');
    expect(usersService.setPassword).toHaveBeenCalled();
  });

  it('still requires the current password for a non-temporary agent password change', async () => {
    const { svc } = await setup({ must_change_password: false });
    await expect(
      svc.changeAgentPassword(11, 'wrong', 'My-own-password-9'),
    ).rejects.toThrow(/current password is incorrect/);
  });

  it('only collection-agent accounts can use it', async () => {
    const { svc } = await setup({ role: 'factory_officer' });
    await expect(
      svc.changeAgentPassword(11, 'Temp-pass-1', 'My-own-password-9'),
    ).rejects.toThrow(UnauthorizedException);
  });
});

describe('AuthService — shared mobile login for estate roles', () => {
  const roles = [
    { dbRole: 'estate_owner', appRole: 'Estate Owner' },
    { dbRole: 'estate_manager', appRole: 'Estate Manager' },
  ] as const;

  it.each(roles)(
    'authenticates $dbRole through the shared mobile login',
    async ({ dbRole, appRole }) => {
      const user = {
        id: 21,
        name: 'Mobile User',
        phone: '0777000021',
        role: dbRole,
        status: 'active',
        token_version: 6,
        must_change_password: false,
        failed_login_count: 0,
        locked_until: null,
        password_hash: await bcrypt.hash('Mobile-pass-1', 4),
      } as User;
      const usersService = {
        findByPhone: jest.fn().mockResolvedValue(user),
        markLogin: jest.fn().mockResolvedValue(undefined),
        setLoginFailures: jest.fn().mockResolvedValue(undefined),
        getEstateOwnerProfile: jest.fn().mockResolvedValue({
          name: 'Mobile User',
          estate: 'Green Valley Estate',
        }),
        getEstateManagerProfile: jest.fn().mockResolvedValue({
          name: 'Mobile User',
          estate: 'Green Valley Estate',
        }),
      };
      const sign = jest.fn().mockReturnValue('mobile-jwt');
      const svc = new AuthService(
        usersService as unknown as UsersService,
        { sign } as unknown as JwtService,
        {} as Repository<RolePermissionEntity>,
        {} as AgentDirectoryService,
      );

      const result = await svc.mobileLogin('0777000021', 'Mobile-pass-1');

      expect(result).toEqual({
        accessToken: 'mobile-jwt',
        user: {
          id: '21',
          name: 'Mobile User',
          role: appRole,
          phone: '0777000021',
          estate: 'Green Valley Estate',
        },
      });
      expect(usersService.findByPhone).toHaveBeenCalledWith('0777000021');
      expect(usersService.markLogin).toHaveBeenCalledWith(21);
      expect(sign).toHaveBeenCalledWith({
        sub: '21',
        role: appRole,
        tv: 6,
      });
    },
  );

  const ownerSetup = async (
    status: User['status'],
    profile: { name: string; estate?: string } | null,
  ) => {
    const user = {
      id: 22,
      name: 'New Owner',
      phone: '0777000022',
      role: 'estate_owner',
      status,
      must_change_password: false,
      failed_login_count: 0,
      locked_until: null,
      password_hash: await bcrypt.hash('Owner-pass-1', 4),
    } as User;
    const usersService = {
      findByPhone: jest.fn().mockResolvedValue(user),
      markLogin: jest.fn().mockResolvedValue(undefined),
      setLoginFailures: jest.fn().mockResolvedValue(undefined),
      getEstateOwnerProfile: jest.fn().mockResolvedValue(profile),
    };
    const sign = jest.fn().mockReturnValue('owner-jwt');
    const svc = new AuthService(
      usersService as unknown as UsersService,
      { sign } as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );
    return { svc, sign };
  };

  it('signs in an estate owner who has not added an estate yet', async () => {
    const { svc } = await ownerSetup('active', { name: 'New Owner' });
    const result = await svc.mobileLogin('0777000022', 'Owner-pass-1');
    expect(result.accessToken).toBe('owner-jwt');
    if (!('user' in result)) {
      throw new Error('Expected an estate-owner login result.');
    }
    expect(result.user).toMatchObject({ id: '22', role: 'Estate Owner' });
  });

  it('refuses a suspended estate owner even with the right password, and signs no token', async () => {
    const { svc, sign } = await ownerSetup('suspended', {
      name: 'New Owner',
      estate: 'Green Valley Estate',
    });
    await expect(svc.mobileLogin('0777000022', 'Owner-pass-1')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(sign).not.toHaveBeenCalled();
  });
});

describe('AuthService — Estate Owner sessions honor token versions', () => {
  it('rejects an estate-owner access token after the database version changes', async () => {
    const user = {
      id: 21,
      role: 'estate_owner',
      status: 'active',
      token_version: 4,
    } as User;
    const usersService = {
      findById: jest.fn().mockResolvedValue(user),
    };
    const jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: '21',
        role: 'Estate Owner',
        tv: 3,
      }),
    };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      jwt as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );

    await expect(svc.requireEstateOwner('stale-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('accepts a current-version estate-owner access token', async () => {
    const user = {
      id: 21,
      role: 'estate_owner',
      status: 'active',
      token_version: 4,
    } as User;
    const usersService = {
      findById: jest.fn().mockResolvedValue(user),
    };
    const jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: '21',
        role: 'Estate Owner',
        tv: 4,
      }),
    };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      jwt as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );

    await expect(svc.requireEstateOwner('current-token')).resolves.toBe(21);
  });

  it('accepts a current Estate Manager session and rejects it after token_version changes', async () => {
    const user = {
      id: 21,
      role: 'estate_manager',
      status: 'active',
      token_version: 4,
    } as User;
    const usersService = {
      findById: jest.fn().mockResolvedValue(user),
    };
    const jwt = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: '21',
        role: 'Estate Manager',
        tv: 4,
      }),
    };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      jwt as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );

    await expect(svc.requireEstateSession('current-token')).resolves.toEqual({
      userId: 21,
      role: 'Estate Manager',
    });

    user.token_version = 5;
    await expect(svc.requireEstateSession('previous-token')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('AuthService — lockout after 5 wrong passwords (Users-Roles-Addendum §7)', () => {
  async function portal(patch: Partial<User> = {}) {
    const user = {
      id: 2,
      name: 'S. Fernando',
      phone: '0771234568',
      role: 'factory_officer',
      status: 'active',
      must_change_password: false,
      token_version: 3,
      failed_login_count: 0,
      locked_until: null,
      password_hash: await bcrypt.hash('Right-pass-1', 4),
      ...patch,
    } as User;
    const usersService = {
      findByPhone: jest.fn().mockResolvedValue(user),
      findById: jest.fn().mockResolvedValue(user),
      markLogin: jest.fn().mockResolvedValue(undefined),
      setPassword: jest.fn().mockResolvedValue(4),
      getProfile: jest.fn().mockResolvedValue({
        name: 'S. Fernando',
        factory: 'F',
        factoryRef: { id: 1, status: 'active' },
      }),
      setLoginFailures: jest.fn(
        (id: number, count: number, until: Date | null) => {
          user.failed_login_count = count;
          user.locked_until = until;
          return Promise.resolve();
        },
      ),
    };
    const sign = jest.fn().mockReturnValue('jwt');
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      { sign } as unknown as JwtService,
      {
        find: jest.fn().mockResolvedValue([]),
      } as unknown as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
      audit as never,
    );
    return { svc, user, usersService, sign, audit };
  }

  it('the 5th wrong password locks for 15 minutes; then even the right password is refused', async () => {
    const { svc, user, audit } = await portal();
    for (let i = 0; i < 4; i++) {
      await expect(svc.login('0771234568', 'wrong')).rejects.toThrow(
        SIGN_IN_FAILED,
      );
    }
    expect(user.failed_login_count).toBe(4);
    await expect(svc.login('0771234568', 'wrong')).rejects.toThrow(
      /Try again in 15 minutes/,
    );
    expect(user.locked_until).not.toBeNull();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'System', role: 'System' }),
      expect.objectContaining({ action: 'Locked user after failed sign-ins' }),
    );
    await expect(svc.login('0771234568', 'Right-pass-1')).rejects.toThrow(
      /Too many wrong passwords/,
    );
  });

  it('unlocks by itself once the 15 minutes are over, and a success resets the count', async () => {
    const { svc, user } = await portal({
      failed_login_count: 3,
      locked_until: new Date(Date.now() - 1000),
    });
    const res = await svc.login('0771234568', 'Right-pass-1');
    expect(res.accessToken).toBe('jwt');
    expect(user.failed_login_count).toBe(0);
    expect(user.locked_until).toBeNull();
  });

  it('the portal token carries the token version; the response flags a temporary password', async () => {
    const { svc, sign } = await portal({ must_change_password: true });
    const res = await svc.login('0771234568', 'Right-pass-1');
    expect(sign).toHaveBeenCalledWith({ sub: '2', role: 'Officer', tv: 3 });
    expect(res.mustChangePassword).toBe(true);
  });

  it("refuses staff whose factory isn't open, or who have no factory, and signs no token (Multi-Factory step 2)", async () => {
    const { svc, usersService, sign } = await portal();
    usersService.getProfile.mockResolvedValueOnce({
      name: 'S. Fernando',
      factory: 'F',
      factoryRef: { id: 2, status: 'inactive' },
    });
    await expect(svc.login('0771234568', 'Right-pass-1')).rejects.toThrow(
      /isn't open on the platform/,
    );
    usersService.getProfile.mockResolvedValueOnce({
      name: 'S. Fernando',
      factory: 'F',
    });
    await expect(svc.login('0771234568', 'Right-pass-1')).rejects.toThrow(
      /isn't linked to a factory/,
    );
    expect(sign).not.toHaveBeenCalled();
  });

  it('changing the portal password bumps the token version and returns a fresh token', async () => {
    const { svc, sign, usersService } = await portal({
      must_change_password: true,
    });
    const res = await svc.changePortalPassword(2, {
      currentPassword: 'Right-pass-1',
      newPassword: 'Brand-new-pass-2',
      confirmPassword: 'Brand-new-pass-2',
    });
    expect(usersService.setPassword).toHaveBeenCalledWith(
      2,
      expect.any(String),
      { bumpTokenVersion: true },
    );
    const hash = (
      usersService.setPassword.mock.calls[0] as [number, string]
    )[1];
    expect(hash).not.toContain('Brand-new-pass-2');
    expect(sign).toHaveBeenLastCalledWith({ sub: '2', role: 'Officer', tv: 4 });
    expect(res.mustChangePassword).toBe(false);
    await expect(
      svc.changePortalPassword(2, {
        currentPassword: 'nope',
        newPassword: 'Another-pass-3',
        confirmPassword: 'Another-pass-3',
      }),
    ).rejects.toThrow(/incorrect/);
  });
});

describe('AuthService — one neutral sign-in failure (no account enumeration)', () => {
  async function make(user: Partial<User> | null) {
    const row = user
      ? ({
          id: 5,
          phone: '0771111111',
          status: 'active',
          must_change_password: false,
          failed_login_count: 0,
          locked_until: null,
          password_hash: await bcrypt.hash('Right-pass-1', 4),
          ...user,
        } as User)
      : null;
    const usersService = {
      findByPhone: jest.fn().mockResolvedValue(row),
      setLoginFailures: jest.fn().mockResolvedValue(undefined),
      markLogin: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      { sign: jest.fn().mockReturnValue('jwt') } as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );
    return svc;
  }
  const failure = async (p: Promise<unknown>) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(UnauthorizedException);
    return (err as UnauthorizedException).message;
  };

  it.each([
    ['portal', (s: AuthService) => s.login('0771111111', 'wrong')],
    ['mobile', (s: AuthService) => s.mobileLogin('0771111111', 'wrong')],
    ['agent', (s: AuthService) => s.agentLogin('0771111111', 'wrong')],
  ])(
    '%s: an unknown phone and a wrong password get the same 401 and message',
    async (_name, signIn) => {
      const unknown = await failure(signIn(await make(null)));
      const wrong = await failure(signIn(await make({ role: 'estate_owner' })));
      expect(unknown).toBe(SIGN_IN_FAILED);
      expect(wrong).toBe(SIGN_IN_FAILED);
    },
  );

  it('mobile: a portal account with a wrong password gets the neutral answer, not "no mobile dashboard"', async () => {
    const svc = await make({ role: 'factory_officer' });
    expect(await failure(svc.mobileLogin('0771111111', 'wrong'))).toBe(
      SIGN_IN_FAILED,
    );
    // with the right password the person may be told why
    expect(await failure(svc.mobileLogin('0771111111', 'Right-pass-1'))).toBe(
      'This account does not have a mobile dashboard.',
    );
  });
});

describe('AuthService — estate-owner registration never reveals what is registered', () => {
  function make(existing: { phone?: boolean; nic?: boolean }) {
    const usersService = {
      findByPhone: jest
        .fn()
        .mockResolvedValue(existing.phone ? ({ id: 1 } as User) : null),
      findByNic: jest
        .fn()
        .mockResolvedValue(existing.nic ? ({ id: 2 } as User) : null),
      createEstateOwner: jest.fn(),
    };
    const svc = new AuthService(
      usersService as unknown as UsersService,
      { signAsync: jest.fn() } as unknown as JwtService,
      {} as Repository<RolePermissionEntity>,
      {} as AgentDirectoryService,
    );
    return { svc, usersService };
  }
  const attempt = async (existing: { phone?: boolean; nic?: boolean }) => {
    const { svc, usersService } = make(existing);
    const err = await svc
      .register('A. Owner', '0771111111', '199012345678', 'Pass-word-1')
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(usersService.createEstateOwner).not.toHaveBeenCalled();
    return err as ConflictException;
  };

  it('a registered phone, a registered NIC, or both: the same 409 and message', async () => {
    const answers = await Promise.all([
      attempt({ phone: true }),
      attempt({ nic: true }),
      attempt({ phone: true, nic: true }),
    ]);
    for (const err of answers) {
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toBe(REGISTER_FAILED);
      expect(err.message).not.toMatch(/phone|nic/i);
    }
  });
});
