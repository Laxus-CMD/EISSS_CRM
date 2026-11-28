import { get, patch, post, qs } from '@/lib/api'

export interface Account {
  id: string
  name: string
  isCustomer: boolean
  isSupplier: boolean
  owner: { id: string; name: string; isActive: boolean }
  phone: string | null
  email: string | null
  website: string | null
  notes: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  contactCount: number
  canEdit: boolean
  canManage: boolean
  canReassign: boolean
}

export interface Contact {
  id: string
  account: { id: string; name: string; archived: boolean }
  fullName: string
  jobTitle: string | null
  email: string | null
  phone: string | null
  isSample: boolean
  version: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface Owner {
  id: string
  name: string
  email: string
}

export type AccountFields = Pick<Account, 'name' | 'isCustomer' | 'isSupplier' | 'phone' | 'email' | 'website' | 'notes'> & { ownerId?: string }
export type ContactFields = Pick<Contact, 'fullName' | 'jobTitle' | 'email' | 'phone'> & { accountId: string }

export const accountsApi = {
  list: (f: { q?: string; kind?: string; archived?: boolean; owner?: string; offset?: number }) =>
    get<{ accounts: Account[]; total: number }>(`/accounts${qs({ ...f, archived: f.archived ? 'true' : undefined, limit: 50 })}`),
  get: (id: string) => get<{ account: Account }>(`/accounts/${id}`),
  owners: (kind: 'sales' | 'supplier' = 'sales') => get<{ owners: Owner[] }>(`/accounts/owners${kind === 'supplier' ? '?kind=supplier' : ''}`),
  create: (body: AccountFields) => post<{ account: Account }>('/accounts', body),
  update: (id: string, version: number, body: Partial<AccountFields>) => patch<{ account: Account }>(`/accounts/${id}`, { version, ...body }),
  archive: (id: string, version: number) => post<{ account: Account }>(`/accounts/${id}/archive`, { version }),
  restore: (id: string, version: number) => post<{ account: Account }>(`/accounts/${id}/restore`, { version }),
}

export const contactsApi = {
  list: (f: { account?: string; q?: string; archived?: boolean }) =>
    get<{ contacts: Contact[]; total: number }>(`/contacts${qs({ ...f, archived: f.archived ? 'true' : undefined, limit: 200 })}`),
  create: (body: ContactFields) => post<{ contact: Contact }>('/contacts', body),
  update: (id: string, version: number, body: Partial<ContactFields>) => patch<{ contact: Contact }>(`/contacts/${id}`, { version, ...body }),
  archive: (id: string, version: number) => post<{ contact: Contact }>(`/contacts/${id}/archive`, { version }),
  restore: (id: string, version: number) => post<{ contact: Contact }>(`/contacts/${id}/restore`, { version }),
}

export const kindLabel = (a: Pick<Account, 'isCustomer' | 'isSupplier'>) =>
  a.isCustomer && a.isSupplier ? 'Customer and supplier' : a.isCustomer ? 'Customer' : 'Supplier'
