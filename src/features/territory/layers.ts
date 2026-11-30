/**
 * The map's layers. A layer is switched on only when the data it needs exists. Each says what it
 * needs, so a missing layer reads as a dependency to supply, not a bug. Coordinates are never
 * invented: a point layer comes alive only when records carry real longitude and latitude, drawn through
 * the same projection as the territory shapes.
 */
export interface MapLayer {
  id: string
  label: string
  available: boolean
  /** Why it is unavailable: the data the layer waits for. */
  needs?: string
}

export const LAYERS: MapLayer[] = [
  { id: 'territories', label: 'Sales territories', available: true },
  { id: 'accounts', label: 'Customer accounts', available: false, needs: 'A territory and a location on each account.' },
  { id: 'opportunities', label: 'Sales opportunities', available: false, needs: 'A territory and a location on each deal.' },
  { id: 'projects', label: 'Active projects', available: false, needs: 'A site location on each project.' },
  { id: 'workorders', label: 'Work orders', available: false, needs: 'Work-order records with a location.' },
  { id: 'collections', label: 'Outstanding collections', available: false, needs: 'A territory on invoices or their accounts.' },
  { id: 'facilities', label: 'Power generation facilities', available: false, needs: 'A register of facilities with coordinates.' },
  { id: 'suppliers', label: 'Supplier locations', available: false, needs: 'A location on supplier accounts.' },
]
