import { z } from 'zod'
import { factoryToday } from '@/features/dispatch/status'
import { formatWeight } from '@/lib/format'
import { maxMessage, pastDateMessage, type InputLimits } from '@/lib/input-limits'
import type { FertilizerBatch } from './types'

export function buildMovementSchema(batches: FertilizerBatch[], today: string = factoryToday(), limits?: InputLimits) {
  return z
    .object({
      type: z.enum(['Incoming', 'Outgoing']),
      batchId: z.string().min(1, 'Select a batch'),
      quantity: z.number({ message: 'Quantity is required' }).positive('Quantity must be a positive number'),
      unit: z.enum(['kg', 'bags']),
      date: z.string().min(1, 'Date is required'),
      // Incoming
      item: z.string().optional(),
      supplier: z.string().optional(),
      // what the factory paid — the Expense report's fertilizer stock purchases (Finance-Reports-Addendum §5)
      unitCost: z.union([z.number(), z.nan()]).optional(),
      lotNumber: z.string().optional(),
      expiryDate: z.string().optional(),
      // Outgoing
      destination: z.string().optional(),
      adHocReason: z.string().optional(),
      notes: z.string().optional(),
    })
    .superRefine((v, ctx) => {
      // the server's limits (`GET /settings/input-limits`), once they load
      if (limits && v.quantity > limits.stockKg)
        ctx.addIssue({ code: 'custom', path: ['quantity'], message: maxMessage('Quantity', limits.stockKg, 'kg') })
      const date = pastDateMessage(v.date, 'Date', today, limits)
      if (date) ctx.addIssue({ code: 'custom', path: ['date'], message: date })
      if (limits && typeof v.unitCost === 'number' && v.unitCost > limits.ratePerKg)
        ctx.addIssue({ code: 'custom', path: ['unitCost'], message: maxMessage('Unit cost', limits.ratePerKg, 'Rs') })
      if (v.type === 'Incoming') {
        if (!(typeof v.unitCost === 'number' && v.unitCost > 0))
          ctx.addIssue({ code: 'custom', path: ['unitCost'], message: 'Enter the unit cost paid' })
        if (v.batchId === 'new') {
          if (!v.item) ctx.addIssue({ code: 'custom', path: ['item'], message: 'Item is required' })
          if (!v.supplier) ctx.addIssue({ code: 'custom', path: ['supplier'], message: 'Supplier is required' })
          if (!v.lotNumber) ctx.addIssue({ code: 'custom', path: ['lotNumber'], message: 'Batch/lot number is required' })
          else if (batches.some((b) => b.lotNumber.toLowerCase() === v.lotNumber!.toLowerCase()))
            ctx.addIssue({ code: 'custom', path: ['lotNumber'], message: 'Lot number already exists — must be unique' })
        }
        if (!v.expiryDate) ctx.addIssue({ code: 'custom', path: ['expiryDate'], message: 'Expiry date is required' })
        else if (v.expiryDate <= v.date)
          ctx.addIssue({ code: 'custom', path: ['expiryDate'], message: 'Expiry must be after the received date' })
      } else {
        if (!v.destination) ctx.addIssue({ code: 'custom', path: ['destination'], message: 'Destination is required' })
        if (v.batchId === 'new') {
          ctx.addIssue({ code: 'custom', path: ['batchId'], message: 'Outgoing movements must come from an existing batch' })
        } else {
          const batch = batches.find((b) => b.id === v.batchId)
          if (batch && v.quantity > batch.quantityKg)
            ctx.addIssue({
              code: 'custom',
              path: ['quantity'],
              message: `Cannot exceed available stock (${formatWeight(batch.quantityKg)})`,
            })
        }
        if (!v.adHocReason?.trim()) {
          ctx.addIssue({ code: 'custom', path: ['adHocReason'], message: 'A reason is required for an ad-hoc dispatch' })
        }
      }
    })
}
