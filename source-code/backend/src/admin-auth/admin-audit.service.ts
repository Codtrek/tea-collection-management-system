import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

export interface AdminAuditEntry {
  actorUserId: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown> | null;
}

const SECRET_KEY = /(password|secret|token|cookie|authorization|credential|api[-_]?key)/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
      key,
      SECRET_KEY.test(key) ? '[REDACTED]' : redact(nested),
    ]),
  );
}

@Injectable()
export class AdminAuditService {
  constructor(private readonly dataSource: DataSource) {}

  async log(
    entry: AdminAuditEntry,
    manager?: EntityManager,
  ): Promise<void> {
    const metadata = entry.metadata ? redact(entry.metadata) : null;
    await (manager ?? this.dataSource.manager).query(
      `INSERT INTO admin_audit_logs
         (actor_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        entry.actorUserId,
        entry.action,
        entry.targetType ?? null,
        entry.targetId ?? null,
        entry.ipAddress ?? null,
        entry.userAgent ?? null,
        metadata === null ? null : JSON.stringify(metadata),
      ],
    );
  }
}
