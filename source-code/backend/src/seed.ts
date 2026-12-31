/**
 * Dev seed: one factory-portal user per role so the portal is testable end-to-end,
 * plus reference estates/routes/collection agents and a set of Tea Leaf Collection
 * records spanning every status (mirrors the portal's former `features/collections/
 * data.ts` fixture, now served from the real backend).
 *
 * Idempotent — safe to re-run (upserts by phone / user_id / business key).
 *
 * Usage: npm run seed
 */
import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { Client } from 'pg';
import { assertLocalDatabaseUrl, assertLocalServer } from './local-db-guard';
import { AGENT_JOB_ROLE } from './employees/employee-roles';
import { defaultRouteCode } from './route-management/route-code';
import { seedComplaint, staffId } from './demo/seed-complaints';
import { stampSeededRows } from './demo/stamp-factory';
import { seedSupplyItemsFromNames } from './fertilizer/supply-item-seed';
import { isPlatformSettingKey } from './admin/factory-settings';
import { provisionFactory } from './platform/factory-defaults';

const DEV_PASSWORD = 'Password123!';

/**
 * `estates.route_stop_order` for the estate UPDATE below ($1 = estate, $4 = route): keep its place
 * when the route doesn't change, else the end of the new route (Routes-Addendum; the CHECK needs
 * an order whenever there is a route).
 */
const STOP_ORDER_SQL = `CASE
             WHEN $4::int IS NULL THEN NULL
             WHEN route_id = $4::int AND route_stop_order IS NOT NULL THEN route_stop_order
             ELSE (SELECT COALESCE(MAX(s.route_stop_order), 0) + 1
                     FROM estates s WHERE s.route_id = $4::int AND s.id <> $1)
           END`;
const FACTORY_NAME = 'Nuwara Eliya Tea Factory';

const SEED_USERS = [
  {
    phone: '0771234567',
    role: 'factory_admin',
    name: 'A. Bandara',
    nic: '198512345601',
  },
  {
    phone: '0771234568',
    role: 'factory_officer',
    name: 'S. Fernando',
    nic: '199012345602',
  },
  {
    phone: '0771234569',
    role: 'factory_manager',
    name: 'R. Jayasuriya',
    nic: '198812345603',
  },
  {
    phone: '0788157139',
    role: 'estate_owner',
    name: 'Sandaru',
    nic: '200311910230',
  },
  {
    phone: '0788157140',
    role: 'estate_manager',
    name: 'K. Perera',
    nic: '199511910231',
  },
] as const;

const ROUTE_NAMES = ['Route 2', 'Route 3', 'Route 4', 'Route 5'] as const;

interface SeedDocument {
  name: string;
  uploadedOn: string;
}

interface SeedEstate {
  ownerPhone: string;
  ownerName: string;
  nic: string;
  contact: string;
  email?: string;
  estateName: string;
  location: string;
  address: string;
  route: string;
  selfDelivery: boolean;
  status: 'active' | 'inactive';
  ytdDeliveriesKg: number;
  bank: { bank: string; branch: string; account: string };
  documents: SeedDocument[];
  lastUpdatedBy?: string;
  lastUpdatedOn?: string;
  /**
   * Added 2026-07-28 (Estate Owner Lifetime History slice) — staggered
   * 2019–2023 rather than seed time, so "Member since" and the Tenure
   * Ribbon actually have years to span. Green Valley is the flagship
   * long-tenured example (matches the addendum's own worked example).
   */
  registeredOn: string;
}

// Mirrors the portal's former `features/estates/data.ts` ESTATES fixture 1:1
// (Estates + Payments vertical slice, 2026-07-26).
const ESTATE_SEEDS: SeedEstate[] = [
  {
    ownerPhone: '0777000001',
    ownerName: 'K. Perera',
    nic: '197845678123',
    contact: '0772345678',
    email: 'kperera@gmail.com',
    estateName: 'Green Valley Estate',
    location: 'Nuwara Eliya',
    address: 'Green Valley, Kandapola Rd, Nuwara Eliya',
    route: 'Route 3',
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: 12480,
    bank: {
      bank: 'Bank of Ceylon',
      branch: 'Nuwara Eliya',
      account: '8802345671',
    },
    documents: [
      { name: 'Estate ownership deed.pdf', uploadedOn: '2025-02-14' },
      { name: 'NIC copy.pdf', uploadedOn: '2025-02-14' },
    ],
    lastUpdatedBy: 'A. Bandara',
    lastUpdatedOn: '2026-06-30',
    registeredOn: '2019-03-01', // flagship long-tenured estate — the addendum's own worked example
  },
  {
    ownerPhone: '0777000002',
    ownerName: 'M. Dissanayake',
    nic: '198212345987',
    contact: '0713456789',
    estateName: 'Hilltop Estate',
    location: 'Hatton',
    address: 'Hilltop Division, Dickoya Rd, Hatton',
    route: 'Route 5',
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: 9310,
    bank: { bank: "People's Bank", branch: 'Hatton', account: '1104567892' },
    documents: [
      { name: 'Estate ownership deed.pdf', uploadedOn: '2025-03-02' },
    ],
    registeredOn: '2021-06-15',
  },
  {
    ownerPhone: '0777000003',
    ownerName: 'P. Wickramasinghe',
    nic: '196934567012',
    contact: '0764567890',
    email: 'mountrest@yahoo.com',
    estateName: 'Mount Rest Estate',
    location: 'Kandy',
    address: 'Mount Rest, Pussellawa Rd, Kandy',
    route: 'Route 2',
    selfDelivery: true,
    status: 'active',
    ytdDeliveriesKg: 11020,
    bank: { bank: 'Commercial Bank', branch: 'Kandy', account: '7709876543' },
    documents: [
      { name: 'Estate ownership deed.pdf', uploadedOn: '2024-11-20' },
      { name: 'Self-delivery agreement.pdf', uploadedOn: '2025-01-08' },
    ],
    registeredOn: '2020-09-10',
  },
  {
    ownerPhone: '0777000004',
    ownerName: 'D. Herath',
    nic: '199056789234',
    contact: '0785678901',
    estateName: 'Silver Peak Estate',
    location: 'Talawakelle',
    address: 'Silver Peak Division, Talawakelle',
    route: 'Route 3',
    selfDelivery: false,
    status: 'active',
    ytdDeliveriesKg: 4890,
    // Missing bank details — excluded from settlement runs until added (UC-054 exception).
    bank: { bank: '', branch: '', account: '' },
    documents: [{ name: 'NIC copy.pdf', uploadedOn: '2026-01-15' }],
    registeredOn: '2023-02-20', // youngest active estate — short tenure, thin ribbon
  },
  {
    ownerPhone: '0777000005',
    ownerName: 'J. Kumara',
    nic: '197512398765',
    contact: '0726789012',
    estateName: 'Riverside Estate',
    location: 'Gampola',
    address: 'Riverside, Nawalapitiya Rd, Gampola',
    route: 'Route 2',
    selfDelivery: false,
    status: 'inactive',
    ytdDeliveriesKg: 1560,
    bank: { bank: 'Sampath Bank', branch: 'Gampola', account: '3301239876' },
    documents: [
      { name: 'Estate ownership deed.pdf', uploadedOn: '2024-08-05' },
    ],
    lastUpdatedBy: 'A. Bandara',
    lastUpdatedOn: '2026-04-12',
    registeredOn: '2022-05-01',
  },
];

interface SeedAdvance {
  id: string;
  estateName: string;
  amount: number;
  reason: string;
  dateIssued: string;
  issuedBy: string;
  status: 'pending_deduction' | 'deducted';
}

// Mirrors the portal's former ESTATE_ADVANCES fixture 1:1.
const ADVANCE_SEEDS: SeedAdvance[] = [
  {
    id: 'EADV-2026-0031',
    estateName: 'Green Valley Estate',
    amount: 50000,
    reason: 'Pre-season plucking labour costs',
    dateIssued: '2026-07-05',
    issuedBy: 'S. Fernando',
    status: 'pending_deduction',
  },
  {
    id: 'EADV-2026-0028',
    estateName: 'Hilltop Estate',
    amount: 30000,
    reason: 'Fertilizer application labour',
    dateIssued: '2026-06-21',
    issuedBy: 'S. Fernando',
    status: 'pending_deduction',
  },
  {
    id: 'EADV-2026-0022',
    estateName: 'Mount Rest Estate',
    amount: 40000,
    reason: 'Transport vehicle repair',
    dateIssued: '2026-05-30',
    issuedBy: 'A. Bandara',
    status: 'deducted',
  },
];

interface SeedSettlement {
  id: string;
  estateName: string;
  period: string;
  superKg: number;
  normalKg: number;
  superRate: number;
  normalRate: number;
  transportCost: number;
  fertilizerDeduction: number;
  advanceDeduction: number;
  status: 'pending' | 'processed' | 'legacy';
  selfDelivery: boolean;
  missingBank?: boolean;
  processedBy?: string;
  processedOn?: string;
}

// Settlement-Addendum: the July 2026 snapshots were typed in, not made from the deliveries (their
// kg and deductions don't match them, and break the advance cap). They stay, read-only, and are
// never processed; July is generated fresh from the deliveries.
const LEGACY_SEED_REASON =
  'Seeded snapshot, not calculated from the deliveries — kept read-only and never processed. July 2026 is generated from the deliveries.';

// Mirrors the portal's former SETTLEMENTS fixture 1:1 (July 2026 run + 2
// already-processed June 2026 rows). Rates from Factory Setup (ADM-01, not
// built yet): Super Rs. 185/kg, Normal Rs. 95/kg effective 01/07/2026.
const SETTLEMENT_SEEDS: SeedSettlement[] = [
  {
    id: 'SET-2026-07-001',
    estateName: 'Green Valley Estate',
    period: 'July 2026',
    superKg: 408,
    normalKg: 175,
    superRate: 185,
    normalRate: 95,
    transportCost: 8400,
    fertilizerDeduction: 22800,
    advanceDeduction: 50000,
    status: 'legacy',
    selfDelivery: false,
  },
  {
    id: 'SET-2026-07-002',
    estateName: 'Hilltop Estate',
    period: 'July 2026',
    superKg: 120,
    normalKg: 277,
    superRate: 185,
    normalRate: 95,
    transportCost: 6100,
    fertilizerDeduction: 11400,
    advanceDeduction: 30000,
    status: 'legacy',
    selfDelivery: false,
  },
  {
    id: 'SET-2026-07-003',
    estateName: 'Mount Rest Estate',
    period: 'July 2026',
    superKg: 188,
    normalKg: 164,
    superRate: 185,
    normalRate: 95,
    transportCost: 0,
    fertilizerDeduction: 15200,
    advanceDeduction: 0,
    status: 'legacy',
    selfDelivery: true,
  },
  {
    id: 'SET-2026-07-004',
    estateName: 'Silver Peak Estate',
    period: 'July 2026',
    superKg: 96,
    normalKg: 0,
    superRate: 185,
    normalRate: 95,
    transportCost: 3800,
    fertilizerDeduction: 3800,
    advanceDeduction: 0,
    status: 'legacy',
    selfDelivery: false,
    missingBank: true,
  },
  {
    id: 'SET-2026-06-001',
    estateName: 'Green Valley Estate',
    period: 'June 2026',
    superKg: 380,
    normalKg: 214,
    superRate: 180,
    normalRate: 92,
    transportCost: 7900,
    fertilizerDeduction: 0,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-07-01',
  },
  {
    id: 'SET-2026-06-003',
    estateName: 'Mount Rest Estate',
    period: 'June 2026',
    superKg: 240,
    normalKg: 198,
    superRate: 180,
    normalRate: 92,
    transportCost: 0,
    fertilizerDeduction: 7600,
    advanceDeduction: 40000,
    status: 'processed',
    selfDelivery: true,
    processedBy: 'A. Bandara',
    processedOn: '2026-07-01',
  },
  // Mar–May 2026 processed history (Reports vertical slice, 2.5) — gives
  // RPT-02's revenue trend chart a real multi-point line instead of the
  // single July point the module would otherwise have. Round, illustrative
  // figures; not meant to reconcile against the July/June rows above.
  {
    id: 'SET-2026-03-001',
    estateName: 'Green Valley Estate',
    period: 'March 2026',
    superKg: 320,
    normalKg: 190,
    superRate: 175,
    normalRate: 88,
    transportCost: 7200,
    fertilizerDeduction: 9800,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-04-01',
  },
  {
    id: 'SET-2026-03-002',
    estateName: 'Hilltop Estate',
    period: 'March 2026',
    superKg: 105,
    normalKg: 240,
    superRate: 175,
    normalRate: 88,
    transportCost: 5600,
    fertilizerDeduction: 6100,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-04-01',
  },
  {
    id: 'SET-2026-04-001',
    estateName: 'Green Valley Estate',
    period: 'April 2026',
    superKg: 350,
    normalKg: 205,
    superRate: 178,
    normalRate: 90,
    transportCost: 7500,
    fertilizerDeduction: 12400,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-05-01',
  },
  {
    id: 'SET-2026-04-002',
    estateName: 'Mount Rest Estate',
    period: 'April 2026',
    superKg: 210,
    normalKg: 175,
    superRate: 178,
    normalRate: 90,
    transportCost: 0,
    fertilizerDeduction: 8300,
    advanceDeduction: 25000,
    status: 'processed',
    selfDelivery: true,
    processedBy: 'A. Bandara',
    processedOn: '2026-05-01',
  },
  {
    id: 'SET-2026-05-001',
    estateName: 'Green Valley Estate',
    period: 'May 2026',
    superKg: 365,
    normalKg: 190,
    superRate: 180,
    normalRate: 92,
    transportCost: 7800,
    fertilizerDeduction: 14200,
    advanceDeduction: 45000,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-06-01',
  },
  {
    id: 'SET-2026-05-002',
    estateName: 'Hilltop Estate',
    period: 'May 2026',
    superKg: 112,
    normalKg: 260,
    superRate: 180,
    normalRate: 92,
    transportCost: 5900,
    fertilizerDeduction: 9700,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2026-06-01',
  },
  // Sparse multi-year history (Estate Owner Lifetime History slice,
  // 2026-07-28) — one settlement per year back to each estate's
  // registration, so EST-10's Tenure Ribbon and the Lifetime Summary's
  // "earned" figure span real years instead of just Mar–Jul 2026. Round,
  // illustrative rates rising year over year (matches ADM-01's own rate
  // history precedent); not meant to reconcile against the detailed rows
  // above.
  // Each row's period is safely after that estate's registeredOn (see
  // ESTATE_SEEDS above) — Mount Rest (Sep 2020), Hilltop (Jun 2021), Riverside
  // (May 2022) and Silver Peak (Feb 2023) only start appearing the year after
  // they register, avoiding a settlement that predates the relationship.
  {
    id: 'SET-2019-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2019',
    superKg: 260,
    normalKg: 140,
    superRate: 140,
    normalRate: 70,
    transportCost: 5200,
    fertilizerDeduction: 6000,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2019-10-01',
  },
  {
    id: 'SET-2020-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2020',
    superKg: 275,
    normalKg: 150,
    superRate: 148,
    normalRate: 74,
    transportCost: 5400,
    fertilizerDeduction: 6400,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2020-10-01',
  },
  {
    id: 'SET-2021-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2021',
    superKg: 290,
    normalKg: 160,
    superRate: 155,
    normalRate: 78,
    transportCost: 5600,
    fertilizerDeduction: 6900,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2021-10-01',
  },
  {
    id: 'SET-2021-09-002',
    estateName: 'Hilltop Estate',
    period: 'September 2021',
    superKg: 95,
    normalKg: 210,
    superRate: 155,
    normalRate: 78,
    transportCost: 5300,
    fertilizerDeduction: 5800,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2021-10-01',
  },
  {
    id: 'SET-2021-09-003',
    estateName: 'Mount Rest Estate',
    period: 'September 2021',
    superKg: 180,
    normalKg: 150,
    superRate: 155,
    normalRate: 78,
    transportCost: 0,
    fertilizerDeduction: 5100,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: true,
    processedBy: 'A. Bandara',
    processedOn: '2021-10-01',
  },
  {
    id: 'SET-2022-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2022',
    superKg: 305,
    normalKg: 165,
    superRate: 162,
    normalRate: 82,
    transportCost: 5800,
    fertilizerDeduction: 7400,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2022-10-01',
  },
  {
    id: 'SET-2022-09-002',
    estateName: 'Riverside Estate',
    period: 'September 2022',
    superKg: 60,
    normalKg: 90,
    superRate: 162,
    normalRate: 82,
    transportCost: 4200,
    fertilizerDeduction: 3600,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2022-10-01',
  },
  {
    id: 'SET-2023-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2023',
    superKg: 320,
    normalKg: 172,
    superRate: 168,
    normalRate: 85,
    transportCost: 6100,
    fertilizerDeduction: 8100,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2023-10-01',
  },
  {
    id: 'SET-2023-09-002',
    estateName: 'Silver Peak Estate',
    period: 'September 2023',
    superKg: 80,
    normalKg: 0,
    superRate: 168,
    normalRate: 85,
    transportCost: 3100,
    fertilizerDeduction: 2900,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2023-10-01',
  },
  {
    id: 'SET-2024-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2024',
    superKg: 335,
    normalKg: 178,
    superRate: 172,
    normalRate: 87,
    transportCost: 6400,
    fertilizerDeduction: 8700,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2024-10-01',
  },
  {
    id: 'SET-2024-09-002',
    estateName: 'Hilltop Estate',
    period: 'September 2024',
    superKg: 100,
    normalKg: 225,
    superRate: 172,
    normalRate: 87,
    transportCost: 5700,
    fertilizerDeduction: 6300,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2024-10-01',
  },
  {
    id: 'SET-2025-09-001',
    estateName: 'Green Valley Estate',
    period: 'September 2025',
    superKg: 350,
    normalKg: 182,
    superRate: 178,
    normalRate: 90,
    transportCost: 6700,
    fertilizerDeduction: 9200,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: false,
    processedBy: 'A. Bandara',
    processedOn: '2025-10-01',
  },
  {
    id: 'SET-2025-09-002',
    estateName: 'Mount Rest Estate',
    period: 'September 2025',
    superKg: 205,
    normalKg: 172,
    superRate: 178,
    normalRate: 90,
    transportCost: 0,
    fertilizerDeduction: 7900,
    advanceDeduction: 0,
    status: 'processed',
    selfDelivery: true,
    processedBy: 'A. Bandara',
    processedOn: '2025-10-01',
  },
];

