'use client'

import { Check, Copy } from 'lucide-react'
import { useRef, useState } from 'react'

const command = 'curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh'
const labels = { idle: 'Copy', copied: 'Copied', failed: 'Press Cmd/Ctrl+C', failedTouch: 'Hold text to copy' }

export function Install() {
  const code = useRef<HTMLElement>(null)
  const [status, setStatus] = useState<keyof typeof labels>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setStatus('copied')
    } catch {
      // The browser refused the clipboard: select the command to copy by hand.
      if (code.current) window.getSelection()?.selectAllChildren(code.current)
      setStatus(window.matchMedia('(pointer: coarse)').matches ? 'failedTouch' : 'failed')
    }
    window.setTimeout(() => setStatus('idle'), 2000)
  }

  return (
    <div className="landing-install">
      {/* Scrolls sideways when it doesn't fit, so the keyboard needs to reach it. */}
      <code ref={code} tabIndex={0}>
        {command}
      </code>
      <button type="button" data-status={status} onClick={() => void copy()}>
        <Copy size={18} aria-hidden="true" />
        <Check size={18} aria-hidden="true" />
        <span aria-live="polite">{labels[status]}</span>
      </button>
    </div>
  )
}
