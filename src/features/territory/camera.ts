import { GEO } from '@/features/territory/geo/territories.generated'
import type { Selection } from '@/features/territory/model'

const W = GEO.width
const H = GEO.height

/** The map is drawn on a wider, squarer canvas than the country is, so a selected territory can fill the frame. */
export const VIEW_W = 780
export const VIEW_X = -(VIEW_W - W) / 2

/** Where the camera looks for a selection: the whole country, or a territory's box with some margin. */
export function fitCamera(sel: Selection): { cx: number; cy: number; k: number } {
  if (sel === 'all') return { cx: W / 2, cy: H / 2, k: 1 }
  const [x0, y0, x1, y1] = GEO.territories[sel].bbox
  const pad = 70
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: Math.min(Math.max(Math.min(VIEW_W / (x1 - x0 + pad), H / (y1 - y0 + pad)), 1), 4) }
}
