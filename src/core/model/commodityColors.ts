import { commodityKey } from './commodityCodes'

/** The size of the location palette (`LOCATION_PALETTE` in the client); core cannot import it, so it is repeated here. */
const LOCATION_COUNT = 12

/**
 * commodityKey -> location palette index 1..12, in the order the marks were handed out (commodityCodes), so a
 * colour lives exactly as long as its mark (LCC-R12). Past 12 commodities the colours repeat (LCC-R13).
 */
export function commodityColors(codes: ReadonlyMap<string, string>): ReadonlyMap<string, number> {
  return new Map([...codes.keys()].map((key, i) => [key, (i % LOCATION_COUNT) + 1]))
}

/** the colour index of one commodity (any spelling commodityKey folds); null when it has no mark (unknown cargo) */
export function colorOf(colors: ReadonlyMap<string, number>, commodity: string): number | null {
  return colors.get(commodityKey(commodity)) ?? null
}