interface SeedEmployee {
  name: string;
  nic: string;
  dob: string;
  contact: string;
  address: string;
  role: string;
  department: string;
  hireDate: string;
  employmentType: 'Permanent' | 'Contract' | 'Casual';
  status: 'Active' | 'Suspended' | 'Inactive';
  bank: { bank: string; branch: string; account: string };
  dayRate: number;
  dayOtRate: number;
  nightRate: number;
  nightOtRate: number;
  hasLogin: boolean;
  lastUpdatedBy?: string;
  lastUpdatedOn?: string;
}

// Mirrors the portal's former `features/employees/data.ts` EMPLOYEES fixture
// 1:1 (Employees + Payroll vertical slice, 2026-07-26), extended with the new
// rate columns. `hasLogin` is stored as a flag only — this slice never
// provisions a `users` row for an employee (Employee self-service login is
// out of scope for the admin portal; see Claude.md).
const EMPLOYEE_SEEDS: SeedEmployee[] = [
  {
    name: 'K. Perera',
    nic: '199012345678',
    dob: '1990-05-12',
    contact: '0771234567',
    address: 'No. 21, Temple Rd, Nuwara Eliya',
    role: 'Factory Officer',
    department: 'Operations',
    hireDate: '2024-03-12',
    employmentType: 'Permanent',
    status: 'Active',
    bank: {
      bank: 'Bank of Ceylon',
      branch: 'Nuwara Eliya',
      account: '8945201233',
    },
    dayRate: 500,
    dayOtRate: 750,
    nightRate: 600,
    nightOtRate: 900,
    hasLogin: true,
    lastUpdatedBy: 'A. Bandara',
    lastUpdatedOn: '2026-07-10',
  },
  {
    name: 'N. Silva',
    nic: '199523456789',
    dob: '1995-08-03',
    contact: '0719876543',
    address: 'No. 5, Lake View, Nuwara Eliya',
    role: 'Machine Operator',
    department: 'Factory Floor',
    hireDate: '2023-11-01',
    employmentType: 'Permanent',
    status: 'Active',
    bank: { bank: "People's Bank", branch: 'Kandy', account: '1002458800' },
    dayRate: 400,
    dayOtRate: 600,
    nightRate: 480,
    nightOtRate: 720,
    hasLogin: false,
  },
  {
    name: 'S. Fernando',
    nic: '198834567890',
    dob: '1988-01-22',
    contact: '0761112223',
    address: 'No. 88, Hill St, Nuwara Eliya',
    role: 'Factory Officer',
    department: 'Operations',
    hireDate: '2022-06-15',
    employmentType: 'Permanent',
    status: 'Active',
    bank: {
      bank: 'Commercial Bank',
      branch: 'Nuwara Eliya',
      account: '7781234509',
    },
    dayRate: 500,
    dayOtRate: 750,
    nightRate: 600,
    nightOtRate: 900,
    hasLogin: true,
  },
  {
    name: 'T. Rajapaksa',
    nic: '199245678901',
    dob: '1992-11-30',
    contact: '0784445556',
    address: 'No. 12, Station Rd, Hatton',
    role: 'Driver',
    department: 'Logistics',
    hireDate: '2025-01-20',
    employmentType: 'Contract',
    status: 'Active',
    // Missing bank details — excluded from payroll processing until added (mirrors UC-054).
    bank: { bank: '', branch: '', account: '' },
    dayRate: 350,
    dayOtRate: 525,
    nightRate: 420,
    nightOtRate: 630,
    hasLogin: false,
  },
  {
    name: 'M. Gunawardena',
    nic: '199678901234',
    dob: '1996-03-18',
    contact: '0723334445',
    address: 'No. 44, Garden Rd, Kandy',
    role: 'Factory Manager',
    department: 'Management',
    hireDate: '2021-09-05',
    employmentType: 'Permanent',
    status: 'Active',
    bank: { bank: 'Sampath Bank', branch: 'Kandy', account: '1122334455' },
    dayRate: 700,
    dayOtRate: 1050,
    nightRate: 840,
    nightOtRate: 1260,
    hasLogin: true,
  },
  {
    name: 'D. Wijesinghe',
    nic: '199156789012',
    dob: '1991-07-09',
    contact: '0705556667',
    address: 'No. 9, Mill Lane, Nuwara Eliya',
    role: 'Machine Operator',
    department: 'Factory Floor',
    hireDate: '2020-02-14',
    employmentType: 'Permanent',
    // Suspended — generatePayroll skips non-Active employees, so no attendance is seeded for him.
    status: 'Suspended',
    bank: {
      bank: 'Hatton National Bank',
      branch: 'Hatton',
      account: '5566778899',
    },
    dayRate: 400,
    dayOtRate: 600,
    nightRate: 480,
    nightOtRate: 720,
    hasLogin: false,
  },
];

interface SeedSalaryAdvance {
  id: string;
  employeeName: string;
  amount: number;
  reason: string;
  dateRequested: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  deducted: boolean;
  decidedBy?: string;
  decidedOn?: string;
}

// Mirrors the portal's former ADVANCES fixture 1:1, plus `deducted` (new —
// tracks whether an Approved advance has already reduced a processed payroll
// run, kept separate from the approval-workflow `status`).
const SALARY_ADVANCE_SEEDS: SeedSalaryAdvance[] = [
  {
    id: 'EMP-ADV-0231',
    employeeName: 'S. Fernando',
    amount: 15000,
    reason: 'Medical expenses',
    dateRequested: '2026-07-10',
    status: 'Pending',
    deducted: false,
  },
  {
    id: 'EMP-ADV-0230',
    employeeName: 'K. Perera',
    amount: 20000,
    reason: 'School fees',
    dateRequested: '2026-07-08',
    status: 'Approved',
    deducted: false,
    decidedBy: 'A. Bandara',
    decidedOn: '2026-07-09',
  },
  {
    id: 'EMP-ADV-0229',
    employeeName: 'N. Silva',
    amount: 8000,
    reason: 'Family event',
    dateRequested: '2026-07-05',
    status: 'Rejected',
    deducted: false,
    decidedBy: 'A. Bandara',
    decidedOn: '2026-07-06',
  },
];

interface SeedAttendance {
  employeeName: string;
  date: string;
  status: 'Present' | 'Absent' | 'Leave' | 'Half-day';
  dayHours: number;
  dayOtHours: number;
  nightHours: number;
  nightOtHours: number;
}

function presentDays(employeeName: string, dates: string[]): SeedAttendance[] {
  return dates.map((date) => ({
    employeeName,
    date,
    status: 'Present' as const,
    dayHours: 8,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  }));
}

const PAYROLL_PERIOD = 'July 2026';

interface SeedHistoricalPayroll {
  id: string;
  employeeName: string; // resolved to employeeIds[name] at insert time
  period: string;
  gross: number;
  processedOn: string;
}

// Mar–Jun 2026 payroll history (Reports vertical slice, 2.5) — real
// `generatePayroll` only ever runs for `PAYROLL_PERIOD` (July), so these are
// inserted directly (same "static row, not computed" precedent as the
// historical `SETTLEMENT_SEEDS` rows above) purely to give RPT-03's expense
// trend a real multi-point line. One representative row per month rather
// than one per employee — illustrative magnitude, not a full payroll run.
const HISTORICAL_PAYROLL_SEEDS: SeedHistoricalPayroll[] = [
  {
    id: 'PR-HIST-2026-03',
    employeeName: 'N. Silva',
    period: 'March 2026',
    gross: 68000,
    processedOn: '2026-04-01',
  },
  {
    id: 'PR-HIST-2026-04',
    employeeName: 'N. Silva',
    period: 'April 2026',
    gross: 71500,
    processedOn: '2026-05-01',
  },
  {
    id: 'PR-HIST-2026-05',
    employeeName: 'N. Silva',
    period: 'May 2026',
    gross: 74000,
    processedOn: '2026-06-01',
  },
  {
    id: 'PR-HIST-2026-06',
    employeeName: 'N. Silva',
    period: 'June 2026',
    gross: 76500,
    processedOn: '2026-07-01',
  },
];

// Enough July 2026 rows per Active employee to make payroll generation
// non-trivial: a run of Present days, one day exercising the OT bucket, one
// exercising night/night-OT, and one each Absent/Leave/Half-day for variety.
const ATTENDANCE_SEEDS: SeedAttendance[] = [
  ...presentDays('K. Perera', [
    '2026-07-01',
    '2026-07-02',
    '2026-07-03',
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
    '2026-07-09',
  ]),
  {
    employeeName: 'K. Perera',
    date: '2026-07-10',
    status: 'Present',
    dayHours: 8,
    dayOtHours: 3,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'K. Perera',
    date: '2026-07-13',
    status: 'Present',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 8,
    nightOtHours: 2,
  },
  {
    employeeName: 'K. Perera',
    date: '2026-07-14',
    status: 'Absent',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'K. Perera',
    date: '2026-07-15',
    status: 'Leave',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'K. Perera',
    date: '2026-07-16',
    status: 'Half-day',
    dayHours: 4,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },

  ...presentDays('N. Silva', [
    '2026-07-01',
    '2026-07-02',
    '2026-07-03',
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
    '2026-07-09',
    '2026-07-10',
  ]),
  {
    employeeName: 'N. Silva',
    date: '2026-07-13',
    status: 'Present',
    dayHours: 8,
    dayOtHours: 2,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'N. Silva',
    date: '2026-07-14',
    status: 'Absent',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'N. Silva',
    date: '2026-07-15',
    status: 'Half-day',
    dayHours: 4,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },

  ...presentDays('S. Fernando', [
    '2026-07-01',
    '2026-07-02',
    '2026-07-03',
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
    '2026-07-09',
  ]),
  {
    employeeName: 'S. Fernando',
    date: '2026-07-10',
    status: 'Present',
    dayHours: 8,
    dayOtHours: 1,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'S. Fernando',
    date: '2026-07-13',
    status: 'Present',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 8,
    nightOtHours: 0,
  },
  {
    employeeName: 'S. Fernando',
    date: '2026-07-14',
    status: 'Leave',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },

  ...presentDays('T. Rajapaksa', [
    '2026-07-01',
    '2026-07-02',
    '2026-07-03',
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
  ]),
  {
    employeeName: 'T. Rajapaksa',
    date: '2026-07-09',
    status: 'Present',
    dayHours: 8,
    dayOtHours: 2,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'T. Rajapaksa',
    date: '2026-07-10',
    status: 'Absent',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'T. Rajapaksa',
    date: '2026-07-13',
    status: 'Half-day',
    dayHours: 4,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },

  ...presentDays('M. Gunawardena', [
    '2026-07-01',
    '2026-07-02',
    '2026-07-03',
    '2026-07-06',
    '2026-07-07',
    '2026-07-08',
    '2026-07-09',
    '2026-07-10',
  ]),
  {
    employeeName: 'M. Gunawardena',
    date: '2026-07-13',
    status: 'Present',
    dayHours: 8,
    dayOtHours: 2,
    nightHours: 0,
    nightOtHours: 0,
  },
  {
    employeeName: 'M. Gunawardena',
    date: '2026-07-14',
    status: 'Leave',
    dayHours: 0,
    dayOtHours: 0,
    nightHours: 0,
    nightOtHours: 0,
  },
];

const AGENT_SEEDS = [
  { phone: '0777000011', name: 'R. Senanayake', nic: '198712345701' },
  { phone: '0777000012', name: 'W. Gunaratne', nic: '198912345702' },
  { phone: '0777000013', name: 'K. Weerasinghe', nic: '199012345703' },
  { phone: '0777000014', name: 'N. Perera', nic: '199112345704' },
  { phone: '0777000015', name: 'D. Silva', nic: '199212345705' },
] as const;

/* ── Agent Dispatch (COL-05) reference data ─────────────────────────────────
   Each route's permanent agent (N. Perera and D. Silva are deliberately floaters
   with no route — obvious zero-load cover candidates; R. Senanayake holds two
   routes that run on different days), neighbouring routes, and map coordinates
   for the estates. Only inserted where nothing is assigned yet, so re-seeding
   never overrides an officer's reassignment. */
