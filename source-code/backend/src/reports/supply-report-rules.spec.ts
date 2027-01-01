import { resolvePeriod } from './collection-report-rules';
import {
  batchReceipts,
  buildSupplyReport,
  r2,
  type BatchInput,
  type DeliveryInput,
  type MovementInput,
  type PositionInput,
  type RequestInput,
} from './supply-report-rules';

/** RPT-05 (#174): supplied kg per batch, never twice; distribution; the beneficiary kind. */

const TODAY = '2026-12-30';
const NOVEMBER = resolvePeriod({ month: '2026-11' }, TODAY);

let seq = 0;
const batch = (b: Partial<BatchInput> & { id: number }): BatchInput => ({
  ref: `FB-${String(b.id).padStart(4, '0')}`,
  item: 'Urea',
  category: 'Fertilizer',
  unit: 'kg',
  quantityKg: 0,
  receivedDate: '2026-11-02',
  supplier: 'Agri Co',
  lotNumber: null,
  ...b,
});
const move = (
  m: Partial<MovementInput> &
    Pick<MovementInput, 'batchId' | 'type' | 'quantityKg'>,
): MovementInput => ({
  id: ++seq,
  date: '2026-11-10',
  linkedRequestId: null,
  estateId: null,
  destination: null,
  supplier: null,
  notes: null,
  writeOffReason: null,
  ...m,
});
const receipt = (batchId: number, kg: number, date = '2026-11-02') =>
  move({
    batchId,
    type: 'Incoming',
    quantityKg: kg,
    date,
    notes: 'Registered batch',
  });
const handover = (batchId: number, kg: number, requestId = 1) =>
  move({
    batchId,
    type: 'Outgoing',
    quantityKg: kg,
    linkedRequestId: requestId,
    estateId: 1,
  });
const giveBack = (batchId: number, kg: number, requestId = 1) =>
  move({
    batchId,
    type: 'Incoming',
    quantityKg: kg,
    linkedRequestId: requestId,
    estateId: 1,
  });
const writeOff = (batchId: number, kg: number) =>
  move({
    batchId,
    type: 'Write-off',
    quantityKg: kg,
    writeOffReason: 'expired',
  });

const request = (r: Partial<RequestInput> & { id: number }): RequestInput => ({
  ref: `FR-2026-${String(r.id).padStart(4, '0')}`,
  item: 'Urea',
  estateId: 1,
  status: 'Delivered',
  requestedDate: '2026-11-03',
  quantityKg: 100,
  approvedKg: 100,
  deliveredKg: 100,
  ratePerKg: 90,
  ...r,
});
const delivery = (
  d: Partial<DeliveryInput> & { id: number; requestId: number },
): DeliveryInput => ({
  attemptNo: 1,
  date: '2026-11-12',
  outcome: 'delivered',
  deliveredKg: 100,
  agentName: 'N. Perera',
  ...d,
});
const estates = [
  { id: 1, name: 'Green Valley Estate', routeId: 1, routeName: 'Route 1' },
  { id: 2, name: 'Hilltop Estate', routeId: 2, routeName: 'Route 2' },
];

function report(over: Partial<Parameters<typeof buildSupplyReport>[0]> = {}) {
  return buildSupplyReport({
    kind: 'fertilizer',
    period: NOVEMBER,
    today: TODAY,
    filters: {},
    batches: [],
    movements: [],
    requests: [],
    deliveries: [],
    estates,
    positions: [],
    ...over,
  });
}

