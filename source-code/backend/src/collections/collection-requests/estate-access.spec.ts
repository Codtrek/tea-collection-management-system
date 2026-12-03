import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../../admin/role-permission.entity';
import { AuthService } from '../../auth/auth.service';
import type { AgentDirectoryService } from '../../dispatch/agent-directory.service';
import type { User } from '../../users/user.entity';
import type { UsersService } from '../../users/users.service';
import { CollectionRequestController } from './collection-request.controller';
import type { CollectionRequestService } from './collection-request.service';

/**
 * No data access unless the login is active (Users-Roles-Addendum §12): an estate token whose
 * user is pending (an unverified registration), rejected or suspended is refused — by the
 * collection-request endpoints (which used to trust the token alone) and by the owner's estate /
 * manager endpoints (`requireEstateOwner`).
 */
describe('estate-side access needs an active login', () => {
  const token = 'Bearer t';
  const req = { headers: { authorization: token } } as unknown as Request;
  const jwt = {
    verifyAsync: jest
      .fn()
      .mockResolvedValue({ sub: '30', role: 'Estate Owner' }),
  } as unknown as JwtService;
  const usersWith = (status: User['status'] | null) =>
    ({
      findById: jest
        .fn()
        .mockResolvedValue(
          status ? ({ id: 30, role: 'estate_owner', status } as User) : null,
        ),
    }) as unknown as UsersService;

  it.each(['pending', 'rejected', 'suspended', null] as const)(
    'collection requests refuse a %s login',
    async (status) => {
      const service = { listForOwner: jest.fn().mockResolvedValue([]) };
      const ctl = new CollectionRequestController(
        service as unknown as CollectionRequestService,
        jwt,
        usersWith(status),
      );
      await expect(ctl.listForOwner(req)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(service.listForOwner).not.toHaveBeenCalled();
    },
  );

  it('collection requests serve an active login', async () => {
    const service = { listForOwner: jest.fn().mockResolvedValue([]) };
    const ctl = new CollectionRequestController(
      service as unknown as CollectionRequestService,
      jwt,
      usersWith('active'),
    );
    await expect(ctl.listForOwner(req)).resolves.toEqual([]);
    expect(service.listForOwner).toHaveBeenCalledWith(30, 'Estate Owner');
  });

  it.each(['pending', 'rejected', 'suspended'] as const)(
    'owned estates and manager creation refuse a %s owner (requireEstateOwner)',
    async (status) => {
      const auth = new AuthService(
        usersWith(status),
        jwt,
        {} as Repository<RolePermissionEntity>,
        {} as AgentDirectoryService,
      );
      await expect(auth.requireEstateOwner('t')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});
