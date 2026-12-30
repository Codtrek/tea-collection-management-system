import type { Repository } from 'typeorm';
import type { NotificationEntity } from '../dispatch/notification.entity';
import { OwnerInboxService } from './owner-inbox.service';

/** The owner app reads only the signed-in owner's own rows (#208: 'complaint' is shared with staff). */
describe('OwnerInboxService', () => {
  const rows = [
    // the owner's resolved-complaint notice: no factory, about estate 3
    {
      id: 1,
      userId: 80,
      factoryId: null,
      type: 'complaint',
      title: 'Weight query resolved',
      body: 'b',
      isRead: false,
      referenceType: 'estate',
      referenceId: 3,
      createdAt: new Date('2026-12-20T00:00:00Z'),
    },
    // a Manager's inbox row of the same type
    {
      id: 2,
      userId: 8,
      factoryId: 1,
      type: 'complaint',
      title: 'New weight complaint C-4',
      body: 'b',
      isRead: false,
      referenceType: 'complaint',
      referenceId: null,
      createdAt: new Date('2026-12-21T00:00:00Z'),
    },
  ] as NotificationEntity[];
  const repo = {
    find: ({ where }: { where: { userId: number } }) =>
      Promise.resolve(rows.filter((r) => r.userId === where.userId)),
  };
  const service = new OwnerInboxService(
    repo as unknown as Repository<NotificationEntity>,
  );

  it('shows the owner only their own complaint notice, linked to the estate', async () => {
    expect(await service.list(80)).toEqual([
      {
        id: 1,
        type: 'complaint',
        title: 'Weight query resolved',
        body: 'b',
        read: false,
        estateId: 3,
        createdAt: '2026-12-20T00:00:00.000Z',
      },
    ]);
  });
});
