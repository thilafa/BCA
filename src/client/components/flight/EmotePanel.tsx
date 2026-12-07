import type { EmoteId } from '@shared/telemetry'
import type { IconName } from './icons'
import { RoundButton } from './RoundButton'

// the prototype's emote groups (its `reqsF`): four groups of five, each emote with its icon
const GROUPS: [string, [EmoteId, string, IconName][]][] = [
  [
    'GREETINGS',
    [
      ['wave', 'WAVE', 'hand-waving'],
      ['greet', 'GREET', 'handshake'],
      ['salute', 'SALUTE', 'medal-military'],
      ['bow', 'BOW', 'hands-praying'],
      ['whistle', 'WHISTLE', 'mood-sing']
    ]
  ],
  [
    'SIGNALS',
    [
      ['agree', 'AGREE', 'thumbs-up'],
      ['disagree', 'DISAGREE', 'thumbs-down'],
      ['come', 'COME', 'arrows-in'],
      ['wait', 'WAIT', 'hand-palm'],
      ['point', 'POINT', 'hand-pointing']
    ]
  ],
  [
    'REACTIONS',
    [
      ['cheer', 'CHEER', 'confetti'],
      ['clap', 'CLAP', 'hands-clapping'],
      ['laugh', 'LAUGH', 'mood-happy'],
      ['cry', 'CRY', 'mood-cry'],
      ['gasp', 'GASP', 'mood-surprised']
    ]
  ],
  [
    'FUN',
    [
      ['dance', 'DANCE', 'music-notes'],
      ['flex', 'FLEX', 'barbell'],
      ['sit', 'SIT', 'armchair'],
      ['sleep', 'SLEEP', 'bed'],
      ['taunt', 'TAUNT', 'mood-tongue']
    ]
  ]
]

/**
 * EMOTES: twenty round request buttons in their four groups. Each sends its emote like any slice 4 request: only
 * with the setting on and the emote listed by the game, amber while pending.
 */
export function EmotePanel(): React.JSX.Element {
  return (
    <div className="egrid">
      {GROUPS.map(([name, emotes]) => (
        <div key={name} className="egrp">
          <small>{name}</small>
          <div className="reqs">
            {emotes.map(([id, label, icon]) => (
              <RoundButton key={id} id={id} label={label} icon={icon} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
