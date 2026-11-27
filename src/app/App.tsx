import { House } from 'lucide-react'
import { useEffect } from 'react'
import { AppearanceHost } from '@/app/AppearanceWindow'
import { Sidebar, type MenuItem } from '@/app/Sidebar'
import { ToastHost } from '@/app/ToastHost'
import { PageHeader } from '@/components/ui/PageHeader'
import { useRoute } from '@/lib/route'
import { useApplyTheme } from '@/store/useThemeStore'

const MENU: MenuItem[] = [{ page: 'overview', label: 'Overview', short: 'Overview', icon: House }]

export default function App() {
  const route = useRoute()
  useApplyTheme()

  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0 })
  }, [route.page])

  return (
    <div className="grid min-h-svh grid-cols-[minmax(0,1fr)] lg:grid-cols-[264px_minmax(0,1fr)]">
      <Sidebar page={route.page} menu={MENU} />
      <main className="min-w-0 px-4 pt-4 pb-[calc(96px+env(safe-area-inset-bottom))] sm:px-6 lg:px-10 lg:pt-9 lg:pb-14 xl:px-12">
        <div className="mx-auto max-w-[1180px]">
          <PageHeader title="Overview" subtitle="The app shell is ready. Sign-in comes next." />
        </div>
      </main>
      <AppearanceHost />
      <ToastHost />
    </div>
  )
}
