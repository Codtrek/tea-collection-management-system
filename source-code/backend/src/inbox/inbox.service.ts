import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { NotificationEntity } from '../dispatch/notification.entity';
import {
  INBOX_RETENTION_DAYS,
  PORTAL_INBOX_TYPES,
  type PortalInboxRef,
  type PortalInboxType,
} from './inbox-types';

/** One inbox item as the portal gets it. */
export interface PublicInboxItem {
  id: number;
  type: PortalInboxType;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  ref: { type: PortalInboxRef; key: string } | null;
}

export interface InboxPage {
  items: PublicInboxItem[];
  total: number;
  unread: number;
  page: number;
  pageSize: number;
}

/** Whose inbox: the signed-in user in their factory (both from the session check, never the client). */
export interface InboxOwner {
  userId: number;
  factoryId: number;
}

export const INBOX_PAGE_SIZE = 25;

/**
 * The portal inbox (reads only; items are written by the decisions themselves, see
 * portal-inbox.ts). Every read is `user_id = me AND factory_id = my factory` and one of the
 * inbox types, so another user's item — or the agent app's and owner app's rows in the same
 * table — is never visible: it is a 404, the same as an id that doesn't exist.
 */
@Injectable()
export class InboxService {
  constructor(
    @InjectRepository(NotificationEntity)
    private readonly notifications: Repository<NotificationEntity>,
  ) {}

  private mine(owner: InboxOwner) {
    return {
      userId: owner.userId,
      factoryId: owner.factoryId,
      type: In([...PORTAL_INBOX_TYPES]),
    };
  }

  async list(
    owner: InboxOwner,
    opts: { unreadOnly?: boolean; page?: number } = {},
  ): Promise<InboxPage> {
    const page = Math.max(1, Math.floor(opts.page ?? 1));
    const where = opts.unreadOnly
      ? { ...this.mine(owner), isRead: false }
      : this.mine(owner);
    const [rows, total] = await this.notifications.findAndCount({
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * INBOX_PAGE_SIZE,
      take: INBOX_PAGE_SIZE,
    });
    return {
      items: rows.map(toPublic),
      total,
      unread: await this.unreadCount(owner),
      page,
      pageSize: INBOX_PAGE_SIZE,
    };
  }

  unreadCount(owner: InboxOwner): Promise<number> {
    return this.notifications.count({
      where: { ...this.mine(owner), isRead: false },
    });
  }

  /** Opening an item marks it read. Not yours (or no such item): 404. */
  async markRead(
    owner: InboxOwner,
    id: number,
    now = new Date(),
  ): Promise<PublicInboxItem> {
    const row = await this.notifications.findOne({
      where: { ...this.mine(owner), id },
    });
    if (!row) throw new NotFoundException('No such notification.');
    if (!row.isRead) {
      row.isRead = true;
      row.readAt = now;
      await this.notifications.save(row);
    }
    return toPublic(row);
  }

  async markAllRead(
    owner: InboxOwner,
    now = new Date(),
  ): Promise<{ marked: number }> {
    const res = await this.notifications.update(
      { ...this.mine(owner), isRead: false },
      { isRead: true, readAt: now },
    );
    return { marked: res.affected ?? 0 };
  }

  /**
   * Deletes inbox items older than 90 days. Only the inbox types, and only rows that carry a
   * factory (inbox rows always do): the agent app's and the owner app's rows are never touched.
   */
  async purgeOld(now = new Date()): Promise<number> {
    const res = await this.notifications.delete(retentionWhere(now));
    return res.affected ?? 0;
  }
}

/** The clean-up's WHERE, apart so a test can prove what it matches. */
export function retentionWhere(now: Date) {
  const cutoff = new Date(now.getTime() - INBOX_RETENTION_DAYS * 86_400_000);
  return {
    type: In([...PORTAL_INBOX_TYPES]),
    factoryId: Not(IsNull()),
    createdAt: LessThan(cutoff),
  };
}

function toPublic(row: NotificationEntity): PublicInboxItem {
  return {
    id: row.id,
    type: row.type as PortalInboxType,
    title: row.title ?? '',
    body: row.body ?? '',
    read: !!row.isRead,
    createdAt: new Date(row.createdAt).toISOString(),
    ref:
      row.referenceType && row.referenceKey
        ? {
            type: row.referenceType as PortalInboxRef,
            key: row.referenceKey,
          }
        : null,
  };
}
