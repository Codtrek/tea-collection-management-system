import { useEffect, useMemo } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L, { type LatLngTuple } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { tokenColor } from '@/features/dispatch/status'
import type { LatLng } from '@/lib/coordinates'

/** Nuwara Eliya, as on the Routes map: only when neither the estate nor the factory has a point. */
const FALLBACK_CENTER: LatLngTuple = [6.95, 80.79]

function viewFor(value: LatLng | null, factory: LatLng | null): { centre: LatLngTuple; zoom: number } {
  if (value) return { centre: [value.lat, value.lng], zoom: 15 }
  if (factory) return { centre: [factory.lat, factory.lng], zoom: 13 }
  return { centre: FALLBACK_CENTER, zoom: 11 }
}

/** Re-centres when `focusKey` changes (a pasted point, a clear): never on a click or a drag. */
function Recentre({ value, factory, focusKey }: { value: LatLng | null; factory: LatLng | null; focusKey: number }) {
  const map = useMap()
  useEffect(() => {
    if (focusKey === 0) return
    const { centre, zoom } = viewFor(value, factory)
    // keep a closer zoom the user already chose when showing a pin
    map.setView(centre, value ? Math.max(zoom, map.getZoom()) : zoom)
    // only a new focusKey moves the map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focusKey])
  return null
}

function KeepSized() {
  const map = useMap()
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])
  return null
}

function ClickToPlace({ onPick }: { onPick: (p: LatLng) => boolean }) {
  useMapEvents({ click: (e) => void onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  return null
}

const dot = (size: number, border: string, fill: string, text: string, label: string) =>
  `<div style="width:${size}px;height:${size}px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font:600 11px/1 var(--font-sans, sans-serif);border:2px solid ${border};background:${fill};color:${text};box-shadow:var(--shadow-map-marker)">${label}</div>`

/*
  The estate form's map: click to drop the pin, drag it to move it. The factory is shown for
  reference, as on the Routes map. Loaded lazily (Leaflet is heavy); `isolate` keeps the map's
  layers under every dialog and menu.
*/
export function EstateLocationMap({
  value,
  factory,
  focusKey,
  onPick,
}: {
  value: LatLng | null
  factory: LatLng | null
  /** bump to move the map to the current pin (or the factory when there is none) */
  focusKey: number
  /** a clicked or dragged point; false when it was refused (the pin then snaps back) */
  onPick: (p: LatLng) => boolean
}) {
  const primary = tokenColor('primary')
  const surface = tokenColor('surface')
  const icons = useMemo(
    () => ({
      estate: L.divIcon({ html: dot(26, surface, primary, surface, 'E'), className: 'dispatch-marker', iconSize: [26, 26], iconAnchor: [13, 13] }),
      factory: L.divIcon({ html: dot(24, primary, surface, primary, 'F'), className: 'dispatch-marker', iconSize: [24, 24], iconAnchor: [12, 12] }),
    }),
    [primary, surface],
  )
  const start = viewFor(value, factory)

  return (
    <MapContainer
      center={start.centre}
      zoom={start.zoom}
      scrollWheelZoom={false}
      className="isolate h-72 w-full cursor-crosshair rounded-[var(--radius-md)]"
      aria-label="Map for the estate's location: click to place the pin, drag the pin to move it"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <KeepSized />
      <Recentre value={value} factory={factory} focusKey={focusKey} />
      <ClickToPlace onPick={onPick} />
      {factory && (
        <Marker position={[factory.lat, factory.lng]} icon={icons.factory} title="The factory" alt="The factory" keyboard={false} interactive={false}>
          <Tooltip direction="top" offset={[0, -12]}>
            The factory
          </Tooltip>
        </Marker>
      )}
      {value && (
        <Marker
          position={[value.lat, value.lng]}
          icon={icons.estate}
          draggable
          title="The estate's pin (drag to move)"
          alt="The estate's pin"
          zIndexOffset={1000}
          eventHandlers={{
            dragend: (e) => {
              const marker = e.target as L.Marker
              const p = marker.getLatLng()
              if (!onPick({ lat: p.lat, lng: p.lng })) marker.setLatLng([value.lat, value.lng])
            },
          }}
        />
      )}
    </MapContainer>
  )
}
