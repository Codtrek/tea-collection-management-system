import { NotFoundException } from '@nestjs/common';
import type { PortalPrincipal } from '../auth/jwt-payload.interface';
import type { UpdateEstateDto } from './dto/update-estate.dto';
import { EstatesController } from './estates.controller';

/**
 * Multi-Factory-Addendum §4: a portal user works only with the estates their factory has an
 * approved or suspended link with. Viewing an estate already answered any other estate with a
 * 404; editing (details, bank details, map location) and deactivating now give the same 404,
 * before anything is written.
 */

// EST-0003 supplies factory 1 only
const LINKS: Record<number, number[]> = { 1: [3], 2: [7] };

function setup() {
  const estatesService = {
    findById: jest.fn().mockResolvedValue({ id: 'EST-0003' }),
    update: jest.fn().mockResolvedValue({ id: 'EST-0003' }),
    deactivate: jest.fn().mockResolvedValue({ id: 'EST-0003' }),
    advanceIssueCheck: jest
      .fn()
      .mockResolvedValue({ limit: {}, selfIssue: {} }),
  };
  const tab = () => jest.fn().mockResolvedValue({});
  const lifetime = {
    lifetime: tab(),
    timeline: tab(),
    analytics: tab(),
    deliveries: tab(),
    payments: tab(),
    advancesFor: tab(),
    fertilizerFor: tab(),
  };
  const advanceView = { context: tab() };
  const memberships = {
    linkedEstateIds: jest.fn((factoryId: number) =>
      Promise.resolve(new Set(LINKS[factoryId] ?? [])),
    ),
  };
  const users = {
    getProfile: () => Promise.resolve({ name: 'Tester' }),
    getNic: () => Promise.resolve(null),
  };
  const none = {} as never;
  // Typed loosely so a dependency added at the END of the constructor doesn't break this spec:
  // the ones it uses keep their positions (estates 1st, users 6th, memberships 9th).
  const Controller = EstatesController as unknown as new (
    ...deps: unknown[]
  ) => EstatesController;
  const controller = new Controller(
    estatesService,
    lifetime,
    none,
    advanceView,
    none,
    users,
    none,
    none,
    memberships,
    none,
  );
  const req = (factoryId: number) =>
    ({
      user: {
        sub: 5,
        role: 'Officer',
        factoryId,
      } as unknown as PortalPrincipal,
    }) as never;
  return { controller, estatesService, lifetime, advanceView, req };
}

const dto = {
  name: 'Hilltop Estate',
  bank: 'Other Bank',
  accountNumber: '999',
} as unknown as UpdateEstateDto;

describe('EstatesController — an estate of another factory', () => {
  it('viewing it is a 404 (as before)', async () => {
    const { controller, estatesService, req } = setup();
    await expect(controller.findOne('EST-0003', req(2))).rejects.toThrow(
      new NotFoundException('No estate "EST-0003".'),
    );
    expect(estatesService.findById).not.toHaveBeenCalled();
  });

  it('editing it (details, bank, map location) is the same 404 and saves nothing', async () => {
    const { controller, estatesService, req } = setup();
    await expect(controller.update('EST-0003', dto, req(2))).rejects.toThrow(
      new NotFoundException('No estate "EST-0003".'),
    );
    expect(estatesService.update).not.toHaveBeenCalled();
  });

  it('deactivating it is the same 404 and changes nothing', async () => {
    const { controller, estatesService, req } = setup();
    await expect(controller.deactivate('EST-0003', req(2))).rejects.toThrow(
      new NotFoundException('No estate "EST-0003".'),
    );
    expect(estatesService.deactivate).not.toHaveBeenCalled();
  });

  it('its own factory still views, edits and deactivates it', async () => {
    const { controller, estatesService, req } = setup();
    await controller.findOne('EST-0003', req(1));
    await controller.update('EST-0003', dto, req(1));
    await controller.deactivate('EST-0003', req(1));
    expect(estatesService.findById).toHaveBeenCalledWith('EST-0003', 1);
    expect(estatesService.update).toHaveBeenCalledWith(
      'EST-0003',
      dto,
      expect.objectContaining({ factoryId: 1 }),
    );
    expect(estatesService.deactivate).toHaveBeenCalledWith(
      'EST-0003',
      expect.objectContaining({ factoryId: 1 }),
    );
  });
});

describe('EstatesController — the estate detail tabs (F6)', () => {
  const tabs = (c: EstatesController, r: never) => [
    () => c.lifetimeMetrics('EST-0003', r),
    () => c.timeline('EST-0003', r),
    () => c.analytics('EST-0003', r),
    () => c.deliveries('EST-0003', r),
    () => c.payments('EST-0003', r),
    () => c.advancesForEstate('EST-0003', r),
    () => c.fertilizerForEstate('EST-0003', r),
    () => c.advanceContext('EST-0003', r),
    () => c.advanceLimit('EST-0003', r, '1000'),
  ];

  it('every tab of another factory’s estate is a 404, before anything is read', async () => {
    const { controller, estatesService, lifetime, advanceView, req } = setup();
    for (const open of tabs(controller, req(2))) {
      await expect(open()).rejects.toThrow(
        new NotFoundException('No estate "EST-0003".'),
      );
    }
    for (const fn of Object.values(lifetime)) expect(fn).not.toHaveBeenCalled();
    expect(advanceView.context).not.toHaveBeenCalled();
    expect(estatesService.advanceIssueCheck).not.toHaveBeenCalled();
  });

  it('its own factory opens every tab, with its factory passed on', async () => {
    const { controller, lifetime, advanceView, req } = setup();
    for (const open of tabs(controller, req(1))) await open();
    for (const fn of [lifetime.lifetime, lifetime.analytics]) {
      expect(fn).toHaveBeenCalledWith('EST-0003', 1);
    }
    for (const fn of [
      lifetime.timeline,
      lifetime.deliveries,
      lifetime.payments,
      lifetime.advancesFor,
      lifetime.fertilizerFor,
    ]) {
      expect(fn).toHaveBeenCalledWith('EST-0003', 1, expect.anything());
    }
    expect(advanceView.context).toHaveBeenCalledWith('EST-0003', 1);
  });
});
