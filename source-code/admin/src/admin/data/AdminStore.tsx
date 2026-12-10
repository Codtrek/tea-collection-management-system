import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { MOCK_FACTORIES, MOCK_PLATFORM_ADMINS, MOCK_REQUESTS } from './mock'
import type { ContactPerson, Factory, FactoryProfile, PlatformAdmin, RegistrationRequest } from './types'

const today = () => new Date().toISOString().slice(0, 10)

const emptyCounts = (): Factory['userCounts'] => ({
  FACTORY_ADMINISTRATOR: 1,
  FACTORY_MANAGER: 0,
  FACTORY_OFFICER: 0,
  RECEIVING_OFFICER: 0,
  COLLECTION_AGENT: 0,
  ESTATE_OWNER: 0,
  ESTATE_MANAGER: 0,
})

let nextFactoryNo = 1100
const newFactory = (
  profile: FactoryProfile,
  admin: ContactPerson,
  options?: { temporaryPassword?: string },
): Factory => ({
  id: `F-${nextFactoryNo++}`,
  profile,
  admin,
  status: 'active',
  registeredAt: today(),
  routes: 0,
  estates: 0,
  userCounts: emptyCounts(),
  ...(options?.temporaryPassword
    ? { temporaryPassword: options.temporaryPassword, mustChangePassword: true }
    : {}),
})

let nextAdminNo = 1005
export interface CreatePlatformAdminInput {
  name: string
  email: string
  phone: string
  nic: string
  role: 'PLATFORM_ADMIN'
  temporaryPassword: string
}

interface AdminStore {
  factories: Factory[]
  requests: RegistrationRequest[]
  platformAdmins: PlatformAdmin[]
  draftFactory: FactoryProfile | null
  saveDraftFactory: (profile: FactoryProfile) => void
  clearDraftFactory: () => void
  approveRequest: (id: string, note?: string) => Factory | undefined
  rejectRequest: (id: string, reason: string) => void
  suspendFactory: (id: string, reason: string) => void
  reactivateFactory: (id: string) => void
  registerFactory: (profile: FactoryProfile, admin: ContactPerson, temporaryPassword?: string) => Factory
  createPlatformAdmin: (input: CreatePlatformAdminInput) => PlatformAdmin
  suspendPlatformAdmin: (id: string, reason: string) => void
  reactivatePlatformAdmin: (id: string) => void
  resetPlatformAdminPassword: (id: string, temporaryPassword: string) => void
}

const AdminStoreContext = createContext<AdminStore | null>(null)

export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const [factories, setFactories] = useState<Factory[]>(MOCK_FACTORIES)
  const [requests, setRequests] = useState<RegistrationRequest[]>(MOCK_REQUESTS)
  const [platformAdmins, setPlatformAdmins] = useState<PlatformAdmin[]>(MOCK_PLATFORM_ADMINS)
  const [draftFactory, setDraftFactory] = useState<FactoryProfile | null>(null)

  const store = useMemo<AdminStore>(
    () => ({
      factories,
      requests,
      platformAdmins,
      draftFactory,
      saveDraftFactory: (profile) => setDraftFactory(profile),
      clearDraftFactory: () => setDraftFactory(null),
      approveRequest: (id, note) => {
        const req = requests.find((r) => r.id === id)
        if (!req || req.status !== 'pending') return undefined
        const factory = newFactory(req.factory, req.contact)
        setFactories((prev) => [factory, ...prev])
        setRequests((prev) =>
          prev.map((r) => (r.id === id ? { ...r, status: 'approved', reviewedAt: today(), reviewNote: note } : r)),
        )
        return factory
      },
      rejectRequest: (id, reason) =>
        setRequests((prev) =>
          prev.map((r) => (r.id === id ? { ...r, status: 'rejected', reviewedAt: today(), reviewNote: reason } : r)),
        ),
      suspendFactory: (id, reason) =>
        setFactories((prev) =>
          prev.map((f) => (f.id === id ? { ...f, status: 'suspended', suspendReason: reason } : f)),
        ),
      reactivateFactory: (id) =>
        setFactories((prev) =>
          prev.map((f) => (f.id === id ? { ...f, status: 'active', suspendReason: undefined } : f)),
        ),
      registerFactory: (profile, admin, temporaryPassword) => {
        const factory = newFactory(profile, admin, { temporaryPassword })
        setFactories((prev) => [factory, ...prev])
        setDraftFactory(null)
        return factory
      },
      createPlatformAdmin: (input) => {
        const created: PlatformAdmin = {
          id: `ADM-${nextAdminNo++}`,
          name: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          phone: input.phone.trim(),
          nic: input.nic.trim(),
          role: input.role,
          status: 'active',
          createdAt: today(),
          mustChangePassword: true,
          temporaryPassword: input.temporaryPassword,
        }
        setPlatformAdmins((prev) => [created, ...prev])
        return created
      },
      suspendPlatformAdmin: (id, reason) =>
        setPlatformAdmins((prev) =>
          prev.map((a) => (a.id === id ? { ...a, status: 'suspended', suspendReason: reason } : a)),
        ),
      reactivatePlatformAdmin: (id) =>
        setPlatformAdmins((prev) =>
          prev.map((a) => (a.id === id ? { ...a, status: 'active', suspendReason: undefined } : a)),
        ),
      resetPlatformAdminPassword: (id, temporaryPassword) =>
        setPlatformAdmins((prev) =>
          prev.map((a) => (a.id === id ? { ...a, temporaryPassword, mustChangePassword: true } : a)),
        ),
    }),
    [factories, requests, platformAdmins, draftFactory],
  )

  return <AdminStoreContext.Provider value={store}>{children}</AdminStoreContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAdminStore() {
  const ctx = useContext(AdminStoreContext)
  if (!ctx) throw new Error('useAdminStore must be used inside <AdminStoreProvider>')
  return ctx
}
