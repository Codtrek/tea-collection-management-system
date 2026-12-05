import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { User } from './user.entity';
import { UsersService } from './users.service';

function setup(result = { affected: 1, raw: [{ token_version: 8 }] }) {
  const query = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    returning: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue(result),
  };
  const usersRepository = {
    createQueryBuilder: jest.fn().mockReturnValue(query),
  };
  const service = new UsersService(
    usersRepository as unknown as Repository<User>,
    {} as Repository<never>,
    {} as Repository<never>,
    {} as Repository<never>,
    {} as Repository<never>,
  );
  return { service, query };
}

type MockWithCalls = { mock: { calls: unknown[][] } };

function firstCall(mock: MockWithCalls): unknown[] | undefined {
  return allCalls(mock)[0];
}

function allCalls(mock: MockWithCalls): unknown[][] {
  return mock.mock.calls;
}

describe('UsersService.setPassword', () => {
  it('updates the password, clears lockout state, and atomically increments token_version', async () => {
    const { service, query } = setup();

    await expect(
      service.setPassword(21, 'bcrypt-hash', {
        bumpTokenVersion: true,
        clearLoginFailures: true,
        requireActive: true,
        allowedRoles: ['estate_owner', 'estate_manager', 'collection_agent'],
      }),
    ).resolves.toBe(8);

    const update = firstCall(query.set)?.[0] as {
      password_hash: string;
      must_change_password: boolean;
      token_version: () => string;
      failed_login_count: number;
      locked_until: null;
    };
    expect(update).toMatchObject({
      password_hash: 'bcrypt-hash',
      must_change_password: false,
      failed_login_count: 0,
      locked_until: null,
    });
    expect(update.token_version()).toBe('"token_version" + 1');
    expect(firstCall(query.where)).toEqual(['id = :userId', { userId: 21 }]);
    const andWhereCalls = allCalls(query.andWhere);
    expect(andWhereCalls[0]).toEqual([
      'status = :status',
      { status: 'active' },
    ]);
    expect(andWhereCalls[1]).toEqual([
      'role IN (:...allowedRoles)',
      { allowedRoles: ['estate_owner', 'estate_manager', 'collection_agent'] },
    ]);
    expect(firstCall(query.returning)).toEqual([['token_version']]);
  });

  it('surfaces a missing or no-longer-eligible account instead of returning a fake version', async () => {
    const { service } = setup({ affected: 0, raw: [] });

    await expect(
      service.setPassword(21, 'bcrypt-hash', {
        bumpTokenVersion: true,
        requireActive: true,
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
