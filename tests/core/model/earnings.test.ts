// Polish 4: the Manifest's earnings summary in its four scopes — THIS RUN, SINCE BCA OPENED, TODAY, ALL TIME.
import { describe, expect, it } from 'vitest'
import { earningsFor, finishedContracts } from '@core/model/earnings'
import { emptyState, type AppState, type ArchivedRun, type Contract, type StopRecord } from '@core/model/types'

const t = (hhmm: string, day = '27'): string => `2026-11-${day}T${hhmm}:00.000Z`
const ms = (iso: string): number => Date.parse(iso)

const contract = (id: string, patch: Partial<Contract>): Contract => ({
  id, title: id, status: 'active', origin: 'log', acceptedAt: t('08:00'), reward: null, maxBoxSize: null, objectives: [], provenance: {}, conflicts: [], ...patch
})
const stop = (at: string, drop: number, gm: number | null): StopRecord => ({
  place: 'x', at, cargo: [{ contractId: 'c', side: 'drop', scu: drop, boxes: drop / 8 }], leg: gm === null ? null : { jumpsGm: [gm], gateways: 0 }
})

/** yesterday's archived run: 30k paid, 64 SCU, 10 Gm, 2 h */
const yesterday: ArchivedRun = {
  id: 'r0', startedAt: t('20:00', '26'), endedAt: t('22:00', '26'),
  stops: [stop(t('21:00', '26'), 64, 10)],
  contracts: [{ id: 'old', title: 'Old', status: 'completed', reward: 30_000, awarded: { amount: 30_000, at: t('21:30', '26') }, acceptedAt: t('20:00', '26'), endedAt: t('21:30', '26'), objectives: [] }],
  totals: { earned: 30_000, earnedEstimated: 0, scu: 64, boxes: 8, ms: 7_200_000, gm: 10, stops: 1, contracts: 1 },
  systems: ['stanton']
}
/** this morning's archived run (06:00–07:00), before BCA was opened at 08:30: 5k estimated, 16 SCU */
const morning: ArchivedRun = {
  ...yesterday, id: 'r1', startedAt: t('06:00'), endedAt: t('07:00'),
  stops: [stop(t('06:30'), 16, 4)],
  contracts: [{ ...yesterday.contracts[0]!, id: 'm', status: 'completed', reward: 5_000, awarded: null, endedAt: t('06:40') }],
  totals: { earned: 5_000, earnedEstimated: 5_000, scu: 16, boxes: 2, ms: 3_600_000, gm: 4, stops: 1, contracts: 1 }
}

/** the current run since 08:00: P paid 12k at 09:10, Q completed (reward 8k, no payment) at 09:20, A and N active */
function state(): AppState {
  return {
    ...emptyState(),
    contracts: {
      P: contract('P', { status: 'completed', reward: 10_000, awarded: { amount: 12_000, at: t('09:10') }, endedAt: t('09:05') }),
      Q: contract('Q', { status: 'completed', reward: 8_000, endedAt: t('09:20') }),
      F: contract('F', { status: 'failed', reward: 99_000, endedAt: t('09:30') }),
      A: contract('A', { reward: 20_000 }),
      N: contract('N', {})
    },
    run: { id: 'run', startedAt: t('08:00'), stops: [stop(t('08:20'), 32, 20), stop(t('09:00'), 16, null)], contractIds: ['P', 'Q', 'F', 'A', 'N'] },
    history: [yesterday, morning]
  }
}
const clock = { now: ms(t('10:00')), openedAt: ms(t('08:30')), dayStart: ms(t('00:00')) }
const QT = { overheadS: 100, sPerGm: 10, gatewayS: 0 }

describe('earningsFor', () => {
  it('THIS RUN: payments and completed rewards (≈), what is still to earn, delivered, time and aUEC per hour, flown', () => {
    expect(earningsFor(state(), 'run', clock, QT)).toEqual({
      earned: 20_000,
      earnedEstimated: true,
      toEarn: 20_000,
      toEarnUnknown: 1,
      scu: 48,
      boxes: 6,
      ms: 2 * 3_600_000,
      perHour: 10_000,
      gm: 20,
      qtS: 100 + 10 * 20,
      stops: 2
    })
  })

  it('a run of paid contracts only is not estimated; without a QT estimate the flown time is unknown', () => {
    const s = state()
    delete s.contracts.Q
    const e = earningsFor(s, 'run', clock)
    expect(e).toMatchObject({ earned: 12_000, earnedEstimated: false, qtS: null })
  })

  it('SINCE BCA OPENED: what happened after the PC started BCA, the run time clipped to it', () => {
    expect(earningsFor(state(), 'opened', clock, QT)).toMatchObject({ earned: 20_000, scu: 16, boxes: 2, ms: 1.5 * 3_600_000, gm: 0, qtS: null, stops: 1 })
  })

  it('TODAY: since local midnight, this morning’s archived run included', () => {
    expect(earningsFor(state(), 'today', clock, QT)).toMatchObject({ earned: 25_000, earnedEstimated: true, scu: 64, ms: 3 * 3_600_000, gm: 24, stops: 3 })
  })

  it('ALL TIME: every run, history and its folded oldest runs included', () => {
    const s = { ...state(), historyFolded: { earned: 1_000, earnedEstimated: 0, scu: 8, boxes: 1, ms: 3_600_000, gm: 5, stops: 2, contracts: 1 } }
    expect(earningsFor(s, 'all', clock, QT)).toMatchObject({ earned: 56_000, scu: 136, boxes: 17, ms: 6 * 3_600_000, gm: 39, stops: 6 })
  })

  it('no run: nothing earned, no time, no rate', () => {
    expect(earningsFor(emptyState(), 'run', clock)).toEqual({ earned: 0, earnedEstimated: false, toEarn: 0, toEarnUnknown: 0, scu: 0, boxes: 0, ms: 0, perHour: null, gm: 0, qtS: null, stops: 0 })
  })
})

describe('finishedContracts', () => {
  it('the completed, failed and abandoned contracts still in the state, in the order they ended', () => {
    expect(finishedContracts(state()).map((c) => c.id)).toEqual(['P', 'Q', 'F'])
  })
})
