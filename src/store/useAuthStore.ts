import { create } from 'zustand'
import type { Capabilities, Role } from '@shared/access'
import { get, post, setSignedOutHandler } from '@/lib/api'
import { useSaveStore } from '@/store/useSaveStore'

export interface Me {
  user: { id: string; email: string; name: string }
  roles: Role[]
  employeeId: string | null
  hasReports: boolean
  caps: Capabilities
}

/**
 * Who is signed in. Kept in memory only: the session lives in an HttpOnly cookie, and nothing
 * about the person or their data is written to the browser.
 */
interface AuthState {
  phase: 'checking' | 'signed-out' | 'signed-in'
  me: Me | null
  /** Why the last session ended, shown on the sign-in page. */
  notice: string | null
  check: () => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  ended: () => void
}

export const useAuthStore = create<AuthState>()((set, getState) => ({
  phase: 'checking',
  me: null,
  notice: null,
  check: async () => {
    try {
      const me = await get<Me>('/auth/me')
      set({ phase: 'signed-in', me })
    } catch {
      set({ phase: 'signed-out', me: null })
    }
  },
  signIn: async (email, password) => {
    const me = await post<Me>('/auth/login', { email, password })
    useSaveStore.getState().reset()
    set({ phase: 'signed-in', me, notice: null })
  },
  signOut: async () => {
    try {
      await post('/auth/logout')
    } finally {
      useSaveStore.getState().reset()
      set({ phase: 'signed-out', me: null, notice: null })
    }
  },
  ended: () => {
    if (getState().phase !== 'signed-in') return
    set({ phase: 'signed-out', me: null, notice: 'Your session ended, so your last change may not have been saved. Sign in again to continue.' })
  },
}))

setSignedOutHandler(() => useAuthStore.getState().ended())

export const useMe = () => useAuthStore((s) => s.me)
export const useCaps = () => useAuthStore((s) => s.me?.caps ?? null)
