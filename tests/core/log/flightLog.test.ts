import { describe, expect, it } from 'vitest'
import { initialLogFlight, reduceLogFlight } from '@core/log/flightLog'

const N = (text: string, at = '2026-12-04T19:03:50.332Z') => `<${at}> [Notice] <SHUDEvent_OnNotification> Added notification "${text}: " [0] to queue. New queue size: 1, MissionId: [00000000-0000-0000-0000-000000000000], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`
const feed = (...lines: string[]) => lines.reduce(reduceLogFlight, initialLogFlight())

describe('flightLog', () => {
  it('tracks armistice, jurisdiction and monitored space', () => {
    expect(feed(N('Entering Armistice Zone - Combat Prohibited'), N('Entered Rough & Ready Jurisdiction'), N('Entered Monitored Space')))
      .toMatchObject({ armistice: true, jurisdiction: 'Rough & Ready', monitored: true })
    expect(feed(N('Entering Armistice Zone - Combat Prohibited'), N('Leaving Armistice Zone - Caution Advised')).armistice).toBe(false)
    expect(feed(N('Entered Monitored Space'), N('Exited Monitored Space'))).toMatchObject({ monitored: false, jurisdiction: null })
    expect(feed(N("Entered People's Alliance Jurisdiction")).jurisdiction).toBe("People's Alliance")
  })
  it('ignores the echo line of a notification', () => {
    expect(feed('<2026-12-04T19:03:50.332Z>    "Entering Armistice Zone - Combat Prohibited: " [0]').armistice).toBeNull()
  })
  it('follows a quantum jump and reads the ship class', () => {
    const sel = "<2026-12-04T19:17:22.448Z> [Notice] <Player Selected Quantum Target - Local> [ItemNavigation][CL][40004] | NOT AUTH | DRAK_Ironclad_200000000002[200000000002]|CSCItemNavigation::OnPlayerSelectedQuantumTarget|Player has selected point rs_ext_pyro-nyx_jp as their destination, routing locally [Team_CGP4][QuantumTravel]"
    const arr = '<2026-12-04T19:22:49.704Z> [Notice] <Quantum Drive Arrived - Arrived at Final Destination> [ItemNavigation][CL][40004] | NOT AUTH | DRAK_Ironclad_200000000002[200000000002]|CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]'
    expect(feed(sel)).toMatchObject({ shipClass: 'DRAK_Ironclad', quantum: { destination: 'rs_ext_pyro-nyx_jp', arrivedAt: null } })
    expect(feed(sel, N('Quantum Travel Calibration Started By Drake Ironclad')).quantum.calibrating).toBe(true)
    expect(feed(sel, N('Quantum Travel Calibration Started By Drake Ironclad'), N('Quantum Travel Calibration Complete By Drake Ironclad')).quantum.calibrating).toBe(false)
    expect(feed(sel, arr).quantum).toEqual({ destination: null, calibrating: false, arrivedAt: '2026-12-04T19:22:49.704Z' })
  })
  it('reads the ship class from a control line and keeps it after release', () => {
    expect(feed("<2026-12-04T19:37:31.528Z> [Notice] <Vehicle Control Flow> CVehicleMovementBase::ClearDriver: Local client node [100000000001] releasing control token for 'ARGO_MOLE_300000000003' [300000000003] [Team_CGP4][Vehicle]").shipClass).toBe('ARGO_MOLE')
  })
  it('stamps hangar and crime stat notifications', () => {
    expect(feed(N('Hangar Request Completed', '2026-12-04T19:16:41.337Z'), N('CrimeStat Rating Increased', '2026-12-04T19:22:49.014Z')))
      .toMatchObject({ hangarGrantedAt: '2026-12-04T19:16:41.337Z', crimeStatRaisedAt: '2026-12-04T19:22:49.014Z' })
  })
  it('starts over on a new game session and on quit', () => {
    expect(feed(N('Entering Armistice Zone - Combat Prohibited'), '<2026-12-04T21:00:00.000Z> ProductVersion: 4.10.201.48085')).toEqual(initialLogFlight())
    expect(feed(N('Entered UEE Jurisdiction'), '<2026-12-04T21:30:00.000Z> [Notice] <SystemQuit> CSystem::Quit invoked [Team_CoreTech]')).toEqual(initialLogFlight())
  })
  it('returns the same object for an unrelated line or a repeated fact', () => {
    const s = initialLogFlight()
    expect(reduceLogFlight(s, '<2026-12-04T19:03:50.000Z> [Notice] <Join PU> address[1.2.3.4]')).toBe(s)
    const armed = feed(N('Entering Armistice Zone - Combat Prohibited'))
    expect(reduceLogFlight(armed, N('Entering Armistice Zone - Combat Prohibited'))).toBe(armed)
  })
})
