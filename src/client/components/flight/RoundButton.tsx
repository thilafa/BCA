import { Fragment } from 'react'
import { Icon, type IconName } from './icons'

export type RoundFace = 'neutral' | 'green' | 'yellow'

/**
 * A raised round button, inert. Only the round face is the `<button>`; the label is text beside it, as the
 * prototype's request buttons (`.req .btn`, neutral) and radar scope (`.radar .scope`, muted green, with its two
 * sonar rings). The yellow face is the prototype's Flight ready start button (`.start`): 65 px in the keys row,
 * where its label sits on the face itself, one word per line.
 */
export function RoundButton({ label, icon, face = 'neutral' }: { label: string; icon?: IconName; face?: RoundFace }): React.JSX.Element {
  if (face === 'yellow') {
    return (
      <button type="button" className="start" aria-label={label} disabled>
        <span>
          {label.split(' ').map((word, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {word}
            </Fragment>
          ))}
        </span>
      </button>
    )
  }
  const green = face === 'green'
  return (
    <div className={green ? 'radar' : 'req'}>
      <button type="button" className={green ? 'scope' : 'btn'} aria-label={label} disabled>
        {icon !== undefined && <Icon name={icon} />}
        {green && (
          <>
            <i />
            <i />
          </>
        )}
      </button>
      <span>{label}</span>
    </div>
  )
}
