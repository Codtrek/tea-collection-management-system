import { useEffect, useMemo } from 'react'
import { MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet'
import L, { type LatLngTuple } from 'leaflet'
// the plugin attaches itself to the global L that Leaflet sets — import it after Leaflet
import 'leaflet.markercluster'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import { formatWeight } from '@/lib/format'
import { freshnessLabel, tokenColor } from './status'
import type { BoardAgent, DayStop, DispatchBoard } from './types'

export interface MapLayers {
  stops: boolean
  paths: boolean
  positions: boolean
}

interface DispatchMapProps {
  /** the board narrowed by the page's filters — the map draws exactly this */
  board: DispatchBoard
  /** route colour (1..8, stable across filters) */
  colourOf: (routeId: number) => number
  layers: MapLayers
  selectedAgentId: number | null
  /** a route picked in the filters: highlighted and zoomed to */
  selectedRouteId: number | null
  onSelectAgent: (agentId: number) => void
}

/** Nuwara Eliya — only when neither the factory nor any estate has coordinates. */
const FALLBACK_CENTER: LatLngTuple = [6.95, 80.79]
/** District level: the whole collection area around the factory. */
const DISTRICT_ZOOM = 11

const timeOfDay = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const mapped = (s: DayStop): s is DayStop & { lat: number; lng: number } => s.lat !== null && s.lng !== null

/**
 * Re-frames the map when what it should show changes (a selection, a filter) — not on every
 * 30 s refresh, so the map doesn't jump while someone is looking around.
 */
function FitTo({ bounds, centre }: { bounds: LatLngTuple[] | null; centre: LatLngTuple }) {
  const map = useMap()
  const key = bounds ? bounds.map(([la, ln]) => `${la.toFixed(5)},${ln.toFixed(5)}`).join(';') : `c:${centre.join(',')}`
  useEffect(() => {
    // today's stops and positions, with padding; nothing to show → the factory at district zoom
    if (bounds) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 })
    else map.setView(centre, DISTRICT_ZOOM)
    // `key` stands for `bounds` / `centre`: same points, no refit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key])
  return null
}

/** Leaflet measures its box once; redraw the tiles whenever the box changes (view toggle, resize). */
function KeepSized() {
  const map = useMap()
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])
  return null
}

interface MarkerItem {
  key: string
  lat: number
  lng: number
  html: string
  size: [number, number]
  /** plain text, escaped here */
  tooltip: string[]
  title: string
  zIndex: number
  onClick?: () => void
}

/**
 * Stops and agents in one cluster group (leaflet.markercluster): overlapping markers merge into a
 * count, and split again as you zoom in. Markers are rebuilt from the board on every change.
 */
function ClusterLayer({ items }: { items: MarkerItem[] }) {
  const map = useMap()
  const group = useMemo(
    () => L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 36, spiderfyOnMaxZoom: true }),
    [],
  )
  useEffect(() => {
    map.addLayer(group)
    return () => {
      map.removeLayer(group)
    }
  }, [map, group])
  useEffect(() => {
    group.clearLayers()
    for (const it of items) {
      const marker = L.marker([it.lat, it.lng], {
        icon: L.divIcon({ html: it.html, className: 'dispatch-marker', iconSize: it.size, iconAnchor: [it.size[0] / 2, it.size[1] / 2] }),
        title: it.title,
        alt: it.title,
        keyboard: true,
        zIndexOffset: it.zIndex,
      })
      marker.bindTooltip(it.tooltip.map(esc).join('<br/>'), { direction: 'top', offset: [0, -it.size[1] / 2] })
      if (it.onClick) marker.on('click', it.onClick)
      group.addLayer(marker)
    }
  }, [group, items])
  return null
}

