import { canSeeOperations, type Capabilities } from '@shared/access'
import { BookOpen, Briefcase, Columns3, Crosshair, House, Map as MapIcon, Package, ShieldCheck, Target, Users } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { AppearanceHost } from '@/app/AppearanceWindow'
import OverviewPage from '@/app/OverviewPage'
import { SearchBox } from '@/app/SearchBox'
import { AppHeader } from '@/app/AppHeader'
import { Sidebar, type MenuItem } from '@/app/Sidebar'
import { ToastHost } from '@/app/ToastHost'
import { Loading } from '@/components/ui/States'
import AccountsPage from '@/features/accounts/AccountsPage'
import AccountingPage from '@/features/accounting/AccountingPage'
import AdminPage from '@/features/admin/AdminPage'
import { AccountControls } from '@/features/auth/AccountControls'
import LoginPage from '@/features/auth/LoginPage'
import LeadsPage from '@/features/crm/LeadsPage'
import PipelinePage from '@/features/crm/PipelinePage'
import EmployeesPage from '@/features/employees/EmployeesPage'
import OperationsPage from '@/features/operations/OperationsPage'
import { useRoute, type Page, type Route } from '@/lib/route'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/store/useAuthStore'
import { useSidebarStore } from '@/store/useSidebarStore'
import { useApplyTheme } from '@/store/useThemeStore'

// The map and its geometry load only when this page is opened.
const TerritoryPage = lazy(() => import('@/features/territory/TerritoryPage'))
import { TerritorySubnav } from '@/features/territory/TerritorySubnav'
const PursuitsPage = lazy(() => import('@/features/pursuits/PursuitsPage'))

interface PageDef extends MenuItem {
  /** Whether the menu shows it. The API refuses anyone else anyway. */
  allowed: (c: Capabilities) => boolean
  render: (route: Route) => React.JSX.Element
  /** The list shown under the item in the sidebar. */
  subnav?: (route: Route) => React.JSX.Element
}

const PAGE_DEFS: PageDef[] = [
  { page: 'overview', label: 'Overview', short: 'Home', icon: House, group: 'workspace', allowed: () => true, render: () => <OverviewPage /> },
  { page: 'leads', label: 'Leads', short: 'Leads', icon: Target, group: 'workspace', allowed: (c) => c.accountsRead !== 'none', render: (r) => <LeadsPage route={r} /> },
  { page: 'deals', label: 'Pipeline', short: 'Deals', icon: Columns3, group: 'workspace', allowed: (c) => c.accountsRead !== 'none', render: () => <PipelinePage /> },
  {
    page: 'pursuits',
    label: 'Sales Pursuits',
    short: 'Pursuit',
    icon: Crosshair,
    group: 'workspace',
    allowed: (c) => c.accountsRead !== 'none',
    render: (r) => (
      <Suspense fallback={<Loading label="Loading Sales Pursuits" />}>
        <PursuitsPage route={r} />
      </Suspense>
    ),
  },
  { page: 'accounts', label: 'Accounts', short: 'Accounts', icon: Briefcase, group: 'workspace', allowed: (c) => c.accountsRead !== 'none', render: (r) => <AccountsPage route={r} /> },
  { page: 'employees', label: 'Employees', short: 'People', icon: Users, group: 'workspace', allowed: () => true, render: (r) => <EmployeesPage route={r} /> },
  { page: 'accounting', label: 'Accounting', short: 'Books', icon: BookOpen, group: 'workspace', allowed: (c) => c.accountingRead, render: (r) => <AccountingPage route={r} /> },
  { page: 'operations', label: 'Operations', short: 'Ops', icon: Package, group: 'workspace', allowed: canSeeOperations, render: (r) => <OperationsPage route={r} /> },
  {
    page: 'territory',
    label: 'Territories',
    short: 'Map',
    icon: MapIcon,
    group: 'workspace',
    // Anyone who reads accounts may open it: the server limits each dashboard to the territories and customers they may read.
    // Targets and the historical snapshot stay with company-wide reporting roles (territoryRead).
    allowed: (c) => c.accountsRead !== 'none',
    subnav: (r) => <TerritorySubnav route={r} />,
    render: (r) => (
      <Suspense fallback={<Loading label="Loading Territories" />}>
        <TerritoryPage route={r} />
      </Suspense>
    ),
  },
  { page: 'admin', label: 'Admin', short: 'Admin', icon: ShieldCheck, group: 'system', allowed: (c) => c.usersAdmin, render: (r) => <AdminPage route={r} /> },
]

export default function App() {
  const route = useRoute()
  useApplyTheme()
  const phase = useAuthStore((s) => s.phase)
  const caps = useAuthStore((s) => s.me?.caps ?? null)
  const collapsed = useSidebarStore((s) => s.collapsed)

  useEffect(() => {
    void useAuthStore.getState().check()
  }, [])

  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0 })
  }, [route.page])

  if (phase === 'checking') {
    return (
      <main className="grid min-h-svh place-items-center">
        <Loading label="Checking your session" />
      </main>
    )
  }
  if (phase === 'signed-out' || !caps) {
    return (
      <>
        <LoginPage />
        <AppearanceHost />
      </>
    )
  }

  const pages = PAGE_DEFS.filter((p) => p.allowed(caps))
  const current = pages.find((p) => p.page === route.page) ?? pages[0]!
  const page: Page = current.page

  return (
    <div className={cn('grid min-h-svh grid-cols-[minmax(0,1fr)] transition-[grid-template-columns] duration-[var(--dur-panel)] ease-[var(--ease-out)]', collapsed ? 'lg:grid-cols-[64px_minmax(0,1fr)]' : 'lg:grid-cols-[232px_minmax(0,1fr)]')}>
      <Sidebar page={page} menu={pages.map((p) => ({ ...p, sub: p.subnav?.(route) }))} search={<SearchBox />} account={<AccountControls />} />
      <main className="min-w-0 px-4 pt-5 pb-[calc(88px+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pt-0 lg:pb-10">
        <AppHeader group={current.group} label={current.label} />
        <div key={page} className="w-full animate-[fade-in_var(--dur-page)_var(--ease-out)]">
          {current.render(route)}
        </div>
      </main>
      <AppearanceHost />
      <ToastHost />
    </div>
  )
}
