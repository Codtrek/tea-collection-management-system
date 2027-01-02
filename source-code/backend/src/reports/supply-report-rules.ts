import { inRange, type ResolvedPeriod } from './collection-report-rules';

/**
 * RPT-05 Fertilizer and beneficiary item supply and distribution (#174). Pure: the service loads
 * one factory's rows and this works out every figure, so the page computes none of it.
 *
 * Supplied: a batch's receipt movements (Incoming, not a return) when it has any. A batch
 * registered before "Register batch" wrote one has none: its starting kg is worked out from the
 * ledger (today's kg + what went out + what was written off − what came back), marked "worked
 * out", or "unknown" when that comes out impossible. A batch is never counted twice.
 */

export type SupplyKind = 'fertilizer' | 'beneficiary';
export const KIND_CATEGORY: Record<SupplyKind, 'Fertilizer' | 'Beneficiary'> = {
  fertilizer: 'Fertilizer',
  beneficiary: 'Beneficiary',
};

export interface BatchInput {
  id: number;
  ref: string;
  item: string;
  category: 'Fertilizer' | 'Beneficiary';
  unit: string;
  /** today's kg */
  quantityKg: number;
  receivedDate: string;
  supplier: string | null;
  lotNumber: string | null;
}

export interface MovementInput {
  id: number;
  batchId: number;
  type: 'Incoming' | 'Outgoing' | 'Write-off';
  quantityKg: number;
  date: string;
  /** set on a request's handover (Outgoing) and on a return to the factory (Incoming) */
  linkedRequestId: number | null;
  estateId: number | null;
  destination: string | null;
  supplier: string | null;
  notes: string | null;
  writeOffReason: string | null;
}

export interface RequestInput {
  id: number;
  ref: string;
  item: string;
  estateId: number;
  status: string;
  requestedDate: string;
  quantityKg: number;
  approvedKg: number | null;
  deliveredKg: number;
  ratePerKg: number | null;
}

export interface DeliveryInput {
  id: number;
  requestId: number;
  attemptNo: number;
  date: string;
  outcome: 'delivered' | 'partial' | 'failed' | null;
  deliveredKg: number;
  agentName: string | null;
}

export interface EstateInput {
  id: number;
  name: string;
  routeId: number | null;
  routeName: string | null;
}

export interface PositionInput {
  item: string;
  category: 'Fertilizer' | 'Beneficiary';
  onHand: number;
  committed: number;
  available: number;
  expiredKg: number;
  status: string;
}

/** #192: one item of the factory's item list (active or not) */
export interface SupplyItemInput {
  name: string;
  kind: 'Fertilizer' | 'Beneficiary';
  /** a beneficiary item's category (Food, Rice, Other); null for fertilizer */
  category: string | null;
  active: boolean;
}

export interface SupplyFilters {
  item?: string;
  routeId?: number;
  estateId?: number;
}

export type ReceiptSource = 'movement' | 'worked_out' | 'unknown';

export interface ReceiptRow {
  date: string;
  batchRef: string;
  item: string;
  unit: string;
  supplier: string | null;
  lotNumber: string | null;
  /** null when unknown */
  kg: number | null;
  source: ReceiptSource;
}

export interface DeliveryRow {
  date: string;
  requestRef: string;
  estateName: string;
  routeName: string | null;
  item: string;
  kg: number;
  outcome: 'delivered' | 'partial';
  agentName: string | null;
  valueRs: number | null;
  /**
   * attempt: a recorded delivery attempt. request: kg the request shows as delivered with no
   * attempt recorded (older data), dated by its handover to the agent.
   */
  source: 'attempt' | 'request';
}

