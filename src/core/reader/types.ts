import type { FreightRead } from './freight/types'

/** One place an objective's cargo is collected, as text: its amount is usually not shown (null). */
export interface RawPickup {
  location: string | null
  scu: string | null
}

/** What a reader engine (AI or OCR) saw on the contract screen, as text; nothing is validated yet. */
export interface RawRead {
  title: string | null
  issuer: string | null
  reward: string | null
  maxBoxSize: string | null
  objectives: {
    commodity: string | null
    scu: string | null
    /** the single pickup place; only a fallback for a read that lists no `pickups` */
    pickup: string | null
    /** every "Collect X from <place>" of the objective, in screen order */
    pickups?: RawPickup[]
    destination: string | null
  }[]
  /**
   * 0..1 per field, keyed "title", "reward", "maxBoxSize", "objectives.<i>.<commodity|scu|pickup|destination>" and
   * "objectives.<i>.pickups.<j>.<location|scu>".
   * A field without an entry counts as unconfident.
   */
  confidence: Record<string, number>
  /**
   * The model that produced the read, when the engine knows it. For AI engines this is the model that
   * actually answered, which differs from the configured one when the provider fell back to another model.
   */
  model?: string
  /** a remark for the owner's banner (e.g. that nothing was recognized); passed on in ReadResult.error */
  note?: string
}

/** A place the read did not name but stands in for (the game's location placeholder is the Nyx Gateway (Pyro)). */
export type AssumedPlace = 'game-placeholder'
export const GAME_PLACEHOLDER: AssumedPlace = 'game-placeholder'

/** A pickup of a read objective: the location through the strict matcher (null: unmatched), the text as read, the amount if shown. */
export interface ReadPickup {
  locationId: string | null
  rawLocation: string | null
  scu: number | null
  /** the location stands in for the game's placeholder text; not amber, but noted */
  assumed?: AssumedPlace
}

export interface ReadFields {
  title: string | null
  reward: number | null
  maxBoxSize: number | null
  objectives: {
    commodity: string | null
    scuTotal: number | null
    /** the single pickup, when the read has exactly one; null with several (see pickups) */
    pickupId: string | null
    rawPickup: string | null
    /** every pickup read, in screen order; absent in reads stored before pickup lists (see readPickups) */
    pickups?: ReadPickup[]
    destinationId: string | null
    rawDestination: string | null
    /** the destination stands in for the game's placeholder text; not amber, but noted */
    destinationAssumed?: AssumedPlace
  }[]
  /** field paths to show amber: "title", "reward", "maxBoxSize", "objectives.<i>.<commodity|scuTotal|pickup|destination>",
   * "objectives.<i>.pickups.<j>.<location|scu>", and "objectives" when the read has none */
  uncertain: string[]
}

/**
 * A read asked for one contract (CAPTURE on its Manifest banner or in its editor): no title matching, the contract is
 * given. `apply`: a clean result is applied to it, anything uncertain opens its review. `fill`: the result fills the
 * open editor of the client that asked, and is never applied from elsewhere.
 */
export interface ReadTarget {
  contractId: string
  mode: 'apply' | 'fill'
}
export const READ_TARGET_MODES: readonly ReadTarget['mode'][] = ['apply', 'fill']

export interface ReadResult {
  id: string
  /** ISO timestamp */
  at: string
  engine: 'claude' | 'openai' | 'paddle'
  model: string | null
  ms: number
  fields: ReadFields
  /** the match when the screen was read (kept with stored captures); clients re-match against the current state */
  matchedContractId: string | null
  error?: string
  /** a FREIGHT MANAGER terminal read (Polish 2 §4): `fields` are then empty and this is the read */
  freight?: FreightRead
  /** the contract this read was asked for (set by the server from the request); absent for a free scan */
  target?: ReadTarget
}

/** A reader engine; implementations live in the main process. `png` is a Uint8Array (a Node Buffer fits) because src/core has no Node types. */
export interface Reader {
  id: ReadResult['engine']
  available(): Promise<boolean>
  read(png: Uint8Array, hints: { locations: string[]; commodities: string[] }): Promise<RawRead>
}