const PERMANENT_AGENT_SEEDS: Record<string, string> = {
  'Route 2': 'K. Weerasinghe',
  'Route 3': 'R. Senanayake',
  'Route 4': 'R. Senanayake',
  'Route 5': 'W. Gunaratne',
};
/* Route schedule (Route-Schedule-Addendum): fixed weekdays (0 = Sunday), the same whatever
   day the seed runs, because seed:demo's stories are dated (covers on Mon 7 Sep, Wed 14 Oct,
   Thu 15 Oct; issue #149). So a plain seed does NOT promise a route today: Sunday has none.
   seed:demo:today adds one-day overrides for the routes its scenario needs.
   Route 3 and Route 4 share an agent, so they never share a day.
   Only written for a route that has no pattern yet. */
const ROUTE_SCHEDULE_SEEDS: Record<string, number[]> = {
  'Route 2': [1, 4], // Mon, Thu
  'Route 3': [1, 4], // Mon, Thu
  'Route 4': [2, 5], // Tue, Fri
  'Route 5': [1, 3, 6], // Mon, Wed, Sat
};
const NEIGHBOUR_ROUTE_SEEDS: [string, string][] = [
  ['Route 2', 'Route 3'],
  ['Route 2', 'Route 4'],
  ['Route 3', 'Route 4'],
  ['Route 3', 'Route 5'],
];
const ESTATE_COORD_SEEDS: Record<string, [number, number]> = {
  'Green Valley Estate': [6.981, 80.765],
  'Silver Peak Estate': [6.965, 80.75],
  'Hilltop Estate': [7.035, 80.83],
  'Mount Rest Estate': [6.91, 80.82],
  'Riverside Estate': [6.93, 80.85],
};

interface SeedPhoto {
  label:
    | 'Agent collection photo'
    | 'Manager verification photo'
    | 'Handover photo';
  timestamp: string;
  takenBy: string;
}

interface SeedTimelineEntry {
  status: string;
  timestamp: string;
  by?: string;
}

interface SeedCollectionRecord {
  id: string;
  estateName: string;
  routeName: string;
  weightKg: number;
  /** Seed shorthand: 'pending' = Ungraded (no grade lines). Real grading is factory-side grade lines. */
  grade: 'super' | 'normal' | 'pending';
  /** Optional multi-grade split (kg per grade); overrides `grade`. Must sum to weightKg. */
  gradeSplit?: { super: number; normal: number };
  status:
    | 'submitted'
    | 'approved'
    | 'agent_assigned'
    | 'collected'
    | 'confirmed'
    | 'pending_agent_confirmation';
  date: string;
  agentName: string; // 'Self-delivered' maps to a null agent_id
  photos: SeedPhoto[];
  timeline: SeedTimelineEntry[];
  provisional?: { reportedBy: string; reason: string };
  mismatch?: { complaintId: string; note: string };
}

/* Mirrors the portal's former `features/collections/data.ts` fixture 1:1, so the
   wired-up UI looks the same as it did on mock data. */
const COLLECTION_RECORD_SEEDS: SeedCollectionRecord[] = [
  {
    id: 'GV-2026-0714',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 210,
    grade: 'super',
    // one multi-grade delivery in the seed, so the Super + Normal chips have something to show
    gradeSplit: { super: 170, normal: 40 },
    status: 'confirmed',
    date: '2026-07-14',
    agentName: 'R. Senanayake',
    photos: [
      {
        label: 'Agent collection photo',
        timestamp: '2026-07-14T08:42:00',
        takenBy: 'R. Senanayake',
      },
      {
        label: 'Manager verification photo',
        timestamp: '2026-07-14T11:05:00',
        takenBy: 'R. Jayasuriya',
      },
      {
        label: 'Handover photo',
        timestamp: '2026-07-14T11:20:00',
        takenBy: 'R. Senanayake',
      },
    ],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-13T18:04:00',
        by: 'K. Perera',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-13T19:12:00',
        by: 'S. Fernando',
      },
      {
        status: 'Agent Assigned',
        timestamp: '2026-07-13T19:12:00',
        by: 'System',
      },
      {
        status: 'Collected',
        timestamp: '2026-07-14T08:42:00',
        by: 'R. Senanayake',
      },
      {
        status: 'Confirmed',
        timestamp: '2026-07-14T11:20:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'HT-2026-0716',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 145,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-07-16',
    agentName: 'W. Gunaratne',
    photos: [
      {
        label: 'Agent collection photo',
        timestamp: '2026-07-16T07:55:00',
        takenBy: 'W. Gunaratne',
      },
      {
        label: 'Manager verification photo',
        timestamp: '2026-07-16T10:30:00',
        takenBy: 'R. Jayasuriya',
      },
      {
        label: 'Handover photo',
        timestamp: '2026-07-16T10:41:00',
        takenBy: 'W. Gunaratne',
      },
    ],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-15T17:20:00',
        by: 'M. Dissanayake',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-15T18:02:00',
        by: 'S. Fernando',
      },
      {
        status: 'Agent Assigned',
        timestamp: '2026-07-15T18:02:00',
        by: 'System',
      },
      {
        status: 'Collected',
        timestamp: '2026-07-16T07:55:00',
        by: 'W. Gunaratne',
      },
      {
        status: 'Confirmed',
        timestamp: '2026-07-16T10:41:00',
        by: 'R. Jayasuriya',
      },
    ],
    mismatch: {
      complaintId: 'CMP-2026-0009',
      note: 'Owner reported 152 kg at pickup; agent recorded 145 kg. Complaint open.',
    },
  },
  {
    id: 'MR-2026-0717',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 188,
    grade: 'super',
    status: 'collected',
    date: '2026-07-17',
    agentName: 'R. Senanayake',
    photos: [
      {
        label: 'Agent collection photo',
        timestamp: '2026-07-17T09:10:00',
        takenBy: 'R. Senanayake',
      },
    ],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-16T18:44:00',
        by: 'P. Wickramasinghe',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-16T19:30:00',
        by: 'S. Fernando',
      },
      {
        status: 'Agent Assigned',
        timestamp: '2026-07-16T19:30:00',
        by: 'System',
      },
      {
        status: 'Collected',
        timestamp: '2026-07-17T09:10:00',
        by: 'R. Senanayake',
      },
    ],
  },
  {
    id: 'SP-2026-0717',
    estateName: 'Silver Peak Estate',
    routeName: 'Route 3',
    weightKg: 96,
    grade: 'pending',
    status: 'agent_assigned',
    date: '2026-07-17',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-17T06:15:00',
        by: 'D. Herath',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-17T07:00:00',
        by: 'S. Fernando',
      },
      {
        status: 'Agent Assigned',
        timestamp: '2026-07-17T07:00:00',
        by: 'System',
      },
    ],
  },
  {
    id: 'GV-2026-0718',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 175,
    grade: 'pending',
    status: 'pending_agent_confirmation',
    date: '2026-07-18',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Pending Agent Confirmation',
        timestamp: '2026-07-18T08:05:00',
        by: 'S. Fernando',
      },
    ],
    provisional: {
      reportedBy: 'S. Fernando',
      reason:
        'Phone-arranged pickup — owner called the factory directly; not yet in the mobile app.',
    },
  },
  {
    id: 'HT-2026-0718',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 132,
    grade: 'pending',
    status: 'submitted',
    date: '2026-07-18',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-18T06:40:00',
        by: 'M. Dissanayake',
      },
    ],
  },
  {
    id: 'GV-2026-0710',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 198,
    grade: 'super',
    status: 'confirmed',
    date: '2026-07-10',
    agentName: 'R. Senanayake',
    photos: [
      {
        label: 'Agent collection photo',
        timestamp: '2026-07-10T08:30:00',
        takenBy: 'R. Senanayake',
      },
      {
        label: 'Manager verification photo',
        timestamp: '2026-07-10T10:58:00',
        takenBy: 'R. Jayasuriya',
      },
      {
        label: 'Handover photo',
        timestamp: '2026-07-10T11:07:00',
        takenBy: 'R. Senanayake',
      },
    ],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-09T17:50:00',
        by: 'K. Perera',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-09T18:31:00',
        by: 'S. Fernando',
      },
      {
        status: 'Agent Assigned',
        timestamp: '2026-07-09T18:31:00',
        by: 'System',
      },
      {
        status: 'Collected',
        timestamp: '2026-07-10T08:30:00',
        by: 'R. Senanayake',
      },
      {
        status: 'Confirmed',
        timestamp: '2026-07-10T11:07:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'MR-2026-0708',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 164,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-07-08',
    agentName: 'Self-delivered',
    photos: [
      {
        label: 'Manager verification photo',
        timestamp: '2026-07-08T09:22:00',
        takenBy: 'R. Jayasuriya',
      },
      {
        label: 'Handover photo',
        timestamp: '2026-07-08T09:31:00',
        takenBy: 'P. Wickramasinghe',
      },
    ],
    timeline: [
      {
        status: 'Submitted',
        timestamp: '2026-07-08T07:00:00',
        by: 'P. Wickramasinghe',
      },
      {
        status: 'Approved',
        timestamp: '2026-07-08T07:45:00',
        by: 'S. Fernando',
      },
      {
        status: 'Collected',
        timestamp: '2026-07-08T09:00:00',
        by: 'P. Wickramasinghe',
      },
      {
        status: 'Confirmed',
        timestamp: '2026-07-08T09:31:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  // Mar–Jun 2026 confirmed history (Reports vertical slice, 2.5) — every
  // other seeded collection record is July-dated, so RPT-01's trend chart
  // would otherwise be a single point. Minimal photos/timeline (DB defaults
  // to '[]') since these exist only to feed the aggregate, not to be opened
  // individually from COL-03.
  {
    id: 'GV-2026-0312',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 185,
    grade: 'super',
    status: 'confirmed',
    date: '2026-03-12',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-03-12T11:00:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'HT-2026-0318',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 132,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-03-18',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-03-18T10:40:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'GV-2026-0409',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 198,
    grade: 'super',
    status: 'confirmed',
    date: '2026-04-09',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-04-09T11:15:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'MR-2026-0421',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 210,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-04-21',
    agentName: 'Self-delivered',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-04-21T10:00:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'GV-2026-0511',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 205,
    grade: 'super',
    status: 'confirmed',
    date: '2026-05-11',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-05-11T11:05:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'HT-2026-0523',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 148,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-05-23',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-05-23T10:50:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'GV-2026-0608',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 220,
    grade: 'super',
    status: 'confirmed',
    date: '2026-06-08',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-06-08T11:20:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  {
    id: 'MR-2026-0619',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 175,
    grade: 'normal',
    status: 'confirmed',
    date: '2026-06-19',
    agentName: 'Self-delivered',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2026-06-19T10:10:00',
        by: 'R. Jayasuriya',
      },
    ],
  },
  // Sparse multi-year confirmed deliveries (Estate Owner Lifetime History
  // slice, 2026-07-28) — one per settlement-year added above, so EST-10's
  // Delivery entries and the Lifetime Summary's deliveredKg/grade-split span
  // real years rather than just Mar–Jul 2026. Same minimal shape as the
  // Mar–Jun block above.
  {
    id: 'GV-2019-0905',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 260,
    grade: 'super',
    status: 'confirmed',
    date: '2019-09-05',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2019-09-05T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2020-0906',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 275,
    grade: 'super',
    status: 'confirmed',
    date: '2020-09-06',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2020-09-06T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2021-0907',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 290,
    grade: 'super',
    status: 'confirmed',
    date: '2021-09-07',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2021-09-07T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'HT-2021-0908',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 210,
    grade: 'normal',
    status: 'confirmed',
    date: '2021-09-08',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2021-09-08T10:40:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'MR-2021-0909',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 180,
    grade: 'normal',
    status: 'confirmed',
    date: '2021-09-09',
    agentName: 'Self-delivered',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2021-09-09T10:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2022-0910',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 305,
    grade: 'super',
    status: 'confirmed',
    date: '2022-09-10',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2022-09-10T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'RV-2022-0911',
    estateName: 'Riverside Estate',
    routeName: 'Route 2',
    weightKg: 90,
    grade: 'normal',
    status: 'confirmed',
    date: '2022-09-11',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2022-09-11T10:15:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2023-0912',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 320,
    grade: 'super',
    status: 'confirmed',
    date: '2023-09-12',
    agentName: 'R. Senanayake',
    // A mismatch example in the older history too, so the disputes rollup
    // (§11 item 33) isn't only exercised by whatever's in the July fixture.
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2023-09-12T11:00:00',
        by: 'A. Bandara',
      },
    ],
    mismatch: {
      complaintId: 'C-2023-001',
      note: 'Owner reported 330 kg at pickup; agent recorded 320 kg.',
    },
  },
  {
    id: 'SP-2023-0913',
    estateName: 'Silver Peak Estate',
    routeName: 'Route 3',
    weightKg: 80,
    grade: 'super',
    status: 'confirmed',
    date: '2023-09-13',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2023-09-13T11:20:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2024-0914',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 335,
    grade: 'super',
    status: 'confirmed',
    date: '2024-09-14',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2024-09-14T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'HT-2024-0915',
    estateName: 'Hilltop Estate',
    routeName: 'Route 5',
    weightKg: 225,
    grade: 'normal',
    status: 'confirmed',
    date: '2024-09-15',
    agentName: 'W. Gunaratne',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2024-09-15T10:40:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'GV-2025-0916',
    estateName: 'Green Valley Estate',
    routeName: 'Route 3',
    weightKg: 350,
    grade: 'super',
    status: 'confirmed',
    date: '2025-09-16',
    agentName: 'R. Senanayake',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2025-09-16T11:00:00',
        by: 'A. Bandara',
      },
    ],
  },
  {
    id: 'MR-2025-0917',
    estateName: 'Mount Rest Estate',
    routeName: 'Route 2',
    weightKg: 205,
    grade: 'normal',
    status: 'confirmed',
    date: '2025-09-17',
    agentName: 'Self-delivered',
    photos: [],
    timeline: [
      {
        status: 'Confirmed',
        timestamp: '2025-09-17T10:00:00',
        by: 'A. Bandara',
      },
    ],
  },
];

// ── Fertilizer (FERT-01..08) ──
// Mirrors the portal's former `features/fertilizer/data.ts` fixture 1:1 —
// figures drawn from the addendum's §5.2 example, notably TSP available =
// −200 kg (500 on hand − 700 committed). Per-item on-hand: Urea 1,200 ·
// TSP 500 (FB-2260 excluded, expired) · MOP 300 · Dolomite 800 · Rice 1,500.

interface SeedBatch {
  item: string;
  category: 'Fertilizer' | 'Beneficiary';
  quantityKg: number;
  unit: 'kg' | 'bags';
  receivedDate: string;
  expiryDate: string;
  location: string;
  supplier: string;
  lotNumber: string;
  qualityNotes?: string;
  discarded?: boolean;
}

