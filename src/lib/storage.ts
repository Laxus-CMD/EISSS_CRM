// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import { createJSONStorage } from 'zustand/middleware'

/**
 * localStorage that never throws. Only display preferences (the theme) are kept in the browser.
 * Business data never is: the server owns it.
 */
const memory = new Map<string, string>()

const safeStorage = {
  getItem(key: string): string | null {
    if (memory.has(key)) return memory.get(key)!
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key: string, value: string): void {
    try {
      localStorage.setItem(key, value)
      memory.delete(key)
    } catch {
      memory.set(key, value)
    }
  },
  removeItem(key: string): void {
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
    memory.delete(key)
  },
}

export const persistStorage = createJSONStorage(() => safeStorage)
