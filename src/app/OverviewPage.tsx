import { PageHeader } from '@/components/ui/PageHeader'
import { useMe } from '@/store/useAuthStore'

/** Filled in by the search and dashboard slice. */
export default function OverviewPage() {
  const me = useMe()
  return <PageHeader title="Overview" subtitle={me ? `Signed in as ${me.user.name}` : undefined} />
}
