import { cn } from "cn"
import { CheckIcon } from "lucide-react"
import type { HTMLAttributes, ReactNode } from "react"

// StepState is where the user is: a step still ahead, the one to take now,
// or one taken.
export type StepState = "todo" | "now" | "done"

// Steps is a numbered list of what the user does, in order (decision 0203).
export function Steps({ className, ...props }: HTMLAttributes<HTMLOListElement>) {
  return <ol className={cn("ui-steps", className)} {...props} />
}

interface StepProps {
  title: ReactNode
  state?: StepState
  children?: ReactNode
}

// Step is one numbered step: its title, then what it needs. A taken step
// shows a check in place of its number and says so to assistive tech; the
// step to take now is the list's current step.
export function Step({ title, state = "todo", children }: StepProps) {
  return (
    <li className="ui-step" data-state={state} aria-current={state === "now" ? "step" : undefined}>
      <span className="ui-step-mark" aria-hidden="true">{state === "done" && <CheckIcon />}</span>
      <div className="ui-step-body">
        <span className="ui-step-title">{title}{state === "done" && <span className="visually-hidden"> (done)</span>}</span>
        {children}
      </div>
    </li>
  )
}
