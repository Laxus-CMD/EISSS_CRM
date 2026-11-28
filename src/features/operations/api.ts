import { get, patch, post, qs } from '@/lib/api'

export type ItemKind = 'goods' | 'service'

export interface Item {
  id: string
  sku: string
  name: string
  description: string | null
  kind: ItemKind
  uom: string
  tracksStock: boolean
  salePriceMinor: number | null
  /** Thousandths of a unit, as text. */
  reorderLevelMilli: string | null
  currency: 'PHP'
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export type ItemFields = Pick<Item, 'sku' | 'name' | 'description' | 'kind' | 'uom' | 'tracksStock' | 'salePriceMinor' | 'reorderLevelMilli'>

export const itemsApi = {
  list: (f: { q?: string; kind?: ItemKind; archived?: boolean; offset?: number }) =>
    get<{ items: Item[]; total: number }>(`/operations/items${qs({ ...f, archived: f.archived ? 'true' : undefined, limit: 50 })}`),
  create: (body: ItemFields) => post<{ item: Item }>('/operations/items', body),
  update: (id: string, version: number, body: Partial<ItemFields>) => patch<{ item: Item }>(`/operations/items/${id}`, { version, ...body }),
  archive: (id: string, version: number) => post<{ item: Item }>(`/operations/items/${id}/archive`, { version }),
  restore: (id: string, version: number) => post<{ item: Item }>(`/operations/items/${id}/restore`, { version }),
}