export interface ItemRow {
  item: string;
  /** #192 PR 2: the item's category from the item list (beneficiary items); null if none */
  category: string | null;
  suppliedKg: number;
  /** of which worked out (batches registered before their receipt was recorded) */
  workedOutKg: number;
  unknownBatches: number;
  deliveredKg: number;
  adHocKg: number;
  writtenOffKg: number;
  returnedKg: number;
  requests: number;
  requestedKg: number;
  approvedKg: number;
  /** Fertilizer → Stock's figures for today; null when the item has no batches */
  today: {
    onHand: number;
    committed: number;
    available: number;
    expiredKg: number;
    status: string;
  } | null;
}

export interface EstateRow {
  estateId: number;
  estateName: string;
  routeName: string | null;
  requests: number;
  requestedKg: number;
  approvedKg: number;
  deliveredKg: number;
  adHocKg: number;
  valueRs: number;
}

export interface SupplyReport {
  kind: SupplyKind;
  period: {
    kind: 'month' | 'custom' | 'thisMonth';
    /** the month key when kind is month/thisMonth */
    month: string | null;
    from: string;
    to: string;
    label: string;
    partial: boolean;
  };
  today: string;
  /** months with any receipt, request, delivery or movement of this kind, newest first */
  monthsWithData: string[];
  filters: SupplyFilters;
  /** the items of this kind, for the filter: the active items of the list and any with history */
  items: string[];
  totals: {
    suppliedKg: number;
    workedOutKg: number;
    unknownBatches: number;
    deliveredKg: number;
    deliveries: number;
    /** delivered kg a request shows with no attempt and no handover: in no period */
    undatedDeliveredKg: number;
    adHocKg: number;
    issuedToAgentsKg: number;
    returnedKg: number;
    writtenOffKg: number;
    requests: number;
    requestedKg: number;
    approvedKg: number;
    /** delivered kg × each request's fixed price (requests without a price add nothing) */
    valueRs: number;
  };
  byItem: ItemRow[];
  byEstate: EstateRow[];
  receipts: ReceiptRow[];
  deliveries: DeliveryRow[];
  /** nothing of this kind was delivered, issued or written off in the period */
  noDistribution: boolean;
  /** anything of this kind ever delivered or issued, in any period */
  everDistributed: boolean;
  /** supply and write-offs belong to the factory, not an estate or route */
  supplyIsFactoryWide: boolean;
}

export const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Each batch's receipts. Its own receipt movements when it has any; otherwise one worked-out
 * row on its received date, or "unknown" when the ledger can't give a positive starting kg.
 */
export function batchReceipts(
  batch: BatchInput,
  movements: readonly MovementInput[],
): ReceiptRow[] {
  const own = movements.filter((m) => m.batchId === batch.id);
  const base = {
    batchRef: batch.ref,
    item: batch.item,
    unit: batch.unit,
    lotNumber: batch.lotNumber,
  };
  const receipts = own.filter(
    (m) => m.type === 'Incoming' && m.linkedRequestId === null,
  );
  if (receipts.length > 0) {
    return receipts.map((m) => ({
      ...base,
      date: m.date,
      supplier: m.supplier ?? batch.supplier,
      kg: r2(m.quantityKg),
      source: 'movement',
    }));
  }
  const sum = (pred: (m: MovementInput) => boolean) =>
    own.filter(pred).reduce((s, m) => s + m.quantityKg, 0);
  const out = sum((m) => m.type === 'Outgoing');
  const writtenOff = sum((m) => m.type === 'Write-off');
  const returned = sum((m) => m.type === 'Incoming');
  const start = r2(batch.quantityKg + out + writtenOff - returned);
  const known = Number.isFinite(start) && start > 0;
  return [
    {
      ...base,
      date: batch.receivedDate,
      supplier: batch.supplier,
      kg: known ? start : null,
      source: known ? 'worked_out' : 'unknown',
    },
  ];
}

