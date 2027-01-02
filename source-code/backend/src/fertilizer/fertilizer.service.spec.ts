import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { daysFromToday } from '../testing/test-dates';
import type { AppRole } from '../auth/role-map';
import type { RecordMovementDto } from './dto/record-movement.dto';
import { formatBatchId } from './fertilizer-map';
import {
  buildFertilizerHarness,
  NOW,
  officer,
  TODAY,
} from './testing/fertilizer-harness';

/** FERT-01/02/03 — batches, stock movements and the position arithmetic. */
const asActor = (a: { name: string; role: string; factoryId?: number }) => ({
  name: a.name,
  role: a.role as AppRole,
  factoryId: a.factoryId ?? 1,
});
const managerActor = {
  name: 'R. Jayasuriya',
  role: 'Manager' as AppRole,
  factoryId: 1,
};

function outgoing(
  batchId: string,
  qty: number,
  extra: Partial<RecordMovementDto> = {},
): RecordMovementDto {
  return {
    type: 'Outgoing',
    batchId,
    quantityKg: qty,
    date: TODAY,
    destination: 'Green Valley Estate',
    ...extra,
  };
}

describe('FertilizerService', () => {
  describe('listPositions — the stock arithmetic', () => {
    it('On Hand = live batches; Committed = active FEFO allocations; Requested is pending demand', async () => {
      const h = buildFertilizerHarness();
      h.permanent(1, 1);
      h.batch({ qty: 700, expiry: '2027-01-01' });
      h.batch({ qty: 120, expiry: '2026-07-04' }); // expired — not on hand
      const approved = await h.request(400);
      await h.requestService.decide(
        approved,
        { decision: 'approve' },
        officer,
        NOW,
      );
      await h.request(300); // still Requested

      expect(await h.position()).toMatchObject({
        onHand: 700,
        committed: 400,
        available: 300,
        pendingDemand: 300,
        status: 'Healthy',
      });
    });

    it('goes negative when committed stock has since expired — a shortfall to resolve', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 500, expiry: '2027-01-01' });
      const id = await h.request(400);
      await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
      b.expiryDate = '2026-10-01'; // the batch expires before pickup
      expect(await h.position()).toMatchObject({
        onHand: 0,
        committed: 400,
        available: -400,
        status: 'Short',
      });
    });

    it('excludes (legacy) discarded batches from on-hand', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 500, expiry: '2027-01-01' });
      b.discarded = true;
      expect(await h.position()).toMatchObject({ onHand: 0 });
    });
  });

  describe('recordMovement — Incoming', () => {
    it('rejects Manager (data-driven fertilizer: view)', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 100, expiry: '2027-01-01' });
      await expect(
        h.stock.recordMovement(
          {
            type: 'Incoming',
            batchId: formatBatchId(b.id),
            quantityKg: 10,
            date: TODAY,
            unitCost: 160,
          },
          managerActor,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('restocks an existing batch', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 100, expiry: '2027-01-01' });
      await h.stock.recordMovement(
        {
          type: 'Incoming',
          batchId: formatBatchId(b.id),
          quantityKg: 50,
          date: TODAY,
          unitCost: 160,
        },
        asActor(officer),
      );
      expect(b.quantityKg).toBe('150');
    });

    it('creates a new batch when no batchId is given', async () => {
      const h = buildFertilizerHarness();
      const m = await h.stock.recordMovement(
        {
          type: 'Incoming',
          quantityKg: 250,
          date: TODAY,
          unitCost: 42.5,
          item: 'Dolomite',
          expiryDate: '2027-06-01',
          lotNumber: 'LOT-D-1',
        },
        asActor(officer),
      );
      expect(m.type).toBe('Incoming');
      expect(m.unitCost).toBe(42.5);
      expect(h.batches.rows).toEqual([
        expect.objectContaining({ item: 'Dolomite', quantityKg: '250' }),
      ]);
    });

    it('rejects restocking a discarded batch', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 100, expiry: '2027-01-01' });
      b.discarded = true;
      await expect(
        h.stock.recordMovement(
          {
            type: 'Incoming',
            batchId: formatBatchId(b.id),
            quantityKg: 10,
            date: TODAY,
            unitCost: 160,
          },
          asActor(officer),
        ),
      ).rejects.toThrow(/discarded/);
    });

    it('requires the unit cost paid (Finance-Reports-Addendum §5)', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 100, expiry: '2027-01-01' });
      await expect(
        h.stock.recordMovement(
          {
            type: 'Incoming',
            batchId: formatBatchId(b.id),
            quantityKg: 10,
            date: TODAY,
          },
          asActor(officer),
        ),
      ).rejects.toThrow(/unit cost/);
      expect(b.quantityKg).toBe('100');
    });
  });

  describe('recordMovement — Outgoing (ad-hoc only)', () => {
    it('refuses a request-linked dispatch — requests leave through their delivery handover', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 500, expiry: daysFromToday(365) });
      await expect(
        h.stock.recordMovement(
          outgoing(formatBatchId(b.id), 100, { linkedRequest: 'FR-2026-0001' }),
          asActor(officer),
        ),
      ).rejects.toThrow(/delivery/);
    });

    it('never dips into stock committed to approved requests', async () => {
      const h = buildFertilizerHarness();
      h.permanent(1, 1);
      const b = h.batch({ qty: 500, expiry: daysFromToday(365) });
      const id = await h.request(400);
      await h.requestService.decide(id, { decision: 'approve' }, officer, NOW);
      await expect(
        h.stock.recordMovement(
          outgoing(formatBatchId(b.id), 150),
          asActor(officer),
        ),
      ).rejects.toThrow(/Only 100 kg of this batch is free/);
      await h.stock.recordMovement(
        outgoing(formatBatchId(b.id), 100),
        asActor(officer),
      );
      expect(b.quantityKg).toBe('400');
    });

    it('rejects a movement with no destination or no batch', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 500, expiry: '2027-01-01' });
      await expect(
        h.stock.recordMovement(
          outgoing(formatBatchId(b.id), 10, { destination: undefined }),
          asActor(officer),
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        h.stock.recordMovement(
          outgoing(undefined as unknown as string, 10),
          asActor(officer),
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('writes a charge for an ad-hoc dispatch billed to an estate, none without a rate', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 500, expiry: daysFromToday(365) });
      await h.stock.recordMovement(
        outgoing(formatBatchId(b.id), 10),
        asActor(officer),
      );
      expect(h.charges.rows).toHaveLength(0);
      await h.stock.recordMovement(
        outgoing(formatBatchId(b.id), 20, {
          estateId: 'EST-0002',
          ratePerKg: 90,
        }),
        asActor(officer),
      );
      expect(h.charges.rows).toEqual([
        expect.objectContaining({
          estateId: 2,
          fertilizerRequestId: null,
          totalCharge: '1800',
        }),
      ]);
    });
  });

  describe('createBatch — Register batch keeps its starting kg (#174)', () => {
    const dto = {
      item: 'Urea Fertilizer',
      category: 'Fertilizer' as const,
      quantityKg: 600,
      unit: 'kg' as const,
      receivedDate: '2026-10-05',
      expiryDate: '2027-10-01',
      supplier: 'Agri Co',
    };

    it('writes the batch and exactly one Incoming movement with the starting kg, no unit cost', async () => {
      const h = buildFertilizerHarness();
      const b = await h.stock.createBatch(dto, asActor(officer));
      expect(h.batches.rows).toHaveLength(1);
      expect(h.movements.rows).toEqual([
        expect.objectContaining({
          batchId: h.batches.rows[0].id,
          type: 'Incoming',
          quantityKg: '600',
          movementDate: '2026-10-05',
          linkedRequestId: null,
          unitCost: null,
          supplier: 'Agri Co',
          notes: 'Registered batch',
        }),
      ]);
      expect(b.id).toBe(formatBatchId(h.batches.rows[0].id));
    });

    it('rolls the batch back when its movement cannot be written', async () => {
      const h = buildFertilizerHarness();
      jest
        .spyOn(h.movements, 'save')
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(h.stock.createBatch(dto, asActor(officer))).rejects.toThrow(
        'disk full',
      );
      expect(h.batches.rows).toEqual([]);
      expect(h.movements.rows).toEqual([]);
    });

    it('a restock through Record incoming adds its own movement only', async () => {
      const h = buildFertilizerHarness();
      const b = await h.stock.createBatch(dto, asActor(officer));
      await h.stock.recordMovement(
        {
          type: 'Incoming',
          batchId: b.id,
          quantityKg: 100,
          date: TODAY,
          unitCost: 80,
        },
        asActor(officer),
      );
      expect(h.movements.rows.map((m) => [m.quantityKg, m.notes])).toEqual([
        ['600', 'Registered batch'],
        ['100', null],
      ]);
    });
  });

  describe('writeOffBatch', () => {
    it('rejects Manager (needs fertilizer: edit)', async () => {
      const h = buildFertilizerHarness();
      const b = h.batch({ qty: 100, expiry: '2026-10-01' });
      await expect(
        h.stock.writeOffBatch(
          formatBatchId(b.id),
          { reason: 'expired' },
          managerActor,
          NOW,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('not found', () => {
    it('rejects an unknown or malformed batch id', async () => {
      const h = buildFertilizerHarness();
      await expect(h.stock.getBatch('FB-9999', 1)).rejects.toThrow(
        NotFoundException,
      );
      await expect(h.stock.getBatch('nonsense', 1)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