describe('batchReceipts — supplied kg, never counted twice', () => {
  it('a new batch: its "Register batch" movement, nothing worked out', () => {
    const b = batch({ id: 1, quantityKg: 380 });
    const rows = batchReceipts(b, [receipt(1, 500), handover(1, 120)]);
    expect(rows).toEqual([
      expect.objectContaining({
        kg: 500,
        source: 'movement',
        date: '2026-11-02',
      }),
    ]);
  });

  it('an old batch (registered before the movement existed): worked out from the ledger', () => {
    // registered with 700, then 120 handed over and 30 written off → 550 today
    const b = batch({ id: 2, quantityKg: 550 });
    const rows = batchReceipts(b, [handover(2, 120), writeOff(2, 30)]);
    expect(rows).toEqual([
      expect.objectContaining({
        kg: 700,
        source: 'worked_out',
        date: b.receivedDate,
      }),
    ]);
  });

  it('an old batch with a return: the return comes off what went out', () => {
    // 400 registered; 150 handed over, 50 came back → 300 today
    const b = batch({ id: 3, quantityKg: 300 });
    const rows = batchReceipts(b, [handover(3, 150), giveBack(3, 50)]);
    expect(rows[0]).toMatchObject({ kg: 400, source: 'worked_out' });
  });

  it('a return is never a receipt: a new batch with a return still counts only its registration', () => {
    const b = batch({ id: 4, quantityKg: 450 });
    const rows = batchReceipts(b, [
      receipt(4, 500),
      handover(4, 100),
      giveBack(4, 50),
    ]);
    expect(rows.map((r) => [r.kg, r.source])).toEqual([[500, 'movement']]);
  });

  it('an old batch with a write-off only', () => {
    const b = batch({ id: 5, quantityKg: 0 });
    expect(batchReceipts(b, [writeOff(5, 250)])[0]).toMatchObject({
      kg: 250,
      source: 'worked_out',
    });
  });

  it('impossible ledger (more came back than ever was there): unknown, never a guess', () => {
    const b = batch({ id: 6, quantityKg: 0 });
    expect(batchReceipts(b, [giveBack(6, 40)])[0]).toMatchObject({
      kg: null,
      source: 'unknown',
    });
    expect(batchReceipts(batch({ id: 7, quantityKg: 0 }), [])[0]).toMatchObject(
      {
        kg: null,
        source: 'unknown',
      },
    );
  });

  it('a restock is a receipt: a batch with receipt movements uses only those', () => {
    const b = batch({ id: 8, quantityKg: 800 });
    const rows = batchReceipts(b, [
      receipt(8, 500, '2026-11-02'),
      move({
        batchId: 8,
        type: 'Incoming',
        quantityKg: 300,
        date: '2026-11-20',
        supplier: 'B',
      }),
    ]);
    expect(rows.map((r) => [r.date, r.kg, r.source])).toEqual([
      ['2026-11-02', 500, 'movement'],
      ['2026-11-20', 300, 'movement'],
    ]);
  });

  it('identity: everything supplied − out + returns − write-offs = today’s kg in the batches', () => {
    const batches = [
      batch({ id: 10, quantityKg: 380 }), // new: 500 in, 120 out
      batch({ id: 11, quantityKg: 550 }), // old: worked out 700
      batch({ id: 12, quantityKg: 300 }), // old with a return
      batch({ id: 13, quantityKg: 0 }), // old, written off
      batch({ id: 14, quantityKg: 450 }), // new with a return
    ];
    const movements = [
      receipt(10, 500),
      handover(10, 120),
      handover(11, 120),
      writeOff(11, 30),
      handover(12, 150),
      giveBack(12, 50),
      writeOff(13, 250),
      receipt(14, 500),
      handover(14, 100),
      giveBack(14, 50),
    ];
    const supplied = batches
      .flatMap((b) => batchReceipts(b, movements))
      .reduce((s, r) => s + (r.kg ?? 0), 0);
    const sum = (pred: (m: MovementInput) => boolean) =>
      movements.filter(pred).reduce((s, m) => s + m.quantityKg, 0);
    const out = sum((m) => m.type === 'Outgoing');
    const back = sum(
      (m) => m.type === 'Incoming' && m.linkedRequestId !== null,
    );
    const off = sum((m) => m.type === 'Write-off');
    expect(r2(supplied - out + back - off)).toBe(
      r2(batches.reduce((s, b) => s + b.quantityKg, 0)),
    );
  });
});

