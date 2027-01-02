import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { localDate } from '../dispatch/dispatch-map';
import { FertilizerBatchEntity } from '../fertilizer/fertilizer-batch.entity';
import { formatBatchId, formatRequestId } from '../fertilizer/fertilizer-map';
import { factorySeesSql } from '../fertilizer/fertilizer-owner-step';
import { FertilizerService } from '../fertilizer/fertilizer.service';
import { resolvePeriod, type PeriodInput } from './collection-report-rules';
import {
  buildSupplyReport,
  type BatchInput,
  type DeliveryInput,
  type EstateInput,
  type MovementInput,
  type RequestInput,
  type SupplyKind,
  type SupplyReport,
} from './supply-report-rules';

export interface SupplyReportQuery extends PeriodInput {
  kind: SupplyKind;
  item?: string;
  routeId?: number;
  estateId?: number;
}

/** The report, plus the route and estate filter options (this factory's only). */
export type SupplyReportResponse = SupplyReport & {
  options: {
    routes: { id: number; name: string }[];
    estates: EstateInput[];
  };
};

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

/**
 * RPT-05 (#174) — loads one factory's batches, movements, requests and delivery attempts, plus
 * Fertilizer → Stock's own positions for "today", and hands them to `buildSupplyReport`, which
 * owns every figure. Requests are the ones the factory sees (`factorySeesSql`), as on the
 * request pages.
 */
@Injectable()
export class SupplyReportService {
  constructor(
    @InjectRepository(FertilizerBatchEntity)
    private readonly batches: Repository<FertilizerBatchEntity>,
    private readonly fertilizer: FertilizerService,
  ) {}

