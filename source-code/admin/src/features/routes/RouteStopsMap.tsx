import { useEffect, useMemo } from 'react'
import { MapContainer, Polyline, TileLayer, useMap } from 'react-leaflet'
import L, { type LatLngTuple } from 'leaflet'
// the plugin attaches itself to the global L that Leaflet sets — import it after Leaflet
import 'leaflet.markercluster'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import { tokenColor } from '@/features/dispatch/status'
import type { MapEstate } from './types'

export interface RouteStopsMapProps {
  factory: { lat: number; lng: number } | null
  routeName: string
  /** this route's stops in order (only the ones with a location are drawn) */
  stops: { estateId: number; name: string; lat: number | null; lng: number | null }[]
  /** the factory's other estates with a pin: on other routes (muted) or on none */
  others: MapEstate[]
  /** clicking an estate that isn't a stop picks it; omit for a read-only map */
  onPick?: (estate: MapEstate) => void
}

/** Nuwara Eliya — only when neither the factory nor any estate has coordinates. */
const FALLBACK_CENTER: LatLngTuple = [6.95, 80.79]
const DISTRICT_ZOOM = 11
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function FitTo({ points, centre }: { points: LatLngTuple[]; centre: LatLngTuple }) {
  const map = useMap()
  const key = points.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(';')
  useEffect(() => {
    if (points.length > 1) map.fitBounds(points, { padding: [40, 40], maxZoom: 15 })
    else map.setView(points[0] ?? centre, points.length === 1 ? 14 : DISTRICT_ZOOM)
    // refit only when the set of points changes, not on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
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

interface Pin {
  key: string
  lat: number
  lng: number
  html: string
  size: number
  title: string
  tooltip: string
  zIndex: number
  onClick?: () => void
}

/** Other routes' and unassigned estates cluster; this route's stops are drawn separately, never merged. */
function PinLayer({ pins, cluster }: { pins: Pin[]; cluster: boolean }) {
  const map = useMap()
  const group = useMemo(
    () =>
      cluster
        ? L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 30, spiderfyOnMaxZoom: true })
        : L.layerGroup(),
    [cluster],
  )
  useEffect(() => {
    map.addLayer(group)
    return () => {
      map.removeLayer(group)
    }
  }, [map, group])
  useEffect(() => {
    group.clearLayers()
    for (const p of pins) {
      const marker = L.marker([p.lat, p.lng], {
        icon: L.divIcon({ html: p.html, className: 'dispatch-marker', iconSize: [p.size, p.size], iconAnchor: [p.size / 2, p.size / 2] }),
        title: p.title,
        alt: p.title,
        keyboard: true,
        zIndexOffset: p.zIndex,
      })
      marker.bindTooltip(p.tooltip, { direction: 'top', offset: [0, -p.size / 2] })
      if (p.onClick) {
        marker.on('click', p.onClick)
        marker.on('keypress', (e: L.LeafletKeyboardEvent) => {
          if (e.originalEvent.key === 'Enter') p.onClick?.()
        })
      }
      group.addLayer(marker)
    }
  }, [group, pins])
  return null
}

const dot = (size: number, border: string, fill: string, text: string, label: string, opacity = 1) =>
  `<div style="width:${size}px;height:${size}px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font:600 11px/1 var(--font-sans, sans-serif);border:2px solid ${border};background:${fill};color:${text};opacity:${opacity};box-shadow:var(--shadow-map-marker)">${label}</div>`

/*
  The route on a map (Routes-Addendum §5): the factory, this route's stops numbered in order and
  joined by straight dashed lines (stop order, not roads), estates on other routes muted, and
  estates on no route outlined. In the editor a click on an estate picks it.
*/
export function RouteStopsMap({ factory, routeName, stops, others, onPick }: RouteStopsMapProps) {
  const primary = tokenColor('primary')
  const surface = tokenColor('surface')
  const muted = tokenColor('text-muted')
  const brand = tokenColor('brand')

  const placed = stops.filter((s): s is typeof s & { lat: number; lng: number } => s.lat !== null && s.lng !== null)
  const stopPins = useMemo<Pin[]>(
    () =>
      placed.map((s) => {
        const n = stops.findIndex((x) => x.estateId === s.estateId) + 1
        return {
          key: `stop-${s.estateId}`,
          lat: s.lat,
          lng: s.lng,
          html: dot(26, primary, primary, surface, String(n)),
          size: 26,
          title: `Stop ${n}, ${s.name}`,
          tooltip: `${n}. ${esc(s.name)} · ${esc(routeName)}`,
          zIndex: 500,
        }
      }),
    // colours are read from tokens each render; the stops drive the rebuild
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stops, routeName],
  )
  const otherPins = useMemo<Pin[]>(
    () =>
      others
        .filter((e) => e.lat !== null && e.lng !== null && !stops.some((s) => s.estateId === e.estateId))
        .map((e) => {
          const free = e.routeId === null
          return {
            key: `estate-${e.estateId}`,
            lat: e.lat!,
            lng: e.lng!,
            html: free ? dot(18, brand, surface, brand, '+') : dot(16, muted, surface, muted, '', 0.75),
            size: free ? 18 : 16,
            title: `${e.name}, ${free ? 'on no route' : `on ${e.routeName}`}`,
            tooltip: `${esc(e.name)} (${esc(e.estateNo)})<br/>${free ? 'On no route' : `On ${esc(e.routeName ?? '')}`}${onPick ? '<br/>Click to add it here' : ''}`,
            zIndex: free ? 200 : 0,
            onClick: onPick ? () => onPick(e) : undefined,
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [others, stops, onPick],
  )

  const factoryPt: LatLngTuple | null = factory ? [factory.lat, factory.lng] : null
  const line: LatLngTuple[] = [...(factoryPt ? [factoryPt] : []), ...placed.map((s): LatLngTuple => [s.lat, s.lng])]
  const fitPoints = line.length > 0 ? line : otherPins.map((p): LatLngTuple => [p.lat, p.lng])
  const factoryPins = useMemo<Pin[]>(
    () =>
      factoryPt
        ? [
            {
              key: 'factory',
              lat: factoryPt[0],
              lng: factoryPt[1],
              html: dot(28, primary, surface, primary, 'F'),
              size: 28,
              title: 'The factory',
              tooltip: 'The factory',
              zIndex: 1000,
            },
          ]
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [factory?.lat, factory?.lng],
  )

  return (
    <MapContainer
      center={factoryPt ?? FALLBACK_CENTER}
      zoom={DISTRICT_ZOOM}
      scrollWheelZoom={false}
      className="h-full w-full"
      aria-label={`Map of ${routeName}: its stops in order and the factory's other estates`}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitTo points={fitPoints} centre={factoryPt ?? FALLBACK_CENTER} />
      <KeepSized />
      {line.length > 1 && <Polyline positions={line} pathOptions={{ color: primary, weight: 3, opacity: 0.85, dashArray: '6 8' }} />}
      <PinLayer pins={otherPins} cluster />
      <PinLayer pins={stopPins} cluster={false} />
      <PinLayer pins={factoryPins} cluster={false} />
    </MapContainer>
  )
}