describe('buildSupplyReport', () => {
  const positions: PositionInput[] = [
    {
      item: 'Urea',
      category: 'Fertilizer',
      onHand: 380,
      committed: 0,
      available: 380,
      expiredKg: 0,
      status: 'Healthy',
    },
    {
      item: 'Rice',
      category: 'Beneficiary',
      onHand: 1500,
      committed: 250,
      available: 1250,
      expiredKg: 0,
      status: 'Healthy',
    },
  ];
  const batches = [
    batch({ id: 1, quantityKg: 380 }),
    batch({ id: 2, item: 'Rice', category: 'Beneficiary', quantityKg: 1500 }),
    batch({ id: 3, quantityKg: 200, receivedDate: '2026-10-01' }), // old, in October
  ];
  const movements = [receipt(1, 500), handover(1, 120), receipt(2, 1500)];
  const requests = [
    request({ id: 1 }),
    request({
      id: 2,
      estateId: 2,
      status: 'Requested',
      approvedKg: null,
      deliveredKg: 0,
      quantityKg: 60,
    }),
    request({
      id: 3,
      item: 'Rice',
      status: 'Approved',
      quantityKg: 250,
      approvedKg: 250,
      deliveredKg: 0,
      ratePerKg: 210,
    }),
    request({ id: 4, requestedDate: '2026-10-20', deliveredKg: 40 }), // October request
  ];
  const deliveries = [
    delivery({ id: 1, requestId: 1, deliveredKg: 100 }),
    delivery({ id: 2, requestId: 4, deliveredKg: 40, date: '2026-10-25' }),
    delivery({
      id: 3,
      requestId: 4,
      attemptNo: 2,
      outcome: 'failed',
      deliveredKg: 0,
    }),
  ];
  const base = { batches, movements, requests, deliveries, positions };

  it('fertilizer: November supply, deliveries, requests, value, and today from the stock page', () => {
    const r = report(base);
    expect(r.items).toEqual(['Urea']);
    expect(r.totals).toMatchObject({
      suppliedKg: 500, // the October batch is outside the period
      deliveredKg: 100,
      deliveries: 1,
      issuedToAgentsKg: 120,
      requests: 2,
      requestedKg: 160,
      approvedKg: 100,
      valueRs: 9000,
    });
    expect(r.byItem[0]).toMatchObject({
      item: 'Urea',
      today: { onHand: 380, available: 380 },
    });
    expect(
      r.byEstate.map((e) => [e.estateName, e.requests, e.deliveredKg]),
    ).toEqual([
      ['Green Valley Estate', 1, 100],
      ['Hilltop Estate', 1, 0],
    ]);
    expect(r.noDistribution).toBe(false);
  });

  it('beneficiary: only beneficiary items; nothing distributed is said, never invented', () => {
    const r = report({ ...base, kind: 'beneficiary' });
    expect(r.items).toEqual(['Rice']);
    expect(r.totals).toMatchObject({
      suppliedKg: 1500,
      deliveredKg: 0,
      requests: 1,
      requestedKg: 250,
    });
    expect(r.deliveries).toEqual([]);
    expect(r.noDistribution).toBe(true);
    expect(r.everDistributed).toBe(false);
    expect(r.byItem[0].today).toMatchObject({ onHand: 1500, committed: 250 });
  });

  it('a worked-out batch is flagged, and an unknown one is counted but adds no kg', () => {
    const r = report({
      ...base,
      batches: [
        ...batches,
        batch({ id: 20, quantityKg: 90, receivedDate: '2026-11-05' }),
        batch({ id: 21, quantityKg: 0, receivedDate: '2026-11-06' }),
      ],
    });
    expect(r.totals).toMatchObject({
      suppliedKg: 590,
      workedOutKg: 90,
      unknownBatches: 1,
    });
    expect(r.receipts.map((x) => [x.batchRef, x.source])).toEqual([
      ['FB-0001', 'movement'],
      ['FB-0020', 'worked_out'],
      ['FB-0021', 'unknown'],
    ]);
  });

  it('estate and route filters narrow requests and deliveries; supply stays factory-wide', () => {
    const r = report({ ...base, filters: { routeId: 2 } });
    expect(r.totals).toMatchObject({
      requests: 1,
      deliveredKg: 0,
      suppliedKg: 500,
    });
    expect(r.supplyIsFactoryWide).toBe(true);
    const e = report({ ...base, filters: { estateId: 1 } });
    expect(e.byEstate.map((x) => x.estateName)).toEqual([
      'Green Valley Estate',
    ]);
  });

  it('a partial delivery counts what reached the owner; a failed attempt counts nothing', () => {
    const r = report({
      ...base,
      // the request shows the 60 kg that reached the owner
      requests: [request({ id: 1, deliveredKg: 60 }), ...requests.slice(1)],
      deliveries: [
        delivery({ id: 1, requestId: 1, outcome: 'partial', deliveredKg: 60 }),
        delivery({
          id: 2,
          requestId: 1,
          attemptNo: 2,
          outcome: 'failed',
          deliveredKg: 0,
        }),
      ],
    });
    expect(r.totals).toMatchObject({
      deliveredKg: 60,
      deliveries: 1,
      valueRs: 5400,
    });
  });

  it('delivered kg a request shows with no attempt: dated by its handover, or undated', () => {
    // FR 5: 120 kg delivered on the request, no attempt; handed over on 2026-11-20
    // FR 6: 30 kg delivered on the request, no attempt and no handover
    const r = report({
      ...base,
      requests: [
        ...requests,
        request({ id: 5, deliveredKg: 120 }),
        request({ id: 6, deliveredKg: 30 }),
      ],
      movements: [
        ...movements,
        move({
          batchId: 1,
          type: 'Outgoing',
          quantityKg: 120,
          linkedRequestId: 5,
          estateId: 1,
          date: '2026-11-20',
        }),
      ],
    });
    expect(
      r.deliveries.map((d) => [d.requestRef, d.date, d.kg, d.source]),
    ).toEqual([
      ['FR-2026-0001', '2026-11-12', 100, 'attempt'],
      ['FR-2026-0005', '2026-11-20', 120, 'request'],
    ]);
    expect(r.totals).toMatchObject({
      deliveredKg: 220,
      undatedDeliveredKg: 30,
    });
  });

  it('all time, delivered kg equals what the request pages show', () => {
    const all = report({
      ...base,
      period: resolvePeriod({ from: '2020-01-01', to: TODAY }, TODAY),
    });
    const shown = requests
      .filter((x) => x.item === 'Urea')
      .reduce((s, x) => s + x.deliveredKg, 0);
    expect(all.totals.deliveredKg + all.totals.undatedDeliveredKg).toBe(shown);
  });

  it('says which period it shows and which months have data, newest first', () => {
    const r = report(base);
    expect(r.period).toMatchObject({
      kind: 'month',
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-30',
    });
    // November (receipts, handover, requests, delivery) and October (old batch, request 4)
    expect(r.monthsWithData).toEqual(['2026-11', '2026-10']);
    const rice = report({ ...base, kind: 'beneficiary' });
    expect(rice.monthsWithData).toEqual(['2026-11']);
  });

  it('an item filter keeps one item', () => {
    const r = report({ ...base, filters: { item: 'Urea' } });
    expect(r.byItem.map((i) => i.item)).toEqual(['Urea']);
    const none = report({ ...base, filters: { item: 'Rice' } });
    expect(none.byItem).toEqual([]);
  });
});

