import { useEffect, useState } from 'react'

/** The trimmed value, once it has stopped changing for `ms`. */
export function useDebounced(value: string, ms = 250) {
  const [v, setV] = useState(value.trim())
  useEffect(() => {
    const id = setTimeout(() => setV(value.trim()), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}
