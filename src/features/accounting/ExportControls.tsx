import { useId, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Label, Select } from '@/components/ui/Field'
import { ApiError, download, qs } from '@/lib/api'
import { useAuthStore } from '@/store/useAuthStore'

export const EXPORT_NOTICE = 'Not the official tax office format. The tax office format is not confirmed yet.'

/**
 * Downloads a structured invoice export. Shown only to people who may read accounting. The
 * notice stays next to the button, because the file is not valid for the tax office.
 */
export function ExportControls({ url, label, extra }: { url: string; label: string; extra?: Record<string, string> }) {
  const allowed = useAuthStore((s) => s.me?.caps.accountingRead)
  const [format, setFormat] = useState<'json' | 'csv'>('json')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(false)
  const noticeId = useId()
  if (!allowed) return null
  const run = async () => {
    setBusy(true)
    setError('')
    setStarted(false)
    try {
      await download(`${url}${qs({ ...extra, format })}`)
      setStarted(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not export.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-1.5" aria-busy={busy}>
      <div className="flex flex-wrap items-end gap-2">
        <Label label="Export format">
          <Select value={format} onChange={(e) => setFormat(e.target.value as 'json' | 'csv')} className="w-28">
            <option value="json">JSON</option>
            <option value="csv">CSV</option>
          </Select>
        </Label>
        <Button size="sm" disabled={busy} aria-describedby={noticeId} onClick={() => void run()}>
          <Download className="size-3.5" aria-hidden="true" />
          {label}
        </Button>
      </div>
      <p id={noticeId} className="text-[12.5px] text-muted">{EXPORT_NOTICE}</p>
      <p role="status" aria-live="polite" className="text-[13px] text-muted">{started ? 'Export started.' : ''}</p>
      {error ? <p role="alert" className="text-[13px] text-bad">{error}</p> : null}
    </div>
  )
}
