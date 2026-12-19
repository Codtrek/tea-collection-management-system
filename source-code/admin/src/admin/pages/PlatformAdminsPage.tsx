import { useCallback, useMemo, useState } from 'react'
import { Check, Copy, Info, KeyRound, Mail, Plus, RefreshCw, Search, Send, ShieldCheck } from 'lucide-react'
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
import { useAdminStore } from '../data/AdminStore'
import { formatDate } from '../data/selectors'
import type { AdminPortalRole, PlatformAdmin, PlatformAdminStatus } from '../data/types'

type Tab = PlatformAdminStatus | 'all'

const ROLE_BADGE: Record<AdminPortalRole, { label: string; tone: 'assigned' | 'approved' }> = {
  SUPER_ADMIN: { label: 'Super Admin', tone: 'assigned' },
  PLATFORM_ADMIN: { label: 'Platform Admin', tone: 'approved' },
}

const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generateTemporaryPassword(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  const middle = Array.from(bytes, (b) => PASSWORD_CHARS[b % PASSWORD_CHARS.length]).join('')
  return `Hb#${middle}26`
}

export default function PlatformAdminsPage() {
  const { adminUser } = useAdminAuth()
  const { platformAdmins, suspendPlatformAdmin, reactivatePlatformAdmin, resetPlatformAdminPassword } = useAdminStore()
  const { toast } = useToast()

  const isSuperAdmin = adminUser?.role === 'SUPER_ADMIN'

  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [actionTarget, setActionTarget] = useState<{ admin: PlatformAdmin; mode: 'suspend' | 'reactivate' } | null>(
    null,
  )
  const [resetTarget, setResetTarget] = useState<PlatformAdmin | null>(null)
  const [resetPassword, setResetPassword] = useState(() => generateTemporaryPassword())
  const [resetCopied, setResetCopied] = useState(false)

  const closeActionDialog = useCallback(() => setActionTarget(null), [])

  const counts = useMemo(
    () => ({
      all: platformAdmins.length,
      active: platformAdmins.filter((a) => a.status === 'active').length,
      suspended: platformAdmins.filter((a) => a.status === 'suspended').length,
    }),
    [platformAdmins],
  )

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return platformAdmins
      .filter((a) => tab === 'all' || a.status === tab)
      .filter(
        (a) =>
          !q ||
          [a.name, a.email, a.phone, a.nic, a.id].some((field) => field.toLowerCase().includes(q)),
      )
  }, [platformAdmins, tab, query])

  const openResetModal = (admin: PlatformAdmin) => {
    setResetTarget(admin)
    setResetPassword(generateTemporaryPassword())
    setResetCopied(false)
  }

  const handleCopyReset = async () => {
    try {
      await navigator.clipboard.writeText(resetPassword)
      setResetCopied(true)
      setTimeout(() => setResetCopied(false), 2000)
    } catch {
      toast('Could not copy to clipboard', 'warning')
    }
  }

  const handleConfirmReset = () => {
    if (!resetTarget || !resetPassword.trim()) return
    resetPlatformAdminPassword(resetTarget.id, resetPassword.trim())
    toast(`Password reset sent to ${resetTarget.email}`)
    setResetTarget(null)
  }

  const columns: Column<PlatformAdmin>[] = [
    {
      key: 'admin',
      header: 'Administrator',
      render: (a) => {
        const isSelf = a.email.toLowerCase() === adminUser?.email.toLowerCase()
        return (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-text">{a.name}</span>
              {isSelf && (
                <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                  You
                </span>
              )}
            </div>
            <p className="font-mono text-xs text-text-muted">
              {a.id} · {a.nic}
            </p>
          </div>
        )
      },
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (a) => (
        <div>
          <p className="text-text">{a.email}</p>
          <p className="font-mono text-xs text-text-muted">{a.phone}</p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (a) => {
        const badge = ROLE_BADGE[a.role]
        return (
          <div className="flex flex-col items-start gap-0.5">
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            <span className="font-mono text-[11px] text-text-muted">{a.role}</span>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => (
        <div className="flex flex-col items-start gap-1">
          <AdminStatusBadge status={a.status} />
          {a.mustChangePassword && (
            <span className="text-[11px] text-text-muted">Password change pending</span>
          )}
        </div>
      ),
    },
    {
      key: 'created',
      header: 'Added',
      render: (a) => formatDate(a.createdAt),
    },
    ...(isSuperAdmin
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (a: PlatformAdmin) => {
              const isSelf = a.email.toLowerCase() === adminUser?.email.toLowerCase()
              const isPeerSuper = a.role === 'SUPER_ADMIN'
              if (isSelf || isPeerSuper) {
                return <span className="text-xs text-text-muted">Protected</span>
              }

              return (
                <div className="flex items-center justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => openResetModal(a)}>
                    <KeyRound className="size-3.5" aria-hidden />
                    Reset Password
                  </Button>
                  {a.status === 'active' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="text-danger-fg"
                      onClick={() => setActionTarget({ admin: a, mode: 'suspend' })}
                    >
                      Suspend
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setActionTarget({ admin: a, mode: 'reactivate' })}
                    >
                      Reactivate
                    </Button>
                  )}
                </div>
              )
            },
          },
        ]
      : []),
  ]

  return (
    <>
      <PageHeader
        title="Platform admins"
        description="Super Admin and Platform Admin accounts with access to the Harboost administration console."
        actions={
          isSuperAdmin ? (
            <Button type="button" variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" aria-hidden />
              Add platform admin
            </Button>
          ) : undefined
        }
      />

      {!isSuperAdmin && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-[var(--radius-md)] border border-border bg-surface-sunken px-4 py-3 text-sm text-text-muted"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            You are signed in as <strong className="font-medium text-text">Platform Admin</strong> (read-only).
            Administrator provisioning, password resets, and account suspensions require{' '}
            <strong className="font-medium text-text">Super Admin</strong> privileges.
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3">
        <Tabs
          tabs={(['all', 'active', 'suspended'] as Tab[]).map((t) => ({
            id: t,
            label: `${t[0].toUpperCase()}${t.slice(1)} (${counts[t]})`,
          }))}
          active={tab}
          onChange={(v) => setTab(v as Tab)}
          className="w-full overflow-x-auto overflow-y-hidden"
        />
        <div className="flex sm:justify-end">
          <div className="w-full sm:w-80">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, email, phone, NIC, ID…"
              aria-label="Search platform admins"
              leadingIcon={<Search className="size-4" />}
            />
          </div>
        </div>
      </div>

      <DataTable
        rows={rows}
        rowKey={(a) => a.id}
        columns={columns}
        emptyState={
          <EmptyState
            icon={<ShieldCheck className="size-5" />}
            title="No matching administrators"
            description="Try a different search term or status filter."
          />
        }
      />

      {isSuperAdmin && <AddPlatformAdminModal open={addOpen} onClose={() => setAddOpen(false)} />}

      <ActionDialog
        open={actionTarget?.mode === 'suspend'}
        onClose={closeActionDialog}
        title={`Suspend ${actionTarget?.admin.name ?? 'administrator'}?`}
        description="This administrator will be signed out and blocked from accessing the platform admin portal until reactivated."
        confirmLabel="Suspend admin"
        destructive
        reason={{ label: 'Reason', placeholder: 'Internal audit note for suspension', required: true }}
        onConfirm={(reason) => {
          if (!actionTarget) return
          suspendPlatformAdmin(actionTarget.admin.id, reason)
          toast(`${actionTarget.admin.name} suspended`)
        }}
      />

      <ActionDialog
        open={actionTarget?.mode === 'reactivate'}
        onClose={closeActionDialog}
        title={`Reactivate ${actionTarget?.admin.name ?? 'administrator'}?`}
        description="This administrator will regain access to the platform admin portal immediately."
        confirmLabel="Reactivate"
        onConfirm={() => {
          if (!actionTarget) return
          reactivatePlatformAdmin(actionTarget.admin.id)
          toast(`${actionTarget.admin.name} reactivated`)
        }}
      />

      <Modal
        open={resetTarget !== null}
        onClose={() => setResetTarget(null)}
        size="sm"
        title={`Reset password · ${resetTarget?.name ?? ''}`}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={handleConfirmReset}>
              <Send className="size-4" aria-hidden />
              Send Reset Password
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">
            Generate a new temporary password for <strong className="font-medium text-text">{resetTarget?.email}</strong>.
            They will be required to change it on their next login.
          </p>
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <Input
                id="reset-temp-password"
                aria-label="New temporary password"
                className="font-mono tracking-wide"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="md"
              iconOnly
              aria-label="Regenerate temporary password"
              onClick={() => {
                setResetPassword(generateTemporaryPassword())
                setResetCopied(false)
              }}
            >
              <RefreshCw className="size-4" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              iconOnly
              aria-label={resetCopied ? 'Copied temporary password' : 'Copy temporary password'}
              onClick={handleCopyReset}
            >
              {resetCopied ? <Check className="size-4 text-primary" /> : <Copy className="size-4" />}
            </Button>
          </div>
          <p className="flex items-start gap-2 text-xs text-text-muted">
            <Mail className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            <span>Credentials will be dispatched to {resetTarget?.email}.</span>
          </p>
        </div>
      </Modal>
    </>
  )
}