/** 'YYYY-MM-DD', `days` from the day the seed runs — keeps a few lots live whenever it's run. */
const seedDaysFromNow = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const BATCH_SEEDS: SeedBatch[] = [
  {
    item: 'Urea Fertilizer',
    category: 'Fertilizer',
    quantityKg: 700,
    unit: 'kg',
    receivedDate: '2026-06-01',
    expiryDate: '2026-12-01',
    location: 'Warehouse A',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-U-4471',
    qualityNotes: 'Sealed 50 kg bags, dry storage.',
  },
  {
    item: 'Urea Fertilizer',
    category: 'Fertilizer',
    quantityKg: 500,
    unit: 'kg',
    receivedDate: '2026-06-20',
    expiryDate: '2026-11-15',
    location: 'Warehouse A',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-U-4490',
  },
  {
    item: 'TSP',
    category: 'Fertilizer',
    quantityKg: 500,
    unit: 'kg',
    receivedDate: '2026-05-30',
    expiryDate: '2026-10-10',
    location: 'Warehouse A',
    supplier: 'Hayleys Agriculture',
    lotNumber: 'LOT-T-2201',
  },
  {
    // Past expiry — excluded from on-hand (the FEFO/expiry-alerts showcase row).
    item: 'TSP',
    category: 'Fertilizer',
    quantityKg: 120,
    unit: 'kg',
    receivedDate: '2026-01-10',
    expiryDate: '2026-07-04',
    location: 'Warehouse B',
    supplier: 'Hayleys Agriculture',
    lotNumber: 'LOT-T-1180',
    qualityNotes: 'Past expiry — pending disposal.',
  },
  {
    item: 'Muriate of Potash',
    category: 'Fertilizer',
    quantityKg: 300,
    unit: 'kg',
    receivedDate: '2026-05-10',
    expiryDate: '2026-08-10',
    location: 'Warehouse B',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-M-3350',
  },
  {
    item: 'Dolomite',
    category: 'Fertilizer',
    quantityKg: 500,
    unit: 'kg',
    receivedDate: '2026-06-02',
    expiryDate: '2026-08-16',
    location: 'Warehouse B',
    supplier: 'Lanka Minerals',
    lotNumber: 'LOT-D-0921',
    qualityNotes:
      'Bags show minor moisture on outer layer — inspect before dispatch.',
  },
  {
    item: 'Dolomite',
    category: 'Fertilizer',
    quantityKg: 300,
    unit: 'kg',
    receivedDate: '2026-06-25',
    expiryDate: '2026-11-01',
    location: 'Warehouse B',
    supplier: 'Lanka Minerals',
    lotNumber: 'LOT-D-0955',
  },
  {
    // Beneficiary item, not fertilizer proper — same batch/movement model (addendum §11.25).
    item: 'Rice',
    category: 'Beneficiary',
    quantityKg: 1500,
    unit: 'kg',
    receivedDate: '2026-07-01',
    expiryDate: '2027-03-01',
    location: 'Warehouse C',
    supplier: 'Govt Beneficiary Supply',
    lotNumber: 'LOT-R-7781',
  },
  // Historical placeholder lot (Estate Owner Lifetime History slice,
  // 2026-07-28) — exists only so the priced multi-year dispatches below have
  // a batch row to reference; this seed script doesn't decrement a batch's
  // on-hand kg from its movement ledger (same snapshot-vs-ledger split every
  // other batch here already has), so its quantity is nominal.
  {
    item: 'Urea Fertilizer',
    category: 'Fertilizer',
    quantityKg: 0,
    unit: 'kg',
    receivedDate: '2019-01-01',
    expiryDate: '2099-01-01',
    location: 'Warehouse A',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-HIST-0001',
    qualityNotes: 'Historical placeholder for pre-2026 dispatch records.',
  },
  // Fertilizer-Delivery-Addendum: fresh lots with expiries relative to the seed day, so the
  // request → approval → delivery flow always has live stock to commit (the fixed-date lots
  // above age out over time — that is still the FEFO / expiry showcase).
  {
    item: 'Urea Fertilizer',
    category: 'Fertilizer',
    quantityKg: 800,
    unit: 'kg',
    receivedDate: '2026-10-01',
    expiryDate: seedDaysFromNow(270),
    location: 'Warehouse A',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-U-4520',
  },
  {
    item: 'TSP',
    category: 'Fertilizer',
    quantityKg: 600,
    unit: 'kg',
    receivedDate: '2026-10-01',
    expiryDate: seedDaysFromNow(240),
    location: 'Warehouse A',
    supplier: 'Hayleys Agriculture',
    lotNumber: 'LOT-T-2290',
  },
  {
    item: 'Muriate of Potash',
    category: 'Fertilizer',
    quantityKg: 500,
    unit: 'kg',
    receivedDate: '2026-10-01',
    expiryDate: seedDaysFromNow(300),
    location: 'Warehouse B',
    supplier: 'CIC Agri Businesses',
    lotNumber: 'LOT-M-3390',
  },
  {
    item: 'Dolomite',
    category: 'Fertilizer',
    quantityKg: 400,
    unit: 'kg',
    receivedDate: '2026-10-01',
    expiryDate: seedDaysFromNow(200),
    location: 'Warehouse B',
    supplier: 'Lanka Minerals',
    lotNumber: 'LOT-D-0990',
  },
];

interface SeedFertilizerRequest {
  estateName: string;
  item: string;
  quantityKg: number;
  origin: 'mobile' | 'web';
  /** Fertilizer-Delivery-Addendum statuses (seeded only on insert — never reset afterwards). */
  status: 'Requested' | 'Approved' | 'Delivered' | 'Rejected';
  reason?: string;
  approvedQtyKg?: number;
  dispatchedQtyKg?: number;
  decidedBy?: string;
  paymentMethod?: 'deduct' | 'cash' | 'bank';
}

/** Same FEFO rule as `FertilizerStockLedger.allocate` and the migration's legacy backfill. */
const SEED_FEFO_BACKFILL_SQL = `
DO $$
DECLARE r RECORD; b RECORD; need NUMERIC; take NUMERIC; price RECORD;
BEGIN
  FOR r IN
    SELECT fr.* FROM fertilizer_requests fr
     WHERE fr.status = 'Approved'
       AND NOT EXISTS (SELECT 1 FROM fertilizer_allocations a WHERE a.request_id = fr.id)
     ORDER BY fr.created_at, fr.id
  LOOP
    need := COALESCE(r.approved_qty_kg, r.quantity_kg) - r.delivered_qty_kg;
    FOR b IN
      SELECT fb.id,
             fb.quantity_kg - COALESCE((SELECT SUM(a.qty_kg) FROM fertilizer_allocations a
                                         WHERE a.batch_id = fb.id AND a.state = 'active'), 0) AS free
        FROM fertilizer_batches fb
       WHERE fb.item = r.item AND NOT fb.discarded AND fb.expiry_date >= CURRENT_DATE
       ORDER BY fb.expiry_date, fb.id
    LOOP
      EXIT WHEN need <= 0;
      take := LEAST(need, b.free);
      IF take > 0 THEN
        INSERT INTO fertilizer_allocations (request_id, batch_id, qty_kg) VALUES (r.id, b.id, take);
        need := need - take;
      END IF;
    END LOOP;
    -- the request's factory's own price (F8a); seeded rows get their factory at the end
    SELECT id, rate_per_kg INTO price FROM fertilizer_item_prices
     WHERE item = r.item AND effective_date <= CURRENT_DATE
       AND factory_id = COALESCE(r.factory_id, (SELECT min(id) FROM factories))
     ORDER BY effective_date DESC, id DESC LIMIT 1;
    UPDATE fertilizer_requests SET rate_per_kg = price.rate_per_kg, price_id = price.id
     WHERE id = r.id AND rate_per_kg IS NULL;
    IF need > 0 THEN
      UPDATE fertilizer_requests SET status = 'Needs review', updated_at = NOW() WHERE id = r.id;
      INSERT INTO fertilizer_request_events (request_id, actor, actor_role, action, from_status, to_status, note)
      VALUES (r.id, 'seed', 'System', 'Moved to review', 'Approved', 'Needs review',
              'Not enough live stock to commit (' || need || ' kg short)');
    END IF;
  END LOOP;
END $$;`;

/* Fertilizer prices (Rs./kg) — none existed before the delivery flow. Effective 2026-01-01. */
const FERTILIZER_PRICE_SEEDS: { item: string; ratePerKg: number }[] = [
  { item: 'Urea Fertilizer', ratePerKg: 90 },
  { item: 'TSP', ratePerKg: 85 },
  { item: 'Muriate of Potash', ratePerKg: 95 },
  { item: 'Dolomite', ratePerKg: 40 },
  { item: 'Rice', ratePerKg: 210 },
];

// `quantityKg` is unique per (estate, item) below, so that triple doubles as
// this fixture's natural key for idempotent re-seeding (fertilizer_requests
// has no business-key column).
const FERTILIZER_REQUEST_SEEDS: SeedFertilizerRequest[] = [
  {
    estateName: 'Green Valley Estate',
    item: 'Urea Fertilizer',
    quantityKg: 400,
    origin: 'mobile',
    status: 'Approved',
    approvedQtyKg: 400,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Hilltop Estate',
    item: 'TSP',
    quantityKg: 400,
    origin: 'mobile',
    status: 'Approved',
    approvedQtyKg: 400,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Mount Rest Estate',
    item: 'TSP',
    quantityKg: 300,
    origin: 'mobile',
    status: 'Approved',
    approvedQtyKg: 300,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Silver Peak Estate',
    item: 'Muriate of Potash',
    quantityKg: 100,
    origin: 'web',
    status: 'Approved',
    approvedQtyKg: 100,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Green Valley Estate',
    item: 'Rice',
    quantityKg: 250,
    origin: 'mobile',
    status: 'Approved',
    approvedQtyKg: 250,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Green Valley Estate',
    item: 'Urea Fertilizer',
    quantityKg: 300,
    origin: 'mobile',
    status: 'Requested',
    reason: 'Top dressing for the new flush.',
    paymentMethod: 'cash',
  },
  {
    estateName: 'Hilltop Estate',
    item: 'TSP',
    quantityKg: 200,
    origin: 'mobile',
    status: 'Requested',
    reason: 'Base fertiliser, lower field.',
  },
  {
    estateName: 'Mount Rest Estate',
    item: 'Muriate of Potash',
    quantityKg: 400,
    origin: 'web',
    status: 'Requested',
    reason: 'Phoned in — potassium deficiency flagged by manager.',
    paymentMethod: 'bank',
  },
  {
    estateName: 'Silver Peak Estate',
    item: 'Rice',
    quantityKg: 100,
    origin: 'mobile',
    status: 'Requested',
    reason: 'Monthly beneficiary ration.',
  },
  {
    estateName: 'Mount Rest Estate',
    item: 'Urea Fertilizer',
    quantityKg: 120,
    origin: 'mobile',
    status: 'Delivered',
    approvedQtyKg: 120,
    dispatchedQtyKg: 120,
    decidedBy: 'A. Bandara',
  },
  {
    estateName: 'Silver Peak Estate',
    item: 'TSP',
    quantityKg: 300,
    origin: 'web',
    status: 'Rejected',
    reason: 'Duplicate of an earlier request.',
    decidedBy: 'A. Bandara',
  },
];

interface SeedMovement {
  lotNumber: string;
  type: 'Incoming' | 'Outgoing';
  quantityKg: number;
  date: string;
  destination?: string;
  linkedRequest?: { estateName: string; item: string; quantityKg: number };
  supplier?: string;
  notes?: string;
  recordedBy: string;
  /**
   * Estate Owner Lifetime History slice — the structured billing link
   * (`stock_movements.estate_id`) plus the rate that, together, produce a
   * `fertilizer_charges` row. Omit either to leave the dispatch unbilled,
   * same as the live `recordOutgoing` write path.
   */
  estateName?: string;
  ratePerKg?: number;
  /** When set, this charge is already recovered (a processed settlement's id). Omit = outstanding. */
  recoveredBySettlement?: string;
}

const MOVEMENT_SEEDS: SeedMovement[] = [
  {
    lotNumber: 'LOT-U-4471',
    type: 'Incoming',
    quantityKg: 700,
    date: '2026-06-01',
    supplier: 'CIC Agri Businesses',
    recordedBy: 'S. Fernando',
  },
  {
    lotNumber: 'LOT-U-4471',
    type: 'Outgoing',
    quantityKg: 120,
    date: '2026-06-29',
    destination: 'Mount Rest Estate',
    linkedRequest: {
      estateName: 'Mount Rest Estate',
      item: 'Urea Fertilizer',
      quantityKg: 120,
    },
    // Priced + estate-linked (unlike every other seed here) so the estate
    // lifetime timeline's request-linked recordHref path — View → the
    // request detail page, not just the batch — is exercised against real
    // seeded data, not only unit tests. Left outstanding (no
    // recoveredBySettlement): freshly dispatched, not yet deducted.
    estateName: 'Mount Rest Estate',
    ratePerKg: 90,
    recordedBy: 'S. Fernando',
  },
  {
    lotNumber: 'LOT-T-2201',
    type: 'Incoming',
    quantityKg: 500,
    date: '2026-05-30',
    supplier: 'Hayleys Agriculture',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-D-0921',
    type: 'Incoming',
    quantityKg: 500,
    date: '2026-06-02',
    supplier: 'Lanka Minerals',
    recordedBy: 'S. Fernando',
  },
  {
    lotNumber: 'LOT-M-3350',
    type: 'Incoming',
    quantityKg: 300,
    date: '2026-05-10',
    supplier: 'CIC Agri Businesses',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-R-7781',
    type: 'Incoming',
    quantityKg: 1500,
    date: '2026-07-01',
    supplier: 'Govt Beneficiary Supply',
    recordedBy: 'S. Fernando',
  },
  // Sparse multi-year priced dispatches (Estate Owner Lifetime History slice,
  // 2026-07-28), against the LOT-HIST-0001 placeholder batch — these are
  // what give EST-10's Fertilizer entries and the Lifetime Summary's
  // Outstanding panel real, multi-year figures. Most recover at that year's
  // September settlement (see SETTLEMENT_SEEDS above); the most recent one
  // is left outstanding on purpose, so a real owner shows a non-zero
  // Outstanding panel rather than every seeded estate reading "Fully
  // settled".
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 60,
    date: '2020-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 68,
    recoveredBySettlement: 'SET-2020-09-001',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 70,
    date: '2021-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 72,
    recoveredBySettlement: 'SET-2021-09-001',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 55,
    date: '2021-09-02',
    destination: 'Hilltop Estate',
    estateName: 'Hilltop Estate',
    ratePerKg: 72,
    recoveredBySettlement: 'SET-2021-09-002',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 65,
    date: '2022-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 78,
    recoveredBySettlement: 'SET-2022-09-001',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 75,
    date: '2023-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 82,
    recoveredBySettlement: 'SET-2023-09-001',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 80,
    date: '2024-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 85,
    recoveredBySettlement: 'SET-2024-09-001',
    recordedBy: 'A. Bandara',
  },
  {
    lotNumber: 'LOT-HIST-0001',
    type: 'Outgoing',
    quantityKg: 90,
    date: '2025-09-01',
    destination: 'Green Valley Estate',
    estateName: 'Green Valley Estate',
    ratePerKg: 90,
    recordedBy: 'A. Bandara', // left outstanding on purpose — see comment above
  },
];

interface SeedExpenseEntry {
  id: string;
  /** an `expense_categories` name (Finance-Reports-Addendum §6) */
  category: string;
  description: string;
  amount: number;
  date: string;
  enteredBy: string;
}

