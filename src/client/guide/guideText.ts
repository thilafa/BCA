import type { HelpId } from '../help/helpText'
import type { GuideStepId, GuideTarget } from './guideModel'

export const GUIDE = {
  title: 'GETTING STARTED',
  intro: 'BCA plans your hauling route, shows where every box goes in your hold, and keeps a live manifest while you fly.',
  setUp: 'SET UP',
  howRunWorks: 'HOW A RUN WORKS',
  done: (n: number, of: number): string => `${n} OF ${of} DONE`,
  allSet: 'ALL SET',
  close: 'CLOSE',
  go: 'GO ›',
  back: 'BACK',
  onThePc: 'DO THIS ON THE PC',
  steps: {
    ship: {
      title: 'PICK YOUR SHIP',
      text: () => 'Its cargo grids decide how much fits, the largest box, and where each box goes in the hold.'
    },
    log: {
      title: 'CONNECT THE GAME LOG',
      text: () =>
        "BCA finds Star Citizen's Game.log by itself and only reads it. It follows your contracts there: each stop you finish, each payment, and where you start. If it is not found, pick your install or a path."
    },
    scan: {
      title: 'SET UP SCANNING',
      text: () =>
        'Mark where contracts sit on your screen, once (CALIBRATE). Reads run on this PC for free; an API key under SCREEN READING gives more forgiving reads.'
    },
    contract: {
      title: 'SCAN YOUR FIRST CONTRACT',
      text: (hotkey: string) =>
        `Accept a hauling contract in the game, then, with it on screen, press ${hotkey} or + CONTRACT › CAPTURE SCREEN. BCA reads it in full: cargo, amounts, reward and max box size. No scanner? Type it in with + CONTRACT › ENTER BY HAND.`
    }
  } satisfies Record<GuideStepId, { title: string; text(hotkey: string): string }>
}

export type ExplainerId = 'route' | 'hold' | 'manifest' | 'second'

export interface Explainer {
  title: string
  intro: string
  steps?: string[]
  terms: { help: HelpId }[]
  go?: GuideTarget
}

export const EXPLAINERS: Record<ExplainerId, Explainer> = {
  route: {
    title: 'ROUTE',
    intro: 'The Route screen puts your stops in the order that flies the least. The next stop is on top; the map shows the whole run.',
    terms: [{ help: 'route.start' }, { help: 'route.stopDone' }, { help: 'route.autoOrder' }, { help: 'route.manual' }]
  },
  hold: {
    title: 'HOLD',
    intro: "Where every box goes, stop by stop, in your ship's hold.",
    terms: [{ help: 'hold.before' }, { help: 'hold.after' }]
  },
  manifest: {
    title: 'MANIFEST',
    intro: 'Every contract, what to pick up and what to deliver, and what the run has earned.',
    terms: [
      { help: 'manifest.contracts' },
      { help: 'manifest.pickups' },
      { help: 'manifest.dropoffs' },
      { help: 'earn.earned' },
      { help: 'earn.archive' }
    ]
  },
  second: {
    title: 'SECOND SCREEN',
    intro: 'Keep BCA open on a second screen while you fly: any device with a browser on your home network.',
    steps: [
      'On this PC, open Settings › SECOND SCREEN and turn LAN ACCESS on.',
      'On the other device, open the address shown there.',
      'Enter the 6-digit pairing code (SHOW reveals it), or scan the QR code.'
    ],
    terms: [{ help: 'lan.https' }],
    go: { view: 'settings', section: 'SECOND SCREEN' }
  }
}
