/* Bank payment files (docs/specs/Bank-File-Addendum.md). Account numbers only ever arrive masked. */

/** One file holds one of these, for one month. */
export type PayeeType = 'owners' | 'staff'
export type BankFileStatus = 'active' | 'cancel_requested' | 'cancelled'
export type BankFileFormat = 'xlsx' | 'csv'
export type LeaveOutReason = 'paid_another_way' | 'details_being_checked' | 'on_hold' | 'other'

export interface BankFile {
  id: number
  /** 'BF-00012' */
  number: string
  type: PayeeType
  month: string
  period: string
  status: BankFileStatus
  count: number
  total: number
  createdBy: string
  createdAt: string
  downloads: { count: number; lastBy: string | null; lastAt: string | null }
  cancel: {
    requestedBy: string
    requestedAt: string
    reason: string
    /** the caller asked for it, so someone else has to decide */
    requestedByMe: boolean
    decidedBy: string | null
    decidedAt: string | null
    refusalNote: string | null
  } | null
}

export interface BankFileLine {
  position: number
  payeeName: string
  description: string
  bank: string
  branch: string
  accountMasked: string
  amount: number
  reference: string
}

export interface BankFileDetail extends BankFile {
  lines: BankFileLine[]
  /** as it was when the file was created */
  leftOut: { name: string; amount: number | null; reason: string }[]
  /** while a cancel waits: how many people could confirm it (never the one who asked) */
  confirmers: number | null
}

export interface PreviewPayment {
  id: string
  payeeName: string
  description: string
  bank: string
  branch: string
  accountMasked: string
  amount: number
  /** its method wasn't recorded, and someone added it by hand: it can be undone */
  added: { id: number; by: string; at: string; reason: string } | null
}

export interface PreviewLeftOut {
  id: string
  payeeName: string
  description: string
  amount: number | null
  code: string
  reason: string
  /** set when someone left it out by hand: it can be put back */
  byHand: { id: number; by: string; at: string } | null
  /** only when the payment method wasn't recorded: whether it can be added by hand, and if not, why */
  addByHand: { allowed: boolean; why: string | null } | null
}

export interface BankFilePreview {
  type: PayeeType
  month: string
  period: string
  startMonth: string | null
  /** why no file can be made for this month; the lists are then empty */
  blocked: string | null
  payments: PreviewPayment[]
  leftOut: PreviewLeftOut[]
  count: number
  total: number
}

export interface BankFileSettings {
  startMonth: string | null
  setBy: string | null
  setAt: string | null
}
