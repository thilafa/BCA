import { describe, expect, it } from 'vitest'
import { estimateCostUsd, scoreRead, summarizeScores, type ExpectedFields } from '../../../src/core/reader/evalScore'
import type { ReadFields } from '../../../src/core/reader/types'

const EXPECTED: ExpectedFields = {
  title: 'Covalex Shipping: Local Delivery',
  reward: 184250,
  maxBoxSize: 16,
  objectives: [
    { commodity: 'Agricium', scuTotal: 64, destinationId: 'baijini' },
    { commodity: 'Laranite', scuTotal: 32, destinationId: 'seraphim' }
  ]
}

const read = (over: Partial<ReadFields> = {}): ReadFields => ({
  title: 'Covalex Shipping: Local Delivery',
  reward: 184250,
  maxBoxSize: 16,
  objectives: [
    { commodity: 'Agricium', scuTotal: 64, pickupId: null, rawPickup: null, destinationId: 'baijini', rawDestination: 'Baijini Point' },
    { commodity: 'Laranite', scuTotal: 32, pickupId: null, rawPickup: null, destinationId: 'seraphim', rawDestination: 'Seraphim' }
  ],
  uncertain: [],
  ...over
})

const correctPaths = (s: ReturnType<typeof scoreRead>) => s.fields.filter((f) => f.correct).map((f) => f.path)

describe('scoreRead', () => {
  it('scores every labelled field of an exact read as correct', () => {
    const s = scoreRead(EXPECTED, read())
    expect(s.fields.map((f) => f.path)).toEqual([
      'title',
      'reward',
      'maxBoxSize',
      'objectives.0.commodity',
      'objectives.0.scuTotal',
      'objectives.0.destination',
      'objectives.1.commodity',
      'objectives.1.scuTotal',
      'objectives.1.destination'
    ])
    expect(s.fields.every((f) => f.correct)).toBe(true)
    expect(s.extraObjectives).toBe(0)
  })

  it('scores a partly right read field by field', () => {
    const wrong = read({
      reward: 184205,
      objectives: [
        { commodity: 'agricium', scuTotal: 46, pickupId: null, rawPickup: null, destinationId: null, rawDestination: null },
        { commodity: 'Laranite', scuTotal: 32, pickupId: null, rawPickup: null, destinationId: 'seraphim', rawDestination: 'Seraphim' }
      ]
    })
    expect(correctPaths(scoreRead(EXPECTED, wrong))).toEqual([
      'title',
      'maxBoxSize',
      'objectives.0.commodity',
      'objectives.1.commodity',
      'objectives.1.scuTotal',
      'objectives.1.destination'
    ])
  })

  it('compares the title and commodity ignoring case and extra spaces, but nothing else', () => {
    const s = scoreRead(EXPECTED, read({ title: '  covalex  shipping: local delivery ' }))
    expect(s.fields.find((f) => f.path === 'title')!.correct).toBe(true)
    expect(scoreRead(EXPECTED, read({ title: 'Covalex Shipping' })).fields[0]!.correct).toBe(false)
  })

  it('counts missing fields and missing objectives as wrong', () => {
    const s = scoreRead(EXPECTED, read({ title: null, reward: null, objectives: [read().objectives[0]!] }))
    expect(correctPaths(s)).toEqual(['maxBoxSize', 'objectives.0.commodity', 'objectives.0.scuTotal', 'objectives.0.destination'])
    expect(s.fields).toHaveLength(9)
  })

  it('scores a read that failed (no fields) as all wrong', () => {
    const s = scoreRead(EXPECTED, null)
    expect(s.fields).toHaveLength(9)
    expect(correctPaths(s)).toEqual([])
  })

  it('counts a null label as correct only when the read also found nothing', () => {
    const expected: ExpectedFields = { ...EXPECTED, maxBoxSize: null }
    expect(scoreRead(expected, read({ maxBoxSize: null })).fields[2]!.correct).toBe(true)
    expect(scoreRead(expected, read({ maxBoxSize: 8 })).fields[2]!.correct).toBe(false)
  })

  it('reports objectives the read invented beyond the label without scoring them', () => {
    const extra = read()
    extra.objectives.push({ commodity: 'Gold', scuTotal: 8, pickupId: null, rawPickup: null, destinationId: null, rawDestination: null })
    const s = scoreRead(EXPECTED, extra)
    expect(s.fields).toHaveLength(9)
    expect(s.extraObjectives).toBe(1)
  })
})

