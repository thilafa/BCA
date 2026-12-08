import { useState } from 'react'
import type { AckResult } from '../connection'
import { ErrorBanner } from './banners'
import { messageOf } from './manifest/manifestModel'

/** Runs one request at a time and keeps its error text for inline display. */
export function useAction(ignoreError?: (message: string) => boolean) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<AckResult | void>, fallback = 'The server rejected the change'): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const r = await action()
      if (r && !r.ok) setError(r.error ?? fallback)
    } catch (e) {
      const message = messageOf(e)
      if (!ignoreError?.(message)) setError(message)
    } finally {
      setBusy(false)
    }
  }
  return { error, busy, run }
}

/** A refused setting change: DISMISS, and it goes by itself (an error banner). The LAN error is persistent status. */
export function InlineError({ text }: { text: string | null | undefined }): React.JSX.Element | null {
  return <ErrorBanner text={text} />
}