// ── Reports (RPT-01..04) ──
// Manual daily-expense entries — mirrors the portal's former
// `features/reports/data.ts` EXPENSE_ROWS fixture's manual rows 1:1. Leaf
// purchases, wages and fertilizer stock are DERIVED at query time
// (FinanceService, Finance-Reports-Addendum), never stored here.
const EXPENSE_ENTRY_SEEDS: SeedExpenseEntry[] = [
  {
    id: 'EXP-2026-0136',
    category: 'Utilities',
    description: 'CEB electricity — factory floor',
    amount: 214600,
    date: '2026-07-10',
    enteredBy: 'S. Fernando',
  },
  {
    id: 'EXP-2026-0133',
    category: 'Machinery maintenance',
    description: 'Withering trough fan replacement',
    amount: 86500,
    date: '2026-07-07',
    enteredBy: 'S. Fernando',
  },
  {
    id: 'EXP-2026-0130',
    category: 'Miscellaneous',
    description: 'Factory floor cleaning supplies',
    amount: 12475,
    date: '2026-07-03',
    enteredBy: 'S. Fernando',
  },
  // A little history so RPT-03's trend line isn't flat before July.
  {
    id: 'EXP-2026-0089',
    category: 'Utilities',
    description: 'CEB electricity — factory floor',
    amount: 198200,
    date: '2026-06-09',
    enteredBy: 'S. Fernando',
  },
  {
    id: 'EXP-2026-0052',
    category: 'Machinery maintenance',
    description: 'Dryer belt servicing',
    amount: 64200,
    date: '2026-05-14',
    enteredBy: 'S. Fernando',
  },
];

// ── Administration (ADM-01..04) ──
// role_permissions is seeded from the portal's DEFAULT_PERMISSIONS (src/context/
// permissions.ts) — the backend is now the source of truth and the client
// constant is only a fallback. grade_rates mirror the ADM-01 fixture's version
// history; a settings baseline and a few audit rows so the pages aren't empty.

const PERMISSION_MATRIX: Record<
  'Administrator' | 'Officer' | 'Manager',
  Record<string, string>
> = {
  Administrator: {
    dashboard: 'approve',
    collection: 'approve',
    fertilizer: 'approve',
    estateOwners: 'approve',
    payroll: 'approve',
    advances: 'approve',
    estateAdvances: 'approve',
    holidayCalendar: 'approve',
    holidayStatutory: 'approve',
    employees: 'approve',
    attendance: 'approve',
    performance: 'approve',
    reports: 'approve',
    administration: 'approve',
    dispatch: 'approve',
    expenses: 'view',
    itemPrices: 'approve',
    payRates: 'approve',
    bankFiles: 'approve',
    bankFilesCancel: 'view',
    grading: 'view',
    gradingApproval: 'view',
    fertilizerApproval: 'view',
    fertilizerManagerApproval: 'view',
    estateMemberships: 'view',

    routes: 'approve',
  },
  Officer: {
    dashboard: 'view',
    collection: 'edit',
    fertilizer: 'edit',
    estateOwners: 'edit',
    payroll: 'edit',
    advances: 'approve',
    estateAdvances: 'edit',
    holidayCalendar: 'view',
    holidayStatutory: 'view',
    employees: 'view',
    attendance: 'edit',
    performance: 'none',
    reports: 'edit',
    administration: 'none',
    dispatch: 'edit',
    expenses: 'edit',
    itemPrices: 'view',
    payRates: 'none',
    bankFiles: 'none',
    bankFilesCancel: 'none',
    grading: 'edit',
    gradingApproval: 'view',
    fertilizerApproval: 'approve',
    fertilizerManagerApproval: 'view',
    estateMemberships: 'approve',

    routes: 'view',
  },
  Manager: {
    dashboard: 'view',
    collection: 'view',
    fertilizer: 'view',
    estateOwners: 'view',
    payroll: 'view',
    advances: 'view',
    estateAdvances: 'view',
    holidayCalendar: 'edit',
    holidayStatutory: 'view',
    employees: 'view',
    attendance: 'approve',
    performance: 'edit',
    reports: 'view',
    administration: 'none',
    dispatch: 'approve',
    expenses: 'approve',
    itemPrices: 'view',
    payRates: 'edit',
    bankFiles: 'view',
    bankFilesCancel: 'approve',
    grading: 'view',
    gradingApproval: 'approve',
    fertilizerApproval: 'view',
    fertilizerManagerApproval: 'approve',
    estateMemberships: 'approve',

    routes: 'approve',
  },
};

const GRADE_RATE_SEEDS = [
  {
    id: 'GR-2026-0001',
    superRate: 172,
    normalRate: 88,
    effectiveDate: '2026-01-01',
  },
  {
    id: 'GR-2026-0002',
    superRate: 180,
    normalRate: 92,
    effectiveDate: '2026-04-01',
  },
  {
    id: 'GR-2026-0003',
    superRate: 185,
    normalRate: 95,
    effectiveDate: '2026-07-01',
  },
];

const SETTING_SEEDS: { key: string; value: unknown }[] = [
  {
    key: 'notifications',
    value: {
      'route-assigned': true,
      'advance-approved': true,
      'fertilizer-expiry': true,
      'payment-processed': true,
      'weight-mismatch': true,
    },
  },
  { key: 'defaultChannel', value: 'in-app' },
  { key: 'sessionTimeout', value: '30' },
  { key: 'passwordPolicy', value: 'standard' },
  // Agent Dispatch: minutes a cover request waits for an answer; 'HH:MM' factory-local
  // cutoff after which an agent with no shift start raises a missed check-in alert.
  {
    key: 'dispatch',
    value: { coverRequestTimeoutMin: 15, shiftStartTime: '06:00' },
  },
  // Grading corrections: minutes a graded delivery stays editable; % the factory total may
  // differ from the estate weight before a warning/complaint; the "usual size" band for an estate.
  {
    key: 'collection',
    value: {
      correctionWindowMin: 30,
      mismatchTolerancePct: 5,
      usualRangeLow: 0.5,
      usualRangeHigh: 2,
    },
  },
];

const AUDIT_LOG_SEEDS = [
  {
    id: 'AUD-00001',
    createdAt: '2026-07-01T09:15:00',
    userName: 'A. Bandara',
    role: 'Administrator',
    action: 'Processed settlement run',
    module: 'Estate Owner',
    record: 'June 2026',
    recordHref: '/estates/settlements',
    details: 'Rs. 1,207,464 across 2 estates',
  },
  {
    id: 'AUD-00002',
    createdAt: '2026-07-05T10:02:00',
    userName: 'S. Fernando',
    role: 'Officer',
    action: 'Issued advance Rs. 50000',
    module: 'Estate Owner',
    record: 'EADV-2026-0031',
    recordHref: '/estates/EST-0001',
    details: 'Green Valley Estate — pre-season labour',
  },
  {
    id: 'AUD-00003',
    createdAt: '2026-07-12T14:18:00',
    userName: 'S. Fernando',
    role: 'Officer',
    action: 'Logged outgoing stock movement',
    module: 'Fertilizer',
    record: 'FB-2291',
    recordHref: '/fertilizer',
    details: '60 kg Urea',
  },
  {
    id: 'AUD-00004',
    createdAt: '2026-07-15T11:30:00',
    userName: 'A. Bandara',
    role: 'Administrator',
    action: 'Processed payroll run',
    module: 'Employee',
    record: 'July 2026',
    recordHref: '/employees/payroll',
    details: '27 employees',
  },
  {
    id: 'AUD-00005',
    createdAt: '2026-07-17T15:44:00',
    userName: 'A. Bandara',
    role: 'Administrator',
    action: 'Updated grade rates',
    module: 'Administration',
    record: 'Rates effective 2026-07-01',
    details: 'Super Rs. 185/kg · Normal Rs. 95/kg',
  },
];

/** Manual find-then-insert for tables without a usable unique constraint (routes, estates). */
async function findOrCreate(
  client: Client,
  selectSql: string,
  selectParams: unknown[],
  insertSql: string,
  insertParams: unknown[],
): Promise<number> {
  const existing = await client.query<{ id: number }>(selectSql, selectParams);
  if (existing.rows[0]) return existing.rows[0].id;
  const inserted = await client.query<{ id: number }>(insertSql, insertParams);
  return inserted.rows[0].id;
}

interface DispatchSeedContext {
  factoryId: number;
  routeIds: Record<string, number>;
  agentIds: Record<string, number>;
  estateIds: Record<string, number>;
}

/**
 * Agent Dispatch demo data (COL-05). Idempotent and conservative: permanent
 * assignments are only created where a route has none (never overriding an officer's
 * reassignment); recent deliveries are `collected` (awaiting factory grading), so
 * Reports / estate lifetime — which count Confirmed records only — are unaffected.
 */
