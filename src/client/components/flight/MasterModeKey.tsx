/**
 * The NAV / SCM rocker, double width: the reported half is sunk and lit (NAV cyan, SCM green by the skin's CSS).
 * With `null` (unavailable, or stealth) no half is lit: the two halves already are the key's pair (§5.6). Inert.
 */
export function MasterModeKey({ mode }: { mode: 'nav' | 'scm' | null }): React.JSX.Element {
  return (
    <div className="rock" role="group" aria-label="MASTER MODE">
      <button type="button" data-m="nav" aria-pressed={mode === 'nav'} disabled>
        NAV
      </button>
      <button type="button" data-m="scm" aria-pressed={mode === 'scm'} disabled>
        SCM
      </button>
    </div>
  )
}
