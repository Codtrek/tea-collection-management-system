import {
  MODULE_KEYS,
  PORTAL_ROLES,
  type PermissionLevel,
  type PermissionMatrix,
} from '../admin/admin-map';

/**
 * The permission matrix a factory starts with (Users-Roles-Addendum §4) — the ONE default list in
 * the code (#190): a new factory gets it (`provisionFactory`), `seed.ts` writes it, and Admin →
 * Users & Roles → Restore defaults puts it back (`GET /admin/permissions/defaults`). Each factory
 * then edits its own copy (`role_permissions`, per factory since M2). The portal keeps no copy;
 * `default-permissions.spec.ts` fails if one appears.
 */
export const DEFAULT_PERMISSIONS: Record<
  'Administrator' | 'Officer' | 'Manager',
  Record<string, PermissionLevel>
> = {
  Administrator: {
    dashboard: 'approve',
    collection: 'approve',
    fertilizer: 'approve',
    estateOwners: 'approve',
    estateAdvances: 'approve',
    // Estate join requests (Multi-Factory-Addendum §4): a separated duty — the Officer or
    // Manager decides, the Administrator audits (view).
    estateMemberships: 'view',
    // Holidays (Attendance-Leave-Addendum §4): the Administrator approves holiday changes and owns
    // Poya / public holidays, type settings and the Google import (`holidayStatutory`).
    holidayCalendar: 'approve',
    holidayStatutory: 'approve',
    payroll: 'approve',
    advances: 'approve',
    employees: 'approve',
    attendance: 'approve',
    performance: 'approve',
    reports: 'approve',
    // Daily expense entries (Finance-Reports-Addendum §7): the Administrator views them and
    // manages the category list (Administration); entries are the Officer's and Manager's.
    expenses: 'view',
    // Item Prices (Administration-Addendum §5): the Administrator sets selling prices
    itemPrices: 'approve',
    // Pay Rates (Administration-Addendum §6–7): the Administrator approves pay changes
    payRates: 'approve',
    // Bank payment files (Bank-File-Addendum): the Administrator makes and downloads them and asks to
    // cancel one; a Manager confirms the cancel (`bankFilesCancel`, a separated duty).
    bankFiles: 'approve',
    bankFilesCancel: 'view',
    dispatch: 'approve',
    // Collection routes (Routes-Addendum): view the routes · edit = create, change stops and agent, archive.
    routes: 'approve',
    // Grading is a separation-of-duties control: an Officer grades, a Manager approves corrections,
    // the Administrator audits (view). `gradingApproval` is its own module because the `approve`
    // tier implies `edit` — a Manager can approve a correction without being able to grade.
    grading: 'view',
    gradingApproval: 'view',
    // Fertilizer approval is the same kind of control: the Officer approves, a Manager signs
    // off above the quantity limit, the Administrator audits (Fertilizer-Delivery-Addendum §4).
    fertilizerApproval: 'view',
    fertilizerManagerApproval: 'view',
    administration: 'approve',
  },
  Officer: {
    dashboard: 'view',
    collection: 'edit',
    fertilizer: 'edit',
    estateOwners: 'edit',
    estateAdvances: 'edit',
    estateMemberships: 'approve',
    holidayCalendar: 'view',
    holidayStatutory: 'view',
    payroll: 'edit',
    advances: 'approve',
    employees: 'view',
    attendance: 'edit',
    performance: 'none', // Performance-Addendum: Manager + Administrator only, for now
    reports: 'edit',
    // edit = log a daily expense and change your own within the edit window
    expenses: 'edit',
    // reads the selling prices requests are approved at
    itemPrices: 'view',
    payRates: 'none',
    bankFiles: 'none',
    bankFilesCancel: 'none',
    // Agent Dispatch: view the board · edit = mark absent / send cover · approve = permanent reassignment.
    dispatch: 'edit',
    routes: 'view',
    grading: 'edit',
    gradingApproval: 'view',
    fertilizerApproval: 'approve',
    fertilizerManagerApproval: 'view',
    administration: 'none',
  },
  Manager: {
    dashboard: 'view',
    collection: 'view',
    fertilizer: 'view',
    estateOwners: 'view',
    estateAdvances: 'view',
    estateMemberships: 'approve',
    // edit = category holidays, rest days, emergency closures; weekly holiday + factory-wide closure as requests
    holidayCalendar: 'edit',
    holidayStatutory: 'view',
    payroll: 'view',
    advances: 'view',
    employees: 'view',
    // approve = older-than-window edits, with a reason (Attendance-Leave-Addendum)
    attendance: 'approve',
    performance: 'edit', // view the measures + private notes
    reports: 'view',
    // approve = change any entry; after the creator's window, with a reason
    expenses: 'approve',
    itemPrices: 'view',
    // prepares pay changes; the Administrator approves
    payRates: 'edit',
    // sees the files (account numbers masked) and confirms or refuses a cancel
    bankFiles: 'view',
    bankFilesCancel: 'approve',
    dispatch: 'approve',
    routes: 'approve',
    grading: 'view',
    gradingApproval: 'approve',
    fertilizerApproval: 'view',
    fertilizerManagerApproval: 'approve',
    administration: 'none',
  },
};

/** The default list as a full matrix: every role × every permission key (a missing one is None). */
export function defaultMatrix(): PermissionMatrix {
  const out = {} as PermissionMatrix;
  for (const role of PORTAL_ROLES) {
    out[role] = {} as PermissionMatrix[typeof role];
    for (const key of MODULE_KEYS) {
      out[role][key] = DEFAULT_PERMISSIONS[role][key] ?? 'none';
    }
  }
  return out;
}
