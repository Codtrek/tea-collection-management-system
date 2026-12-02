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
  A small map with a pin at the coordinates being typed, so the person entering them can see the
  spot is the factory before saving. Loaded lazily (Leaflet is heavy); `isolate` keeps the map's
  layers under every dialog and menu.
*/
export function FactoryLocationPreview({ point }: { point: { lat: number; lng: number } }) {
  const primary = tokenColor('primary')
  const surface = tokenColor('surface')
  return (
    <MapContainer
      center={[point.lat, point.lng]}
      zoom={14}
      scrollWheelZoom={false}
      className="isolate h-48 w-full rounded-[var(--radius-md)]"
      aria-label="Map preview of the factory location"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Recentre lat={point.lat} lng={point.lng} />
      <CircleMarker center={[point.lat, point.lng]} radius={9} pathOptions={{ color: surface, weight: 3, fillColor: primary, fillOpacity: 1 }}>
        <Tooltip permanent direction="top" offset={[0, -10]}>
          Factory
        </Tooltip>
      </CircleMarker>
    </MapContainer>
  )
}
