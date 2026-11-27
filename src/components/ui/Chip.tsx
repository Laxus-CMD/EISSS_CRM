// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type Tone = 'accent' | 'bad' | 'warn' | 'good' | 'neutral'

const TONES: Record<Tone, string> = {
  accent: 'bg-accent/15 text-accent',
  bad: 'bg-bad/15 text-bad',
  warn: 'bg-warn/15 text-warn',
  good: 'bg-good/15 text-good',
  neutral: 'bg-fill-strong text-muted',
}

/** A status label. Always has words, so color is never the only cue. */
export function Pill({ tone = 'accent', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium', TONES[tone], className)}>
      {children}
    </span>
  )
}

/** Marks records that came from the sample data seed. */
export function SampleBadge() {
  return (
    <Pill tone="neutral" className="uppercase tracking-[0.04em]">
      Sample
    </Pill>
  )
}

export function Dot({ color, className }: { color: string; className?: string }) {
  return <i aria-hidden="true" className={cn('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: color }} />
}
