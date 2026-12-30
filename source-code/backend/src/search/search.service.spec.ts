import { BadRequestException } from '@nestjs/common';
import type { DataSource, Repository } from 'typeorm';
import type { RolePermissionEntity } from '../admin/role-permission.entity';
import {
  likePattern,
  PER_GROUP,
  searchTerm,
  statusLabel,
  visibleGroups,
} from './search-rules';
import { GROUP_SQL, SearchService } from './search.service';

const LEVELS = {
  employees: 'view',
  estateOwners: 'edit',
  collection: 'edit',
  fertilizer: 'edit',
};

function setup(
  levels: Record<string, string> = LEVELS,
  rows: Record<string, Array<Record<string, unknown>>> = {},
) {
  const query = jest.fn((sql: string) => {
    const key = Object.entries(GROUP_SQL).find(([, s]) => s === sql)?.[0];
    return Promise.resolve(key ? (rows[key] ?? []) : []);
  });
  const find = jest.fn().mockResolvedValue(
    Object.entries(levels).map(([module, level]) => ({
      role: 'Officer',
      module,
      level,
    })),
  );
  const svc = new SearchService(
    { query } as unknown as DataSource,
    { find } as unknown as Repository<RolePermissionEntity>,
  );
  return { svc, query, find };
}

describe('global search — rules', () => {
  it('needs 2–60 characters, trimmed', () => {
    expect(searchTerm(' a ')).toEqual({
      ok: false,
      error: 'Type at least 2 characters.',
    });
    expect(searchTerm(undefined).ok).toBe(false);
    expect(searchTerm('x'.repeat(61)).ok).toBe(false);
    expect(searchTerm('  Perera ')).toEqual({ ok: true, term: 'Perera' });
  });

  it('% _ and \\ in the term are matched literally', () => {
    expect(likePattern('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });

  it('a group shows only when the role can view its module', () => {
    const { shown, hidden } = visibleGroups({
      ...LEVELS,
      employees: 'none',
    });
    expect(shown.map((g) => g.key)).toEqual([
      'estates',
      'collections',
      'fertilizerRequests',
    ]);
    expect(hidden).toEqual(['employees']);
    // a module missing from the matrix counts as no access
    expect(visibleGroups({}).hidden).toHaveLength(4);
  });

  it('statuses read like the portal shows them', () => {
    expect(statusLabel('agent_assigned')).toBe('Agent Assigned');
    expect(statusLabel('active')).toBe('Active');
  });

  it('never matches or returns NIC, phone or bank columns; at most 5 per group', () => {
    for (const sql of Object.values(GROUP_SQL)) {
      expect(sql).not.toMatch(/\bnic\b|phone|contact|bank|account/i);
      expect(sql).toContain(`LIMIT ${PER_GROUP}`);
    }
  });
});

describe('global search — service', () => {
  it('an Officer whose role lacks a group’s view does not get that group (and it is not even queried)', async () => {
    const { svc, query } = setup(
      { ...LEVELS, employees: 'none' },
      { employees: [{ id: 1, name: 'K. Perera', total: '1' }] },
    );
    const res = await svc.search('Officer', 'Perera', 1);
    expect(res.groups.map((g) => g.key)).not.toContain('employees');
    expect(res.hidden).toEqual(['employees']);
    expect(query).not.toHaveBeenCalledWith(GROUP_SQL.employees, [
      '%Perera%',
      1,
    ]);
  });

  it('a NIC typed in the box matches nothing: no group searches a NIC column', async () => {
    // the database would only return rows whose name / ID / reference contains the term
    const { svc, query } = setup();
    const res = await svc.search('Officer', '199012345678', 1);
    expect(res.groups.every((g) => g.total === 0 && g.items.length === 0)).toBe(
      true,
    );
    for (const [sql] of query.mock.calls) expect(sql).not.toMatch(/nic/i);
  });

  it('maps rows to links on the existing pages, with the true total and a filtered "View all"', async () => {
    const { svc } = setup(LEVELS, {
      employees: [
        {
          id: 11,
          name: 'K. Perera',
          role: 'Driver',
          status: 'Active',
          total: '7',
          nic: '199012345678',
        },
      ],
      estates: [
        {
          id: 7,
          name: 'Hatale Estate',
          owner: 'K. Perera',
          route_name: null,
          status: 'active',
          total: '1',
        },
      ],
      collections: [
        {
          id: 'DEMO-00012',
          estate_name: 'Hatale Estate',
          date: '2026-10-02',
          status: 'agent_assigned',
          total: '1',
        },
      ],
      fertilizerRequests: [
        {
          id: 3,
          ref: 'FR-2026-0003',
          estate: 'Hatale Estate',
          item: 'Urea Fertilizer',
          status: 'Delivered',
          total: '1',
        },
      ],
    });
    const res = await svc.search('Officer', 'per a', 1);
    const byKey = Object.fromEntries(res.groups.map((g) => [g.key, g]));
    expect(byKey.employees).toMatchObject({
      total: 7,
      viewAllHref: '/employees?q=per%20a',
      items: [
        {
          id: 'EMP-0011',
          title: 'K. Perera',
          meta: 'EMP-0011 · Driver · Active',
          href: '/employees/EMP-0011',
        },
      ],
    });
    // a stray column on the row never reaches the response
    expect(JSON.stringify(res)).not.toContain('199012345678');
    expect(byKey.estates.items[0]).toMatchObject({
      href: '/estates/EST-0007',
      meta: 'EST-0007 · K. Perera · No route · Active',
    });
    expect(byKey.collections.items[0]).toMatchObject({
      href: '/collections/DEMO-00012',
      meta: 'Hatale Estate · 2026-10-02 · Agent Assigned',
    });
    expect(byKey.fertilizerRequests).toMatchObject({
      viewAllHref: '/fertilizer/requests?tab=all&q=per%20a',
      items: [{ href: '/fertilizer/requests/FR-2026-0003' }],
    });
  });

  it('every group is limited to the caller’s factory ($2), estates through its supplier links (F6)', async () => {
    for (const sql of Object.values(GROUP_SQL)) {
      expect(sql).toMatch(/factory_id = \$2/);
    }
    expect(GROUP_SQL.estates).toMatch(
      /estate_factory_memberships m[\s\S]*m\.status IN \('approved', 'suspended'\)/,
    );
    const { svc, query } = setup();
    await svc.search('Officer', 'Perera', 7);
    expect(query.mock.calls.length).toBe(4);
    for (const call of query.mock.calls as unknown as [string, unknown[]][]) {
      expect(call[1]).toEqual(['%Perera%', 7]);
    }
  });

  it('refuses a term under 2 characters with 400', async () => {
    const { svc } = setup();
    await expect(svc.search('Officer', 'a', 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
