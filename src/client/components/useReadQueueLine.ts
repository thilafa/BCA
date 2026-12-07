import { useEffect, useState } from 'react'
import type { ReadQueueStatus } from '@shared/protocol'
import { readQueueLine } from './readQueueLine'

/** readQueueLine now; while there is a line it is re-read every second, so its timed notices go by themselves */
export function useReadQueueLine(q: ReadQueueStatus | null | undefined): string | null {
  const [, tick] = useState(0)
  const line = readQueueLine(q ?? null, Date.now())
  const showing = line !== null
  useEffect(() => {
    if (!showing) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [showing])
  return line
}
