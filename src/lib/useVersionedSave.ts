import { useState } from 'react'
import { ApiError } from '@/lib/api'
import { useSaveStore } from '@/store/useSaveStore'

/**
 * One save of a versioned record. Tracks it in the sidebar status, keeps field errors, and on a
 * 409 keeps the newer record so the form can show what changed without losing what was typed.
 */
export function useVersionedSave<R extends { version: number }>(key: string, label: string) {
  const track = useSaveStore((s) => s.track)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [conflict, setConflict] = useState<{ message: string; theirs: R } | null>(null)

  /** `onConflict` gets the newer record, so the form can move its base version to it. */
  const run = async (call: () => Promise<R>, onConflict?: (theirs: R) => void): Promise<R | null> => {
    setBusy(true)
    setError(null)
    setConflict(null)
    try {
      return await track(key, label, call)
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, 'Could not save.')
      if (e.status === 409 && e.current && typeof e.current === 'object' && 'version' in e.current) {
        setConflict({ message: e.message, theirs: e.current as R })
        onConflict?.(e.current as R)
      } else {
        setError(e)
      }
      return null
    } finally {
      setBusy(false)
    }
  }

  return { run, busy, error, conflict, clear: () => (setError(null), setConflict(null)) }
}

/** The message under a field, if the server named it. */
export const fieldError = (e: ApiError | null, name: string) => e?.fields[name]
