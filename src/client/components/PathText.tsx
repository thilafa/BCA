/** Where the kept tail of a path starts: its last two segments (`\LIVE\Game.log`), or the whole path. */
export function pathTailStart(path: string): number {
  const seps = [...path.matchAll(/[\\/]/g)].map((m) => m.index)
  return seps.length >= 2 ? seps[seps.length - 2]! : 0
}

/**
 * A file path on one line, as written (case kept): short of room its middle gives way, ellipsized, while its last
 * two segments stay whole. The full path is its title.
 */
export function PathText({ path }: { path: string }): React.JSX.Element {
  const cut = pathTailStart(path)
  return (
    <span className="path-text mono" title={path}>
      <span className="path-head">{path.slice(0, cut)}</span>
      <span className="path-tail">{path.slice(cut)}</span>
    </span>
  )
}
