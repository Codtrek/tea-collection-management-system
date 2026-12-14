import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationEntity } from '../dispatch/notification.entity';

export interface OwnerNotification {
  id: number;
  type: string;
  title: string;
  body: string;
  read: boolean;
  /** the estate it is about, when there is one */
  estateId: number | null;
  createdAt: string;
}

/** The owner app's "Factory updates": the signed-in owner's own notification rows, newest first. */
@Injectable()
export class OwnerInboxService {
  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notifications: Repository<NotificationEntity>,
  ) {}

  async list(userId: number): Promise<OwnerNotification[]> {
    const rows = await this.notifications.find({
      where: { userId },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: 50,
    });
    return rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title ?? '',
      body: n.body ?? '',
      read: n.isRead === true,
      estateId: n.referenceType === 'estate' ? n.referenceId : null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  async markRead(userId: number, id: number): Promise<{ ok: true }> {
    const row = await this.notifications.findOne({ where: { id, userId } });
    if (!row) throw new NotFoundException('No such notification.');
    if (!row.isRead) {
      row.isRead = true;
      await this.notifications.save(row);
    }
    return { ok: true };
  }
}
