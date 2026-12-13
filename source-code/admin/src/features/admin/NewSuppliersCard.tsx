import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, UserPlus } from 'lucide-react'
import { Card, CardHeader, CardTitle } from '@/components/ui/Card'
import { Toggle } from '@/components/ui/Toggle'
import { useToast } from '@/components/ui/Toast'
import { LightConfirmModal } from '@/components/patterns/LightConfirmModal'
import { useAuth } from '@/context/AuthContext'
import * as adminService from '@/services/admin'

/*
  "Accepting new suppliers" (Multi-Factory-Addendum §3): whether estate owners can ask to join
  this factory from the app. Saved on its own as soon as it's switched (not part of the General
  Info form's Save), and audited by the server. Turning it off asks first; requests already
  waiting stay in Estate Requests.
*/
export function NewSuppliersCard() {
  const { toast } = useToast()
  const { can } = useAuth()
  const canEdit = can('administration', 'edit')
  const queryClient = useQueryClient()
  const [confirmOff, setConfirmOff] = useState(false)
  const { data, isPending, isError } = useQuery({
    queryKey: ['admin', 'factory-accepting'],
    queryFn: adminService.getAccepting,
  })
  const save = useMutation({
    mutationFn: adminService.setAccepting,
    onSuccess: (saved) => {
      queryClient.setQueryData(['admin', 'factory-accepting'], saved)
      setConfirmOff(false)
      toast(
        saved.acceptingNewSuppliers
          ? 'Owners can ask to join again, and the change is recorded in the audit log'
          : 'New join requests are paused, and the change is recorded in the audit log',
      )
    },
    onError: (err) => toast(err instanceof Error ? err.message : 'Could not change the setting', 'danger'),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <span className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary" aria-hidden /> New suppliers
          </span>
        </CardTitle>
      </CardHeader>
      {isPending ? (
        <Loader2 className="size-5 animate-spin text-text-muted" aria-hidden />
      ) : isError || !data ? (
        <p className="text-sm text-text-muted">Couldn't load this setting.</p>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-md">
            <p className="text-sm text-text">
              {data.acceptingNewSuppliers
                ? 'Estate owners can find this factory in the app and ask to join.'
                : 'This factory is listed in the app, but owners can’t ask to join right now.'}
            </p>
            <p className="mt-1 text-xs text-text-muted">Saves straight away. Requests already waiting stay in Estate Requests.</p>
          </div>
          <Toggle
            id="accepting-new-suppliers"
            checked={data.acceptingNewSuppliers}
            disabled={!canEdit || save.isPending}
            onChange={(on) => (on ? save.mutate(true) : setConfirmOff(true))}
            label="Accepting new suppliers"
          />
        </div>
      )}
      {confirmOff && (
        <LightConfirmModal
          open
          onClose={() => setConfirmOff(false)}
          onConfirm={() => save.mutate(false)}
          loading={save.isPending}
          title="Stop accepting new suppliers?"
          confirmLabel="Stop accepting"
          message="Owners can't ask to join until you turn this back on. Requests already waiting stay in the queue, and estates already supplying are not affected."
        />
      )}
    </Card>
  )
}