describe('the item list decides the kind (#192 PR 2)', () => {
  const list = [
    { name: 'Urea', kind: 'Fertilizer' as const, category: null, active: true },
    {
      name: 'Dhal',
      kind: 'Beneficiary' as const,
      category: 'Food',
      active: true,
    },
    {
      name: 'Rice',
      kind: 'Beneficiary' as const,
      category: 'Rice',
      active: true,
    },
    {
      name: 'Sugar',
      kind: 'Beneficiary' as const,
      category: 'Food',
      active: false,
    },
  ];

  it('a beneficiary item requested before any is stocked is in the beneficiary report, not the fertilizer one', () => {
    const requests = [
      request({
        id: 7,
        item: 'Dhal',
        status: 'Requested',
        approvedKg: null,
        deliveredKg: 0,
        ratePerKg: null,
      }),
    ];
    const fert = report({ requests, supplyItems: list });
    expect(fert.items).not.toContain('Dhal');
    expect(fert.totals.requests).toBe(0);
    const ben = report({ kind: 'beneficiary', requests, supplyItems: list });
    expect(ben.totals).toMatchObject({ requests: 1, requestedKg: 100 });
    expect(ben.byItem).toEqual([
      expect.objectContaining({ item: 'Dhal', category: 'Food', requests: 1 }),
    ]);
  });

  it('the filter lists the active items of the kind and any with history; a free delivery adds no value', () => {
    const ben = report({
      kind: 'beneficiary',
      supplyItems: list,
      requests: [request({ id: 8, item: 'Sugar', ratePerKg: 0 })],
      deliveries: [delivery({ id: 1, requestId: 8 })],
    });
    // Sugar is inactive but has history; Rice and Dhal are active; Urea is fertilizer
    expect(ben.items).toEqual(['Dhal', 'Rice', 'Sugar']);
    expect(ben.totals).toMatchObject({ deliveredKg: 100, valueRs: 0 });
    // rows only for items with history
    expect(ben.byItem.map((r) => [r.item, r.category])).toEqual([
      ['Sugar', 'Food'],
    ]);
  });

  it('without an item list, the old rule still holds (kind from batches)', () => {
    const r = report({ requests: [request({ id: 9, item: 'Dhal' })] });
    expect(r.items).toEqual(['Dhal']);
    expect(r.byItem[0].category).toBeNull();
  });
});
