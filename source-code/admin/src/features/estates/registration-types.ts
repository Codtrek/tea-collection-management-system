/** GET /estate-registrations — mirrors backend/src/estates/owner-registrations.service.ts. */
export type RegistrationView = 'pending' | 'rejected' | 'verified'

export interface OwnerRegistration {
  /** users.id — what the actions address */
  id: number
  ownerId: number
  name: string
  /** null once released (the phone was freed) */
  phone: string | null
  nic: string | null
  status: 'pending' | 'rejected' | 'active' | 'suspended'
  registeredAt: string | null
  verifiedAt: string | null
  verifiedBy: string | null
  rejectedAt: string | null
  rejectedBy: string | null
  rejectionReason: string | null
  releasedAt: string | null
  releasedBy: string | null
  releaseReason: string | null
}

export interface CorrectRegistrationInput {
  name?: string
  phone?: string
  nic?: string
  reason: string
}
