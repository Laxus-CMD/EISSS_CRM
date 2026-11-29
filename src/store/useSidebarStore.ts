import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { persistStorage } from '@/lib/storage'

export const SIDEBAR_STORAGE_KEY = 'eisss-crm.sidebar'

interface SidebarState {
  /** Desktop only: the sidebar shrinks to an icon rail. Labels stay in the page for screen readers. */
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  toggle: () => void
}

export const useSidebarStore = create<SidebarState>()(
  persist(
    (set) => ({
      collapsed: false,
      setCollapsed: (collapsed) => set({ collapsed }),
      toggle: () => set((s) => ({ collapsed: !s.collapsed })),
    }),
    {
      name: SIDEBAR_STORAGE_KEY,
      version: 1,
      storage: persistStorage,
      partialize: (s) => ({ collapsed: s.collapsed }),
      merge: (saved, current) => ({ ...current, collapsed: (saved as { collapsed?: unknown } | null)?.collapsed === true }),
    },
  ),
)
