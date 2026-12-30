import { useCallback, useState } from "react"

import { isTrusted, readMemory, rememberTrusted, updateMemory } from "../../workspace/workspace-memory.ts"

// useProjectTrust is whether this browser trusts the project's code to run
// (decision 0218), remembered with the project's workspace.
export function useProjectTrust(project: string): { trusted: boolean; trust(): void } {
  const [state, setState] = useState(() => ({ project, trusted: isTrusted(readMemory(), project) }))
  if (state.project !== project) setState({ project, trusted: isTrusted(readMemory(), project) })
  const trust = useCallback(() => {
    updateMemory((memory) => rememberTrusted(memory, project))
    // Storage can be blocked; the choice then lasts as long as the page.
    setState({ project, trusted: true })
  }, [project])
  return { trusted: state.project === project && state.trusted, trust }
}
