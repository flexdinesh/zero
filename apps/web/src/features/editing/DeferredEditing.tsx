import { useEffect, useState, type ComponentProps } from "react"

import { FeatureLoadFailure } from "../../components/ui/feature-load-failure.tsx"
import { StatusMessage } from "../../components/ui/notice.tsx"
import { deferImport, type DeferredImport } from "../../lib/deferred-import.ts"
import type { BufferCompare } from "./BufferCompare.tsx"
import type { TextEditor } from "./TextEditor.tsx"

// The editor and the compare view load on first use, each in its own chunk,
// so reading never loads CodeMirror or a diff (decision 0196).
const editorModule = deferImport(() => import("./TextEditor.tsx"))
const compareModule = deferImport(() => import("./BufferCompare.tsx"))

// bufferText is a buffer's text as a save sends it; null before the editor
// has held it.
export function bufferText(key: string): string | null {
  return editorModule.peek()?.editorText(key) ?? null
}

// forgetBuffer drops a buffer's editor state once its session ends.
export function forgetBuffer(key: string): void {
  editorModule.peek()?.forgetEditor(key)
}

type Load<Module> = { kind: "loading" | "error"; retrying: boolean } | { kind: "ready"; module: Module }

function useDeferred<Module>(deferred: DeferredImport<Module>): [Load<Module>, () => void] {
  const [load, setLoad] = useState<Load<Module>>(() => {
    const loaded = deferred.peek()
    return loaded ? { kind: "ready", module: loaded } : { kind: "loading", retrying: false }
  })
  useEffect(() => {
    if (load.kind !== "loading") return
    let active = true
    void deferred.load().then(
      (module) => { if (active) setLoad({ kind: "ready", module }) },
      () => { if (active) setLoad({ kind: "error", retrying: load.retrying }) },
    )
    return () => { active = false }
  }, [deferred, load])
  return [load, () => setLoad({ kind: "loading", retrying: true })]
}

function Pending<Module>({ load, feature, retry }: { load: Load<Module>; feature: string; retry(): void }) {
  if (load.kind === "loading") return <StatusMessage className="document-loading" role="status">Loading {feature}…</StatusMessage>
  return (
    <div className="error">
      <FeatureLoadFailure feature={`the ${feature}`} retry={load.kind === "error" && !load.retrying ? retry : undefined} />
    </div>
  )
}

export function DeferredEditor(props: ComponentProps<typeof TextEditor>) {
  const [load, retry] = useDeferred(editorModule)
  if (load.kind === "ready") return <load.module.TextEditor {...props} />
  return <Pending load={load} feature="editor" retry={retry} />
}

export function DeferredCompare(props: ComponentProps<typeof BufferCompare>) {
  const [load, retry] = useDeferred(compareModule)
  if (load.kind === "ready") return <load.module.BufferCompare {...props} />
  return <Pending load={load} feature="comparison" retry={retry} />
}
