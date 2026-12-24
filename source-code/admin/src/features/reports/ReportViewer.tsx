import type { ReactNode } from 'react'
import { FileSpreadsheet, Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'

/*
  Shared shell for RPT-01/02/03 (reports doc): filters row → summary stat
  cards → chart area → detail table, with the §10.5 actions bar attached.
*/

export interface ReportActions {
  /** downloads the report's table (current filters, every row) as a spreadsheet file */
  onExportExcel: () => void
  /** opens the browser's print dialog on the print layout */
  onPrint: () => void
}

/**
 * The report actions: only ones that work. Nothing is shown for an action that isn't built
 * (never a disabled placeholder).
 */
export function ReportActionsBar({ onExportExcel, onPrint }: ReportActions) {
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button size="sm" variant="secondary" onClick={onExportExcel}>
        <FileSpreadsheet className="size-4" />
        Export Excel
      </Button>
      <Button size="sm" variant="secondary" onClick={onPrint}>
        <Printer className="size-4" />
        Print
      </Button>
    </div>
  )
}

export interface ReportViewerProps {
  filters: ReactNode
  summary: ReactNode
  charts: ReactNode
  table: ReactNode
  /** override the filter / summary grids (defaults: three columns) */
  filtersClassName?: string
  summaryClassName?: string
  /** the report's actions (Export Excel and Print) */
  actions: ReportActions
}

export function ReportViewer({ filters, summary, charts, table, filtersClassName, summaryClassName, actions }: ReportViewerProps) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className={filtersClassName ?? 'grid flex-1 gap-3 sm:grid-cols-3'}>{filters}</div>
      </div>
      <div className={summaryClassName ?? 'grid gap-4 sm:grid-cols-3'}>{summary}</div>
      {charts}
      {table}
      <div className="border-t border-border pt-4 print:hidden">
        <ReportActionsBar {...actions} />
      </div>
    </div>
  )
}
