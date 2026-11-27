import { GitCompare } from 'lucide-react'

export interface ConflictField {
  label: string
  /** What the server has now. */
  theirs: string
  /** What is in the form. */
  mine: string
}

/**
 * Shown after a save made from an old version. The form keeps everything that was typed. Saving
 * again goes over the newer version on purpose, because the person has now seen it.
 */
export function ConflictNote({ message, fields }: { message: string; fields: ConflictField[] }) {
  const differing = fields.filter((f) => f.theirs !== f.mine)
  return (
    <div role="alert" className="rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-[13px]" data-conflict>
      <p className="flex items-center gap-2 font-medium text-warn">
        <GitCompare className="size-4" aria-hidden="true" />
        Not saved: this changed while you were editing
      </p>
      <p className="mt-1 text-muted">{message}</p>
      {differing.length ? (
        <table className="mt-2 w-full text-left">
          <thead className="text-[11.5px] text-faint">
            <tr>
              <th className="py-1 pr-3 font-medium">Field</th>
              <th className="py-1 pr-3 font-medium">Saved now</th>
              <th className="py-1 font-medium">Yours (kept in the form)</th>
            </tr>
          </thead>
          <tbody>
            {differing.map((f) => (
              <tr key={f.label} className="border-t border-warn/20 align-top">
                <td className="py-1 pr-3 text-muted">{f.label}</td>
                <td className="py-1 pr-3 break-words">{f.theirs || <em className="text-faint">empty</em>}</td>
                <td className="py-1 break-words">{f.mine || <em className="text-faint">empty</em>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-1 text-muted">Your values match what is saved now, apart from fields you did not change.</p>
      )}
      <p className="mt-2 text-muted">Save again to keep yours, or cancel to use what is saved now.</p>
    </div>
  )
}
