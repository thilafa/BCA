import { useEffect, useState } from 'react'

/** this device's clock (ms), refreshed every `periodMs` (each minute by default): a relative time stays current */
export function useNow(periodMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), periodMs)
    return () => clearInterval(id)
  }, [periodMs])
  return now
}
