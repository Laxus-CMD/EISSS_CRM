import { Layers, Minus, Plus, RotateCcw } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fitCamera, VIEW_W, VIEW_X } from '@/features/territory/camera'
import { GEO } from '@/features/territory/geo/territories.generated'
import { LAYERS } from '@/features/territory/layers'
import { territoryName, TERRITORY_IDS, type Selection, type TerritoryId } from '@/features/territory/model'
import { fmtM, fmtPct, type ColourScale } from '@/features/territory/scales'
import type { TerritoryRow, TerritoryView } from '@/features/territory/view'
import { cn } from '@/lib/cn'

const W = GEO.width
const H = GEO.height
const MIN_K = 0.8
const MAX_K = 10

/** What the person adds on top of the fitted camera. It belongs to one selection and resets with it. */
interface Nudge {
  sel: Selection
  z: number
  tx: number
  ty: number
}

interface Tip {
  id: TerritoryId
  /** Pixels inside the map frame, or null to dock the tooltip at the top (keyboard focus). */
  at: { x: number; y: number } | null
}

function attainmentLine(row: TerritoryRow): string {
  if (!row.present) return 'no figures in this snapshot'
  if (row.attainmentPct === null) return 'Attainment n/a'
  return `${fmtPct(row.attainmentPct)} ${row.attainmentSource === 'reported' ? 'reported' : 'calculated'}${row.check.discrepancy ? ' (check)' : ''}`
}

/**
 * The Philippines as three selectable territories. A hand-built SVG: one path per territory, each a
 * unified shape with its islands. Clicking, or pressing Enter or Space on a focused territory,
 * selects it and the camera glides to it; Escape or Reset returns to the whole country. It draws
 * from the same view the panel and charts read, so nothing here filters data itself.
 */
