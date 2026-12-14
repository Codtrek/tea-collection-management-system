/*
  Estate join requests (Multi-Factory-Addendum §4). Mirrors `MembershipRequestRow`,
  `MembershipRequestDetail` and `ApprovalOptions` in
  backend/src/estates/estate-membership.service.ts.
*/

export type MembershipStatus = 'pending' | 'approved' | 'rejected' | 'left' | 'suspended'
export type PayoutMethod = 'bank' | 'cash'

export interface MembershipRequestRow {
  id: number
  /** 'EST-0012' */
  estateId: string
  estateName: string
  ownerName: string
  ownerPhone: string
  location: string
  address: string | null
  areaAcres: number | null
  lat: number | null
  lng: number | null
  /** YYYY-MM-DD */
  registeredOn: string | null
  status: MembershipStatus
  statusLabel: string
  /** ISO */
  requestedAt: string
  decidedAt: string | null
  decidedByName: string | null
  reason: string | null
  /** when a rejected estate may ask again (ISO), while the wait is still running */
  reapplyAfter: string | null
  /** rejected and still inside the waiting period */
  waiting: boolean
  routeId: number | null
  routeName: string | null
  supplierNo: string | null
  payoutMethod: PayoutMethod | null
  hasBankDetails: boolean
}

export interface MembershipRequestDetail extends MembershipRequestRow {
  /** the same estate's other links with this factory, newest first */
  history: MembershipRequestRow[]
}

export interface ApprovalOptions {
  routes: { id: number; name: string }[]
  nextSupplierNo: string
  reapplyWaitDays: number
}

export interface ApproveInput {
  routeId: number
  supplierNo: string
  payoutMethod: PayoutMethod
}
