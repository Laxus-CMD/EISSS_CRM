import { create } from 'zustand'

/** A save the server did not take, kept until it is retried, fixed or dismissed. */
export interface FailedSave {
  /** One per record, like "account:<id>". A later success for the same key clears it. */
  key: string
  label: string
  reason: string
  at: number
}

export type SaveStatus = 'saved' | 'saving' | 'not-saved'

interface SaveState {
  inFlight: number
  failed: FailedSave[]
  /** Runs one save and keeps the sidebar status honest while it does. */
  track: <T>(key: string, label: string, run: () => Promise<T>) => Promise<T>
  dismiss: (key: string) => void
  reset: () => void
}

export const useSaveStore = create<SaveState>()((set) => ({
  inFlight: 0,
  failed: [],
  track: async (key, label, run) => {
    set((s) => ({ inFlight: s.inFlight + 1 }))
    try {
      const result = await run()
      set((s) => ({ inFlight: s.inFlight - 1, failed: s.failed.filter((f) => f.key !== key) }))
      return result
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error.'
      set((s) => ({
        inFlight: s.inFlight - 1,
        failed: [{ key, label, reason, at: Date.now() }, ...s.failed.filter((f) => f.key !== key)],
      }))
      throw err
    }
  },
  dismiss: (key) => set((s) => ({ failed: s.failed.filter((f) => f.key !== key) })),
  reset: () => set({ inFlight: 0, failed: [] }),
}))

/** Not saved wins over saving: a failure must never hide behind a later save. */
export function saveStatus(s: Pick<SaveState, 'inFlight' | 'failed'>): SaveStatus {
  if (s.failed.length) return 'not-saved'
  return s.inFlight > 0 ? 'saving' : 'saved'
}

export const useSaveStatus = () => useSaveStore(saveStatus)
