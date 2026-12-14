import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthController } from './auth.controller';
import { AuthMobileController } from './auth.mobile.controller';
import { AuthModule } from './auth.module';
import type { AuthService } from './auth.service';
import type { PasswordResetService } from './password-reset.service';
import { validate } from 'class-validator';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';

type ControllerType = {
  name: string;
  prototype: Record<string, unknown>;
};

function paths(metadata: unknown): string[] {
  if (typeof metadata === 'string') return [metadata];
  if (!Array.isArray(metadata)) return [];
  return metadata.filter((value): value is string => typeof value === 'string');
}

describe('AuthMobileController', () => {
  it.each(['853202937v', ' 853202937V ', '198532002937'])(
    'accepts normalized old/new NIC input %s',
    async (nic) => {
      const dto = Object.assign(new RequestPasswordResetDto(), {
        phone: '0777000016',
        nic,
      });

      await expect(validate(dto)).resolves.toHaveLength(0);
    },
  );

  it('delegates mobile login to role-aware AuthService.mobileLogin', async () => {
    const result = {
      accessToken: 'agent-token',
      agent: {
        id: 6,
        name: 'P. Fernando',
        phone: '0777000016',
        role: 'Tea Collecting Agent',
      },
      mustChangePassword: true,
    };
    const mobileLogin = jest.fn().mockResolvedValue(result);
    const login = jest.fn();
    const resetService = {} as PasswordResetService;
    const controller = new AuthMobileController(
      {
        mobileLogin,
        login,
      } as unknown as AuthService,
      resetService,
    );

    await expect(
      controller.login({ phone: '0777000016', password: 'Temp-pass-1' }),
    ).resolves.toBe(result);
    expect(mobileLogin).toHaveBeenCalledWith('0777000016', 'Temp-pass-1');
    expect(login).not.toHaveBeenCalled();
  });

  it('delegates password reset request, verification, and confirmation', async () => {
    const passwordResetService = {
      requestOtp: jest.fn().mockResolvedValue({ message: 'generic' }),
      verifyOtp: jest
        .fn()
        .mockResolvedValue({ resetToken: 'token', expiresInSeconds: 600 }),
      confirmPasswordReset: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new AuthMobileController(
      {} as AuthService,
      passwordResetService as unknown as PasswordResetService,
    );

    await expect(
      controller.requestPasswordReset({
        phone: '0777000016',
        nic: '199001234567',
      }),
    ).resolves.toEqual({ message: 'generic' });
    await expect(
      controller.verifyPasswordReset({
        phone: '0777000016',
        otp: '012345',
      }),
    ).resolves.toEqual({ resetToken: 'token', expiresInSeconds: 600 });
    await expect(
      controller.confirmPasswordReset({
        phone: '0777000016',
        resetToken: 'token',
        newPassword: 'new-password',
        confirmPassword: 'new-password',
      }),
    ).resolves.toEqual({ ok: true });

    expect(passwordResetService.requestOtp).toHaveBeenCalledWith(
      '0777000016',
      '199001234567',
    );
    expect(passwordResetService.verifyOtp).toHaveBeenCalledWith(
      '0777000016',
      '012345',
    );
    expect(passwordResetService.confirmPasswordReset).toHaveBeenCalledWith(
      '0777000016',
      'token',
      'new-password',
    );
  });

  it('registers one shared mobile login, three public reset routes, and retains Agent login compatibility', () => {
    const controllers = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      AuthModule,
    ) as ControllerType[];
    const registeredRoutes = controllers.flatMap((controller) =>
      Object.getOwnPropertyNames(controller.prototype)
        .filter((name) => name !== 'constructor')
        .flatMap((name) => {
          const handler = controller.prototype[name];
          if (typeof handler !== 'function') return [];

          const method = Reflect.getMetadata(METHOD_METADATA, handler) as
            | RequestMethod
            | undefined;
          const basePaths = paths(
            Reflect.getMetadata(PATH_METADATA, controller),
          );
          const routePaths = paths(Reflect.getMetadata(PATH_METADATA, handler));

          return basePaths.flatMap((basePath) =>
            routePaths.map((routePath) => ({
              controller: controller.name,
              handler: name,
              method,
              path: `/${[basePath, routePath]
                .flatMap((part) => part.split('/'))
                .filter(Boolean)
                .join('/')}`,
            })),
          );
        }),
    );

    expect(
      registeredRoutes.filter(
        (route) =>
          route.method === RequestMethod.POST &&
          route.path === '/auth/mobile/login',
      ),
    ).toEqual([
      {
        controller: AuthMobileController.name,
        handler: 'login',
        method: RequestMethod.POST,
        path: '/auth/mobile/login',
      },
    ]);
    expect(
      registeredRoutes.some(
        (route) =>
          route.controller === AuthController.name &&
          route.handler === 'agentLogin' &&
          route.method === RequestMethod.POST &&
          route.path === '/auth/agent/login',
      ),
    ).toBe(true);

    expect(
      registeredRoutes
        .filter((route) =>
          [
            '/auth/mobile/password-reset/request',
            '/auth/mobile/password-reset/verify',
            '/auth/mobile/password-reset/confirm',
          ].includes(route.path),
        )
        .map(({ method, path }) => ({ method, path }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    ).toEqual([
      {
        method: RequestMethod.POST,
        path: '/auth/mobile/password-reset/confirm',
      },
      {
        method: RequestMethod.POST,
        path: '/auth/mobile/password-reset/request',
      },
      {
        method: RequestMethod.POST,
        path: '/auth/mobile/password-reset/verify',
      },
    ]);

    const requestHandler = Object.getOwnPropertyDescriptor(
      AuthMobileController.prototype,
      'requestPasswordReset',
    )?.value as object | undefined;
    if (!requestHandler) throw new Error('Password reset route is missing.');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, requestHandler)).toBe(202);
  });
});
