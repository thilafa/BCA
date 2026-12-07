import type { Command } from './commands'
import type { AppState } from './types'

/**
 * The contracts a batch of commands wrote values to, in order of first mention: the ones a screen read applied
 * through that batch should be linked to. Cargo and log commands write no read values and name none.
 */
export function readLinkTargets(cmds: readonly Command[], state: Pick<AppState, 'contracts'>): string[] {
  const owner = (objectiveId: string): string | undefined =>
    Object.values(state.contracts).find((c) => c.objectives.some((o) => o.id === objectiveId))?.id
  const out: string[] = []
  for (const cmd of cmds) {
    let id: string | undefined
    switch (cmd.type) {
      case 'contract.manual':
        id = cmd.contract.id
        break
      case 'field.edit':
        id = cmd.contractId
        break
      case 'contract.restore':
        id = cmd.id
        break
      case 'leg.add':
      case 'leg.setLocation':
      case 'leg.setScu':
        id = owner(cmd.objectiveId)
        break
    }
    if (id !== undefined && !out.includes(id)) out.push(id)
  }
  return out
}