  async report(
    q: SupplyReportQuery,
    factoryId: number,
    now: Date = new Date(),
  ): Promise<SupplyReportResponse> {
    const today = localDate(now);
    const period = resolvePeriod(q, today);
    const sql = <T>(text: string) =>
      this.batches.manager.query<T[]>(text, [factoryId]);
    const [
      batches,
      movements,
      requests,
      deliveries,
      estates,
      positions,
      supplyItems,
    ] = await Promise.all([
      sql<{
        id: number;
        item: string;
        category: 'Fertilizer' | 'Beneficiary';
        unit: string;
        quantity_kg: string;
        received_date: string;
        supplier: string | null;
        lot_number: string | null;
      }>(
        `SELECT id, item, category, unit, quantity_kg,
                  to_char(received_date, 'YYYY-MM-DD') AS received_date, supplier, lot_number
             FROM fertilizer_batches WHERE factory_id = $1`,
      ),
      sql<{
        id: number;
        batch_id: number;
        type: MovementInput['type'];
        quantity_kg: string;
        date: string;
        linked_request_id: number | null;
        estate_id: number | null;
        destination: string | null;
        supplier: string | null;
        notes: string | null;
        write_off_reason: string | null;
      }>(
        `SELECT m.id, m.batch_id, m.type, m.quantity_kg,
                  to_char(m.movement_date, 'YYYY-MM-DD') AS date, m.linked_request_id,
                  m.estate_id, m.destination, m.supplier, m.notes, m.write_off_reason
             FROM stock_movements m
             JOIN fertilizer_batches b ON b.id = m.batch_id
            WHERE b.factory_id = $1`,
      ),
      sql<{
        id: number;
        item: string;
        estate_id: number;
        status: string;
        created_at: Date;
        quantity_kg: string;
        approved_qty_kg: string | null;
        delivered_qty_kg: string | null;
        rate_per_kg: string | null;
      }>(
        `SELECT r.id, r.item, r.estate_id, r.status, r.created_at, r.quantity_kg,
                  r.approved_qty_kg, r.delivered_qty_kg, r.rate_per_kg
             FROM fertilizer_requests r
            WHERE r.factory_id = $1 AND ${factorySeesSql('r')}`,
      ),
      sql<{
        id: number;
        request_id: number;
        attempt_no: number;
        date: string;
        outcome: DeliveryInput['outcome'];
        delivered_qty_kg: string | null;
        agent_name: string | null;
      }>(
        `SELECT d.id, d.request_id, d.attempt_no,
                  to_char(d.scheduled_date, 'YYYY-MM-DD') AS date, d.outcome,
                  d.delivered_qty_kg, fe.name AS agent_name
             FROM fertilizer_deliveries d
             JOIN fertilizer_requests r ON r.id = d.request_id
             LEFT JOIN collection_agents ca ON ca.id = d.pickup_agent_id
             LEFT JOIN factory_employees fe ON fe.id = ca.employee_id
            WHERE r.factory_id = $1 AND ${factorySeesSql('r')}`,
      ),
      // the estates this factory works with, on this factory's route (latest link first)
      sql<{
        id: number;
        name: string;
        route_id: number | null;
        route_name: string | null;
      }>(
        `SELECT DISTINCT ON (e.id) e.id, e.name, m.route_id, ro.name AS route_name
             FROM estate_factory_memberships m
             JOIN estates e ON e.id = m.estate_id
             LEFT JOIN routes ro ON ro.id = m.route_id
            WHERE m.factory_id = $1
            ORDER BY e.id, (m.status = 'approved') DESC, m.id DESC`,
      ),
      this.fertilizer.listPositions(factoryId, now),
      sql<{
        name: string;
        kind: 'Fertilizer' | 'Beneficiary';
        category: string | null;
        active: boolean;
      }>(
        `SELECT name, kind, category, active FROM supply_items WHERE factory_id = $1`,
      ),
    ]);

    const estateRows: EstateInput[] = estates.map((e) => ({
      id: e.id,
      name: e.name,
      routeId: e.route_id,
      routeName: e.route_name,
    }));
    const report = buildSupplyReport({
      kind: q.kind,
      period,
      today,
      filters: { item: q.item, routeId: q.routeId, estateId: q.estateId },
      batches: batches.map(
        (b): BatchInput => ({
          id: b.id,
          ref: formatBatchId(b.id),
          item: b.item,
          category: b.category,
          unit: b.unit,
          quantityKg: num(b.quantity_kg),
          receivedDate: b.received_date,
          supplier: b.supplier,
          lotNumber: b.lot_number,
        }),
      ),
      movements: movements.map(
        (m): MovementInput => ({
          id: m.id,
          batchId: m.batch_id,
          type: m.type,
          quantityKg: num(m.quantity_kg),
          date: m.date,
          linkedRequestId: m.linked_request_id,
          estateId: m.estate_id,
          destination: m.destination,
          supplier: m.supplier,
          notes: m.notes,
          writeOffReason: m.write_off_reason,
        }),
      ),
      requests: requests.map(
        (r): RequestInput => ({
          id: r.id,
          ref: formatRequestId(r.id, r.created_at),
          item: r.item,
          estateId: r.estate_id,
          status: r.status,
          // the same date the request pages show (fertilizer-view.service)
          requestedDate: r.created_at.toISOString().slice(0, 10),
          quantityKg: num(r.quantity_kg),
          approvedKg: numOrNull(r.approved_qty_kg),
          deliveredKg: num(r.delivered_qty_kg),
          ratePerKg: numOrNull(r.rate_per_kg),
        }),
      ),
      deliveries: deliveries.map(
        (d): DeliveryInput => ({
          id: d.id,
          requestId: d.request_id,
          attemptNo: d.attempt_no,
          date: d.date,
          outcome: d.outcome,
          deliveredKg: num(d.delivered_qty_kg),
          agentName: d.agent_name,
        }),
      ),
      estates: estateRows,
      positions,
      supplyItems,
    });

    const routes = [
      ...new Map(
        estateRows
          .filter((e) => e.routeId !== null)
          .map((e) => [
            e.routeId!,
            { id: e.routeId!, name: e.routeName ?? '' },
          ]),
      ).values(),
    ].sort((a, b) => a.name.localeCompare(b.name));
    return {
      ...report,
      options: {
        routes,
        estates: [...estateRows].sort((a, b) => a.name.localeCompare(b.name)),
      },
    };
  }
}