export function TerritoryMap({
  view,
  selection,
  onSelect,
  scale,
  layersOn,
  onToggleLayer,
  marked = null,
  plain = false,
}: {
  view: TerritoryView | null
  selection: Selection
  onSelect: (s: Selection) => void
  scale: ColourScale
  layersOn: string[]
  onToggleLayer: (id: string) => void
  /** The territory whose dashboard was last open: outlined as selected without zooming or dimming the others. */
  marked?: TerritoryId | null
  /** No snapshot figures behind the map (the Live view): names only, with no legend and no per-territory figure line. */
  plain?: boolean
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [nudge, setNudge] = useState<Nudge>({ sel: selection, z: 1, tx: 0, ty: 0 })
  const [seen, setSeen] = useState(selection)
  // A new selection starts from the fitted camera: the earlier pan and zoom belonged to the old one.
  if (seen !== selection) {
    setSeen(selection)
    setNudge({ sel: selection, z: 1, tx: 0, ty: 0 })
  }
  const [dragging, setDragging] = useState(false)
  const [layersOpen, setLayersOpen] = useState(false)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  // The nudge only counts for the selection it was made on.
  const n = nudge.sel === selection ? nudge : { sel: selection, z: 1, tx: 0, ty: 0 }
  const base = fitCamera(selection)
  const k = Math.min(Math.max(base.k * n.z, MIN_K), MAX_K)
  const transform = `translate(${W / 2 - base.cx * k + n.tx}px, ${H / 2 - base.cy * k + n.ty}px) scale(${k})`
  const rows = new Map(view?.rows.map((r) => [r.id, r]))

  const zoomBy = (f: number) => setNudge({ ...n, z: Math.min(Math.max(n.z * f, MIN_K / base.k), MAX_K / base.k) })
  const reset = () => {
    setNudge({ sel: 'all', z: 1, tx: 0, ty: 0 })
    onSelect('all')
  }

  const place = (e: PointerEvent, id: TerritoryId) => {
    const r = frame.current?.getBoundingClientRect()
    // Keep the tooltip inside the frame: about 250px wide and 130px tall.
    setTip({ id, at: r ? { x: Math.max(8, Math.min(e.clientX - r.left + 14, r.width - 250)), y: Math.max(8, Math.min(e.clientY - r.top + 14, r.height - 130)) } : null })
  }

  const onPointerDown = (e: PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
  }
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || e.buttons !== 1) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    if (!d.moved) {
      d.moved = true
      setDragging(true)
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    // Screen pixels to map units: the SVG is scaled to fit its frame.
    const r = frame.current?.getBoundingClientRect()
    const unit = r && r.width > 0 && r.height > 0 ? Math.max(VIEW_W / r.width, H / r.height) : 1
    setNudge((cur) => ({ ...cur, sel: selection, tx: cur.tx + dx * unit, ty: cur.ty + dy * unit }))
    d.x = e.clientX
    d.y = e.clientY
  }
  const onPointerUp = () => {
    setDragging(false)
    // A drag is not a click: let the click that follows a drag be ignored once.
    if (drag.current?.moved) window.setTimeout(() => (drag.current = null), 0)
    else drag.current = null
  }

  const choose = (id: TerritoryId) => {
    if (drag.current?.moved) return
    onSelect(selection === id ? 'all' : id)
  }
  const onKey = (e: KeyboardEvent, id: TerritoryId) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      choose(id)
    }
  }
  const onFrameKey = (e: KeyboardEvent) => {
    // Escape on the Layers button, with its menu open, closes the menu first and keeps the selection.
    if (e.key === 'Escape') {
      if (layersOpen) setLayersOpen(false)
      else reset()
    }
    else if (e.key === '+' || e.key === '=') zoomBy(1.4)
    else if (e.key === '-') zoomBy(1 / 1.4)
  }

  const tipRow = tip ? rows.get(tip.id) : undefined

  return (
    <figure className="m-0">
      <div
        ref={frame}
        role="group"
        aria-label="Map of the Philippines by sales territory"
        onKeyDown={onFrameKey}
        className="map-frame relative aspect-square min-h-[320px] overflow-hidden rounded-[14px] sm:aspect-auto sm:h-[min(72svh,680px)] sm:min-h-[440px]"
      >
        <svg
          viewBox={`${VIEW_X} 0 ${VIEW_W} ${H}`}
          preserveAspectRatio="xMidYMid meet"
          className={cn('block size-full touch-none select-none', dragging ? 'cursor-grabbing' : 'cursor-grab')}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => setTip(null)}
        >
          <defs>
            <pattern id="terr-nodata" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="7" height="7" fill="color-mix(in srgb, var(--text-primary) 6%, var(--bg-surface))" />
              <line x1="0" y1="0" x2="0" y2="7" stroke="color-mix(in srgb, var(--text-primary) 26%, transparent)" strokeWidth="1.6" />
            </pattern>
          </defs>
          <g className={cn('map-camera', dragging && 'map-camera-still')} style={{ transform }}>
            {TERRITORY_IDS.map((id) => {
              const row = rows.get(id)
              const selected = selection === id || marked === id
              const dim = selection !== 'all' && !selected
              const label = `${id}, ${territoryName(id)}${row?.present ? `: actual ${fmtM(row.actualM)} of ${fmtM(row.targetM)} target, ${attainmentLine(row)}` : ': no figures connected'}`
              return (
                <path
                  key={id}
                  d={GEO.territories[id].d}
                  className="terr"
                  data-selected={selected}
                  data-dim={dim}
                  style={{ fill: scale.fill(view ? view.values[id] : null) }}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  aria-label={label}
                  onClick={() => choose(id)}
                  onKeyDown={(e) => onKey(e, id)}
                  onPointerMove={(e) => place(e, id)}
                  onFocus={() => setTip({ id, at: null })}
                  onBlur={() => setTip(null)}
                />
              )
            })}
            {TERRITORY_IDS.map((id) => {
              const [cx, cy] = GEO.territories[id].centroid
              const row = rows.get(id)
              const dim = selection !== 'all' && selection !== id
              return (
                <g key={id} className="terr-label" data-dim={dim} transform={`translate(${cx} ${cy})`} pointerEvents="none" aria-hidden="true" style={{ ['--k' as string]: k }}>
                  <text textAnchor="middle" y={-3 / k} className="terr-text terr-name">
                    {id} · {territoryName(id)}
                  </text>
                  {plain ? null : (
                    <text textAnchor="middle" y={13 / k} className="terr-text terr-sub">
                      {row?.present ? (row.attainmentPct === null ? 'n/a' : `${fmtPct(row.attainmentPct)} of target`) : 'No figures'}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        </svg>

        {tip && tipRow ? (
          <div
            role="presentation"
            className="map-tip pointer-events-none absolute z-20 w-max max-w-[240px] rounded-[10px] bg-raised px-3 py-2.5 shadow-pop ring-1 ring-line-strong"
            style={tip.at ? { left: tip.at.x, top: tip.at.y } : { left: '50%', top: 14, transform: 'translateX(-50%)' }}
          >
            <span className="block text-[12px] text-muted">
              {tip.id} · {territoryName(tip.id)}
            </span>
            {tipRow.present ? (
              <>
                <span className="num mt-1 block text-[15px] font-medium text-ink">{fmtM(tipRow.actualM)}</span>
                <span className="num block text-[11.5px] text-faint">of {fmtM(tipRow.targetM)} target</span>
                <span className="num mt-1 block text-[12px] text-ink">{attainmentLine(tipRow)}</span>
              </>
            ) : (
              <span className="mt-1 block text-[12px] text-muted">No figures for this territory in this snapshot.</span>
            )}
            {view?.snapshot.synthetic ? <span className="mt-1 block text-[11px] text-warn">Synthetic demo figures</span> : null}
          </div>
        ) : null}

        <div className="absolute top-3 left-3 z-10">
          <button
            type="button"
            aria-expanded={layersOpen}
            aria-controls="map-layers"
            onClick={() => setLayersOpen((v) => !v)}
            className="map-chip inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg px-3 text-[12.5px] text-muted transition-colors duration-[var(--dur-hover)] hover:text-ink"
          >
            <Layers className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            Layers
          </button>
          {layersOpen ? (
            <div
              id="map-layers"
              className="map-chip mt-2 w-[260px] rounded-[12px] p-2"
              role="group"
              aria-label="Map layers"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setLayersOpen(false)
                }
              }}
            >
              {LAYERS.map((l) => (
                <label key={l.id} className={cn('flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px]', l.available ? 'cursor-pointer hover:bg-fill/60' : 'cursor-not-allowed')}>
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-[var(--color-accent-fill)]"
                    checked={l.available && layersOn.includes(l.id)}
                    disabled={!l.available}
                    onChange={() => onToggleLayer(l.id)}
                  />
                  <span className="min-w-0">
                    <span className={l.available ? 'text-ink' : 'text-faint'}>{l.label}</span>
                    {l.needs ? <span className="block text-[11.5px] text-faint">Not available. Needs: {l.needs}</span> : null}
                  </span>
                </label>
              ))}
            </div>
          ) : null}
        </div>

        <div className="absolute top-3 right-3 z-10 flex flex-col gap-1">
          {[
            { label: 'Zoom in', icon: Plus, on: () => zoomBy(1.4) },
            { label: 'Zoom out', icon: Minus, on: () => zoomBy(1 / 1.4) },
            { label: 'Reset view', icon: RotateCcw, on: reset },
          ].map(({ label, icon: Icon, on }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              title={label}
              onClick={on}
              className="map-chip grid size-8 cursor-pointer place-items-center rounded-lg text-muted transition-colors duration-[var(--dur-hover)] hover:text-ink"
            >
              <Icon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            </button>
          ))}
        </div>

        {plain ? null : (
          <div className="map-chip absolute bottom-3 left-3 z-10 w-[min(270px,calc(100%-1.5rem))] rounded-[12px] px-3.5 py-3" aria-label="Map legend" role="group">
            <p className="text-[12px] text-ink">{scale.legend.title}</p>
            <div className="mt-2 h-2 rounded-full" style={{ background: scale.legend.gradient }} aria-hidden="true" />
            <div className="relative mt-1 h-4 text-[11px] text-faint" aria-hidden="true">
              {scale.legend.ticks.map((t) => (
                <span key={t.label} className="num absolute whitespace-nowrap" style={{ left: `${t.at * 100}%`, transform: `translateX(-${t.at * 100}%)` }}>
                  {t.label}
                </span>
              ))}
            </div>
            <p className="mt-1 text-[11px] leading-snug text-faint">{scale.legend.note}</p>
            {scale.legend.showNoData ? (
              <p className="mt-1.5 flex items-center gap-2 text-[11px] text-faint">
                <i aria-hidden="true" className="nodata-swatch inline-block h-3 w-5 rounded-[3px]" />
                No figures in this snapshot
              </p>
            ) : null}
          </div>
        )}
      </div>
      <figcaption className="mt-2 text-[11.5px] text-faint">{GEO.provenance.attribution}</figcaption>
    </figure>
  )
}
