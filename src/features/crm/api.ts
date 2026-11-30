import { get, post, patch, qs } from '@/lib/api'

export type StageKind = 'open' | 'won' | 'lost'

export interface Stage {
  id: string
  name: string
  kind: StageKind
  position: number
  version: number
  archivedAt: string | null
  openDeals: number
}

export interface Deal {
  id: string
  account: { id: string; name: string }
  name: string
  owner: { id: string; name: string; isActive: boolean }
  stage: { id: string; name: string; kind: StageKind }
  amountMinor: number | null
  /** High, medium or low; null is unclassified. */
  winnability?: 'high' | 'medium' | 'low' | null
  currency: 'PHP'
  expectedCloseOn: string | null
  closedAt: string | null
  lostReason: string | null
  sourceLeadId: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export type LeadStatus = 'new' | 'working' | 'converted' | 'disqualified'

export interface Lead {
  id: string
  fullName: string
  companyName: string | null
  jobTitle: string | null
  email: string | null
  phone: string | null
  source: string | null
  notes: string | null
  status: LeadStatus
  disqualifyReason: string | null
  owner: { id: string; name: string; isActive: boolean }
  converted: { at: string; accountId: string; contactId: string | null; dealId: string | null } | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
  canReassign: boolean
}

export type ActivityKind = 'call' | 'email' | 'meeting' | 'note' | 'task'

export interface Activity {
  id: string
  kind: ActivityKind
  subject: string
  notes: string | null
  lead: { id: string; name: string } | null
  account: { id: string; name: string } | null
  contact: { id: string; name: string } | null
  deal: { id: string; name: string } | null
  dueOn: string | null
  assignedTo: { id: string; name: string }
  doneAt: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  canEdit: boolean
  canComplete: boolean
}

export interface DealTotal {
  deals: number
  totalMinor: number
  withAmount: number
}

export const DEAL_PAGE_SIZE = 50

export interface ImportRow {
  line: number
  accountName: string
  outcome: 'new-account' | 'same-account' | 'error'
  contact: boolean
  errors: string[]
}

export interface ImportResult {
  dryRun: boolean
  ok: boolean
  rows: ImportRow[]
  accounts: number
  contacts: number
  fileErrors: string[]
}

export const LEAD_STATUS: Record<LeadStatus, { label: string; tone: 'accent' | 'good' | 'neutral' | 'warn' }> = {
  new: { label: 'New', tone: 'accent' },
  working: { label: 'Working', tone: 'warn' },
  converted: { label: 'Converted', tone: 'good' },
  disqualified: { label: 'Disqualified', tone: 'neutral' },
}

export const ACTIVITY_KIND: Record<ActivityKind, string> = { call: 'Call', email: 'Email', meeting: 'Meeting', note: 'Note', task: 'Task' }

export type DealFields = {
  accountId: string
  name: string
  ownerId?: string
  stageId: string
  amountMinor: number | null
  expectedCloseOn: string | null
  lostReason: string | null
}

export type LeadFields = Pick<Lead, 'fullName' | 'companyName' | 'jobTitle' | 'email' | 'phone' | 'source' | 'notes' | 'disqualifyReason'> & {
  status: 'new' | 'working' | 'disqualified'
  ownerId?: string
}

export type ActivityFields = {
  kind: ActivityKind
  subject: string
  notes: string | null
  leadId: string | null
  accountId: string | null
  contactId: string | null
  dealId: string | null
  dueOn: string | null
}

export const crmApi = {
  stages: (archived = false) => get<{ stages: Stage[] }>(`/stages${qs({ archived: archived ? 'true' : undefined })}`),
  createStage: (name: string) => post<{ stage: Stage }>('/stages', { name }),
  updateStage: (id: string, version: number, body: { name?: string; position?: number }) => patch<{ stage: Stage }>(`/stages/${id}`, { version, ...body }),
  archiveStage: (id: string, version: number) => post<{ stage: Stage }>(`/stages/${id}/archive`, { version }),
  restoreStage: (id: string, version: number) => post<{ stage: Stage }>(`/stages/${id}/restore`, { version }),

  deals: (f: { account?: string; stage?: string; offset?: number }) =>
    get<{ deals: Deal[]; total: number; totals: Partial<Record<StageKind, DealTotal>> }>(`/deals${qs({ ...f, limit: DEAL_PAGE_SIZE })}`),
  deal: (id: string) => get<{ deal: Deal }>(`/deals/${id}`),
  createDeal: (body: DealFields) => post<{ deal: Deal }>('/deals', body),
  updateDeal: (id: string, version: number, body: Partial<DealFields>) => patch<{ deal: Deal }>(`/deals/${id}`, { version, ...body }),
  archiveDeal: (id: string, version: number) => post<{ deal: Deal }>(`/deals/${id}/archive`, { version }),
  restoreDeal: (id: string, version: number) => post<{ deal: Deal }>(`/deals/${id}/restore`, { version }),

  leads: (f: { q?: string; status?: string; archived?: boolean; offset?: number }) =>
    get<{ leads: Lead[]; total: number }>(`/leads${qs({ ...f, archived: f.archived ? 'true' : undefined, limit: 50 })}`),
  lead: (id: string) => get<{ lead: Lead }>(`/leads/${id}`),
  createLead: (body: LeadFields) => post<{ lead: Lead }>('/leads', body),
  updateLead: (id: string, version: number, body: Partial<LeadFields>) => patch<{ lead: Lead }>(`/leads/${id}`, { version, ...body }),
  archiveLead: (id: string, version: number) => post<{ lead: Lead }>(`/leads/${id}/archive`, { version }),
  restoreLead: (id: string, version: number) => post<{ lead: Lead }>(`/leads/${id}/restore`, { version }),
  convertLead: (
    id: string,
    body: {
      version: number
      account: { mode: 'new'; name: string; isCustomer: boolean; isSupplier: boolean } | { mode: 'existing'; accountId: string }
      createContact: boolean
      contactId?: string | null
      regionId?: string | null
      /** One per attempt: a retry of the same attempt gets the first answer instead of a second record. */
      requestId?: string
      deal: { name: string; stageId: string; amountMinor: number | null; expectedCloseOn: string | null } | null
    },
  ) => post<{ lead: Lead; accountId: string; contactId: string | null; dealId: string | null; replayed: boolean }>(`/leads/${id}/convert`, body),

  activities: (f: { lead?: string; account?: string; deal?: string; mine?: boolean; open?: boolean }) =>
    get<{ activities: Activity[]; total: number }>(`/activities${qs({ ...f, mine: f.mine ? 'true' : undefined, open: f.open ? 'true' : undefined })}`),
  createActivity: (body: ActivityFields & { assignedTo?: string }) => post<{ activity: Activity }>('/activities', body),
  updateActivity: (id: string, version: number, body: Partial<ActivityFields> & { assignedTo?: string }) =>
    patch<{ activity: Activity }>(`/activities/${id}`, { version, ...body }),
  done: (id: string, version: number) => post<{ activity: Activity }>(`/activities/${id}/done`, { version }),
  reopen: (id: string, version: number) => post<{ activity: Activity }>(`/activities/${id}/reopen`, { version }),

  importTemplate: () => get<{ columns: string[]; maxRows: number; template: string }>('/import/accounts/template'),
  importAccounts: (csv: string, dryRun: boolean) => post<ImportResult>('/import/accounts', { csv, dryRun }),
}
