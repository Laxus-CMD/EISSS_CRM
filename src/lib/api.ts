/** Talks to the API on the same origin. Errors carry the server's message and per-field problems. */

export class ApiError extends Error {
  readonly status: number
  readonly fields: Record<string, string>
  /** On a 409: the record as it is on the server now. */
  readonly current: unknown

  constructor(status: number, message: string, fields: Record<string, string> = {}, current?: unknown) {
    super(message)
    this.status = status
    this.fields = fields
    this.current = current
  }
}

/** Called on any 401, so the app can return to the sign-in page. */
let onSignedOut: () => void = () => {}
export const setSignedOutHandler = (fn: () => void) => {
  onSignedOut = fn
}

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  const text = await res.text()
  let json: Record<string, unknown> | null = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* not JSON: a proxy error page */
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/login')) onSignedOut()
    throw new ApiError(
      res.status,
      typeof json?.error === 'string' ? json.error : `The server answered ${res.status}.`,
      (json?.fields as Record<string, string>) ?? {},
      json?.current,
    )
  }
  return json as T
}

/** Fetches a file and has the browser save it. The server names the file in Content-Disposition. */
export async function download(path: string): Promise<void> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  if (!res.ok) {
    if (res.status === 401) onSignedOut()
    let message = `The server answered ${res.status}.`
    try {
      const json = JSON.parse(await res.text()) as { error?: unknown }
      if (typeof json.error === 'string') message = json.error
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message)
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'export'
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const get =<T>(path: string) => api<T>('GET', path)
export const post = <T>(path: string, body: unknown = {}) => api<T>('POST', path, body)
export const patch = <T>(path: string, body: unknown) => api<T>('PATCH', path, body)
export const put = <T>(path: string, body: unknown) => api<T>('PUT', path, body)

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v))
  const out = s.toString()
  return out ? `?${out}` : ''
}
