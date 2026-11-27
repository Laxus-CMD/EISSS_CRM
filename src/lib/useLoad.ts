import { useEffect, useRef, useState } from 'react'

export type Load<T> =
  | { state: 'loading'; data?: undefined; error?: undefined }
  | { state: 'ready'; data: T; error?: undefined }
  | { state: 'error'; data?: undefined; error: string }

type Settled<T> = { key: string; ok: true; data: T } | { key: string; ok: false; error: string }

/**
 * Loads something from the API and keeps loading, loaded and failed apart, so a failure never
 * shows up as an empty list or a zero. `key` names what is being loaded: when it changes, it loads
 * again, and an answer for an older key is ignored.
 */
export function useLoad<T>(load: () => Promise<T>, key: string): Load<T> & { reload: () => void; set: (data: T) => void } {
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const [tick, setTick] = useState(0)
  const loader = useRef(load)
  // Kept current after each render, so the effect below always calls the latest loader.
  useEffect(() => {
    loader.current = load
  })
  const full = `${key}#${tick}`

  useEffect(() => {
    let live = true
    loader.current().then(
      (data) => live && setSettled({ key: full, ok: true, data }),
      (err: unknown) => live && setSettled({ key: full, ok: false, error: err instanceof Error ? err.message : 'Unknown error.' }),
    )
    return () => {
      live = false
    }
  }, [full])

  const result: Load<T> =
    !settled || settled.key !== full ? { state: 'loading' } : settled.ok ? { state: 'ready', data: settled.data } : { state: 'error', error: settled.error }

  return {
    ...result,
    reload: () => setTick((t) => t + 1),
    set: (data: T) => setSettled({ key: full, ok: true, data }),
  } as Load<T> & { reload: () => void; set: (data: T) => void }
}
