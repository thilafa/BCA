// Adapted from SuperCargo (MIT) — src/renderer/src/state/route.ts (buildDistMatrix, gatewaysBySystem, groupCost)
import type { Location, SystemId } from '../data/reference'

export interface CostSettings {
  stopCostGm: number
  cityExtraGm: number
  noElevatorExtraGm: number
  gateHopGm: number
  nearFullPct: number
  nearEmptyPct: number
}

export const DEFAULT_COSTS: CostSettings = {
  stopCostGm: 20,
  cityExtraGm: 15,
  noElevatorExtraGm: 10,
  gateHopGm: 50,
  nearFullPct: 0.9,
  nearEmptyPct: 0.3
}

/** fallback for a hop inside one system when coordinates are missing */
const SAME_SYSTEM_FALLBACK_GM = 25
/** fallback for a hop between systems when no gateway route can be computed */
const CROSS_SYSTEM_GM = 200

type Placed = Location & { system: SystemId; pos: NonNullable<Location['pos']> }

function isPlaced(l: Location): l is Placed {
  return l.pos !== null && l.system !== null
}

/** metres in, gigameters out */
function distGm(a: Placed, b: Placed): number {
  return Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) / 1e9
}

function gatewaysBySystem(all: Location[]): Map<SystemId, Placed[]> {
  const m = new Map<SystemId, Placed[]>()
  for (const l of all) {
    if (!l.isGateway || !isPlaced(l)) continue
    const arr = m.get(l.system) ?? []
    arr.push(l)
    m.set(l.system, arr)
  }
  return m
}

/** "<target> Gateway (...)" located in the origin system leads to `target` */
function directedGateway(gates: Placed[] | undefined, target: SystemId): Placed | undefined {
  const prefix = `${target} gateway`
  return gates?.find((g) => g.name.toLowerCase().startsWith(prefix))
}

function nearest(from: Placed, gates: Placed[] | undefined): number | null {
  if (!gates || gates.length === 0) return null
  return Math.min(...gates.map((g) => distGm(from, g)))
}

function crossSystemCost(a: Placed, b: Placed, gates: Map<SystemId, Placed[]>, hopGm: number): number {
  const exit = directedGateway(gates.get(a.system), b.system)
  const arrival = directedGateway(gates.get(b.system), a.system)
  if (exit && arrival) return distGm(a, exit) + hopGm + distGm(arrival, b)

  const na = nearest(a, gates.get(a.system))
  const nb = nearest(b, gates.get(b.system))
  if (na !== null && nb !== null) return na + hopGm + nb
  return CROSS_SYSTEM_GM
}

/** n x n symmetric travel-cost matrix in Gm-equivalent; gateways are taken from `all` */
export function travelMatrix(nodes: Location[], all: Location[], costs: CostSettings): number[][] {
  const n = nodes.length
  const gates = gatewaysBySystem(all)
  const m: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = nodes[i]
      const b = nodes[j]
      let cost: number
      if (isPlaced(a) && isPlaced(b)) {
        cost = a.system === b.system ? distGm(a, b) : crossSystemCost(a, b, gates, costs.gateHopGm)
      } else {
        cost = a.system !== null && a.system === b.system ? SAME_SYSTEM_FALLBACK_GM : CROSS_SYSTEM_GM
      }
      m[i][j] = cost
      m[j][i] = cost
    }
  }
  return m
}

/** fixed cost of stopping at a location; `hasElevator` is passed in so user overrides can apply */
export function stopCost(loc: Location, costs: CostSettings, hasElevator: boolean): number {
  return costs.stopCostGm + (loc.isCity ? costs.cityExtraGm : 0) + (hasElevator ? 0 : costs.noElevatorExtraGm)
}