async function seedDispatch(client: Client, ctx: DispatchSeedContext) {
  const { routeIds, agentIds, estateIds } = ctx;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const now = new Date();
  const dayOffset = (n: number) =>
    fmt.format(new Date(now.getTime() - n * 86_400_000));
  const today = dayOffset(0);

  // neighbouring routes (symmetric)
  for (const [a, b] of NEIGHBOUR_ROUTE_SEEDS) {
    for (const [x, y] of [
      [routeIds[a], routeIds[b]],
      [routeIds[b], routeIds[a]],
    ]) {
      await client.query(
        `INSERT INTO route_neighbours (route_id, neighbour_route_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [x, y],
      );
    }
  }

  // route schedule (Route-Schedule-Addendum) — written before the permanent assignments
  // (one route per agent per day). A route that already has a pattern keeps it.
  for (const [routeName, routeId] of Object.entries(routeIds)) {
    const weekdays = ROUTE_SCHEDULE_SEEDS[routeName] ?? [0, 1, 2, 3, 4, 5, 6];
    await client.query(
      `INSERT INTO route_schedule_weekdays (route_id, weekday)
       SELECT $1, d FROM unnest($2::smallint[]) AS d
        WHERE NOT EXISTS (SELECT 1 FROM route_schedule_weekdays WHERE route_id = $1)`,
      [routeId, weekdays],
    );
  }
  // what the seeded records below may use: does a route run on a date (overrides win)?
  const patternRows = await client.query<{ route_id: number; weekday: number }>(
    `SELECT route_id, weekday FROM route_schedule_weekdays`,
  );
  const overrideRows = await client.query<{
    route_id: number;
    date: string;
    kind: string;
  }>(
    `SELECT route_id, to_char(date, 'YYYY-MM-DD') AS date, kind FROM route_schedule_overrides`,
  );
  const runsOn = (routeId: number, date: string): boolean => {
    const o = overrideRows.rows.find(
      (r) => r.route_id === routeId && r.date === date,
    );
    if (o) return o.kind === 'ADD';
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return patternRows.rows.some(
      (r) => r.route_id === routeId && Number(r.weekday) === weekday,
    );
  };

  // permanent assignments — only where the route has none
  for (const [routeName, agentName] of Object.entries(PERMANENT_AGENT_SEEDS)) {
    const routeId = routeIds[routeName];
    const agentId = agentIds[agentName];
    const open = await client.query(
      `SELECT 1 FROM route_assignments
        WHERE route_id = $1 AND type = 'PERMANENT' AND status = 'ACTIVE' AND valid_to IS NULL`,
      [routeId],
    );
    if (open.rowCount === 0) {
      await client.query(
        `INSERT INTO route_assignments
           (route_id, factory_id, agent_id, type, status, valid_from, created_by, accepted_at, reason)
         VALUES ($1, (SELECT factory_id FROM routes WHERE id = $1), $2, 'PERMANENT', 'ACTIVE',
                 '2026-01-01', 'seed', NOW(), 'Seeded route owner')`,
        [routeId, agentId],
      );
    }
  }

  // estate map coordinates
  for (const [name, [lat, lng]] of Object.entries(ESTATE_COORD_SEEDS)) {
    if (estateIds[name]) {
      await client.query(
        `UPDATE estates SET lat = $2, lng = $3 WHERE id = $1`,
        [estateIds[name], lat, lng],
      );
    }
  }

  // who owns each route right now (so seeded rows match what the board resolves)
  const owners = await client.query<{
    route_id: number;
    agent_id: number;
    name: string;
  }>(
    `SELECT ra.route_id, ra.agent_id, fe.name
       FROM route_assignments ra
       JOIN collection_agents ca ON ca.id = ra.agent_id
       JOIN factory_employees fe ON fe.id = ca.employee_id
      WHERE ra.type = 'PERMANENT' AND ra.status = 'ACTIVE' AND ra.valid_to IS NULL`,
  );
  const ownerByRoute = new Map(owners.rows.map((r) => [r.route_id, r]));

  const estates = await client.query<{
    id: number;
    name: string;
    route_id: number | null;
    route_name: string | null;
  }>(
    `SELECT id, name, route_id, route_name FROM estates
      WHERE status = 'active' AND self_delivery = FALSE AND route_id IS NOT NULL ORDER BY id`,
  );

  // The last 10 days: collected, awaiting factory grading → gives load history
  // for the "expected route load" and the agent's soft ceiling. Only on the days
  // each route actually runs.
  let history = 0;
  for (let back = 1; back <= 10; back++) {
    const date = dayOffset(back);
    for (const [idx, e] of estates.rows.entries()) {
      const owner = ownerByRoute.get(e.route_id as number);
      if (!owner || !runsOn(e.route_id as number, date)) continue;
      const kg = 40 + ((idx * 37 + back * 53) % 70);
      const id = `DSP-${date.replace(/-/g, '')}-${e.id}`;
      await client.query(
        `INSERT INTO tea_collection_records
           (id, estate_id, estate_name, route_id, route_name, weight_kg, status,
            collection_date, agent_id, agent_name, photos, timeline)
         VALUES ($1, $2, $3, $4, $5, $6, 'collected', $7, $8, $9, '[]', $10)
         ON CONFLICT (id) DO UPDATE SET
           weight_kg = EXCLUDED.weight_kg, agent_id = EXCLUDED.agent_id,
           agent_name = EXCLUDED.agent_name, collection_date = EXCLUDED.collection_date`,
        [
          id,
          e.id,
          e.name,
          e.route_id,
          e.route_name ?? '',
          kg,
          date,
          owner.agent_id,
          owner.name,
          JSON.stringify([
            {
              status: 'Collected',
              timestamp: `${date}T09:00:00`,
              by: owner.name,
            },
          ]),
        ],
      );
      history++;
    }
  }

  // Today: the first estate on each route that runs today is the day's stop. Route 3
  // has already been collected (so reassigning it is blocked); the rest are still to do
  // (so they can be covered / reassigned, and COL-01 shows the resolver-driven agent).
  const seenRoute = new Set<number>();
  for (const e of estates.rows) {
    const routeId = e.route_id as number;
    if (seenRoute.has(routeId) || !runsOn(routeId, today)) continue;
    seenRoute.add(routeId);
    const owner = ownerByRoute.get(routeId);
    if (!owner) continue;
    const started = e.route_name === 'Route 3';
    await client.query(
      `INSERT INTO tea_collection_records
         (id, estate_id, estate_name, route_id, route_name, weight_kg, status,
          collection_date, agent_id, agent_name, photos, timeline)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '[]', $11)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status, agent_id = EXCLUDED.agent_id,
         agent_name = EXCLUDED.agent_name, collection_date = EXCLUDED.collection_date`,
      [
        `DSP-${today.replace(/-/g, '')}-${e.id}`,
        e.id,
        e.name,
        e.route_id,
        e.route_name ?? '',
        started ? 88 : 72,
        started ? 'collected' : 'approved',
        today,
        started ? owner.agent_id : null,
        owner.name,
        JSON.stringify([
          started
            ? {
                status: 'Collected',
                timestamp: `${today}T08:00:00`,
                by: owner.name,
              }
            : {
                status: 'Approved',
                timestamp: `${today}T06:00:00`,
                by: 'S. Fernando',
              },
        ]),
      ],
    );
  }

  // Live-ish state for "today": up to two agents are on shift with fresh-ish pings
  // (green / amber on the board); the rest haven't started, so the missed
  // check-in alert has something to show after the shift-start cutoff. Only an
  // agent with a route running today goes on shift (none on a Sunday).
  const onShift = (
    [
      ['R. Senanayake', 4, [6.972, 80.758]], // last seen 4 min ago → green
      ['W. Gunaratne', 12, [7.02, 80.82]], // last seen 12 min ago → amber
    ] as [string, number, [number, number]][]
  ).filter(([name]) =>
    owners.rows.some(
      (o) => o.agent_id === agentIds[name] && runsOn(o.route_id, today),
    ),
  );
  for (const [name, lastSeenMin, [lat, lng]] of onShift) {
    const agentId = agentIds[name];
    const shiftStart = new Date(now.getTime() - 95 * 60_000);
    await client.query(
      `INSERT INTO agent_day_status (agent_id, day, status, shift_started_at)
       VALUES ($1, $2, 'AVAILABLE', $3)
       ON CONFLICT (agent_id, day) DO UPDATE SET
         status = 'AVAILABLE', shift_started_at = EXCLUDED.shift_started_at, shift_ended_at = NULL`,
      [agentId, today, shiftStart],
    );
    await client.query(
      `DELETE FROM agent_location_pings WHERE agent_id = $1 AND recorded_at > NOW() - INTERVAL '1 day'`,
      [agentId],
    );
    for (const minsAgo of [lastSeenMin + 60, lastSeenMin + 30, lastSeenMin]) {
      await client.query(
        `INSERT INTO agent_location_pings (agent_id, recorded_at, received_at, lat, lng, accuracy_m, source)
         VALUES ($1, $2, $2, $3, $4, 12, 'ping')`,
        [
          agentId,
          new Date(now.getTime() - minsAgo * 60_000),
          lat + (minsAgo - lastSeenMin) * 0.00004,
          lng - (minsAgo - lastSeenMin) * 0.00003,
        ],
      );
    }
  }

  console.log(
    `Seeded dispatch: ${NEIGHBOUR_ROUTE_SEEDS.length} neighbour pairs, ${Object.keys(PERMANENT_AGENT_SEEDS).length} route owners, ${history} recent deliveries, ${seenRoute.size} stops today, ${onShift.length} agents on shift`,
  );
}

async function seed() {
  // never the hosted database: the URL must be local, and so must the server (local-db-guard.ts)
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await assertLocalServer(client);
  } catch (err) {
    await client.end();
    throw err;
  }

  try {
    // `factories` has no unique constraint, so this can't rely on ON CONFLICT —
    // find-or-create by name instead (see `findOrCreate` below).
    const factoryId = await findOrCreate(
      client,
      `SELECT id FROM factories WHERE name = $1`,
      [FACTORY_NAME],
      // a new factory starts not accepting (platform script); the seeded one takes new estates
      `INSERT INTO factories (name, location, status, accepting_new_suppliers) VALUES ($1, $2, 'active', true) RETURNING id`,
      [FACTORY_NAME, 'Nuwara Eliya'],
    );
    // the demo factory's details, as the FactorySetup migration shipped them (only if none yet:
    // re-seeding never overwrites what Factory Setup saved)
    await client.query(
      `INSERT INTO factory_settings (factory_id, key, value, updated_by)
       VALUES ($1, 'factoryProfile', $2::jsonb, 'seed') ON CONFLICT DO NOTHING`,
      [
        factoryId,
        JSON.stringify({
          name: FACTORY_NAME,
          registrationNo: 'REG-TF-1998-0042',
          address: 'Kandapola Rd, Nuwara Eliya',
          contact: '0522223344',
          email: 'info@harboost.lk',
          bank: { bank: '', branch: '', accountName: '', accountNumber: '' },
        }),
      ],
    );
    // the factory's own permissions, categories, holiday types, weekly holiday and settings
    // (F8a); its demo rates are added below, never as defaults
    await provisionFactory(client, factoryId, {
      date: '2019-01-01',
      by: 'seed',
    });

    const passwordHash = await bcrypt.hash(DEV_PASSWORD, 10);

    for (const seedUser of SEED_USERS) {
      const user = await client.query<{ id: number }>(
        `INSERT INTO users (phone, password_hash, role, name) VALUES ($1, $2, $3, $4)
         ON CONFLICT (phone) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [
          seedUser.phone,
          passwordHash,
          seedUser.role,
          seedUser.name.slice(0, 32),
        ],
      );
      const userId = user.rows[0].id;

      if (seedUser.role === 'estate_owner') {
        const estateOwner = await client.query<{ id: number }>(
          `INSERT INTO tea_estate_owners (user_id, name)
           VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [userId, seedUser.name],
        );
        const estateOwnerId = estateOwner.rows[0].id;

        await client.query(
          `INSERT INTO estates (owner_id, name, location)
           SELECT $1, $2, $3
           WHERE NOT EXISTS (
             SELECT 1 FROM estates WHERE owner_id = $1
           )`,
          [estateOwnerId, 'Sandaru Tea Estate', 'Nuwara Eliya'],
        );

        console.log(
          `Seeded ${seedUser.role} — phone: ${seedUser.phone}, password: ${DEV_PASSWORD}`,
        );
        continue;
      }

      if (seedUser.role === 'estate_manager') {
        const employee = await client.query<{ id: number }>(
          `INSERT INTO estate_employees (user_id, estate_id, name, date_of_birth, nic, role)
           SELECT $1, e.id, $2, $3, $4, 'manager'
           FROM estates e
           ORDER BY e.id
           LIMIT 1
           ON CONFLICT (user_id) DO UPDATE SET
             estate_id = EXCLUDED.estate_id,
             name = EXCLUDED.name,
             nic = EXCLUDED.nic,
             role = EXCLUDED.role
           RETURNING id`,
          [userId, seedUser.name, '1995-05-01', seedUser.nic],
        );
        const employeeId = employee.rows[0].id;

        await client.query(
          `INSERT INTO tea_estate_managers (employee_id, estate_id)
           SELECT $1, estate_id FROM estate_employees WHERE id = $1
           ON CONFLICT (employee_id) DO UPDATE SET estate_id = EXCLUDED.estate_id`,
          [employeeId],
        );

        console.log(
          `Seeded ${seedUser.role} — phone: ${seedUser.phone}, password: ${DEV_PASSWORD}`,
        );
        continue;
      }

      await client.query(
        `INSERT INTO factory_employees (user_id, factory_id, name, nic, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role`,
        [userId, factoryId, seedUser.name, seedUser.nic, seedUser.role],
      );

      console.log(
        `Seeded ${seedUser.role} — phone: ${seedUser.phone}, password: ${DEV_PASSWORD}`,
      );
    }

    // ── Collections reference data (routes, estates, collection agents) ──

    const routeIds: Record<string, number> = {};
    for (const routeName of ROUTE_NAMES) {
      routeIds[routeName] = await findOrCreate(
        client,
        `SELECT id FROM routes WHERE factory_id = $1 AND name = $2`,
        [factoryId, routeName],
        `INSERT INTO routes (factory_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
        [factoryId, routeName, defaultRouteCode(routeName)],
      );
    }

    const estateIds: Record<string, number> = {};
    const estateOwnerIds: Record<string, number> = {};
    for (const e of ESTATE_SEEDS) {
      const ownerUser = await client.query<{ id: number }>(
        `INSERT INTO users (phone, password_hash, role, name) VALUES ($1, $2, 'estate_owner', $3)
         ON CONFLICT (phone) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [e.ownerPhone, passwordHash, e.ownerName.slice(0, 32)],
      );
      const ownerUserId = ownerUser.rows[0].id;

      const owner = await client.query<{ id: number }>(
        `INSERT INTO tea_estate_owners (user_id, name, nic, contact, email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET
           name = EXCLUDED.name, nic = EXCLUDED.nic, contact = EXCLUDED.contact, email = EXCLUDED.email
         RETURNING id`,
        [ownerUserId, e.ownerName, e.nic, e.contact, e.email ?? null],
      );
      const ownerId = owner.rows[0].id;
      estateOwnerIds[e.estateName] = ownerId;

      const estateId = await findOrCreate(
        client,
        `SELECT id FROM estates WHERE owner_id = $1 AND name = $2`,
        [ownerId, e.estateName],
        `INSERT INTO estates (owner_id, name, location) VALUES ($1, $2, $3) RETURNING id`,
        [ownerId, e.estateName, e.location],
      );
      estateIds[e.estateName] = estateId;

      const routeId = routeIds[e.route] ?? null;
      await client.query(
        `UPDATE estates SET
           location = $2, address = $3, route_id = $4, route_name = $5,
           route_stop_order = ${STOP_ORDER_SQL},
           self_delivery = $6, status = $7, ytd_deliveries_kg = $8,
           bank_name = $9, bank_branch = $10, bank_account = $11,
           last_updated_by = $12, last_updated_on = $13, registered_on = $14
         WHERE id = $1`,
        [
          estateId,
          e.location,
          e.address,
          routeId,
          e.route,
          e.selfDelivery,
          e.status,
          e.ytdDeliveriesKg,
          e.bank.bank || null,
          e.bank.branch || null,
          e.bank.account || null,
          e.lastUpdatedBy ?? null,
          e.lastUpdatedOn ?? null,
          e.registeredOn,
        ],
      );

      for (const doc of e.documents) {
        const existing = await client.query(
          `SELECT id FROM estate_documents WHERE estate_id = $1 AND name = $2`,
          [estateId, doc.name],
        );
        if (!existing.rows[0]) {
          await client.query(
            `INSERT INTO estate_documents (estate_id, name, uploaded_on) VALUES ($1, $2, $3)`,
            [estateId, doc.name, doc.uploadedOn],
          );
        }
      }
    }

    console.log(
      `Seeded ${ESTATE_SEEDS.length} estates (with owners, documents)`,
    );

    // ── Estate–factory links (Multi-Factory-Addendum §4) ──
    // The demo owner's estate gets the first route, then every routed estate is an approved
    // supplier of its route's factory (supplier number = estate number; an inactive estate's link is
    // suspended), as the migration does.
    await client.query(
      `UPDATE estates SET route_id = $2, route_name = $3,
              route_stop_order = (SELECT COALESCE(MAX(s.route_stop_order), 0) + 1
                                    FROM estates s WHERE s.route_id = $2)
        WHERE name = 'Sandaru Tea Estate' AND route_id IS NULL
          AND owner_id IN (SELECT o.id FROM tea_estate_owners o JOIN users u ON u.id = o.user_id
                            WHERE u.phone = $1)`,
      [
        SEED_USERS.find((u) => u.role === 'estate_owner')?.phone ?? '',
        routeIds[ROUTE_NAMES[0]],
        ROUTE_NAMES[0],
      ],
    );
    const links = await client.query(
      `INSERT INTO estate_factory_memberships
           (estate_id, factory_id, status, route_id, supplier_no, payout_method,
            requested_at, decided_at, decided_by_name)
       SELECT e.id, r.factory_id,
              CASE WHEN e.status = 'active' THEN 'approved' ELSE 'suspended' END,
              e.route_id, LPAD(e.id::text, 4, '0'),
              e.payment_method, COALESCE(e.registered_on::timestamptz, now()), now(), 'Seed'
         FROM estates e JOIN routes r ON r.id = e.route_id
        WHERE NOT EXISTS (SELECT 1 FROM estate_factory_memberships m
                           WHERE m.estate_id = e.id AND m.factory_id = r.factory_id)`,
    );
    console.log(`Seeded ${links.rowCount ?? 0} estate–factory links`);

    for (const a of ADVANCE_SEEDS) {
      await client.query(
        `INSERT INTO estate_advances
           (id, estate_id, estate_name, amount, reason, date_issued, issued_by, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           estate_id = EXCLUDED.estate_id, estate_name = EXCLUDED.estate_name,
           amount = EXCLUDED.amount, reason = EXCLUDED.reason,
           date_issued = EXCLUDED.date_issued, issued_by = EXCLUDED.issued_by,
           status = EXCLUDED.status`,
        [
          a.id,
          estateIds[a.estateName],
          a.estateName,
          a.amount,
          a.reason,
          a.dateIssued,
          a.issuedBy,
          a.status,
        ],
      );
    }
    console.log(`Seeded ${ADVANCE_SEEDS.length} estate advances`);

    for (const s of SETTLEMENT_SEEDS) {
      await client.query(
        `INSERT INTO settlements
           (id, estate_id, estate_name, period, super_kg, normal_kg, super_rate, normal_rate,
            transport_cost, fertilizer_deduction, advance_deduction, status, self_delivery,
            missing_bank, processed_by, processed_on, legacy_reason, route_id, route_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                 (SELECT route_id FROM estates WHERE id = $2),
                 (SELECT route_name FROM estates WHERE id = $2))
         ON CONFLICT (id) DO UPDATE SET
           estate_id = EXCLUDED.estate_id, estate_name = EXCLUDED.estate_name,
           period = EXCLUDED.period, super_kg = EXCLUDED.super_kg, normal_kg = EXCLUDED.normal_kg,
           super_rate = EXCLUDED.super_rate, normal_rate = EXCLUDED.normal_rate,
           transport_cost = EXCLUDED.transport_cost,
           fertilizer_deduction = EXCLUDED.fertilizer_deduction,
           advance_deduction = EXCLUDED.advance_deduction, status = EXCLUDED.status,
           self_delivery = EXCLUDED.self_delivery, missing_bank = EXCLUDED.missing_bank,
           processed_by = EXCLUDED.processed_by, processed_on = EXCLUDED.processed_on,
           legacy_reason = EXCLUDED.legacy_reason,
           route_id = EXCLUDED.route_id, route_name = EXCLUDED.route_name`,
        [
          s.id,
          estateIds[s.estateName],
          s.estateName,
          s.period,
          s.superKg,
          s.normalKg,
          s.superRate,
          s.normalRate,
          s.transportCost,
          s.fertilizerDeduction,
          s.advanceDeduction,
          s.status,
          s.selfDelivery,
          s.missingBank ?? false,
          s.processedBy ?? null,
          s.processedOn ?? null,
          s.status === 'legacy' ? LEGACY_SEED_REASON : null,
        ],
      );
    }
    console.log(`Seeded ${SETTLEMENT_SEEDS.length} settlements`);
    // Which settlement recovered which advance (Estate-Owner-Advances-Addendum §3) — the one
    // deducted seed advance was taken in full by Mount Rest's June 2026 settlement.
    await client.query(
      `INSERT INTO estate_advance_recoveries
         (advance_id, settlement_id, kind, period, planned_amount, amount, recovered_at)
       SELECT a.id, s.id, 'settlement', s.period, a.amount, a.amount, COALESCE(s.processed_on, NOW())
       FROM estate_advances a JOIN settlements s ON s.id = 'SET-2026-06-003'
       WHERE a.id = 'EADV-2026-0022' AND a.status = 'deducted'
       ON CONFLICT (advance_id, settlement_id) DO NOTHING`,
    );
    // Every seed advance is a one-deduction plan, starting at the settlement already set up for it
    // (the estate's first settlement on or after the issue month) — Estate-Owner-Advances-Addendum §4.
    await client.query(
      `UPDATE estate_advances a
          SET installment_amount = a.amount, installment_months = 1,
              start_period = COALESCE(
                (SELECT s.period FROM settlements s
                  WHERE s.estate_id = a.estate_id
                    AND to_date(s.period, 'FMMonth YYYY') >= date_trunc('month', a.date_issued)
                  ORDER BY to_date(s.period, 'FMMonth YYYY') LIMIT 1),
                trim(to_char(a.date_issued + INTERVAL '1 month', 'FMMonth YYYY')))
        WHERE a.start_period IS NULL`,
    );

    // ── Employees + Payroll (EMP-01..14) ──

    const employeeIds: Record<string, number> = {};
    for (const e of EMPLOYEE_SEEDS) {
      const employeeId = await findOrCreate(
        client,
        `SELECT id FROM employees WHERE nic = $1`,
        [e.nic],
        `INSERT INTO employees (nic, name, role) VALUES ($1, $2, $3) RETURNING id`,
        [e.nic, e.name, e.role],
      );
      employeeIds[e.name] = employeeId;

      await client.query(
        `UPDATE employees SET
           name = $2, dob = $3, contact = $4, address = $5, role = $6, department = $7,
           hire_date = $8, employment_type = $9, status = $10,
           bank_name = $11, bank_branch = $12, bank_account = $13,
           day_rate = $14, day_ot_rate = $15, night_rate = $16, night_ot_rate = $17,
           has_login = $18, last_updated_by = $19, last_updated_on = $20
         WHERE id = $1`,
        [
          employeeId,
          e.name,
          e.dob,
          e.contact,
          e.address,
          e.role,
          e.department,
          e.hireDate,
          e.employmentType,
          e.status,
          e.bank.bank || null,
          e.bank.branch || null,
          e.bank.account || null,
          e.dayRate,
          e.dayOtRate,
          e.nightRate,
          e.nightOtRate,
          e.hasLogin,
          e.lastUpdatedBy ?? null,
          e.lastUpdatedOn ?? null,
        ],
      );
    }
    console.log(`Seeded ${EMPLOYEE_SEEDS.length} employees`);
    // Office staff (Shop & Office Act) vs factory workers (Wages Board) — Attendance-Leave-Addendum
    await client.query(
      `UPDATE employees SET category = CASE WHEN role IN ('Factory Officer', 'Factory Manager')
         THEN 'office' ELSE 'factory' END`,
    );

    for (const a of ATTENDANCE_SEEDS) {
      await client.query(
        `INSERT INTO employee_attendance
           (employee_id, date, status, day_hours, day_ot_hours, night_hours, night_ot_hours, marked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (employee_id, date) DO UPDATE SET
           status = EXCLUDED.status, day_hours = EXCLUDED.day_hours,
           day_ot_hours = EXCLUDED.day_ot_hours, night_hours = EXCLUDED.night_hours,
           night_ot_hours = EXCLUDED.night_ot_hours, marked_by = EXCLUDED.marked_by`,
        [
          employeeIds[a.employeeName],
          a.date,
          a.status,
          a.dayHours,
          a.dayOtHours,
          a.nightHours,
          a.nightOtHours,
          'S. Fernando',
        ],
      );
    }
    console.log(`Seeded ${ATTENDANCE_SEEDS.length} attendance records`);

    for (const a of SALARY_ADVANCE_SEEDS) {
      await client.query(
        `INSERT INTO salary_advances
           (id, employee_id, employee_name, amount, reason, date_requested, status, deducted, decided_by, decided_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           employee_id = EXCLUDED.employee_id, employee_name = EXCLUDED.employee_name,
           amount = EXCLUDED.amount, reason = EXCLUDED.reason,
           date_requested = EXCLUDED.date_requested, status = EXCLUDED.status,
           deducted = EXCLUDED.deducted, decided_by = EXCLUDED.decided_by,
           decided_on = EXCLUDED.decided_on`,
        [
          a.id,
          employeeIds[a.employeeName],
          a.employeeName,
          a.amount,
          a.reason,
          a.dateRequested,
          a.status,
          a.deducted,
          a.decidedBy ?? null,
          a.decidedOn ?? null,
        ],
      );
    }
    console.log(`Seeded ${SALARY_ADVANCE_SEEDS.length} salary advances`);

    // Payroll rows are computed here (aggregate attendance × rates — the same
    // formula EmployeesService.generatePayroll uses) since this script has no
    // NestJS DI context to call the real service from. Already-Processed rows
    // are left untouched by the WHERE clause on the upsert, same as the
    // service's own regeneration guard.
    let payrollCount = 0;
    for (const e of EMPLOYEE_SEEDS) {
      if (e.status !== 'Active') continue;
      const employeeId = employeeIds[e.name];

      const totals = ATTENDANCE_SEEDS.filter(
        (a) => a.employeeName === e.name,
      ).reduce(
        (sum, a) => ({
          dayHours: sum.dayHours + a.dayHours,
          dayOtHours: sum.dayOtHours + a.dayOtHours,
          nightHours: sum.nightHours + a.nightHours,
          nightOtHours: sum.nightOtHours + a.nightOtHours,
        }),
        { dayHours: 0, dayOtHours: 0, nightHours: 0, nightOtHours: 0 },
      );

      const gross =
        totals.dayHours * e.dayRate +
        totals.dayOtHours * e.dayOtRate +
        totals.nightHours * e.nightRate +
        totals.nightOtHours * e.nightOtRate;

      const deductionsAdvances = SALARY_ADVANCE_SEEDS.filter(
        (a) =>
          a.employeeName === e.name && a.status === 'Approved' && !a.deducted,
      ).reduce((sum, a) => sum + a.amount, 0);

      const missingBank = !e.bank.bank || !e.bank.branch || !e.bank.account;
      const payrollId = `PR-${String(++payrollCount).padStart(4, '0')}`;

      await client.query(
        `INSERT INTO payroll_runs
           (id, employee_id, employee_name, period, day_hours, day_ot_hours, night_hours, night_ot_hours,
            day_rate, day_ot_rate, night_rate, night_ot_rate, gross, deductions_advances,
            deductions_other, status, missing_bank)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 0, 'Pending', $15)
         ON CONFLICT (employee_id, period) DO UPDATE SET
           day_hours = EXCLUDED.day_hours, day_ot_hours = EXCLUDED.day_ot_hours,
           night_hours = EXCLUDED.night_hours, night_ot_hours = EXCLUDED.night_ot_hours,
           day_rate = EXCLUDED.day_rate, day_ot_rate = EXCLUDED.day_ot_rate,
           night_rate = EXCLUDED.night_rate, night_ot_rate = EXCLUDED.night_ot_rate,
           gross = EXCLUDED.gross, deductions_advances = EXCLUDED.deductions_advances,
           missing_bank = EXCLUDED.missing_bank
         WHERE payroll_runs.status = 'Pending'`,
        [
          payrollId,
          employeeId,
          e.name,
          PAYROLL_PERIOD,
          totals.dayHours,
          totals.dayOtHours,
          totals.nightHours,
          totals.nightOtHours,
          e.dayRate,
          e.dayOtRate,
          e.nightRate,
          e.nightOtRate,
          gross,
          deductionsAdvances,
          missingBank,
        ],
      );
      // the July row reserves the advances it deducts (Salary-Advances-Addendum §9)
      for (const a of SALARY_ADVANCE_SEEDS.filter(
        (s) =>
          s.employeeName === e.name && s.status === 'Approved' && !s.deducted,
      )) {
        await client.query(
          `INSERT INTO advance_recoveries
             (advance_id, kind, period, payroll_run_id, status, planned_amount, amount)
           SELECT $1, 'payroll', $2::varchar, p.id, 'reserved', $3, $3
             FROM payroll_runs p WHERE p.employee_id = $4 AND p.period = $2::varchar
           ON CONFLICT DO NOTHING`,
          [a.id, PAYROLL_PERIOD, a.amount, employeeId],
        );
      }
    }
    console.log(`Seeded payroll for ${PAYROLL_PERIOD}`);

    for (const h of HISTORICAL_PAYROLL_SEEDS) {
      await client.query(
        `INSERT INTO payroll_runs
           (id, employee_id, employee_name, period, gross, status, missing_bank,
            processed_by, processed_on)
         VALUES ($1, $2, $3, $4, $5, 'Processed', false, 'A. Bandara', $6)
         ON CONFLICT (employee_id, period) DO UPDATE SET
           gross = EXCLUDED.gross, status = EXCLUDED.status`,
        [
          h.id,
          employeeIds[h.employeeName],
          h.employeeName,
          h.period,
          h.gross,
          h.processedOn,
        ],
      );
    }
    console.log(
      `Seeded ${HISTORICAL_PAYROLL_SEEDS.length} historical payroll rows`,
    );

    const agentIds: Record<string, number> = {};
    for (const a of AGENT_SEEDS) {
      const agentUser = await client.query<{ id: number }>(
        `INSERT INTO users (phone, password_hash, role, name) VALUES ($1, $2, 'collection_agent', $3)
         ON CONFLICT (phone) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [a.phone, passwordHash, a.name.slice(0, 32)],
      );
      const agentUserId = agentUser.rows[0].id;

      const employee = await client.query<{ id: number }>(
        `INSERT INTO factory_employees (user_id, factory_id, name, nic, role)
         VALUES ($1, $2, $3, $4, 'collection_agent')
         ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [agentUserId, factoryId, a.name, a.nic],
      );
      const employeeId = employee.rows[0].id;

      const collectionAgent = await client.query<{ id: number }>(
        `INSERT INTO collection_agents (employee_id, factory_id, is_available)
         VALUES ($1, $2, true)
         ON CONFLICT (employee_id) DO UPDATE SET is_available = EXCLUDED.is_available
         RETURNING id`,
        [employeeId, factoryId],
      );
      agentIds[a.name] = collectionAgent.rows[0].id;

      // A collection agent IS an employee (job title = AGENT_JOB_ROLE): the HR record is
      // the source of truth for "who is an agent / are they active", and dispatch links to it.
      const hrEmployee = await client.query<{ id: number }>(
        `INSERT INTO employees
           (user_id, name, nic, contact, role, department, hire_date, employment_type, status, has_login)
         VALUES ($1, $2, $3, $4, $5, 'Logistics', '2026-01-01', 'Permanent', 'Active', TRUE)
         ON CONFLICT (nic) DO UPDATE SET
           user_id = EXCLUDED.user_id, role = EXCLUDED.role, status = 'Active', has_login = TRUE
         RETURNING id`,
        [agentUserId, a.name, a.nic, a.phone, AGENT_JOB_ROLE],
      );
      await client.query(
        `UPDATE collection_agents SET hr_employee_id = $2 WHERE id = $1`,
        [collectionAgent.rows[0].id, hrEmployee.rows[0].id],
      );
    }

    console.log(
      `Seeded ${ROUTE_NAMES.length} routes, ${ESTATE_SEEDS.length} estates, ${AGENT_SEEDS.length} collection agents`,
    );

    // ── Tea Leaf Collection records (COL-01..04) ──

    for (const c of COLLECTION_RECORD_SEEDS) {
      const estateId = estateIds[c.estateName] ?? null;
      const routeId = routeIds[c.routeName] ?? null;
      const agentId =
        c.agentName === 'Self-delivered'
          ? null
          : (agentIds[c.agentName] ?? null);

      await client.query(
        `INSERT INTO tea_collection_records
           (id, estate_id, estate_name, route_id, route_name, weight_kg, status,
            collection_date, agent_id, agent_name, photos, timeline, provisional, mismatch)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         ON CONFLICT (id) DO UPDATE SET
           estate_id = EXCLUDED.estate_id,
           estate_name = EXCLUDED.estate_name,
           route_id = EXCLUDED.route_id,
           route_name = EXCLUDED.route_name,
           weight_kg = EXCLUDED.weight_kg,
           status = EXCLUDED.status,
           collection_date = EXCLUDED.collection_date,
           agent_id = EXCLUDED.agent_id,
           agent_name = EXCLUDED.agent_name,
           photos = EXCLUDED.photos,
           timeline = EXCLUDED.timeline,
           provisional = EXCLUDED.provisional,
           mismatch = EXCLUDED.mismatch`,
        [
          c.id,
          estateId,
          c.estateName,
          routeId,
          c.routeName,
          c.weightKg,
          c.status,
          c.date,
          agentId,
          c.agentName,
          JSON.stringify(c.photos),
          JSON.stringify(c.timeline),
          c.provisional ? JSON.stringify(c.provisional) : null,
          c.mismatch ? JSON.stringify(c.mismatch) : null,
        ],
      );
    }

    // Grading is factory-side: a seeded record's grade becomes grade line(s); 'pending'
    // leaves it Ungraded. Lines are reset from the seed each run (deterministic).
    for (const c of COLLECTION_RECORD_SEEDS) {
      await client.query(
        `DELETE FROM delivery_grade_lines WHERE delivery_id = $1`,
        [c.id],
      );
      const lines: { grade: 'super' | 'normal'; kg: number }[] = c.gradeSplit
        ? [
            { grade: 'super' as const, kg: c.gradeSplit.super },
            { grade: 'normal' as const, kg: c.gradeSplit.normal },
          ].filter((l) => l.kg > 0)
        : c.grade === 'pending'
          ? []
          : [{ grade: c.grade, kg: c.weightKg }];
      for (const l of lines) {
        await client.query(
          `INSERT INTO delivery_grade_lines (delivery_id, grade, weight_kg, graded_by, graded_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [c.id, l.grade, l.kg, 'Seed', c.date],
        );
      }
    }

    console.log(`Seeded ${COLLECTION_RECORD_SEEDS.length} collection records`);

    await seedDispatch(client, { factoryId, routeIds, agentIds, estateIds });

    // ── Fertilizer (FERT-01..08) ──

    const batchIds: Record<string, number> = {}; // keyed by lot_number
    for (const b of BATCH_SEEDS) {
      const batchId = await findOrCreate(
        client,
        `SELECT id FROM fertilizer_batches WHERE lot_number = $1`,
        [b.lotNumber],
        `INSERT INTO fertilizer_batches
           (item, category, quantity_kg, unit, received_date, expiry_date, location,
            supplier, lot_number, quality_notes, discarded, last_updated_by, last_updated_on)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id`,
        [
          b.item,
          b.category,
          b.quantityKg,
          b.unit,
          b.receivedDate,
          b.expiryDate,
          b.location,
          b.supplier,
          b.lotNumber,
          b.qualityNotes ?? null,
          b.discarded ?? false,
          'S. Fernando',
          new Date(),
        ],
      );
      batchIds[b.lotNumber] = batchId;

      await client.query(
        `UPDATE fertilizer_batches SET
           item = $2, category = $3, quantity_kg = $4, unit = $5, received_date = $6,
           expiry_date = $7, location = $8, supplier = $9, quality_notes = $10, discarded = $11
         WHERE id = $1`,
        [
          batchId,
          b.item,
          b.category,
          b.quantityKg,
          b.unit,
          b.receivedDate,
          b.expiryDate,
          b.location,
          b.supplier,
          b.qualityNotes ?? null,
          b.discarded ?? false,
        ],
      );
    }
    console.log(`Seeded ${BATCH_SEEDS.length} fertilizer batches`);

    // Keyed by (estate, item, original quantity) — unique across this fixture
    // set, so it doubles as a natural key since fertilizer_requests has no
    // business-key column.
    const requestIds: Record<string, number> = {};
    const requestKey = (estateName: string, item: string, quantityKg: number) =>
      `${estateName}|${item}|${quantityKg}`;

    for (const r of FERTILIZER_REQUEST_SEEDS) {
      const estateId = estateIds[r.estateName];
      const ownerId = estateOwnerIds[r.estateName];
      const approvedQtyKg =
        r.approvedQtyKg ??
        (r.status === 'Approved' || r.status === 'Delivered'
          ? r.quantityKg
          : null);

      const requestId = await findOrCreate(
        client,
        `SELECT id FROM fertilizer_requests WHERE estate_id = $1 AND item = $2 AND quantity_kg = $3`,
        [estateId, r.item, r.quantityKg],
        `INSERT INTO fertilizer_requests
           (estate_id, owner_id, item, quantity_kg, justification, origin, status,
            approved_qty_kg, dispatched_qty_kg, decided_by, decided_on,
            route_id, payment_method, delivered_qty_kg)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
                 (SELECT route_id FROM estates WHERE id = $1), $12, $13)
         RETURNING id`,
        [
          estateId,
          ownerId,
          r.item,
          r.quantityKg,
          r.reason ?? null,
          r.origin,
          r.status,
          approvedQtyKg,
          r.dispatchedQtyKg ?? 0,
          r.decidedBy ?? null,
          r.decidedBy ? new Date() : null,
          r.paymentMethod ?? 'deduct',
          r.status === 'Delivered' ? (r.dispatchedQtyKg ?? 0) : 0,
        ],
      );
      requestIds[requestKey(r.estateName, r.item, r.quantityKg)] = requestId;

      // Status / quantities are seeded on insert only: re-seeding must never rewind a request
      // the delivery flow has moved on (its allocations, attempts and charges would disagree).
      await client.query(
        `UPDATE fertilizer_requests SET justification = $2, origin = $3 WHERE id = $1`,
        [requestId, r.reason ?? null, r.origin],
      );
    }

    for (const p of FERTILIZER_PRICE_SEEDS) {
      await client.query(
        `INSERT INTO fertilizer_item_prices (factory_id, item, rate_per_kg, price_per_unit, unit, effective_date, set_by, reason)
         VALUES ($3, $1, $2, $2, 'kg', '2026-01-01', 'seed', 'Opening price')
         ON CONFLICT (factory_id, item, effective_date) WHERE cancelled_at IS NULL DO NOTHING`,
        [p.item, p.ratePerKg, factoryId],
      );
    }

    // Approved requests with nothing committed yet: FEFO-allocate from live stock and snapshot
    // the price — exactly what approving one does. Anything live stock can't cover goes to
    // Needs review (same rule as the migration's legacy backfill).
    await client.query(SEED_FEFO_BACKFILL_SQL);

    // One request already on its route's next stop (today when the route runs today), so the
    // handover → agent → delivery flow can be tried. Route days are fixed (ROUTE_SCHEDULE_SEEDS),
    // so this is the first day from today that Green Valley's route runs.
    const demo =
      requestIds[requestKey('Green Valley Estate', 'Urea Fertilizer', 400)];
    const demoState = await client.query<{ status: string }>(
      `SELECT status FROM fertilizer_requests WHERE id = $1`,
      [demo],
    );
    const hasAttempt = await client.query(
      `SELECT 1 FROM fertilizer_deliveries WHERE request_id = $1`,
      [demo],
    );
    if (demoState.rows[0]?.status === 'Approved' && hasAttempt.rowCount === 0) {
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Colombo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      await client.query(
        `INSERT INTO fertilizer_deliveries (request_id, attempt_no, estate_id, route_id, scheduled_date)
         SELECT r.id, 1, r.estate_id, e.route_id,
                COALESCE(
                  (SELECT d::date FROM generate_series($2::date, $2::date + 6, INTERVAL '1 day') AS d
                    WHERE EXTRACT(DOW FROM d)::int IN
                          (SELECT w.weekday FROM route_schedule_weekdays w WHERE w.route_id = e.route_id)
                    ORDER BY d LIMIT 1),
                  $2::date)
           FROM fertilizer_requests r
           JOIN estates e ON e.id = r.estate_id WHERE r.id = $1`,
        [demo, today],
      );
      // markReady prices a legacy approval at dispatch; do the same here.
      await client.query(
        `UPDATE fertilizer_requests r SET status = 'Ready for dispatch', updated_at = NOW(),
                rate_per_kg = COALESCE(r.rate_per_kg, p.rate_per_kg),
                price_id = COALESCE(r.price_id, p.id)
           FROM (SELECT id, rate_per_kg FROM fertilizer_item_prices
                  WHERE item = 'Urea Fertilizer' AND effective_date <= CURRENT_DATE
                    AND factory_id = $2
                  ORDER BY effective_date DESC, id DESC LIMIT 1) p
          WHERE r.id = $1`,
        [demo, factoryId],
      );
      await client.query(
        `INSERT INTO fertilizer_request_events (request_id, actor, actor_role, action, from_status, to_status, note)
         VALUES ($1, 'seed', 'System', 'Ready for dispatch', 'Approved', 'Ready for dispatch', $2)`,
        [
          demo,
          `On today's stop (${today}) — record the handover on FERT-06 to send it out`,
        ],
      );
    }
    console.log(
      `Seeded ${FERTILIZER_REQUEST_SEEDS.length} fertilizer requests`,
    );

    let chargeCount = 0;
    for (const m of MOVEMENT_SEEDS) {
      const batchId = batchIds[m.lotNumber];
      const linkedRequestId = m.linkedRequest
        ? requestIds[
            requestKey(
              m.linkedRequest.estateName,
              m.linkedRequest.item,
              m.linkedRequest.quantityKg,
            )
          ]
        : null;
      // Estate Owner Lifetime History slice — the structured billing link.
      // Unlike `FertilizerService.recordOutgoing` (where a linked request's
      // estate wins over an explicit one), this seed script only ever reads
      // `m.estateName` — simpler is fine here since the one seed using both
      // fields (LOT-U-4471 → Mount Rest) sets the same estate on each, so
      // there's no precedence to get wrong.
      const estateId = m.estateName ? (estateIds[m.estateName] ?? null) : null;

      const existing = await client.query<{ id: number }>(
        `SELECT id FROM stock_movements WHERE batch_id = $1 AND type = $2 AND movement_date = $3 AND quantity_kg = $4`,
        [batchId, m.type, m.date, m.quantityKg],
      );
      let movementId = existing.rows[0]?.id;
      if (!movementId) {
        const inserted = await client.query<{ id: number }>(
          `INSERT INTO stock_movements
             (batch_id, type, quantity_kg, movement_date, destination, estate_id,
              linked_request_id, supplier, notes, recorded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id`,
          [
            batchId,
            m.type,
            m.quantityKg,
            m.date,
            m.destination ?? null,
            estateId,
            linkedRequestId,
            m.supplier ?? null,
            m.notes ?? null,
            m.recordedBy,
          ],
        );
        movementId = inserted.rows[0].id;
      }

      if (m.ratePerKg) {
        const existingCharge = await client.query(
          `SELECT id FROM fertilizer_charges WHERE stock_movement_id = $1`,
          [movementId],
        );
        if (!existingCharge.rows[0]) {
          await client.query(
            `INSERT INTO fertilizer_charges
               (stock_movement_id, estate_id, fertilizer_request_id, rate_per_kg,
                quantity_kg, total_charge, settlement_id, calculated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              movementId,
              estateId,
              linkedRequestId,
              m.ratePerKg,
              m.quantityKg,
              m.ratePerKg * m.quantityKg,
              m.recoveredBySettlement ?? null,
              // Without this, DEFAULT NOW() would stamp every seeded charge
              // "today" — wrong for a 2020-dated historical dispatch and the
              // reason EST-10's Fertilizer entries were all showing today's
              // date instead of their real dispatch date.
              m.date,
            ],
          );
          chargeCount++;
        }
      }
    }
    console.log(
      `Seeded ${MOVEMENT_SEEDS.length} stock movements, ${chargeCount} fertilizer charges`,
    );

    // ── Reports (RPT-01..04) ──

    // the retired category older demo entries use (the database shipped it, not in use)
    await client.query(
      `INSERT INTO expense_categories (factory_id, name, active, sort_order, updated_by)
       VALUES ($1, 'Utilities', false, 99, 'seed') ON CONFLICT DO NOTHING`,
      [factoryId],
    );
    for (const e of EXPENSE_ENTRY_SEEDS) {
      await client.query(
        `INSERT INTO expense_entries (id, category_id, description, amount, entry_date, entered_by)
         VALUES ($1, (SELECT id FROM expense_categories WHERE name = $2 AND factory_id = $7), $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           category_id = EXCLUDED.category_id, description = EXCLUDED.description,
           amount = EXCLUDED.amount, entry_date = EXCLUDED.entry_date,
           entered_by = EXCLUDED.entered_by`,
        [
          e.id,
          e.category,
          e.description,
          e.amount,
          e.date,
          e.enteredBy,
          factoryId,
        ],
      );
    }
    // new entries take ids after the seeded ones
    await client.query(
      `SELECT setval('expense_entry_seq', GREATEST((SELECT max(split_part(id, '-', 3)::int) FROM expense_entries), 1))`,
    );
    console.log(`Seeded ${EXPENSE_ENTRY_SEEDS.length} expense entries`);

    // ── Administration (ADM-01..04) ──

    let permCount = 0;
    for (const [role, mods] of Object.entries(PERMISSION_MATRIX)) {
      for (const [module, level] of Object.entries(mods)) {
        await client.query(
          // DO NOTHING: re-seeding never overwrites a factory's own choices (Users-Roles-Addendum §4)
          `INSERT INTO role_permissions (factory_id, role, module, level) VALUES ($4, $1, $2, $3)
           ON CONFLICT (factory_id, role, module) DO NOTHING`,
          [role, module, level, factoryId],
        );
        permCount++;
      }
    }
    // Kept in data but disabled this round — the "agent hasn't arrived" flag is deferred.
    await client.query(
      `INSERT INTO role_permissions (factory_id, role, module, level) VALUES ($1, 'ReceivingOfficer', 'dispatch', 'none')
       ON CONFLICT (factory_id, role, module) DO UPDATE SET level = EXCLUDED.level`,
      [factoryId],
    );
    console.log(`Seeded ${permCount} role-permission cells`);

    for (const g of GRADE_RATE_SEEDS) {
      await client.query(
        `INSERT INTO grade_rates (id, super_rate, normal_rate, effective_date, set_by, factory_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           super_rate = EXCLUDED.super_rate, normal_rate = EXCLUDED.normal_rate,
           effective_date = EXCLUDED.effective_date`,
        [
          g.id,
          g.superRate,
          g.normalRate,
          g.effectiveDate,
          'A. Bandara',
          factoryId,
        ],
      );
    }
    console.log(`Seeded ${GRADE_RATE_SEEDS.length} grade-rate versions`);

    for (const s of SETTING_SEEDS) {
      // platform keys in system_settings; the rest are the factory's own (F8a)
      await client.query(
        isPlatformSettingKey(s.key)
          ? `INSERT INTO system_settings (key, value, updated_by)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
          : `INSERT INTO factory_settings (factory_id, key, value, updated_by)
             VALUES ($4, $1, $2::jsonb, $3)
             ON CONFLICT (factory_id, key) DO UPDATE SET value = EXCLUDED.value`,
        isPlatformSettingKey(s.key)
          ? [s.key, JSON.stringify(s.value), 'A. Bandara']
          : [s.key, JSON.stringify(s.value), 'A. Bandara', factoryId],
      );
    }
    console.log(`Seeded ${SETTING_SEEDS.length} system settings`);

    for (const a of AUDIT_LOG_SEEDS) {
      await client.query(
        `INSERT INTO audit_logs (id, created_at, user_name, role, action, module, record, record_href, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [
          a.id,
          a.createdAt,
          a.userName,
          a.role,
          a.action,
          a.module,
          a.record,
          a.recordHref,
          a.details,
        ],
      );
    }
    console.log(`Seeded ${AUDIT_LOG_SEEDS.length} audit-log baseline rows`);

    // Pay history (Administration-Addendum §6): the same backfill as migration
    // 2026-11-15-pay-rates.sql — each role's most common rate set is its default, and an employee
    // whose rates differ gets an override, all effective 2019-01-01. Idempotent.
    await client.query(
      `INSERT INTO pay_rates (factory_id, scope, role, effective_date, day_rate, day_ot_rate, night_rate, night_ot_rate, reason, set_by, source)
       SELECT $1, 'role', m.role, DATE '2019-01-01', m.day_rate, m.day_ot_rate, m.night_rate, m.night_ot_rate,
              'Rates on record when pay history started', 'seed', 'migration'
         FROM (SELECT role, day_rate, day_ot_rate, night_rate, night_ot_rate,
                      row_number() OVER (PARTITION BY role ORDER BY count(*) DESC, min(id)) AS rk
                 FROM employees
                WHERE coalesce(factory_id, $1) = $1
                GROUP BY role, day_rate, day_ot_rate, night_rate, night_ot_rate) m
        WHERE m.rk = 1
          AND NOT EXISTS (SELECT 1 FROM pay_rates p WHERE p.scope = 'role' AND p.role = m.role AND p.factory_id = $1)`,
      [factoryId],
    );
    await client.query(
      `INSERT INTO pay_rates (scope, employee_id, effective_date, day_rate, day_ot_rate, night_rate, night_ot_rate, reason, set_by, source)
       SELECT 'employee', e.id, DATE '2019-01-01', e.day_rate, e.day_ot_rate, e.night_rate, e.night_ot_rate,
              'Rates on record when pay history started (different from the role rate)', 'seed', 'migration'
         FROM employees e
         JOIN pay_rates r ON r.scope = 'role' AND r.role = e.role AND r.effective_date = DATE '2019-01-01'
                         AND r.factory_id = $1
        WHERE coalesce(e.factory_id, $1) = $1
          AND (e.day_rate, e.day_ot_rate, e.night_rate, e.night_ot_rate)
              IS DISTINCT FROM (r.day_rate, r.day_ot_rate, r.night_rate, r.night_ot_rate)
          AND NOT EXISTS (SELECT 1 FROM pay_rates p WHERE p.scope = 'employee' AND p.employee_id = e.id)`,
      [factoryId],
    );
    console.log("Seeded pay history from the employees' rates");

    // Weight complaints (#208): the two seeded mismatch banners point at real complaints,
    // raised by the Officer from the portal; the older one was resolved by the Administrator.
    const officerId = await staffId(client, {
      phone: SEED_USERS.find((u) => u.role === 'factory_officer')!.phone,
    });
    const adminId = await staffId(client, {
      phone: SEED_USERS.find((u) => u.role === 'factory_admin')!.phone,
    });
    await seedComplaint(client, factoryId, {
      deliveryId: 'HT-2026-0716',
      description:
        'Owner reported 152 kg at pickup; agent recorded 145 kg. Complaint open.',
      raisedBy: { userId: officerId },
      raisedAt: '2026-07-16T11:05:00+05:30',
    });
    await seedComplaint(client, factoryId, {
      deliveryId: 'GV-2023-0912',
      description: 'Owner reported 330 kg at pickup; agent recorded 320 kg.',
      raisedBy: { userId: officerId },
      raisedAt: '2023-09-12T12:00:00+05:30',
      steps: [
        {
          kind: 'resolved',
          userId: adminId,
          at: '2023-09-14T10:00:00+05:30',
          note: 'Checked with the owner: their home scale read 10 kg high. Weights stay as recorded.',
        },
      ],
    });
    console.log('Seeded 2 weight complaints');
    // plain SQL above doesn't pass through FactoryStampSubscriber
    await stampSeededRows(client, factoryId);
    // #192: an item for each fertilizer and beneficiary name seeded above
    const items = await seedSupplyItemsFromNames(client);
    console.log(`Seeded ${items} supply items`);
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
