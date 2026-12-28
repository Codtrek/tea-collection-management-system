import { apiBlob, apiFetch } from '@/lib/api'
import type {
  BankFile,
  BankFileDetail,
  BankFileFormat,
  BankFilePreview,
  BankFileSettings,
  LeaveOutReason,
  PayeeType,
} from '@/features/bank-files/types'

const post = <T>(path: string, body: object = {}) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const listBankFiles = () => apiFetch<BankFile[]>('/bank-files')
export const getBankFile = (id: number) => apiFetch<BankFileDetail>(`/bank-files/${id}`)
export const previewBankFile = (type: PayeeType, month: string) =>
  apiFetch<BankFilePreview>(`/bank-files/preview?type=${type}&month=${month}`)

export const getBankFileSettings = () => apiFetch<BankFileSettings>('/bank-files/settings')
export const setStartMonth = (input: { startMonth: string; reason?: string }) =>
  apiFetch<BankFileSettings>('/bank-files/settings', { method: 'PUT', body: JSON.stringify(input) })

/** The count and total the screen showed: the server refuses if they changed since. */
export const createBankFile = (input: { type: PayeeType; month: string; expectedCount: number; expectedTotal: number }) =>
  post<BankFile>('/bank-files', input)
export const leaveOut = (input: { type: PayeeType; id: string; reason: LeaveOutReason; note?: string }) =>
  post<void>('/bank-files/left-out', input)
/** An old payment whose method wasn't recorded: the Administrator checked it still has to be paid by bank. */
export const addByHand = (input: { type: PayeeType; id: string; reason: string }) => post<void>('/bank-files/added', input)
export const undoAdd = (addedId: number) => post<void>(`/bank-files/added/${addedId}/undo`)
export const putBack = (leftOutId: number) => post<void>(`/bank-files/left-out/${leftOutId}/put-back`)

/** Built by the server on every download, and recorded. */
export const downloadBankFile = (id: number, format: BankFileFormat) =>
  apiBlob(`/bank-files/${id}/download`, { method: 'POST', body: JSON.stringify({ format }) })

export const requestCancel = (id: number, reason: string) => post<BankFile>(`/bank-files/${id}/cancel-request`, { reason })
export const confirmCancel = (id: number) => post<BankFile>(`/bank-files/${id}/cancel-confirm`)
export const refuseCancel = (id: number, reason: string) => post<BankFile>(`/bank-files/${id}/cancel-refuse`, { reason })
