// Polish 3 QT: quantum jumps measured from Game.log. Synthetic lines, made-up ids and handles.
import { describe, expect, it } from 'vitest'
import { createQtTracker, parseQtLine, type QtJump } from '@core/log/qtJumps'

const at = (s: number): string => new Date(Date.parse('2026-11-27T01:00:00.000Z') + s * 1000).toISOString()
const NAV = (vehicle: string, entity = '1000000001'): string => `[ItemNavigation][CL][1234] | NOT AUTH | ${vehicle}_${entity}[2000000001]|`
const route = (s: number, start: string, vehicle = 'DRAK_Ironclad', dest = 'rs_ext_test_l1', entity = '1000000001'): string =>
  `<${at(s)}> [Notice] <Calculate Route> ${NAV(vehicle, entity)}CSCItemNavigation::CalculateRoute|Projected Start Location is ${start} for route to destination ${dest} [Team_CGP4][QuantumTravel]`
const routed = (s: number, vehicle = 'DRAK_Ironclad'): string =>
  `<${at(s)}> [Notice] <Calculate Route> ${NAV(vehicle)}CSCItemNavigation::CalculateRoute|Successfully calculated route to rs_ext_test_l1 fuel estimate 1.0 [Team_CGP4][QuantumTravel]`
const selected = (s: number, vehicle = 'DRAK_Ironclad'): string =>
  `<${at(s)}> [Notice] <Player Selected Quantum Target - Local> ${NAV(vehicle)}CSCItemNavigation::OnPlayerSelectedQuantumTarget|Player has selected point rs_ext_test_l1 as their destination, routing locally [Team_CGP4][QuantumTravel]`
const arrived = (s: number, vehicle = 'DRAK_Ironclad', entity = '1000000001'): string =>
  `<${at(s)}> [Notice] <Quantum Drive Arrived - Arrived at Final Destination> ${NAV(vehicle, entity)}CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]`
const identity = (s: number, handle: string): string =>
  `<${at(s)}> [Notice] <AccountLoginCharacterStatus_Character> Character: createdAt 0 - updatedAt 0 - geid 1000001 - accountId 1000002 - name ${handle} - state STATE_CURRENT [Team_GameServices][Login]`
/** the calibration notification, and the two echoes of it the game logs with it */
const calibration = (s: number, phase: 'Started' | 'Complete', by: string): string[] => [
  `<${at(s)}> [Notice] <SHUDEvent_OnNotification> Added notification "Quantum Travel Calibration ${phase} By ${by}: " [174] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`,
  `<${at(s)}>    "Quantum Travel Calibration ${phase} By ${by}: " [174]`,
  `<${at(s)}> [Notice] <UpdateNotificationItem> Notification "Quantum Travel Calibration ${phase} By ${by}: " [174], Action: Next [Team_CoreGameplayFeatures][Missions][Comms]`
]

const run = (lines: string[]): QtJump[] => {
  const t = createQtTracker()
  return lines.flatMap((l) => t.push(l) ?? [])
}

describe('parseQtLine', () => {
  it('reads the projected start, the arrival, the vehicle class and its entity id', () => {
    expect(parseQtLine(route(0, "Rod's Fuel 'N Supplies"))).toEqual({ kind: 'route', vehicle: 'DRAK_Ironclad', entity: '1000000001', start: "Rod's Fuel 'N Supplies", at: at(0) })
    expect(parseQtLine(arrived(5, 'CRUS_Starlifter_C2', '1000000002'))).toEqual({ kind: 'arrived', vehicle: 'CRUS_Starlifter_C2', entity: '1000000002', at: at(5) })
    expect(parseQtLine(calibration(7, 'Complete', 'TEST_PILOT')[0]!)).toEqual({ kind: 'calibration', phase: 'Complete', by: 'TEST_PILOT', at: at(7) })
  })

  it('ignores the calibration echoes, the route result line and the selection line', () => {
    const [, echo, update] = calibration(7, 'Complete', 'TEST_PILOT')
    for (const l of [echo!, update!, routed(1), selected(1)]) expect(parseQtLine(l)).toBeNull()
  })
})

