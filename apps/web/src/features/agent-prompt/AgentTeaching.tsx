import { AppWindowIcon, FileCodeIcon, RouteIcon } from "lucide-react"

import { useServerPlace } from "../projects/ServerPlaceProvider.tsx"
import { teachingFlow, type Teaching } from "./agent-prompt.ts"

// AgentTeaching shows a new user what a feature makes and how to get it
// (decision 0203): an example of the result, then the three steps. The
// example is illustration, hidden from assistive tech: the heading above
// and the steps say the same in words.
export function AgentTeaching({ kind }: { kind: Teaching }) {
  const place = useServerPlace()
  return (
    <div className="agent-teaching">
      <Example kind={kind} />
      <ol className="agent-flow" aria-label="How it works">
        {teachingFlow(kind, place).map((step, index) => (
          <li key={step.title}>
            <span className="agent-flow-number" aria-hidden="true">{index + 1}</span>
            <strong>{step.title}</strong>
            <span>{step.detail}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Example({ kind }: { kind: Teaching }) {
  if (kind === "walkthroughs") {
    return (
      <div className="agent-example" aria-hidden="true">
        <div className="agent-example-bar"><RouteIcon />How login sessions refresh · Step 2 of 6</div>
        <div className="agent-example-narration"><b>Refresh now retries once</b>The branch wraps the call in one retry, so a stale token no longer signs the user out.</div>
        <div className="agent-example-code">
          <span>func refresh(ctx context.Context) error {"{"}</span>
          <span data-line="selected">  for attempt := 0; attempt &lt; 2; attempt++ {"{"}</span>
          <span data-line="selected">    if err := exchange(ctx); err == nil {"{"}</span>
          <span>      return nil</span>
        </div>
      </div>
    )
  }
  if (kind === "feedback") {
    return (
      <div className="agent-example" aria-hidden="true">
        <div className="agent-example-bar"><FileCodeIcon />auth/refresh.go · uncommitted</div>
        <div className="agent-example-code">
          <span data-line="removed">- if err := exchange(ctx); err != nil {"{"}</span>
          <span data-line="added">+ for attempt := 0; attempt &lt; 3; attempt++ {"{"}</span>
        </div>
        <div className="agent-example-thread">
          <div><b>You</b>Three attempts hammers the token server. Retry once.</div>
          <div><b>Agent</b>Changed to one retry with a backoff in refresh.go:13.</div>
        </div>
      </div>
    )
  }
  return (
    <div className="agent-example" aria-hidden="true">
      <div className="agent-example-bar"><AppWindowIcon /><code>localhost:5173/settings</code></div>
      <div className="agent-example-page">
        <span className="agent-example-page-title">Notifications</span>
        <span>Email me when a build fails.</span>
        <span className="agent-example-picked">Save changes<span className="agent-example-pin">1</span></span>
      </div>
      <div className="agent-example-thread">
        <div><b>You · Save changes button</b>Make this the primary button.</div>
        <div><b>Agent</b>Switched it to the primary variant in Settings.tsx:48.</div>
      </div>
    </div>
  )
}
