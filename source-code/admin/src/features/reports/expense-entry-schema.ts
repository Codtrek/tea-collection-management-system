import { z } from 'zod'
import { moneyMessage, pastDateMessage, type InputLimits } from '@/lib/input-limits'

/** `savedDate`: an entry's date as stored — left as it is, an old date still saves. */
export const schema = (today: string, needsReason: boolean, limits?: InputLimits, savedDate?: string) =>
  z
    .object({
      date: z.string().min(1, 'Date is required').refine((v) => v <= today, 'An expense can’t be dated in the future'),
      categoryId: z.string().min(1, 'Category is required'),
      amount: z.number({ message: 'Amount is required' }).positive('Amount must be more than Rs. 0'),
      paidVia: z.enum(['cash', 'bank'], { message: 'Choose how it was paid' }),
      description: z.string().trim().min(1, 'Description is required').max(200, 'At most 200 characters'),
      reason: z.string().optional(),
    })
    .superRefine((v, ctx) => {
      if (needsReason && !v.reason?.trim())
        ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Give a reason for the change' })
      // the server's limits (`GET /settings/input-limits`), once they load
      const amount = moneyMessage(v.amount, 'Amount', limits?.expenseRs, limits)
      if (amount) ctx.addIssue({ code: 'custom', path: ['amount'], message: amount })
      if (v.date !== savedDate && v.date <= today) {
        const date = pastDateMessage(v.date, 'Date', today, limits)
        if (date) ctx.addIssue({ code: 'custom', path: ['date'], message: date })
      }
    })
