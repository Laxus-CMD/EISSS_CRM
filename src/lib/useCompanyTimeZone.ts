import { useEffect } from 'react'
import { create } from 'zustand'
import { get } from '@/lib/api'

/**
 * The company time zone from the server, so "today" means the same on every screen. Asked for
 * once per page load. Null until it arrives, or if it cannot be loaded: callers then show no due
 * group rather than guessing one from the browser's zone.
 */
const useTz = create<{ tz: string | null }>()(() => ({ tz: null }))
let asked = false

export function useCompanyTimeZone(): string | null {
  const tz = useTz((s) => s.tz)
  useEffect(() => {
    if (asked) return
    asked = true
    get<{ timeZone: string }>('/config').then(
      (r) => useTz.setState({ tz: r.timeZone }),
      () => {
        asked = false
      },
    )
  }, [])
  return tz
}
