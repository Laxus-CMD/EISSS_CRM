import { DISCIPLINE_LABEL } from '@/features/pursuits/filters'

export const disciplineLabel = (d: string) => DISCIPLINE_LABEL[d] ?? d

/** A date as written, or a dash for none. */
export const dateText = (iso: string | null) => iso ?? '—'

export const territoryText = (t: { id: string; name: string } | null, r: { code: string; name: string } | null) =>
  t ? `${t.id} ${t.name}${r ? ` · ${r.code}` : ''}` : 'Unassigned'
