import { classes, useControl, usePressMotion } from './useControl'

/**
 * The NAV / SCM rocker, double width: the reported half is sunk and lit (NAV cyan, SCM green by the skin's CSS).
 * With `null` (unavailable, or stealth) no half is lit, as in the prototype (§5.6). Pressable when main allows it,
 * whatever the mode shown: each half sends its own action, `{ id: 'mode', half }` (R22); pending, the rocker pulses.
 */
export function MasterModeKey({ mode }: { mode: 'nav' | 'scm' | null }): React.JSX.Element {
  const control = useControl('mode')
  return (
    <div className={classes('rock', control.pending && 'pend')} role="group" aria-label="MASTER MODE">
      {(['nav', 'scm'] as const).map((half) => (
        <RockHalf key={half} half={half} lit={mode === half} enabled={control.enabled} onPress={() => void control.press(half)} />
      ))}
    </div>
  )
}

function RockHalf({ half, lit, enabled, onPress }: { half: 'nav' | 'scm'; lit: boolean; enabled: boolean; onPress: () => void }): React.JSX.Element {
  const motion = usePressMotion(enabled)
  return (
    <button type="button" className={motion.down ? 'down' : undefined} data-m={half} aria-pressed={lit} disabled={!enabled} onClick={onPress} {...motion.handlers}>
      {half.toUpperCase()}
    </button>
  )
}
