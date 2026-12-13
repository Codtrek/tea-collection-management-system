import { useEffect } from 'react'
import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { tokenColor } from '@/features/dispatch/status'

function Recentre({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap()
  useEffect(() => {
    map.setView([lat, lng], 14)
  }, [map, lat, lng])
  return null
}

/*
  A small map with one labelled pin: the factory's coordinates as they're typed (Factory Setup), or
  an estate asking to join (Estate Requests). Loaded lazily (Leaflet is heavy); `isolate` keeps the map's
  layers under every dialog and menu.
*/
export function FactoryLocationPreview({
  point,
  label = 'Factory',
  ariaLabel = 'Map preview of the factory location',
}: {
  point: { lat: number; lng: number }
  label?: string
  ariaLabel?: string
}) {
  const primary = tokenColor('primary')
  const surface = tokenColor('surface')
  return (
    <MapContainer
      center={[point.lat, point.lng]}
      zoom={14}
      scrollWheelZoom={false}
      className="isolate h-48 w-full rounded-[var(--radius-md)]"
      aria-label={ariaLabel}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Recentre lat={point.lat} lng={point.lng} />
      <CircleMarker center={[point.lat, point.lng]} radius={9} pathOptions={{ color: surface, weight: 3, fillColor: primary, fillOpacity: 1 }}>
        <Tooltip permanent direction="top" offset={[0, -10]}>
          {label}
        </Tooltip>
      </CircleMarker>
    </MapContainer>
  )
}
