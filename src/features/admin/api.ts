import type { Role } from '@shared/access'
import { get, patch, post, put, qs } from '@/lib/api'

export interface UserRecord {
  id: string
  email: string
  name: string
  isActive: boolean
  roles: Role[]
  lastLoginAt: string | null
  createdAt: string
  version: number
  employee: { id: string; fullName: string } | null
}

export interface AuditEvent {
  id: string
  occurredAt: string
  action: string
  targetType: string | null
  targetId: string | null
  changes: Record<string, unknown>
  ip: string | null
  actorId: string | null
  actorName: string | null
  actorEmail: string | null
}

type One = { user: UserRecord }

export const adminApi = {
  users: (q: string) => get<{ users: UserRecord[]; total: number }>(`/admin/users${qs({ q, limit: 200 })}`),
  create: (body: { email: string; name: string; password: string; roles: Role[] }) => post<One>('/admin/users', body),
  update: (id: string, body: { version: number; name?: string; email?: string }) => patch<One>(`/admin/users/${id}`, body),
  roles: (id: string, version: number, roles: Role[]) => put<One>(`/admin/users/${id}/roles`, { version, roles }),
  disable: (id: string, version: number) => post<One>(`/admin/users/${id}/disable`, { version }),
  enable: (id: string, version: number) => post<One>(`/admin/users/${id}/enable`, { version }),
  resetPassword: (id: string, version: number, password: string) => post<One>(`/admin/users/${id}/password`, { version, password }),
  audit: (f: { action?: string; before?: number; targetId?: string }) =>
    get<{ events: AuditEvent[]; next: number | null }>(`/admin/audit${qs({ ...f, limit: 50 })}`),
}
