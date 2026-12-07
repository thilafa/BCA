import { Keys } from './Key'
import { RoundButton } from './RoundButton'

const POWER = ['all', 'shld', 'thr', 'wpn'] as const

/** POWER: ALL, SHLD, THR, WPN joined by the yellow bus line, and the Flight ready start button at the right. */
export function PowerPanel(): React.JSX.Element {
  return (
    <div className="keys">
      <div className="bus">
        <i />
        <i />
        <i />
        <i />
      </div>
      <Keys ids={POWER} />
      <RoundButton id="fltready" label="FLIGHT READY" face="yellow" />
    </div>
  )
}
