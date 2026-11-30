// Adapted from College Hub (MIT). See THIRD_PARTY_NOTICES.md.
import type { ButtonHTMLAttributes, Ref } from 'react'
import { cn } from '@/lib/cn'

type Variant = 'primary' | 'ghost' | 'danger' | 'destructive' | 'subtle'
type Size = 'lg' | 'md' | 'sm'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent-fill text-on-accent hover:bg-accent-hover',
  ghost: 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-interactive',
  danger: 'bg-bad/10 text-bad hover:bg-bad/15',
  /** Solid red, for the second click of a confirm. */
  destructive: 'bg-bad text-white hover:bg-bad/90',
  subtle: 'text-muted hover:bg-interactive hover:text-ink',
}

const SIZES: Record<Size, string> = {
  /** 44 px tall: the one main action on a screen, easy to reach on a phone. */
  lg: 'h-11 px-5 text-[15px]',
  /** 40 px: the normal control. */
  md: 'h-10 px-4 text-[14px]',
  /** 32 px: compact, for dense rows and toolbars where space matters. */
  sm: 'h-8 px-3 text-[13px]',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>
  variant?: Variant
  size?: Size
}

export function Button({ variant = 'ghost', size = 'md', className, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[7px] font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-[var(--dur-hover)] ease-[var(--ease-out)] select-none active:scale-[0.985] disabled:pointer-events-none disabled:opacity-40',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
}

export function IconButton({ label, className, type = 'button', children, ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'grid size-8 shrink-0 cursor-pointer place-items-center rounded-[7px] text-muted transition-colors duration-[var(--dur-hover)] hover:bg-interactive hover:text-ink active:scale-[0.97]',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}
