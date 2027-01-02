import { z } from 'zod'
import { maxMessage, pastDateMessage, type InputLimits } from '@/lib/input-limits'

/** The form's checks, with the server's limits once they load (`GET /settings/input-limits`). */
export const exceptionSchema = (today: string, limits: InputLimits | undefined) =>
  z
    .object({
      estateId: z.string().min(1, 'Pick an estate'),
      reportedWeight: z
        .number({ message: 'Reported weight is required' })
        .positive('Weight must be a positive number'),
      date: z.string().min(1, 'Date is required'),
      reason: z.string().trim().min(1, 'Explain why this is logged outside the normal flow'),
    })
    .superRefine((v, ctx) => {
      if (limits && v.reportedWeight > limits.weightKg) {
        ctx.addIssue({ code: 'custom', path: ['reportedWeight'], message: maxMessage('Weight', limits.weightKg, 'kg') })
      }
      const date = pastDateMessage(v.date, 'Date', today, limits)
      if (date) ctx.addIssue({ code: 'custom', path: ['date'], message: date })
    })
