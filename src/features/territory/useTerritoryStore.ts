import { create } from 'zustand'
import type { MetricId, TerritoryId } from '@/features/territory/model'

/**
 * The parts of the territory view that are not the selection. The selection lives in the URL
 * (#/territory/luzon), so it survives refresh and the back button; the period, metric and layers
 * live here and are kept across selections. Nothing is saved between visits.
 */
interface TerritoryUi {
  metric: MetricId
  /** The chosen snapshot. Null means the first one the server sent. */
  periodId: string | null
  layers: string[]
  /** The territory whose dashboard was opened last, so the map still marks it on the landing page. */
  visited: TerritoryId | null
  setVisited: (id: TerritoryId | null) => void
  setMetric: (m: MetricId) => void
  setPeriod: (id: string) => void
  toggleLayer: (id: string) => void
}

export const useTerritoryStore = create<TerritoryUi>()((set) => ({
  metric: 'attainment',
  periodId: null,
  layers: ['territories'],
  visited: null,
  setVisited: (visited) => set({ visited }),
  setMetric: (metric) => set({ metric }),
  setPeriod: (periodId) => set({ periodId }),
  toggleLayer: (id) => set((s) => ({ layers: s.layers.includes(id) ? s.layers.filter((l) => l !== id) : [...s.layers, id] })),
}))
