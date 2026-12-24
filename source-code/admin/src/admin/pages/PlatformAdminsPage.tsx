import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Info, KeyRound, Plus, Search, Send, ShieldCheck } from 'lucide-react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { EmptyState } from '@/components/data/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { ActionDialog } from '../components/ActionDialog'
import { AddPlatformAdminModal } from '../components/AddPlatformAdminModal'
import { AdminStatusBadge } from '../components/AdminStatusBadge'
import { useAdminAuth } from '../context/AdminAuthContext'
import { formatDate } from '../data/selectors'
import type { AdminPortalRole, PlatformAdmin, PlatformAdminStatus } from '../data/types'
import { AdminApiError } from '../services/api-client'
import {
  listPlatformAdmins,
  resetPlatformAdminPassword,
  setPlatformAdminStatus,
} from '../services/platform-admins'

type Tab = PlatformAdminStatus | 'all'
type ActionTarget = { admin: PlatformAdmin; mode: 'suspend' | 'reactivate' }
type IssuedCredential = { admin: PlatformAdmin; password: string }

const ROLE_BADGE: Record<AdminPortalRole, { label: string; tone: 'assigned' | 'approved' }> = {
  SUPER_ADMIN: { label: 'Super Admin', tone: 'assigned' },
  PLATFORM_ADMIN: { label: 'Platform Admin', tone: 'approved' },
}

function loadErrorMessage(error: unknown): string {
  return error instanceof AdminApiError ? error.message : 'Could not load Platform Admin accounts.'
}

