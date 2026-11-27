import { get, patch, post, qs } from '@/lib/api'

export type EmployeeStatus = 'active' | 'inactive'

export interface Employee {
  id: string
  fullName: string
  workEmail: string
  jobTitle: string | null
  department: { id: string; name: string } | null
  manager: { id: string; fullName: string } | null
  status: EmployeeStatus
  user: { id: string; email: string; isActive: boolean } | null
  directReports: number
  isSample: boolean
  version: number
  createdAt: string
  updatedAt: string
}

export interface Department {
  id: string
  name: string
  activeEmployees: number
  isSample: boolean
  version: number
  archivedAt: string | null
}

export interface EmployeeFields {
  fullName: string
  workEmail: string
  jobTitle: string | null
  departmentId: string | null
  managerId: string | null
  status: EmployeeStatus
  userId: string | null
}

export const employeesApi = {
  list: (f: { q?: string; status?: EmployeeStatus; department?: string; limit?: number }) =>
    get<{ employees: Employee[]; total: number }>(`/employees${qs({ limit: 100, ...f })}`),
  get: (id: string) => get<{ employee: Employee }>(`/employees/${id}`),
  create: (body: Partial<EmployeeFields> & Pick<EmployeeFields, 'fullName' | 'workEmail'>) => post<{ employee: Employee }>('/employees', body),
  update: (id: string, version: number, body: Partial<EmployeeFields>) => patch<{ employee: Employee }>(`/employees/${id}`, { version, ...body }),
  departments: (archived = false) => get<{ departments: Department[] }>(`/departments${qs({ archived: archived ? 'true' : undefined })}`),
  createDepartment: (name: string) => post<{ department: Department }>('/departments', { name }),
  renameDepartment: (id: string, version: number, name: string) => patch<{ department: Department }>(`/departments/${id}`, { version, name }),
  archiveDepartment: (id: string, version: number) => post<{ department: Department }>(`/departments/${id}/archive`, { version }),
  restoreDepartment: (id: string, version: number) => post<{ department: Department }>(`/departments/${id}/restore`, { version }),
}
