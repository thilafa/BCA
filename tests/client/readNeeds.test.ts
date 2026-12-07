import { describe, expect, it } from 'vitest'
import { needsText } from '../../src/client/components/readNeeds'
import type { ReadFields } from '@core/reader/types'

const fields = (uncertain: string[]): ReadFields => ({ title: null, reward: null, maxBoxSize: null, objectives: [], uncertain })

describe('needsText: what a read still needs, in plain words', () => {
  it.each([
    ['title', 'TITLE'],
    ['reward', 'REWARD'],
    ['maxBoxSize', 'MAX BOX SIZE'],
    ['objectives.0.commodity', 'COMMODITY OF OBJECTIVE 1'],
    ['objectives.1.scuTotal', 'SCU OF OBJECTIVE 2'],
    ['objectives.0.pickup', 'PICKUP OF OBJECTIVE 1'],
    ['objectives.2.destination', 'DESTINATION OF OBJECTIVE 3'],
    ['objectives.1.pickups.0.location', 'PICKUP OF OBJECTIVE 2'],
    ['objectives.1.pickups.3.scu', 'PICKUP SCU OF OBJECTIVE 2'],
    ['objectives', 'OBJECTIVES']
  ])('%s reads %s', (path, text) => {
    expect(needsText(fields([path]))).toEqual([text])
  })

  it('collapses duplicates and keeps the order of uncertain', () => {
    expect(
      needsText(fields(['objectives.1.destination', 'reward', 'objectives.0.pickups.0.location', 'objectives.0.pickups.1.scu', 'objectives.0.pickup', 'reward']))
    ).toEqual(['DESTINATION OF OBJECTIVE 2', 'REWARD', 'PICKUP OF OBJECTIVE 1', 'PICKUP SCU OF OBJECTIVE 1'])
  })

  it('a clean read needs nothing', () => {
    expect(needsText(fields([]))).toEqual([])
  })
})
