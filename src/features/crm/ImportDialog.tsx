import { Upload } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { ApiError } from '@/lib/api'
import { useSaveStore } from '@/store/useSaveStore'
import { crmApi, type ImportResult } from './api'

const COLUMNS = 'account_name, type, owner_email, phone, email, website, notes, contact_name, contact_title, contact_email, contact_phone'

/**
 * CSV import: pick a file, see a preview of every row, then import. The import is all or nothing.
 * The file is read in the browser and sent as text; it is never kept.
 */
export function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const track = useSaveStore((s) => s.track)

  const pick = async (f: File | undefined) => {
    setPreview(null)
    setError(null)
    if (!f) return
    if (f.size > 1_500_000) return setError('That file is larger than about 1.5 MB. Split it up.')
    const text = await f.text()
    setFile({ name: f.name, text })
    setBusy(true)
    try {
      setPreview(await crmApi.importAccounts(text, true))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not check the file.')
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    if (!file) return
    setBusy(true)
    try {
      const result = await track('import', `Import ${file.name}`, () => crmApi.importAccounts(file.text, false))
      setPreview(result)
      onImported()
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setError('Nothing was imported: some rows changed since the preview. Check the file again.')
      else setError(err instanceof ApiError ? err.message : 'Could not import.')
    } finally {
      setBusy(false)
    }
  }

  const bad = preview?.rows.filter((r) => r.errors.length) ?? []
  const done = preview && !preview.dryRun && preview.ok

  return (
    <Dialog title="Import accounts and contacts" onClose={onClose} wide>
      <div className="flex flex-col gap-4 text-[13.5px]">
        <p className="text-muted">
          One row per account, with an optional contact. Rows with the same account name add more contacts to it. Columns: <code className="font-mono text-[12px]">{COLUMNS}</code>. Only{' '}
          <code className="font-mono text-[12px]">account_name</code> is required. Everything imports, or nothing does.
        </p>
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-line-strong px-4 py-3 hover:bg-fill">
          <Upload className="size-4 text-muted" aria-hidden="true" />
          <span>{file ? file.name : 'Choose a .csv file'}</span>
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {busy ? <p role="status" className="text-muted">Checking…</p> : null}
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        {preview?.fileErrors.length ? (
          <ul role="alert" className="m-0 list-disc rounded-xl bg-bad/10 py-2.5 pr-3.5 pl-8 text-bad">
            {preview.fileErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
        {preview && !preview.fileErrors.length ? (
          <>
            <p role="status" className={done ? 'font-medium text-good' : preview.ok ? 'font-medium' : 'font-medium text-bad'}>
              {done
                ? `Imported ${preview.accounts} accounts and ${preview.contacts} contacts.`
                : preview.ok
                  ? `Ready: ${preview.accounts} accounts and ${preview.contacts} contacts from ${preview.rows.length} rows.`
                  : `${bad.length} of ${preview.rows.length} rows need fixing. Nothing will be imported until they are.`}
            </p>
            <div className="max-h-72 overflow-auto rounded-xl border border-line">
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 bg-surface text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Line</th>
                    <th className="px-3 py-2 font-medium">Account</th>
                    <th className="px-3 py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.line} className="border-t border-line align-top">
                      <td className="px-3 py-1.5 num">{r.line}</td>
                      <td className="px-3 py-1.5">{r.accountName || <em className="text-faint">empty</em>}</td>
                      <td className="px-3 py-1.5">
                        {r.errors.length ? (
                          <>
                            <Pill tone="bad">Error</Pill> <span className="text-bad">{r.errors.join(' ')}</span>
                          </>
                        ) : (
                          <Pill tone="good">{r.outcome === 'new-account' ? 'New account' : 'Adds to the account above'}{r.contact ? ' with a contact' : ''}</Pill>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
          {done ? null : (
            <Button variant="primary" disabled={busy || !preview?.ok} onClick={() => void run()}>
              Import
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
