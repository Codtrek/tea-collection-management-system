import { ForbiddenException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import type { UsersService } from '../users/users.service';
import { DispatchAccessService } from './dispatch-access.service';
import { DispatchController } from './dispatch.controller';
import type { DispatchService } from './dispatch.service';
import type { RouteScheduleService } from './route-schedule.service';
import type {
  CreateCoverRequestDto,
  MarkAbsentDto,
  MoveScheduleDateDto,
  ReassignRouteDto,
  ScheduleOverrideDto,
  SetWeekdaysDto,
} from './dto/dispatch.dto';

type Level = 'none' | 'view' | 'edit' | 'approve';

/**
 * Routes-Addendum §7: a route's weekly days and its permanent agent need `routes: edit`
 * everywhere, Agent Dispatch included. Today-only reassignment, absence, cover and
 * single-date changes stay on `dispatch: edit`. The real access service reads a fake matrix.
 */
function controllerFor(levels: { dispatch: Level; routes: Level }) {
  const rows = (['dispatch', 'routes'] as const).map((module) => ({
    role: 'Tester',
    module,
    level: levels[module],
  }));
  const perms = {
    findOne: ({ where }: { where: { role: string; module: string } }) =>
      Promise.resolve(
        rows.find((r) => r.role === where.role && r.module === where.module) ??
          null,
      ),
  } as unknown as Repository<RolePermissionEntity>;
  const ok = jest.fn().mockResolvedValue({ ok: true });
  const dispatch = {
    reassign: ok,
    markAbsent: ok,
    markAvailable: ok,
    createCoverRequest: ok,
  } as unknown as DispatchService;
  const schedule = {
    setWeekdays: ok,
    addOverride: ok,
    moveDate: ok,
    removeOverride: ok,
  } as unknown as RouteScheduleService;
  const users = {
    getProfile: () => Promise.resolve({ name: 'Tester' }),
  } as unknown as UsersService;
  const controller = new DispatchController(
    dispatch,
    new DispatchAccessService(perms),
    users,
    schedule,
  );
  const req = { user: { role: 'Tester', sub: 1 } } as never;
  return {
    weekdays: () =>
      controller.setWeekdays(1, { weekdays: [1, 4] } as SetWeekdaysDto, req),
    permanent: () =>
      controller.reassign(
        1,
        { toAgentId: 2, scope: 'permanent' } as unknown as ReassignRouteDto,
        req,
      ),
    todayOnly: () =>
      controller.reassign(
        1,
        { toAgentId: 2, scope: 'today' } as unknown as ReassignRouteDto,
        req,
      ),
    absent: () => controller.markAbsent(1, {} as MarkAbsentDto, req),
    cover: () => controller.createCover({} as CreateCoverRequestDto, req),
    override: () => controller.addOverride(1, {} as ScheduleOverrideDto, req),
    move: () => controller.moveDate(1, {} as MoveScheduleDateDto, req),
    removeOverride: () => controller.removeOverride(1, 2, req),
  };
}

describe('DispatchController permissions (Routes-Addendum §7)', () => {
  it('dispatch: approve alone no longer changes a route’s days or its permanent agent', async () => {
    const c = controllerFor({ dispatch: 'approve', routes: 'view' });
    await expect(c.weekdays()).rejects.toThrow(ForbiddenException);
    await expect(c.permanent()).rejects.toThrow(ForbiddenException);
    // the one-day decisions are still Dispatch's
    await expect(c.todayOnly()).resolves.toBeDefined();
  });

  it('routes: edit is enough for both, with or without Dispatch approval', async () => {
    const routesOnly = controllerFor({ dispatch: 'none', routes: 'edit' });
    await expect(routesOnly.weekdays()).resolves.toBeDefined();
    await expect(routesOnly.permanent()).resolves.toBeDefined();
    const both = controllerFor({ dispatch: 'edit', routes: 'edit' });
    await expect(both.weekdays()).resolves.toBeDefined();
    await expect(both.permanent()).resolves.toBeDefined();
  });

  it('dispatch: edit keeps today-only reassignment, absence, cover and single-date changes', async () => {
    const c = controllerFor({ dispatch: 'edit', routes: 'view' });
    await expect(c.todayOnly()).resolves.toBeDefined();
    await expect(c.absent()).resolves.toBeDefined();
    await expect(c.cover()).resolves.toBeDefined();
    await expect(c.override()).resolves.toBeDefined();
    await expect(c.move()).resolves.toBeDefined();
    await expect(c.removeOverride()).resolves.toBeDefined();
    await expect(c.weekdays()).rejects.toThrow(ForbiddenException);
    await expect(c.permanent()).rejects.toThrow(ForbiddenException);
  });

  it('routes: edit alone does not open the one-day Dispatch actions', async () => {
    const c = controllerFor({ dispatch: 'view', routes: 'edit' });
    await expect(c.todayOnly()).rejects.toThrow(ForbiddenException);
    await expect(c.absent()).rejects.toThrow(ForbiddenException);
    await expect(c.override()).rejects.toThrow(ForbiddenException);
  });
});
