import type { Capabilities } from '@shared/access'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { navigate, type Route } from '@/lib/route'
import { useCaps } from '@/store/useAuthStore'
import { ItemsTab } from './ItemsTab'
import { OrdersTab } from './OrdersTab'
import { ProjectsTab } from './ProjectsTab'
import { PurchasingTab } from './PurchasingTab'
import { QuotesTab } from './QuotesTab'
import { StockTab } from './StockTab'
import { SuppliersTab } from './SuppliersTab'

type Tab = 'items' | 'stock' | 'suppliers' | 'quotes' | 'orders' | 'purchasing' | 'projects'

/** Tabs follow capabilities. */
const OPERATIONS_TABS: { value: Tab; label: string; allowed: (c: Capabilities) => boolean }[] = [
  { value: 'items', label: 'Items', allowed: (c) => c.itemsRead },
  { value: 'stock', label: 'Stock', allowed: (c) => c.itemsRead },
  { value: 'quotes', label: 'Quotes', allowed: (c) => c.salesRead && c.accountsRead !== 'none' },
  { value: 'orders', label: 'Orders', allowed: (c) => c.salesRead && c.accountsRead !== 'none' },
  { value: 'purchasing', label: 'Purchasing', allowed: (c) => c.purchasingRead },
  { value: 'projects', label: 'Projects', allowed: (c) => c.projectsRead },
  { value: 'suppliers', label: 'Suppliers', allowed: (c) => (c.suppliersWrite || c.purchasingRead) && c.accountsRead !== 'none' },
]

export default function OperationsPage({ route }: { route: Route }) {
  const caps = useCaps()
  const tabs = caps ? OPERATIONS_TABS.filter((t) => t.allowed(caps)) : []
  const tab = tabs.find((t) => t.value === route.tab) ?? tabs[0]
  return (
    <>
      <PageHeader title="Operations" subtitle="Items, stock, quotes, orders, purchasing, projects and supplier accounts. Amounts are in PHP." />
      {tab ? (
        <>
          <div className="mb-5">
            <SegmentedTabs
              label="Operations sections"
              value={tab.value}
              onChange={(t) => navigate({ page: 'operations', ...(t === tabs[0]!.value ? {} : { tab: t }) })}
              options={tabs.map(({ value, label }) => ({ value, label }))}
            />
          </div>
          {tab.value === 'items' ? <ItemsTab /> : tab.value === 'stock' ? <StockTab /> : tab.value === 'quotes' ? <QuotesTab /> : tab.value === 'orders' ? <OrdersTab openId={route.id} /> : tab.value === 'purchasing' ? <PurchasingTab /> : tab.value === 'projects' ? <ProjectsTab openId={route.id} /> : <SuppliersTab />}
        </>
      ) : (
        <EmptyState title="Nothing to show here yet" />
      )}
    </>
  )
}