export function buildSupplyReport(input: {
  kind: SupplyKind;
  period: ResolvedPeriod;
  today: string;
  filters: SupplyFilters;
  batches: readonly BatchInput[];
  movements: readonly MovementInput[];
  requests: readonly RequestInput[];
  deliveries: readonly DeliveryInput[];
  estates: readonly EstateInput[];
  positions: readonly PositionInput[];
  /** #192 PR 2: the factory's item list; an item's kind comes from here first */
  supplyItems?: readonly SupplyItemInput[];
}): SupplyReport {
  const { kind, period, filters } = input;
  const category = KIND_CATEGORY[kind];

  // An item's kind comes from the factory's item list (#192), else from its batches; an item on
  // neither counts as fertilizer. So a beneficiary item requested before any is stocked is still
  // a beneficiary item.
  const key = (name: string) => name.trim().toLowerCase();
  const listed = new Map(
    (input.supplyItems ?? []).map((i) => [key(i.name), i]),
  );
  const categoryOf = new Map<string, 'Fertilizer' | 'Beneficiary'>();
  for (const b of input.batches) categoryOf.set(b.item, b.category);
  const kindOfItem = (item: string) =>
    listed.get(key(item))?.kind ?? categoryOf.get(item) ?? 'Fertilizer';
  const isKind = (item: string) => kindOfItem(item) === category;
  const withData = [
    ...new Set([
      ...input.batches.map((b) => b.item),
      ...input.requests.map((r) => r.item),
    ]),
  ]
    .filter(isKind)
    .sort((a, b) => a.localeCompare(b));
  const items = [
    ...new Set([
      ...withData,
      ...(input.supplyItems ?? [])
        .filter((i) => i.active && i.kind === category)
        .map((i) => i.name),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const wantItem = (item: string) =>
    isKind(item) && (!filters.item || item === filters.item);

  const estateOf = new Map(input.estates.map((e) => [e.id, e]));
  const wantEstate = (estateId: number | null) => {
    if (filters.estateId === undefined && filters.routeId === undefined)
      return true;
    if (estateId === null) return false;
    if (filters.estateId !== undefined && estateId !== filters.estateId)
      return false;
    if (
      filters.routeId !== undefined &&
      estateOf.get(estateId)?.routeId !== filters.routeId
    )
      return false;
    return true;
  };
  const inPeriod = (date: string) => inRange(date, period);

  const batchOf = new Map(input.batches.map((b) => [b.id, b]));
  const kindBatches = input.batches.filter((b) => wantItem(b.item));
  const kindMoves = input.movements.filter((m) => {
    const b = batchOf.get(m.batchId);
    return !!b && wantItem(b.item);
  });

  // ── supply (factory-wide) ──
  const allReceipts = kindBatches.flatMap((b) =>
    batchReceipts(b, input.movements),
  );
  const receipts = allReceipts
    .filter((r) => inPeriod(r.date))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.batchRef.localeCompare(b.batchRef),
    );

  // ── movements out and back in the period ──
  const periodMoves = kindMoves.filter((m) => inPeriod(m.date));
  const adHoc = periodMoves.filter(
    (m) =>
      m.type === 'Outgoing' &&
      m.linkedRequestId === null &&
      wantEstate(m.estateId),
  );
  const handovers = periodMoves.filter(
    (m) =>
      m.type === 'Outgoing' &&
      m.linkedRequestId !== null &&
      wantEstate(m.estateId),
  );
  const returns = periodMoves.filter(
    (m) =>
      m.type === 'Incoming' &&
      m.linkedRequestId !== null &&
      wantEstate(m.estateId),
  );
  const writeOffs = periodMoves.filter((m) => m.type === 'Write-off');

  // ── requests (made in the period) and deliveries (on a day in the period) ──
  const requestOf = new Map(input.requests.map((r) => [r.id, r]));
  const periodRequests = input.requests.filter(
    (r) =>
      wantItem(r.item) && wantEstate(r.estateId) && inPeriod(r.requestedDate),
  );
  type Delivered = DeliveryInput & { source: 'attempt' | 'request' };
  const attempts: Delivered[] = input.deliveries
    .filter((d) => {
      const r = requestOf.get(d.requestId);
      return (
        !!r &&
        (d.outcome === 'delivered' || d.outcome === 'partial') &&
        d.deliveredKg > 0 &&
        wantItem(r.item) &&
        wantEstate(r.estateId)
      );
    })
    .map((d) => ({ ...d, source: 'attempt' }));
  // What a request shows as delivered beyond its recorded attempts (older data, before attempts
  // were kept): dated by its last handover to the agent; with no handover it has no day at all.
  const gaps: Delivered[] = [];
  let undatedDeliveredKg = 0;
  for (const r of input.requests) {
    if (!wantItem(r.item) || !wantEstate(r.estateId)) continue;
    const viaAttempts = attempts
      .filter((d) => d.requestId === r.id)
      .reduce((s, d) => s + d.deliveredKg, 0);
    const gap = r2(r.deliveredKg - viaAttempts);
    if (gap <= 0) continue;
    const handedOver = input.movements
      .filter((m) => m.type === 'Outgoing' && m.linkedRequestId === r.id)
      .map((m) => m.date)
      .sort();
    const date = handedOver[handedOver.length - 1];
    if (!date) {
      undatedDeliveredKg = r2(undatedDeliveredKg + gap);
      continue;
    }
    gaps.push({
      id: -r.id,
      requestId: r.id,
      attemptNo: 0,
      date,
      outcome: 'delivered',
      deliveredKg: gap,
      agentName: null,
      source: 'request',
    });
  }
  const delivered = [...attempts, ...gaps];
  const periodDelivered = delivered.filter((d) => inPeriod(d.date));
  const valueOf = (d: DeliveryInput) => {
    const rate = requestOf.get(d.requestId)?.ratePerKg;
    return rate === null || rate === undefined
      ? null
      : r2(d.deliveredKg * rate);
  };
  const deliveries: DeliveryRow[] = periodDelivered
    .map((d) => {
      const r = requestOf.get(d.requestId)!;
      const e = estateOf.get(r.estateId);
      return {
        date: d.date,
        requestRef: r.ref,
        estateName: e?.name ?? `Estate ${r.estateId}`,
        routeName: e?.routeName ?? null,
        item: r.item,
        kg: r2(d.deliveredKg),
        outcome: d.outcome as 'delivered' | 'partial',
        agentName: d.agentName,
        valueRs: valueOf(d),
        source: d.source,
      };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.requestRef.localeCompare(b.requestRef),
    );

  const sumKg = <T>(rows: readonly T[], kg: (x: T) => number | null) =>
    r2(rows.reduce((s, x) => s + (kg(x) ?? 0), 0));

  // ── by item ──
  const positionOf = new Map(input.positions.map((p) => [p.item, p]));
  const shownItems = withData.filter(
    (i) => !filters.item || i === filters.item,
  );
  const itemOfMove = (m: MovementInput) => batchOf.get(m.batchId)!.item;
  const byItem: ItemRow[] = shownItems.map((item) => {
    const mine = <T>(rows: readonly T[], itemOf: (x: T) => string) =>
      rows.filter((x) => itemOf(x) === item);
    const rec = mine(receipts, (r) => r.item);
    const reqs = mine(periodRequests, (r) => r.item);
    const p = positionOf.get(item);
    return {
      item,
      category: listed.get(key(item))?.category ?? null,
      suppliedKg: sumKg(rec, (r) => r.kg),
      workedOutKg: sumKg(
        rec.filter((r) => r.source === 'worked_out'),
        (r) => r.kg,
      ),
      unknownBatches: rec.filter((r) => r.source === 'unknown').length,
      deliveredKg: sumKg(
        mine(deliveries, (d) => d.item),
        (d) => d.kg,
      ),
      adHocKg: sumKg(mine(adHoc, itemOfMove), (m) => m.quantityKg),
      writtenOffKg: sumKg(mine(writeOffs, itemOfMove), (m) => m.quantityKg),
      returnedKg: sumKg(mine(returns, itemOfMove), (m) => m.quantityKg),
      requests: reqs.length,
      requestedKg: sumKg(reqs, (r) => r.quantityKg),
      approvedKg: sumKg(reqs, (r) => r.approvedKg),
      today: p
        ? {
            onHand: p.onHand,
            committed: p.committed,
            available: p.available,
            expiredKg: p.expiredKg,
            status: p.status,
          }
        : null,
    };
  });

  // ── by estate ──
  const estateIds = new Set<number>([
    ...periodRequests.map((r) => r.estateId),
    ...periodDelivered.map((d) => requestOf.get(d.requestId)!.estateId),
    ...adHoc.flatMap((m) => (m.estateId === null ? [] : [m.estateId])),
  ]);
  const byEstate: EstateRow[] = [...estateIds]
    .map((estateId) => {
      const e = estateOf.get(estateId);
      const reqs = periodRequests.filter((r) => r.estateId === estateId);
      const dels = periodDelivered.filter(
        (d) => requestOf.get(d.requestId)!.estateId === estateId,
      );
      return {
        estateId,
        estateName: e?.name ?? `Estate ${estateId}`,
        routeName: e?.routeName ?? null,
        requests: reqs.length,
        requestedKg: sumKg(reqs, (r) => r.quantityKg),
        approvedKg: sumKg(reqs, (r) => r.approvedKg),
        deliveredKg: sumKg(dels, (d) => d.deliveredKg),
        adHocKg: sumKg(
          adHoc.filter((m) => m.estateId === estateId),
          (m) => m.quantityKg,
        ),
        valueRs: sumKg(dels, valueOf),
      };
    })
    .sort((a, b) => a.estateName.localeCompare(b.estateName));

  const everDistributed =
    delivered.length > 0 ||
    undatedDeliveredKg > 0 ||
    kindMoves.some((m) => m.type === 'Outgoing' && m.linkedRequestId === null);

  const monthsWithData = [
    ...new Set(
      [
        ...allReceipts.map((r) => r.date),
        ...kindMoves.map((m) => m.date),
        ...delivered.map((d) => d.date),
        ...input.requests
          .filter((r) => wantItem(r.item))
          .map((r) => r.requestedDate),
      ].map((d) => d.slice(0, 7)),
    ),
  ].sort((a, b) => b.localeCompare(a));

  return {
    kind,
    period: {
      kind: period.kind,
      month: period.month,
      from: period.from,
      to: period.to,
      label: period.label,
      partial: period.partial,
    },
    today: input.today,
    monthsWithData,
    filters,
    items,
    totals: {
      suppliedKg: sumKg(receipts, (r) => r.kg),
      workedOutKg: sumKg(
        receipts.filter((r) => r.source === 'worked_out'),
        (r) => r.kg,
      ),
      unknownBatches: receipts.filter((r) => r.source === 'unknown').length,
      deliveredKg: sumKg(deliveries, (d) => d.kg),
      deliveries: deliveries.length,
      undatedDeliveredKg,
      adHocKg: sumKg(adHoc, (m) => m.quantityKg),
      issuedToAgentsKg: sumKg(handovers, (m) => m.quantityKg),
      returnedKg: sumKg(returns, (m) => m.quantityKg),
      writtenOffKg: sumKg(writeOffs, (m) => m.quantityKg),
      requests: periodRequests.length,
      requestedKg: sumKg(periodRequests, (r) => r.quantityKg),
      approvedKg: sumKg(periodRequests, (r) => r.approvedKg),
      valueRs: sumKg(deliveries, (d) => d.valueRs),
    },
    byItem,
    byEstate,
    receipts,
    deliveries,
    noDistribution:
      deliveries.length === 0 && adHoc.length === 0 && writeOffs.length === 0,
    everDistributed,
    supplyIsFactoryWide:
      filters.estateId !== undefined || filters.routeId !== undefined,
  };
}
