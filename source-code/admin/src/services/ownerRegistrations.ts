import { apiFetch } from '@/lib/api'
import type {
  CorrectRegistrationInput,
  OwnerRegistration,
  RegistrationView,
} from '@/features/estates/registration-types'

/* Estate owners who signed up in the app, waiting for an Officer (Users-Roles-Addendum §12). */

export function list(view: RegistrationView): Promise<OwnerRegistration[]> {
  return apiFetch<OwnerRegistration[]>(`/estate-registrations?status=${view}`)
}

export function verify(id: number): Promise<OwnerRegistration> {
  return apiFetch<OwnerRegistration>(`/estate-registrations/${id}/verify`, { method: 'POST' })
}

export function reject(id: number, reason: string): Promise<OwnerRegistration> {
  return apiFetch<OwnerRegistration>(`/estate-registrations/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export function correct(id: number, input: CorrectRegistrationInput): Promise<OwnerRegistration> {
  return apiFetch<OwnerRegistration>(`/estate-registrations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function release(id: number, reason: string): Promise<OwnerRegistration> {
  return apiFetch<OwnerRegistration>(`/estate-registrations/${id}/release`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}
