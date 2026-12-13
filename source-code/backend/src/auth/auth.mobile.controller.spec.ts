import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthController } from './auth.controller';
import { AuthMobileController } from './auth.mobile.controller';
import { AuthModule } from './auth.module';
import type { AuthService } from './auth.service';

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
    const controller = new AuthMobileController({
      mobileLogin,
      login,
    } as unknown as AuthService);

    await expect(
      controller.login({ phone: '0777000016', password: 'Temp-pass-1' }),
    ).resolves.toBe(result);
    expect(mobileLogin).toHaveBeenCalledWith('0777000016', 'Temp-pass-1');
    expect(login).not.toHaveBeenCalled();
  });

  it('registers exactly one POST /auth/mobile/login route and retains Agent login compatibility', () => {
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

          const method = Reflect.getMetadata(
            METHOD_METADATA,
            handler,
          ) as RequestMethod | undefined;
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
  });
});