export default function PlatformAdminsPage() {
  const { adminUser } = useAdminAuth()
  const { toast } = useToast()
  const isSuperAdmin = adminUser?.role === 'SUPER_ADMIN'

  const [platformAdmins, setPlatformAdmins] = useState<PlatformAdmin[]>([])
  // only a Super Admin loads the list (the first load is the effect below)
  const [loading, setLoading] = useState(isSuperAdmin)
  const [loadError, setLoadError] = useState<string>()
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null)
  const [resetTarget, setResetTarget] = useState<PlatformAdmin | null>(null)
  const [resetLoading, setResetLoading] = useState(false)
  const [operationError, setOperationError] = useState<string>()
  const [issuedCredential, setIssuedCredential] = useState<IssuedCredential | null>(null)
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(undefined)
    try {
      setPlatformAdmins(await listPlatformAdmins())
    } catch (error) {
      setLoadError(loadErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [isSuperAdmin])

  // first load: state is set only when the request settles (never synchronously in the effect),
  // and a response that arrives after leaving the page is ignored
  useEffect(() => {
    if (!isSuperAdmin) return
    let active = true
    listPlatformAdmins()
      .then((rows) => {
        if (active) setPlatformAdmins(rows)
      })
      .catch((error: unknown) => {
        if (active) setLoadError(loadErrorMessage(error))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [isSuperAdmin])

  const closeActionDialog = useCallback(() => setActionTarget(null), [])

  const counts = useMemo(
    () => ({
      all: platformAdmins.length,
      active: platformAdmins.filter((admin) => admin.status === 'active').length,
      suspended: platformAdmins.filter((admin) => admin.status === 'suspended').length,
    }),
    [platformAdmins],
  )

  const rows = useMemo(() => {
    const search = query.trim().toLowerCase()
    return platformAdmins
      .filter((admin) => tab === 'all' || admin.status === tab)
      .filter(
        (admin) =>
          !search ||
          [admin.name, admin.email, admin.phone, admin.nic, admin.id].some((field) =>
            field.toLowerCase().includes(search),
          ),
      )
  }, [platformAdmins, tab, query])

  const copyPassword = async () => {
    if (!issuedCredential) return
    try {
      await navigator.clipboard.writeText(issuedCredential.password)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Could not copy to clipboard', 'warning')
    }
  }

  const updateStatus = async (target: ActionTarget) => {
    const status = target.mode === 'suspend' ? 'SUSPENDED' : 'ACTIVE'
    try {
      await setPlatformAdminStatus(target.admin.id, status)
      toast(`${target.admin.name} ${target.mode === 'suspend' ? 'suspended' : 'reactivated'}`)
      await refresh()
    } catch (error) {
      toast(
        error instanceof AdminApiError ? error.message : 'Could not update this account.',
        'warning',
      )
    }
  }

  const confirmReset = async () => {
    if (!resetTarget) return
    setResetLoading(true)
    setOperationError(undefined)
    try {
      const result = await resetPlatformAdminPassword(resetTarget.id)
      setIssuedCredential({ admin: result.admin, password: result.temporaryPassword })
      setResetTarget(null)
      setCopied(false)
      void refresh()
    } catch (error) {
      setOperationError(
        error instanceof AdminApiError
          ? error.message
          : 'Could not reset this password.',
      )
    } finally {
      setResetLoading(false)
    }
  }

  const columns: Column<PlatformAdmin>[] = [
    {
      key: 'admin',
      header: 'Administrator',
      render: (admin) => (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-text">{admin.name}</span>
          </div>
          <p className="font-mono text-xs text-text-muted">
            ADM-{admin.id.padStart(4, '0')} · {admin.nic || 'NIC not provided'}
          </p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (admin) => (
        <div>
          <p className="text-text">{admin.email}</p>
          <p className="font-mono text-xs text-text-muted">{admin.phone}</p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (admin) => {
        const badge = ROLE_BADGE[admin.role]
        return (
          <div className="flex flex-col items-start gap-0.5">
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            <span className="font-mono text-[11px] text-text-muted">{admin.role}</span>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (admin) => (
        <div className="flex flex-col items-start gap-1">
          <AdminStatusBadge status={admin.status} />
          {admin.mustChangePassword && (
            <span className="text-[11px] text-text-muted">Password change pending</span>
          )}
        </div>
      ),
    },
    { key: 'created', header: 'Added', render: (admin) => formatDate(admin.createdAt) },
    ...(isSuperAdmin
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (admin: PlatformAdmin) => (
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOperationError(undefined)
                    setResetTarget(admin)
                  }}
                >
                  <KeyRound className="size-3.5" aria-hidden />
                  Reset Password
                </Button>
                {admin.status === 'active' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="text-danger-fg"
                    onClick={() => setActionTarget({ admin, mode: 'suspend' })}
                  >
                    Suspend
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setActionTarget({ admin, mode: 'reactivate' })}
                  >
                    Reactivate
                  </Button>
                )}
              </div>
            ),
          },
        ]
      : []),
  ]

  return (
    <>
      <PageHeader
        title="Platform admins"
        description="Manage Platform Admin accounts and their access to the Harboost administration console."
        actions={
          isSuperAdmin ? (
            <Button type="button" variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" aria-hidden />
              Add platform admin
            </Button>
          ) : undefined
        }
      />

      {!isSuperAdmin ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-border bg-surface-sunken px-4 py-3 text-sm text-text-muted"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>Platform Admin governance is available to Super Admins only.</span>
        </div>
      ) : (
        <>
          {loadError && (
            <p role="alert" className="mb-4 rounded-[var(--radius-sm)] bg-danger-bg px-3 py-2 text-[13px] text-danger-fg">
              {loadError}
            </p>
          )}

          <div className="mb-4 flex flex-col gap-3">
            <Tabs
              tabs={(['all', 'active', 'suspended'] as Tab[]).map((value) => ({
                id: value,
                label: `${value[0].toUpperCase()}${value.slice(1)} (${counts[value]})`,
              }))}
              active={tab}
              onChange={(value) => setTab(value as Tab)}
              className="w-full"
            />
            <div className="flex sm:justify-end">
              <div className="w-full sm:w-80">
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search name, email, phone, NIC, ID…"
                  aria-label="Search platform admins"
                  leadingIcon={<Search className="size-4" />}
                />
              </div>
            </div>
          </div>

          <DataTable
            rows={loading ? [] : rows}
            rowKey={(admin) => admin.id}
            columns={columns}
            emptyState={
              <EmptyState
                icon={<ShieldCheck className="size-5" />}
                title={loading ? 'Loading Platform Admins' : 'No matching administrators'}
                description={loading ? 'Loading accounts from the platform service…' : 'Try a different search term or status filter.'}
              />
            }
          />

          <AddPlatformAdminModal
            open={addOpen}
            onClose={() => setAddOpen(false)}
            onCreated={() => {
              toast('Platform Admin created. Copy the one-time password from the dialog.')
              void refresh()
            }}
          />

          <ActionDialog
            open={actionTarget?.mode === 'suspend'}
            onClose={closeActionDialog}
            title={`Suspend ${actionTarget?.admin.name ?? 'administrator'}?`}
            description="This administrator will be signed out and blocked from accessing the platform admin portal until reactivated."
            confirmLabel="Suspend admin"
            destructive
            onConfirm={() => {
              if (actionTarget) void updateStatus(actionTarget)
            }}
          />

          <ActionDialog
            open={actionTarget?.mode === 'reactivate'}
            onClose={closeActionDialog}
            title={`Reactivate ${actionTarget?.admin.name ?? 'administrator'}?`}
            description="This administrator will regain access to the platform admin portal immediately."
            confirmLabel="Reactivate"
            onConfirm={() => {
              if (actionTarget) void updateStatus(actionTarget)
            }}
          />

          <Modal
            open={resetTarget !== null || issuedCredential !== null}
            onClose={() => {
              setResetTarget(null)
              setIssuedCredential(null)
              setOperationError(undefined)
            }}
            size="sm"
            title={
              issuedCredential
                ? 'Temporary password issued'
                : `Reset password · ${resetTarget?.name ?? ''}`
            }
            footer={
              issuedCredential ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => setIssuedCredential(null)}
                >
                  Done
                </Button>
              ) : (
                <>
                  <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    loading={resetLoading}
                    onClick={() => void confirmReset()}
                  >
                    <Send className="size-4" aria-hidden />
                    Issue temporary password
                  </Button>
                </>
              )
            }
          >
            {issuedCredential ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-text-muted">
                  Copy and deliver this temporary password securely. It is shown only once and must
                  be changed at next sign-in.
                </p>
                <div className="flex items-end gap-2">
                  <Input
                    label={`Temporary password for ${issuedCredential.admin.email}`}
                    value={issuedCredential.password}
                    readOnly
                    className="font-mono tracking-wide"
                  />
                  <Button type="button" variant="secondary" onClick={() => void copyPassword()}>
                    {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-text-muted">
                  Issue a new temporary password for{' '}
                  <strong className="font-medium text-text">{resetTarget?.email}</strong>. The
                  existing password will stop working immediately.
                </p>
                {operationError && (
                  <p role="alert" className="rounded-[var(--radius-sm)] bg-danger-bg px-3 py-2 text-[13px] text-danger-fg">
                    {operationError}
                  </p>
                )}
              </div>
            )}
          </Modal>
        </>
      )}
    </>
  )
}