describe('createQtTracker', () => {
  it('a jump: projected start → arrival, where it arrived named by the next projected start', () => {
    const jumps = run([route(0, 'Ruin Station'), selected(1), routed(1), arrived(300), route(900, 'Checkmate Station')])
    expect(jumps).toEqual([{ vehicle: 'DRAK_Ironclad', from: 'Ruin Station', to: 'Checkmate Station', seconds: 300, at: at(300) }])
  })

  it('the last route before the arrival counts (the owner plotted again)', () => {
    expect(run([route(0, 'Ruin Station'), route(100, 'Ruin Station'), arrived(350), route(400, 'Checkmate Station')])[0]!.seconds).toBe(250)
  })

  it("the owner's own calibration complete starts the jump; another player's lines and the echoes are ignored", () => {
    const lines = [
      identity(0, 'TEST_PILOT'),
      route(10, 'Ruin Station'),
      ...calibration(20, 'Started', 'OTHER_PILOT'),
      ...calibration(30, 'Complete', 'OTHER_PILOT'),
      ...calibration(40, 'Started', 'TEST_PILOT'),
      ...calibration(50, 'Complete', 'TEST_PILOT'),
      ...calibration(55, 'Complete', 'TEST_PILOT'),
      arrived(250),
      route(300, 'Checkmate Station')
    ]
    expect(run(lines)).toMatchObject([{ seconds: 200 }])
    // without the owner's handle no calibration is the owner's
    expect(run(lines.slice(1))).toMatchObject([{ seconds: 240 }])
  })

  it('a duplicate arrival line is ignored', () => {
    expect(run([route(0, 'Ruin Station'), arrived(300), arrived(300), route(400, 'Checkmate Station'), arrived(600), route(700, 'Ruin Station')])).toHaveLength(2)
  })

  it('no jump when the next projected start is another vehicle, comes over 30 min later, or never comes', () => {
    expect(run([route(0, 'Ruin Station'), arrived(300), route(400, 'Checkmate Station', 'MISC_Hull_C')])).toEqual([])
    expect(run([route(0, 'Ruin Station'), arrived(300), route(300 + 31 * 60, 'Checkmate Station')])).toEqual([])
    expect(run([route(0, 'Ruin Station'), arrived(300)])).toEqual([])
  })

  it('fix round 1 (I2): a route in one ship and an arrival of another vehicle (riding in someone else’s ship) is no jump', () => {
    // a stale plot in the owner's ship A, then an arrival of ship B (another entity, same class or not)
    expect(run([route(0, 'Ruin Station', 'DRAK_Ironclad', 'rs_ext_test_l1', '1000000001'), arrived(40, 'DRAK_Ironclad', '1000000009'), route(100, 'Checkmate Station')])).toEqual([])
    expect(run([route(0, 'Ruin Station'), arrived(40, 'MISC_Hull_C', '1000000001'), route(100, 'Checkmate Station')])).toEqual([])
    // the next jump in ship A still counts
    expect(
      run([route(0, 'Ruin Station'), arrived(40, 'DRAK_Ironclad', '1000000009'), route(100, 'Ruin Station'), arrived(400), route(500, 'Checkmate Station')])
    ).toEqual([{ vehicle: 'DRAK_Ironclad', from: 'Ruin Station', to: 'Checkmate Station', seconds: 300, at: at(400) }])
  })

  it('the place a jump arrived at is named only by the same vehicle’s next route', () => {
    expect(run([route(0, 'Ruin Station'), arrived(300), route(400, 'Checkmate Station', 'DRAK_Ironclad', 'rs_ext_test_l1', '1000000009')])).toEqual([])
  })

  it('an arrival without a route before it is no jump', () => {
    expect(run([arrived(300), route(400, 'Checkmate Station')])).toEqual([])
  })
})