/** A numbered stop: done = filled in the route colour · pending = outlined · next = thick ring. */
function stopHtml(s: DayStop, colour: string, surface: string, dim: boolean): string {
  const done = s.status === 'done'
  const size = s.next ? 30 : 24
  const style = [
    `width:${size}px`,
    `height:${size}px`,
    `border-radius:9999px`,
    `display:flex`,
    `align-items:center`,
    `justify-content:center`,
    `font:600 12px/1 var(--font-sans, sans-serif)`,
    `border:${s.next ? 4 : 2}px solid ${colour}`,
    `background:${done ? colour : surface}`,
    `color:${done ? surface : colour}`,
    `opacity:${dim ? 0.45 : 1}`,
    `box-shadow:var(--shadow-map-marker)`,
  ].join(';')
  return `<div style="${style}">${done ? '✓' : s.order}</div>`
}

/** An agent at his latest fix today: solid < 5 min, faded 5–30 min, grey beyond (with the time). */
function agentHtml(a: BoardAgent, colour: string, surface: string, muted: string, selected: boolean): string {
  const stale = a.freshness === 'stale'
  const fill = stale ? muted : colour
  const opacity = a.freshness === 'recent' ? 0.55 : 1
  const size = selected ? 36 : 30
  const initials = a.name
    .split(/[\s.]+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
  const dot = [
    `width:${size}px`,
    `height:${size}px`,
    `border-radius:9999px`,
    `display:flex`,
    `align-items:center`,
    `justify-content:center`,
    `font:700 11px/1 var(--font-sans, sans-serif)`,
    `background:${fill}`,
    `color:${surface}`,
    `border:3px solid ${surface}`,
    `outline:${selected ? `3px solid ${fill}` : 'none'}`,
    `opacity:${opacity}`,
    `box-shadow:var(--shadow-map-marker)`,
  ].join(';')
  const label = stale && a.lastSeen ? `<div style="margin-top:2px;white-space:nowrap;font:500 10px/1.2 var(--font-sans,sans-serif);background:${surface};color:${muted};padding:1px 4px;border-radius:4px">Last seen ${timeOfDay(a.lastSeen)}</div>` : ''
  return `<div style="display:flex;flex-direction:column;align-items:center"><div style="${dot}">${initials}</div>${label}</div>`
}

/*
  The day on a map (Dispatch-Map addendum §C). Stops are the date's tea pickups and fertilizer
  deliveries, numbered in order: visited ones by the time they were visited, the rest in a
  SUGGESTED order (no stop order is saved). Lines between them are straight and dashed —
  "Approximate path", never a road route. Agents sit at their latest fix OF THAT DAY only; no fix,
  no marker (they're listed as "No location today"). Nothing is interpolated or invented.
  Colours come from design tokens and always travel with a label (legend, tooltips).
*/
export function DispatchMap({ board, colourOf, layers, selectedAgentId, selectedRouteId, onSelectAgent }: DispatchMapProps) {
  const surface = tokenColor('surface')
  const muted = tokenColor('text-muted')
  const colour = (routeId: number) => tokenColor(`route-${colourOf(routeId)}`)

  const selected = board.agents.find((a) => a.agentId === selectedAgentId) ?? null
  const focusRoutes = useMemo(() => {
    if (selected) return new Set(selected.scheduledRoutes.map((r) => r.routeId))
    if (selectedRouteId !== null) return new Set([selectedRouteId])
    return null
  }, [selected, selectedRouteId])
  const dim = (routeId: number) => focusRoutes !== null && !focusRoutes.has(routeId)
  // the agent responsible for each route today (for colouring his marker)
  const agentRoute = useMemo(() => {
    const m = new Map<number, number>()
    for (const r of board.routes) if (r.agentId !== null && !m.has(r.agentId)) m.set(r.agentId, r.routeId)
    return m
  }, [board.routes])

  const bounds = useMemo<LatLngTuple[] | null>(() => {
    const pts: LatLngTuple[] = []
    for (const r of board.routes) {
      if (focusRoutes && !focusRoutes.has(r.routeId)) continue
      r.stops.filter(mapped).forEach((s) => pts.push([s.lat, s.lng]))
    }
    for (const a of board.agents) {
      if (!a.position) continue
      if (selected && a.agentId !== selected.agentId) continue
      if (!selected && focusRoutes && !a.scheduledRoutes.some((r) => focusRoutes.has(r.routeId))) continue
      pts.push([a.position.lat, a.position.lng])
    }
    return pts.length > 0 ? pts : null
  }, [board, focusRoutes, selected])

  const items = useMemo<MarkerItem[]>(() => {
    const out: MarkerItem[] = []
    if (layers.stops) {
      for (const r of board.routes) {
        const c = colour(r.routeId)
        for (const s of r.stops.filter(mapped)) {
          const what = [
            s.tea.length > 0 ? 'Tea pickup' : null,
            s.fertilizer.length > 0 ? `Fertilizer: ${s.fertilizer.map((f) => `${f.item} ${formatWeight(f.qtyKg)}`).join(', ')}` : null,
          ].filter(Boolean) as string[]
          out.push({
            key: `stop-${r.routeId}-${s.order}`,
            lat: s.lat,
            lng: s.lng,
            html: stopHtml(s, c, surface, dim(r.routeId)),
            size: s.next ? [30, 30] : [24, 24],
            title: `Stop ${s.order}, ${s.name}, ${r.name}`,
            zIndex: s.next ? 500 : 0,
            tooltip: [
              `${s.order}. ${s.name} · ${r.name}`,
              s.status === 'done'
                ? `Done${s.visitedAt ? ` ${timeOfDay(s.visitedAt)}` : ''}${s.kg > 0 ? ` · ${formatWeight(s.kg)}` : ''}`
                : s.next
                  ? 'Next stop (suggested order)'
                  : 'Pending (suggested order)',
              ...what,
            ],
          })
        }
      }
    }
    if (layers.positions) {
      for (const a of board.agents) {
        if (!a.position) continue
        const rid = agentRoute.get(a.agentId) ?? a.scheduledRoutes[0]?.routeId
        const c = rid !== undefined ? colour(rid) : muted
        const isSel = a.agentId === selectedAgentId
        out.push({
          key: `agent-${a.agentId}`,
          lat: a.position.lat,
          lng: a.position.lng,
          html: agentHtml(a, c, surface, muted, isSel),
          size: [isSel ? 36 : 30, isSel ? 36 : 30],
          title: `${a.name}, ${freshnessLabel(a)}`,
          zIndex: 1000,
          onClick: () => onSelectAgent(a.agentId),
          tooltip: [
            a.name,
            a.coveringRouteName ? `Covering ${a.coveringRouteName}` : (a.routeName ?? 'No route today'),
            `${freshnessLabel(a)}${a.position.accuracyM !== null ? ` · ±${Math.round(a.position.accuracyM)} m` : ''}`,
            `${a.stopsDone}/${a.stopsTotal} stops · ${formatWeight(a.kgCollected)}`,
          ],
        })
      }
    }
    return out
    // colour/dim read tokens and the selection; the board and layers drive the rebuild
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, layers, selectedAgentId, focusRoutes, agentRoute])

  const paths = layers.paths
    ? board.routes
        .map((r) => ({ r, line: r.stops.filter(mapped).map((s): LatLngTuple => [s.lat, s.lng]) }))
        .filter((p) => p.line.length > 1)
    : []

  const centre: LatLngTuple = board.mapCentre ? [board.mapCentre.lat, board.mapCentre.lng] : FALLBACK_CENTER
  return (
    <MapContainer
      center={centre}
      zoom={DISTRICT_ZOOM}
      scrollWheelZoom={false}
      className="h-full w-full"
      aria-label="Map of the day’s stops and agent locations"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitTo bounds={bounds} centre={centre} />
      <KeepSized />
      {paths.map(({ r, line }) => (
        <Polyline
          key={`path-${r.routeId}`}
          positions={line}
          pathOptions={{
            color: colour(r.routeId),
            weight: focusRoutes?.has(r.routeId) ? 4 : 3,
            opacity: dim(r.routeId) ? 0.3 : 0.85,
            dashArray: '6 8',
          }}
        >
          <Tooltip sticky>Approximate path · {r.name} (straight lines between stops, not roads)</Tooltip>
        </Polyline>
      ))}
      <ClusterLayer items={items} />
    </MapContainer>
  )
}
