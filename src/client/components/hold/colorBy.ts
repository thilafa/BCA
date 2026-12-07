import { useCallback, useState } from 'react'
import { colorOf } from '@core/model/commodityColors'
import type { HoldBox } from '@core/hold/types'
import { locationColor } from '../locationColors'

export type ColorBy = 'location' | 'cargo'

export const COLOR_BY_KEY = 'bca.holdColorBy'

/** a stored value, else 'location' (anything else, null, storage refused) */
export function parseColorBy(raw: string | null): ColorBy {
  return raw === 'cargo' ? 'cargo' : 'location'
}

function readColorBy(): ColorBy {
  try {
    return parseColorBy(localStorage.getItem(COLOR_BY_KEY))
  } catch {
    // storage refused: the default
    return 'location'
  }
}

/** COLOR BY for this device: read once with try/catch, written with try/catch (a refusal keeps it for the page) */
export function useColorBy(): [ColorBy, (next: ColorBy) => void] {
  const [colorBy, setColorBy] = useState(readColorBy)
  const set = useCallback((next: ColorBy) => {
    setColorBy(next)
    try {
      localStorage.setItem(COLOR_BY_KEY, next)
    } catch {
      // storage refused: the choice lasts for this page only
    }
  }, [])
  return [colorBy, set]
}

/** the palette index a box is painted with: its destination's (locationColor) or its commodity's (colorOf); null = steel */
export function boxColorIndex(colorBy: ColorBy, box: Pick<HoldBox, 'destId' | 'commodity'> | undefined, cargoColors: ReadonlyMap<string, number>): number | null {
  if (box === undefined) return null
  if (colorBy === 'cargo') return colorOf(cargoColors, box.commodity)
  return box.destId === null ? null : locationColor(box.destId)
}

/** CSS colour of a commodity's swatch: var(--loc-n), or var(--dest-unknown) without a colour */
export function cargoColorVar(cargoColors: ReadonlyMap<string, number>, commodityKey: string): string {
  const index = colorOf(cargoColors, commodityKey)
  return index === null ? 'var(--dest-unknown)' : `var(--loc-${index})`
}
