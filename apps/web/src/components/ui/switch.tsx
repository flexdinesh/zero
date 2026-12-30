import { cn } from "cn"
import type { ButtonHTMLAttributes, Ref } from "react"

type NativeProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-checked" | "children" | "onClick" | "role" | "type">

interface SwitchProps extends NativeProps {
  checked: boolean
  onCheckedChange(checked: boolean): void
  ref?: Ref<HTMLButtonElement>
}

// Switch turns one setting on or off at once (decision 0224). A label names
// it through its id, or aria-label does.
export function Switch({ checked, className, onCheckedChange, ref, ...props }: SwitchProps) {
  return (
    <button ref={ref} type="button" role="switch" className={cn("ui-switch", className)} aria-checked={checked}
      onClick={() => onCheckedChange(!checked)} {...props}>
      <span className="ui-switch-knob" aria-hidden="true" />
    </button>
  )
}
