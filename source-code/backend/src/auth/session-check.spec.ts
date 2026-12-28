import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import { FakeRepo } from '../collections/testing/fake-repo';
import { DispatchAccessService } from '../dispatch/dispatch-access.service';
import type { User } from '../users/user.entity';
import { checkPortalSession, type PortalFactory } from './session-check';

const row = (p: Partial<User> = {}) =>
  ({
    id: 2,
    role: 'factory_officer',
    status: 'active',
    token_version: 0,
    must_change_password: false,
    ...p,
  }) as User;

/** The user's factory as the strategy reads it (`factory_employees` → `factories`). */
const open: PortalFactory = { id: 7, status: 'active' };

describe('checkPortalSession — the token alone is never trusted (Users-Roles-Addendum §6)', () => {
  const token = { sub: '2', role: 'Officer' as const, tv: 0 };

  it('passes a live session and hands controllers the role from the database', () => {
    expect(checkPortalSession(row(), token, '/collections', open)).toEqual({
      sub: '2',
      role: 'Officer',
      tv: 0,
      factoryId: 7,
    });
    // a role change is applied on the next request even though the token still says Officer
    expect(
      checkPortalSession(
        row({ role: 'factory_manager' }),
        token,
        '/collections',
        open,
      ).role,
    ).toBe('Manager');
  });

  it('a deactivated account is refused on its very next request (no waiting for token expiry)', () => {
    expect(() =>
      checkPortalSession(
        row({ status: 'suspended' }),
        token,
        '/collections',
        open,
      ),
    ).toThrow(UnauthorizedException);
  });

  it('a bumped token version (reset / role change / deactivate) ends the old session', () => {
    expect(() =>
      checkPortalSession(
        row({ token_version: 1 }),
        token,
        '/collections',
        open,
      ),
    ).toThrow(/session has ended/);
    // tokens issued before this release carry no tv: they match version 0 until it is bumped
    expect(
      checkPortalSession(row(), { sub: '2', role: 'Officer' }, '/x', open).tv,
    ).toBe(0);
  });

  it('a removed user, or one moved to a non-portal role, is refused', () => {
    expect(() => checkPortalSession(null, token, '/x', open)).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      checkPortalSession(row({ role: 'collection_agent' }), token, '/x', open),
    ).toThrow(UnauthorizedException);
  });

  it("the factory comes from the database, and only an active factory's staff get in (Multi-Factory step 2)", () => {
    // a token can't name another factory: there is no factory claim, the strategy reads it
    expect(checkPortalSession(row(), token, '/x', open).factoryId).toBe(7);
    expect(() => checkPortalSession(row(), token, '/x', null)).toThrow(
      /isn't linked to a factory/,
    );
    expect(() =>
      checkPortalSession(row(), token, '/x', { id: 7, status: 'inactive' }),
    ).toThrow(/isn't open on the platform/);
    // also on the password-change routes: an inactive factory's staff can't do anything yet
    expect(() =>
      checkPortalSession(
        row({ must_change_password: true }),
        token,
        '/auth/me',
        { id: 7, status: 'inactive' },
      ),
    ).toThrow(UnauthorizedException);
  });

  it('with a temporary password only /auth/me and /auth/change-password work', () => {
    const temp = row({ must_change_password: true });
    expect(() =>
      checkPortalSession(temp, token, '/collections?x=1', open),
    ).toThrow(ForbiddenException);
    expect(checkPortalSession(temp, token, '/auth/me', open).sub).toBe('2');
    expect(
      checkPortalSession(temp, token, '/auth/change-password/', open).sub,
    ).toBe('2');
  });
});

describe('a reduced permission blocks the very next request (no cache)', () => {
  it('Officer dispatch edit → view: the next check is refused', async () => {
    const perms = new FakeRepo<RolePermissionEntity>(null);
    const officerDispatch: RolePermissionEntity = {
      role: 'Officer',
      factoryId: 1,
      module: 'dispatch',
      level: 'edit',
    };
    perms.seed(officerDispatch);
    const access = new DispatchAccessService(
      perms as unknown as Repository<RolePermissionEntity>,
    );

    await expect(
      access.require(
        { role: 'Officer', factoryId: 1 },
        'edit',
        'reassign a route',
      ),
    ).resolves.toBeUndefined();
    // the Administrator saves the matrix (same row the service reads)
    perms.rows[0].level = 'view';
    await expect(
      access.require(
        { role: 'Officer', factoryId: 1 },
        'edit',
        'reassign a route',
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