describe('scoreRead pickups', () => {
  const labelled = (pickups: { locationId: string; scu: number | null }[]): ExpectedFields => ({
    ...EXPECTED,
    objectives: [{ ...EXPECTED.objectives[0]!, pickups }, EXPECTED.objectives[1]!]
  })
  const readWith = (pickups: { locationId: string | null; scu: number | null }[]): ReadFields => {
    const r = read()
    r.objectives[0] = { ...r.objectives[0]!, pickups: pickups.map((p) => ({ ...p, rawLocation: p.locationId })) }
    return r
  }
  const pickupScore = (e: ExpectedFields, a: ReadFields | null) => scoreRead(e, a).fields.find((f) => f.path === 'objectives.0.pickups')

  it('a label without pickups scores exactly as before: no pickups entry', () => {
    const s = scoreRead(EXPECTED, readWith([{ locationId: 'tressler', scu: null }]))
    expect(s.fields.some((f) => f.kind === 'pickups')).toBe(false)
    expect(s.fields).toHaveLength(9)
  })

  it('scores the location set, ignoring order and repeats', () => {
    const want = labelled([{ locationId: 'tressler', scu: null }, { locationId: 'everus', scu: null }])
    expect(pickupScore(want, readWith([{ locationId: 'everus', scu: null }, { locationId: 'tressler', scu: null }, { locationId: 'everus', scu: null }]))).toEqual({
      path: 'objectives.0.pickups',
      kind: 'pickups',
      correct: true
    })
    expect(pickupScore(want, readWith([{ locationId: 'tressler', scu: null }]))!.correct).toBe(false)
    expect(pickupScore(want, readWith([{ locationId: 'tressler', scu: null }, { locationId: 'everus', scu: null }, { locationId: 'seraphim', scu: null }]))!.correct).toBe(false)
    expect(pickupScore(want, readWith([{ locationId: null, scu: null }, { locationId: 'everus', scu: null }]))!.correct).toBe(false)
  })

  it('compares an amount only where the label has one; the read may leave others out', () => {
    const want = labelled([{ locationId: 'tressler', scu: 40 }, { locationId: 'everus', scu: null }])
    expect(pickupScore(want, readWith([{ locationId: 'tressler', scu: 40 }, { locationId: 'everus', scu: 12 }]))!.correct).toBe(true)
    expect(pickupScore(want, readWith([{ locationId: 'tressler', scu: 30 }, { locationId: 'everus', scu: null }]))!.correct).toBe(false)
    expect(pickupScore(want, readWith([{ locationId: 'tressler', scu: null }, { locationId: 'everus', scu: null }]))!.correct).toBe(false)
  })

  it('a read without a pickup list, or a failed read, is wrong; the summary counts the kind', () => {
    const want = labelled([{ locationId: 'tressler', scu: null }])
    expect(pickupScore(want, read())!.correct).toBe(false)
    expect(pickupScore(want, null)!.correct).toBe(false)
    expect(summarizeScores([scoreRead(want, readWith([{ locationId: 'tressler', scu: null }]))]).byKind.pickups).toEqual({ correct: 1, total: 1 })
  })
})

describe('summarizeScores', () => {
  it('gives overall accuracy and accuracy per kind of field', () => {
    const exact = scoreRead(EXPECTED, read())
    const failed = scoreRead(EXPECTED, null)
    const half = scoreRead(EXPECTED, read({ reward: 1, maxBoxSize: 2 }))
    const sum = summarizeScores([exact, half, failed])
    expect(sum.correct).toBe(9 + 7 + 0)
    expect(sum.total).toBe(27)
    expect(sum.accuracy).toBeCloseTo(16 / 27)
    expect(sum.byKind.title).toEqual({ correct: 2, total: 3 })
    expect(sum.byKind.reward).toEqual({ correct: 1, total: 3 })
    expect(sum.byKind.commodity).toEqual({ correct: 4, total: 6 })
  })

  it('has no accuracy without any labelled field', () => {
    expect(summarizeScores([]).accuracy).toBeNull()
  })
})

describe('estimateCostUsd', () => {
  const usage = { input_tokens: 1_500, output_tokens: 400 }
  it('prices a known model per million tokens', () => {
    expect(estimateCostUsd('claude-opus-5-5', usage)).toBeCloseTo((1500 * 4 + 400 * 20) / 1e6)
    expect(estimateCostUsd('claude-sonnet-5-5', usage)).toBeCloseTo((1500 * 2 + 400 * 10) / 1e6)
    expect(estimateCostUsd('claude-haiku-5-5', usage)).toBeCloseTo((1500 * 0.1 + 400 * 0.5) / 1e6)
  })

  it('is null (shown as n/a) for an unknown model or missing usage, never a guess', () => {
    expect(estimateCostUsd('claude-mystery-9', usage)).toBeNull()
    expect(estimateCostUsd(null, usage)).toBeNull()
    expect(estimateCostUsd('claude-opus-5-5', null)).toBeNull()
  })
})
