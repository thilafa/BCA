import { useRef } from 'react'
import { sobriety } from '@core/flight/footModel'
import { fmtFixed, fmtGrouped, meterLevel } from '@core/flight/format'
import { useTelemetryFrame } from '../../flight/useTelemetry'
import { Meter, type MeterHandle } from './Meter'
import { Readout, type ReadoutHandle } from './Readout'

/**
 * BODY: Oxygen as the leading meter, Food (hunger), Water (thirst) and Sobriety (1 − intoxication), each coloured by
 * its level (amber under 25 %, red under 10 %); Body temp (°C, one decimal) and Wallet (aUEC, grouped) as windows.
 */
export function BodyPanel(): React.JSX.Element {
  const o2 = useRef<MeterHandle>(null)
  const food = useRef<MeterHandle>(null)
  const water = useRef<MeterHandle>(null)
  const sob = useRef<MeterHandle>(null)
  const temp = useRef<ReadoutHandle>(null)
  const wallet = useRef<ReadoutHandle>(null)
  useTelemetryFrame((frame) => {
    const actor = frame?.actor ?? null
    for (const [meter, ratio] of [
      [o2, actor?.oxygen ?? null],
      [food, actor?.hunger ?? null],
      [water, actor?.thirst ?? null],
      [sob, sobriety(actor?.intoxication ?? null)]
    ] as const) {
      meter.current?.set(ratio, meterLevel(ratio))
    }
    temp.current?.set(fmtFixed(actor?.bodyTemperature ?? null, 1))
    wallet.current?.set(fmtGrouped(actor?.wallet ?? null))
  })
  return (
    <>
      <div className="meters">
        <Meter lead label="OXYGEN" testId="m-o2" ref={o2} />
        <Meter label="FOOD" testId="m-food" ref={food} />
        <Meter label="WATER" testId="m-water" ref={water} />
        <Meter label="SOBRIETY" testId="m-sob" ref={sob} />
      </div>
      <div className="rowin two">
        <Readout label="BODY TEMP" unit="°C" testId="ro-btemp" ref={temp} />
        {/* "9 999 999" fits at 24 px in both skins; ten million and up steps down to the base 19 px */}
        <Readout label="WALLET" unit="aUEC" testId="ro-wallet" long={9} ref={wallet} />
      </div>
    </>
  )
}
