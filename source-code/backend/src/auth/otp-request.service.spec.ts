import { createHmac } from 'node:crypto';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import type { AgentDirectoryService } from '../dispatch/agent-directory.service';
import type { User } from '../users/user.entity';
import type { UsersService } from '../users/users.service';
import type { OtpDeliveryService } from './otp-delivery.service';
import { OtpRequestService } from './otp-request.service';
import {
  OtpVerification,
  PASSWORD_RESET_OTP_PURPOSE,
} from './otp-verification.entity';

function setup(userPatch: Partial<User> = {}) {
  const user = {
    id: 8,
    phone: '0777000016',
    role: 'estate_owner',
    status: 'active',
    ...userPatch,
  } as User;
  const manager = {
    findOne: jest.fn().mockResolvedValue(user),
    update: jest.fn().mockResolvedValue(undefined),
    create: jest.fn((_entity: unknown, fields: unknown) => fields),
    save: jest.fn((_entity: unknown, fields: object) =>
      Promise.resolve({ ...fields, id: 31 }),
    ),
  };
  const usersService = {
    findByPhone: jest.fn().mockResolvedValue(user),
    hasEstateOwnerProfile: jest.fn().mockResolvedValue(true),
    hasActiveEstateManagerProfile: jest.fn().mockResolvedValue(true),
  };
  const agentDirectory = {
    byUserId: jest.fn().mockResolvedValue({ agentId: 2 }),
  };
  const delivery = {
    sendPasswordResetOtp: jest.fn().mockResolvedValue(undefined),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'OTP_EXPIRY_SECONDS') return '120';
      if (key === 'OTP_HASH_SECRET') return 'test-hmac-secret';
      return undefined;
    }),
    getOrThrow: jest.fn().mockReturnValue('jwt-secret'),
  };
  const dataSource = {
    transaction: jest.fn(
      async (callback: (tx: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    ),
  };
  const otpRepository = { update: jest.fn().mockResolvedValue(undefined) };
  const service = new OtpRequestService(
    usersService as unknown as UsersService,
    agentDirectory as unknown as AgentDirectoryService,
    delivery as unknown as OtpDeliveryService,
    config as unknown as ConfigService,
    dataSource as unknown as DataSource,
    otpRepository as unknown as Repository<OtpVerification>,
  );
  return {
    service,
    user,
    manager,
    usersService,
    agentDirectory,
    delivery,
    otpRepository,
  };
}

describe('OtpRequestService', () => {
  it('stores only an HMAC hash, expires the OTP, invalidates the prior active OTP, and never returns the code', async () => {
    const { service, manager, delivery } = setup();

    const before = Date.now();
    const result = await service.requestPasswordResetOtp(' 0777000016 ');

    expect(result).toEqual({
      message: 'If eligible, a password reset OTP has been sent.',
    });
    expect(delivery.sendPasswordResetOtp).toHaveBeenCalledTimes(1);
    const deliveryCall = delivery.sendPasswordResetOtp.mock
      .calls[0] as unknown as [string, string, number];
    const otp = deliveryCall[1];
    expect(otp).toMatch(/^\d{6}$/);

    const savedOtp = manager.save.mock.calls[0][1] as OtpVerification;
    expect(savedOtp.otpHash).toBe(
      createHmac('sha256', 'test-hmac-secret')
        .update(`${8}:${PASSWORD_RESET_OTP_PURPOSE}:${otp}`)
        .digest('hex'),
    );
    expect(savedOtp.otpHash).not.toContain(otp);
    expect(savedOtp.purpose).toBe(PASSWORD_RESET_OTP_PURPOSE);
    expect(savedOtp.attemptCount).toBe(0);
    expect(savedOtp.isUsed).toBe(false);
    expect(savedOtp.isActive).toBe(true);
    expect(savedOtp.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 120_000,
    );
    expect(manager.update).toHaveBeenCalledWith(
      OtpVerification,
      {
        userId: 8,
        purpose: PASSWORD_RESET_OTP_PURPOSE,
        isActive: true,
      },
      { isActive: false },
    );
  });

  it.each([
    ['estate owner', { role: 'estate_owner' }],
    ['estate manager', { role: 'estate_manager' }],
    ['collection agent', { role: 'collection_agent' }],
  ])('allows an active %s with its matching profile', async (_label, patch) => {
    const { service, usersService, agentDirectory } = setup(patch);

    await expect(
      service.requestPasswordResetOtp('0777000016'),
    ).resolves.toHaveProperty('message');

    if (patch.role === 'estate_owner') {
      expect(usersService.hasEstateOwnerProfile).toHaveBeenCalledWith(8);
    } else if (patch.role === 'estate_manager') {
      expect(usersService.hasActiveEstateManagerProfile).toHaveBeenCalledWith(
        8,
      );
    } else {
      expect(agentDirectory.byUserId).toHaveBeenCalledWith(8);
    }
  });

  it('uses the required error for missing, inactive, unsupported, or unlinked accounts', async () => {
    const missing = setup();
    missing.usersService.findByPhone.mockResolvedValue(null);
    await expect(
      missing.service.requestPasswordResetOtp('0777000016'),
    ).rejects.toThrow(
      new NotFoundException(
        'No existing account found for this mobile number.',
      ),
    );

    const suspended = setup({ status: 'suspended' });
    await expect(
      suspended.service.requestPasswordResetOtp('0777000016'),
    ).rejects.toThrow(NotFoundException);

    const unsupported = setup({ role: 'factory_officer' });
    await expect(
      unsupported.service.requestPasswordResetOtp('0777000016'),
    ).rejects.toThrow(NotFoundException);

    const inactiveAgent = setup({ role: 'collection_agent' });
    inactiveAgent.agentDirectory.byUserId.mockResolvedValue(null);
    await expect(
      inactiveAgent.service.requestPasswordResetOtp('0777000016'),
    ).rejects.toThrow(NotFoundException);
  });

  it('deactivates the saved OTP when delivery fails', async () => {
    const { service, delivery, otpRepository } = setup();
    delivery.sendPasswordResetOtp.mockRejectedValue(
      new ServiceUnavailableException('SMS unavailable'),
    );

    await expect(service.requestPasswordResetOtp('0777000016')).rejects.toThrow(
      'SMS unavailable',
    );
    expect(otpRepository.update).toHaveBeenCalledWith(
      { id: 31 },
      { isActive: false },
    );
  });
});
