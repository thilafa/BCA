import { createElement, useEffect, useRef, useState } from 'react'

export interface IncrementalList<T> {
  visible: T[]
  listRef: React.RefObject<HTMLUListElement | null>
  /** the `<li>` to render at the end of the list; null once everything is visible */
  sentinel: React.ReactNode
}

/**
 * Renders a long list a page at a time: the first `page` items, then `page` more each time the sentinel comes
 * within 120 px of the list's visible bottom. A new `resetKey` (the search query) goes back to the first page and
 * scrolls the list to its top. Without IntersectionObserver every item is rendered.
 */
export function useIncrementalList<T>(items: T[], opts: { page?: number; resetKey?: unknown } = {}): IncrementalList<T> {
  const page = opts.page ?? 30
  const [count, setCount] = useState(page)
  const [sentinelEl, setSentinelEl] = useState<HTMLLIElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const paged = typeof IntersectionObserver !== 'undefined'
  const done = !paged || count >= items.length

  useEffect(() => {
    setCount(page)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [opts.resetKey, page])

  // A fresh observer per page: it reports the sentinel's state at once, so a still-visible sentinel loads the next page.
  useEffect(() => {
    if (!paged || !sentinelEl) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setCount((c) => c + page)
      },
      { root: listRef.current, rootMargin: '0px 0px 120px 0px' }
    )
    observer.observe(sentinelEl)
    return () => observer.disconnect()
  }, [paged, sentinelEl, count, page])

  return {
    visible: done ? items : items.slice(0, count),
    listRef,
    sentinel: done ? null : createElement('li', { 'aria-hidden': true, ref: setSentinelEl, key: '__sentinel', style: { height: 1 } })
  }
}
