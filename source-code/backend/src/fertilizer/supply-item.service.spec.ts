import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { FertilizerBatchEntity } from './fertilizer-batch.entity';
import type { FertilizerItemPriceEntity } from './fertilizer-item-price.entity';
import type { AppRole } from '../auth/role-map';
import { categoryFor, itemKey } from './supply-item-rules';
import {
  admin,
  buildFertilizerHarness,
  manager,
  NOW,
  officer,
  TODAY,
} from './testing/fertilizer-harness';

const newBatch = {
  quantityKg: 100,
  unit: 'kg' as const,
  receivedDate: '2026-10-05',
  expiryDate: '2027-10-01',
};
const factoryB = { ...admin, name: 'B. Admin', factoryId: 2 };
/** the stock service types its actor's role as an AppRole */
const asActor = (a: { name: string; role: string; factoryId?: number }) => ({
  ...a,
  role: a.role as AppRole,
});

describe('supply items (#192)', () => {
  describe('rules', () => {
    it('compares names ignoring capitals and outer spaces', () => {
      expect(itemKey('  Rice ')).toBe(itemKey('rice'));
    });

    it('a fertilizer item has no category; a beneficiary item needs one from the list', () => {
      expect(categoryFor('Fertilizer', undefined)).toEqual({ category: null });
      expect(categoryFor('Fertilizer', 'Food')).toEqual({
        problem: 'A fertilizer item has no category.',
      });
      expect(categoryFor('Beneficiary', 'food')).toEqual({ category: 'Food' });
      expect(categoryFor('Beneficiary', '')).toHaveProperty('problem');
      expect(categoryFor('Beneficiary', 'Toys')).toEqual({
        problem: '"Toys" isn\'t a beneficiary category (Food, Rice, Other).',
      });
    });
  });

  describe('add, change, deactivate', () => {
    it('adds an item for the actor’s factory, audited', async () => {
      const h = buildFertilizerHarness();
      const item = await h.supplyItemService.create(
        {
          name: '  Dhal ',
          kind: 'Beneficiary',
          category: 'food',
          description: 'Red lentils, 1 kg packs',
          unit: 'kg',
        },
        officer,
      );
      expect(item).toMatchObject({
        name: 'Dhal',
        kind: 'Beneficiary',
        category: 'Food',
        active: true,
        createdBy: officer.name,
      });
      expect(h.supplyItems.rows.find((r) => r.name === 'Dhal')?.factoryId).toBe(
        1,
      );
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'Added supply item',
          record: 'Dhal',
          details:
            'Dhal: Beneficiary, category Food, unit kg, "Red lentils, 1 kg packs"',
        }),
      );
    });

    it('refuses a second item whose name differs only by capitals or spaces (409)', async () => {
      const h = buildFertilizerHarness();
      await expect(
        h.supplyItemService.create(
          { name: ' rice', kind: 'Beneficiary', category: 'Rice', unit: 'kg' },
          officer,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('refuses a name of only spaces, on add and on rename (400), and saves nothing', async () => {
      const h = buildFertilizerHarness();
      const count = h.supplyItems.rows.length;
      await expect(
        h.supplyItemService.create(
          { name: '   ', kind: 'Fertilizer', unit: 'kg' },
          officer,
        ),
      ).rejects.toThrow('Name the item.');
      const fresh = await h.supplyItemService.create(
        { name: 'Dhal', kind: 'Beneficiary', category: 'Food', unit: 'kg' },
        officer,
      );
      await expect(
        h.supplyItemService.update(fresh.id, { name: '  ' }, officer),
      ).rejects.toThrow(BadRequestException);
      expect(h.supplyItems.rows).toHaveLength(count + 1);
      expect(h.supplyItems.rows.find((r) => r.id === fresh.id)?.name).toBe(
        'Dhal',
      );
    });

    it('another factory may have an item with the same name', async () => {
      const h = buildFertilizerHarness();
      await h.supplyItemService.create(
        { name: 'Dhal', kind: 'Beneficiary', category: 'Food', unit: 'kg' },
        officer,
      );
      await expect(
        h.supplyItemService.create(
          { name: 'Dhal', kind: 'Beneficiary', category: 'Food', unit: 'kg' },
          factoryB,
        ),
      ).resolves.toMatchObject({ name: 'Dhal' });
    });

    it('needs fertilizer: edit — the Manager (view) is refused', async () => {
      const h = buildFertilizerHarness();
      await expect(
        h.supplyItemService.create(
          { name: 'Dhal', kind: 'Fertilizer', unit: 'kg' },
          manager,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('checks the category against the kind', async () => {
      const h = buildFertilizerHarness();
      await expect(
        h.supplyItemService.create(
          { name: 'TSP', kind: 'Fertilizer', category: 'Food', unit: 'kg' },
          officer,
        ),
      ).rejects.toThrow('A fertilizer item has no category.');
      await expect(
        h.supplyItemService.create(
          { name: 'Sugar', kind: 'Beneficiary', unit: 'kg' },
          officer,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('renames, and changes the kind, only while nothing uses the item', async () => {
      const h = buildFertilizerHarness();
      const fresh = await h.supplyItemService.create(
        { name: 'Dolomte', kind: 'Fertilizer', unit: 'kg' },
        officer,
      );
      // a typo fixed before anything uses it
      await expect(
        h.supplyItemService.update(fresh.id, { name: 'Dolomite 2' }, officer),
      ).resolves.toMatchObject({ name: 'Dolomite 2' });

      const urea = h.supplyItems.rows.find(
        (r) => r.factoryId === 1 && r.name === 'Urea Fertilizer',
      )!;
      // the harness has a price for Urea Fertilizer, so it is in use
      await expect(
        h.supplyItemService.update(urea.id, { name: 'Urea' }, officer),
      ).rejects.toThrow(
        "Urea Fertilizer is already used by a price, so it can't be renamed. Deactivate it and add a new item instead.",
      );
      await expect(
        h.supplyItemService.update(
          urea.id,
          { kind: 'Beneficiary', category: 'Other' },
          officer,
        ),
      ).rejects.toThrow("so its kind can't change");
      // the description and unit may still change
      await expect(
        h.supplyItemService.update(
          urea.id,
          { description: '50 kg bags from CIC' },
          officer,
        ),
      ).resolves.toMatchObject({ description: '50 kg bags from CIC' });
    });

    it('a rename may not take another item’s name', async () => {
      const h = buildFertilizerHarness();
      const fresh = await h.supplyItemService.create(
        { name: 'Sugar', kind: 'Beneficiary', category: 'Food', unit: 'kg' },
        officer,
      );
      await expect(
        h.supplyItemService.update(fresh.id, { name: 'RICE' }, officer),
      ).rejects.toThrow(ConflictException);
    });

    it('deactivates and reactivates, audited; another factory’s item is 404', async () => {
      const h = buildFertilizerHarness();
      const rice = h.supplyItems.rows.find(
        (r) => r.factoryId === 1 && r.name === 'Rice',
      )!;
      await expect(
        h.supplyItemService.update(rice.id, { active: false }, officer),
      ).resolves.toMatchObject({ active: false });
      expect(h.audit.write).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: 'Deactivated supply item',
          details: 'active: yes → no',
        }),
      );
      await h.supplyItemService.update(rice.id, { active: true }, officer);
      expect(h.audit.write).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'Reactivated supply item' }),
      );
      await expect(
        h.supplyItemService.update(rice.id, { active: false }, factoryB),
      ).rejects.toThrow(NotFoundException);
    });

    it('lists only the factory’s own items, active first', async () => {
      const h = buildFertilizerHarness();
      const rice = h.supplyItems.rows.find(
        (r) => r.factoryId === 1 && r.name === 'Rice',
      )!;
      await h.supplyItemService.update(rice.id, { active: false }, officer);
      const list = await h.supplyItemService.list(1);
      expect(list.map((i) => [i.name, i.active])).toEqual([
        ['Dolomite', true],
        ['Urea Fertilizer', true],
        ['Rice', false],
      ]);
    });
  });

  describe('a new batch names an active item', () => {
    it('takes the item’s exact name and kind (a sent category is ignored)', async () => {
      const h = buildFertilizerHarness();
      await h.stock.createBatch(
        { ...newBatch, item: ' rice', category: 'Fertilizer' },
        asActor(officer),
      );
      expect(h.batches.rows[0]).toMatchObject<Partial<FertilizerBatchEntity>>({
        item: 'Rice',
        category: 'Beneficiary',
      });
    });

    it('refuses an unknown or inactive item (400), and writes nothing', async () => {
      const h = buildFertilizerHarness();
      await expect(
        h.stock.createBatch({ ...newBatch, item: 'Sugar' }, asActor(officer)),
      ).rejects.toThrow(
        'Add Sugar on the Items page first (Fertilizer → Items).',
      );
      const rice = h.supplyItems.rows.find(
        (r) => r.factoryId === 1 && r.name === 'Rice',
      )!;
      await h.supplyItemService.update(rice.id, { active: false }, officer);
      await expect(
        h.stock.createBatch({ ...newBatch, item: 'Rice' }, asActor(officer)),
      ).rejects.toThrow(BadRequestException);
      expect(h.batches.rows).toEqual([]);
      expect(h.movements.rows).toEqual([]);
    });

    it('the same check on Record incoming → new batch', async () => {
      const h = buildFertilizerHarness();
      await expect(
        h.stock.recordMovement(
          {
            type: 'Incoming',
            item: 'Sugar',
            quantityKg: 10,
            date: TODAY,
            expiryDate: '2027-01-01',
            unitCost: 50,
          },
          asActor(officer),
        ),
      ).rejects.toThrow('Add Sugar on the Items page first');
      await h.stock.recordMovement(
        {
          type: 'Incoming',
          item: 'RICE',
          quantityKg: 10,
          date: TODAY,
          expiryDate: '2027-01-01',
          unitCost: 50,
        },
        asActor(officer),
      );
      expect(h.batches.rows[0]).toMatchObject({
        item: 'Rice',
        category: 'Beneficiary',
      });
    });

    it('factory B can’t use factory A’s item', async () => {
      const h = buildFertilizerHarness();
      const dhal = await h.supplyItemService.create(
        { name: 'Dhal', kind: 'Beneficiary', category: 'Food', unit: 'kg' },
        officer,
      );
      expect(dhal.name).toBe('Dhal');
      await expect(
        h.stock.createBatch({ ...newBatch, item: 'Dhal' }, asActor(factoryB)),
      ).rejects.toThrow('Add Dhal on the Items page first');
    });
  });

  describe('a new price names an active item', () => {
    const price = {
      unit: 'kg' as const,
      pricePerUnit: 120,
      effectiveDate: '2026-10-20',
      reason: 'Supplier price change',
    };

    it('is saved under the item’s exact name', async () => {
      const h = buildFertilizerHarness();
      await h.itemPrices.set({ ...price, item: 'dolomite ' }, admin, NOW);
      expect(h.prices.rows.filter((r) => r.item === 'Dolomite')).toEqual([
        expect.objectContaining<Partial<FertilizerItemPriceEntity>>({
          item: 'Dolomite',
          factoryId: 1,
        }),
      ]);
    });

    it('refuses an unknown item (400) and saves nothing', async () => {
      const h = buildFertilizerHarness();
      const before = h.prices.rows.length;
      await expect(
        h.itemPrices.set({ ...price, item: 'Sugar' }, admin, NOW),
      ).rejects.toThrow('Add Sugar on the Items page first');
      expect(h.prices.rows).toHaveLength(before);
    });
  });
});
