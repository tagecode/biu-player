import { forwardRef, type InputHTMLAttributes } from 'react'
import { cn } from '@renderer/lib/utils'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type = 'text', autoComplete = 'off', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      autoComplete={autoComplete}
      className={cn(
        'h-9 w-full rounded-[3px] border border-line bg-surface/70 px-3 text-sm text-ink transition-colors placeholder:text-muted/70 focus:border-accent/50 focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
)

Input.displayName = 'Input'
