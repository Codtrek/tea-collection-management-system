import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { RolePermissionEntity } from '../admin/role-permission.entity';
import { formatEmployeeId } from '../employees/employee-map';
import { formatEstateId } from '../estates/estate-map';
import {
  likePattern,
  PER_GROUP,
  SEARCH_GROUPS,
  type SearchGroup,
  type SearchGroupKey,
  type SearchItem,
  type SearchResponse,
  searchTerm,
  statusLabel,
  visibleGroups,
} from './search-rules';
import { factorySeesSql } from '../fertilizer/fertilizer-owner-step';

type Row = Record<string, unknown> & { total: string };

/*
  Each group's SQL names its columns explicitly: names, IDs and references only. NIC, phone and
  bank columns are never in a WHERE or a SELECT here (search.service.spec.ts checks the SQL).
  `count(*) OVER ()` gives every match's count alongside the first PER_GROUP rows.
  $2 is the caller's factory: every group finds only that factory's rows (estates: the ones it
  works with, an approved or suspended supplier link).
*/
export const GROUP_SQL: Record<SearchGroupKey, string> = {
  employees: `
    SELECT e.id, e.name, e.role, e.status, count(*) OVER () AS total
      FROM employees e
     WHERE e.factory_id = $2
       AND (e.name ILIKE $1 ESCAPE '\\'
        OR ('EMP-' || lpad(e.id::text, 4, '0')) ILIKE $1 ESCAPE '\\')
     ORDER BY e.name, e.id
     LIMIT ${PER_GROUP}`,
  estates: `
    SELECT e.id, e.name, o.name AS owner, e.route_name, e.status, count(*) OVER () AS total
      FROM estates e
      LEFT JOIN tea_estate_owners o ON o.id = e.owner_id
     WHERE EXISTS (SELECT 1 FROM estate_factory_memberships m
                    WHERE m.estate_id = e.id AND m.factory_id = $2
                      AND m.status IN ('approved', 'suspended'))
       AND (e.name ILIKE $1 ESCAPE '\\'
        OR o.name ILIKE $1 ESCAPE '\\'
        OR ('EST-' || lpad(e.id::text, 4, '0')) ILIKE $1 ESCAPE '\\')
     ORDER BY e.name, e.id
     LIMIT ${PER_GROUP}`,
  collections: `
    SELECT c.id, c.estate_name, to_char(c.collection_date, 'YYYY-MM-DD') AS date, c.status,
           count(*) OVER () AS total
      FROM tea_collection_records c
     WHERE c.factory_id = $2 AND c.id ILIKE $1 ESCAPE '\\'
     ORDER BY c.collection_date DESC, c.id DESC
     LIMIT ${PER_GROUP}`,
  fertilizerRequests: `
    SELECT r.id, 'FR-' || to_char(COALESCE(r.created_at, now()), 'YYYY') || '-' || lpad(r.id::text, 4, '0') AS ref,
           e.name AS estate, r.item, r.status, count(*) OVER () AS total
      FROM fertilizer_requests r
      LEFT JOIN estates e ON e.id = r.estate_id
     WHERE r.factory_id = $2 AND ${factorySeesSql('r')}
       AND (('FR-' || to_char(COALESCE(r.created_at, now()), 'YYYY') || '-' || lpad(r.id::text, 4, '0')) ILIKE $1 ESCAPE '\\'
        OR r.order_ref ILIKE $1 ESCAPE '\\')
     ORDER BY r.id DESC
     LIMIT ${PER_GROUP}`,
};

const str = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

function toItem(key: SearchGroupKey, r: Row): SearchItem {
  switch (key) {
    case 'employees': {
      const id = formatEmployeeId(Number(r.id));
      return {
        id,
        title: str(r.name),
        meta: [id, str(r.role), str(r.status)].filter(Boolean).join(' · '),
        href: `/employees/${id}`,
      };
    }
    case 'estates': {
      const id = formatEstateId(Number(r.id));
      return {
        id,
        title: str(r.name),
        meta: [
          id,
          str(r.owner),
          str(r.route_name) || 'No route',
          statusLabel(str(r.status)),
        ]
          .filter(Boolean)
          .join(' · '),
        href: `/estates/${id}`,
      };
    }
    case 'collections':
      return {
        id: str(r.id),
        title: str(r.id),
        meta: [str(r.estate_name), str(r.date), statusLabel(str(r.status))]
          .filter(Boolean)
          .join(' · '),
        href: `/collections/${encodeURIComponent(str(r.id))}`,
      };
    case 'fertilizerRequests':
      return {
        id: str(r.ref),
        title: str(r.ref),
        meta: [str(r.estate), str(r.item), str(r.status)]
          .filter(Boolean)
          .join(' · '),
        href: `/fertilizer/requests/${str(r.ref)}`,
      };
  }
}

@Injectable()
export class SearchService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(RolePermissionEntity)
    private readonly permissions: Repository<RolePermissionEntity>,
  ) {}

  async search(
    role: string,
    q: unknown,
    factoryId: number,
  ): Promise<SearchResponse> {
    const t = searchTerm(q);
    if (!t.ok) throw new BadRequestException(t.error);
    const rows = await this.permissions.find({
      // the caller's factory's own matrix (M2)
      where: {
        factoryId,
        role,
        module: In(SEARCH_GROUPS.map((g) => g.module)),
      },
    });
    const { shown, hidden } = visibleGroups(
      Object.fromEntries(rows.map((r) => [r.module, r.level])),
    );
    const pattern = likePattern(t.term);
    const groups: SearchGroup[] = [];
    for (const g of shown) {
      const found = await this.db.query<Row[]>(GROUP_SQL[g.key], [
        pattern,
        factoryId,
      ]);
      groups.push({
        key: g.key,
        label: g.label,
        total: found.length ? Number(found[0].total) : 0,
        items: found.map((r) => toItem(g.key, r)),
        viewAllHref: `${g.listHref}${encodeURIComponent(t.term)}`,
      });
    }
    return { query: t.term, groups, hidden };
  }
}
