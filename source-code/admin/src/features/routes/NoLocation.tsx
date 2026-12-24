import { Link } from 'react-router-dom'
import { ExternalLink, MapPinOff } from 'lucide-react'

/*
  "No location" for an estate with no map pin. For someone who may edit estates it links to the
  estate's edit form, in a new tab, so unsaved route changes on this page are kept. Back here, the
  map reloads when the tab regains focus and the new pin appears.
*/
export function NoLocation({ estateNo, estateName, canEdit }: { estateNo: string; estateName: string; canEdit: boolean }) {
  if (!canEdit) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-text-muted" title="This estate has no map location">
        <MapPinOff className="size-3.5" aria-hidden /> No location
      </span>
    )
  }
  return (
    <Link
      to={`/estates/${estateNo}/edit`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`No location: set the map location of ${estateName} (opens in a new tab)`}
      className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline"
    >
      <MapPinOff className="size-3.5" aria-hidden /> No location: set it
      <ExternalLink className="size-3" aria-hidden />
    </Link>
  )
}
