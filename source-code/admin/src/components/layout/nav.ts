import {
  LayoutDashboard,
  Leaf,
  MessageSquareWarning,
  Radar,
  Waypoints,
  Sprout,
  ClipboardList,
  Wallet,
  Landmark,
  Banknote,
  ShoppingBasket,
  HandCoins,
  Coins,
  Users,
  UserPlus,
  Mountain,
  CalendarCheck,
  CalendarDays,
  TrendingUp,
  BarChart3,
  FileText,
  Settings2,
  ShieldCheck,
  ScrollText,
  type LucideIcon,
  Tags,
  BadgeDollarSign,
  Gift,
  Package,
} from 'lucide-react'
import type { ModuleKey } from '@/types'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** shown with view on this module, or on any of them */
  module: ModuleKey | ModuleKey[]
}

export interface NavGroup {
  label?: string
  items: NavItem[]
}

/* Sidebar IA (master brief §3). Items appear/disappear by permission (§4). */
export const NAV_GROUPS: NavGroup[] = [
  {
    items: [{ label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, module: 'dashboard' }],
  },
  {
    label: 'Operations',
    items: [
      { label: 'Tea Leaf Collection', to: '/collections', icon: Leaf, module: 'collection' },
      // Complaints (#208): weight complaints use Collections, fertilizer complaints Fertilizer
      { label: 'Complaints', to: '/collections/complaints', icon: MessageSquareWarning, module: ['collection', 'fertilizer'] },
      // Agent Dispatch (COL-05) — its own page, gated by the data-driven `dispatch` module
      { label: 'Agent Dispatch', to: '/collections/dispatch', icon: Radar, module: 'dispatch' },
      // Collection routes (Routes-Addendum): the factory's own routes, stops and primary agents
      { label: 'Routes', to: '/routes', icon: Waypoints, module: 'routes' },
      { label: 'Fertilizer Inventory', to: '/fertilizer', icon: Sprout, module: 'fertilizer' },
      // #192: the factory's fertilizer and beneficiary items, picked by new batches and prices
      { label: 'Items', to: '/fertilizer/items', icon: Package, module: 'fertilizer' },
      { label: 'Fertilizer Requests', to: '/fertilizer/requests', icon: ClipboardList, module: 'fertilizer' },
      { label: 'Item Prices', to: '/fertilizer/prices', icon: Tags, module: 'itemPrices' },
    ],
  },
  {
    label: 'Finance',
    items: [
      // EST-01 amended — was pointed at the roster itself; now the actual
      // payments action (Process Settlements), since browsing owners moved
      // to its own People entry below and would otherwise duplicate this one.
      { label: 'Estate Owner Payments', to: '/estates/settlements', icon: Wallet, module: 'estateOwners' },
      // EST-05 — was only reachable from the Issue form; its own data-driven module (estateAdvances)
      { label: 'Estate Owner Advances', to: '/estates/advances', icon: Coins, module: 'estateAdvances' },
      { label: 'Payroll', to: '/employees/payroll', icon: Banknote, module: 'payroll' },
      { label: 'Salary Advances', to: '/employees/advances', icon: HandCoins, module: 'advances' },
      // Bank-File-Addendum: settlements and payroll as a file for the bank
      { label: 'Bank Payment Files', to: '/bank-files', icon: Landmark, module: 'bankFiles' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Estate Owners', to: '/estates', icon: Mountain, module: 'estateOwners' },
      // Multi-Factory-Addendum §4: estates asking to supply this factory
      { label: 'Estate Requests', to: '/estates/memberships', icon: UserPlus, module: 'estateMemberships' },
      { label: 'Employees', to: '/employees', icon: Users, module: 'employees' },
      { label: 'Pay Rates', to: '/employees/pay-rates', icon: BadgeDollarSign, module: 'payRates' },
      { label: 'Attendance', to: '/employees/attendance', icon: CalendarCheck, module: 'attendance' },
      // Attendance-Leave-Addendum §4 — everyone with holidayCalendar: view; changes follow the holiday matrix
      { label: 'Holiday Calendar', to: '/holidays', icon: CalendarDays, module: 'holidayCalendar' },
      { label: 'Performance', to: '/employees/performance', icon: TrendingUp, module: 'performance' },
    ],
  },
  {
    label: 'Reports',
    items: [
      { label: 'Collection Reports', to: '/reports/collection', icon: BarChart3, module: 'reports' },
      { label: 'Leaf Purchase Report', to: '/reports/leaf-purchases', icon: ShoppingBasket, module: 'reports' },
      { label: 'Expense Reports', to: '/reports/expenses', icon: FileText, module: 'reports' },
      // #174 — view on Reports or on Fertilizer shows them (the route and the API take either)
      { label: 'Fertilizer Report', to: '/reports/fertilizer', icon: Sprout, module: ['fertilizer', 'reports'] },
      { label: 'Beneficiary Item Report', to: '/reports/beneficiary-items', icon: Gift, module: ['fertilizer', 'reports'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Factory Setup', to: '/admin/factory-setup', icon: Settings2, module: 'administration' },
      { label: 'Users & Roles', to: '/admin/users', icon: ShieldCheck, module: 'administration' },
      { label: 'System Settings', to: '/admin/settings', icon: Settings2, module: 'administration' },
      { label: 'Audit Logs', to: '/admin/audit-logs', icon: ScrollText, module: 'administration' },
    ],
  },
]
