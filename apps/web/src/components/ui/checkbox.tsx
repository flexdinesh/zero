import { cn } from "cn"
import { CheckIcon, MinusIcon } from "lucide-react"
import type { ButtonHTMLAttributes, MouseEvent, Ref } from "react"

type NativeProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-checked" | "aria-label" | "children" | "role" | "title" | "type">

interface CheckboxProps extends NativeProps {
  // checked is "mixed" when only part of what it stands for is on.
  checked: boolean | "mixed"
  // onCheckedChange gets the wanted state; a mixed box turns on.
  onCheckedChange(checked: boolean): void
  // label names what the box turns on.
  label: string
  // title overrides the tooltip, e.g. to add a shortcut.
  title?: string
  // disabledReason keeps the box focusable but inert, and explains why.
  disabledReason?: string
  ref?: Ref<HTMLButtonElement>
}

// Checkbox is a tri-state box in rows and headers: a 14px box in a 20px
// target, which --checkbox-hit widens on touch rows.
export function Checkbox({ checked, className, disabledReason, label, onCheckedChange, onClick, ref, title, ...props }: CheckboxProps) {
  const inert = Boolean(disabledReason)
  return (
    <button ref={ref} type="button" role="checkbox" className={cn("ui-checkbox", className)} aria-checked={checked} aria-label={label}
      aria-disabled={inert || undefined} title={disabledReason || title || label}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        onClick?.(event)
        if (!inert) onCheckedChange(checked !== true)
      }}
      {...props}>
      <span className="ui-checkbox-box" aria-hidden="true">
        {checked === "mixed" ? <MinusIcon /> : checked ? <CheckIcon /> : null}
      </span>
    </button>
  )
}
