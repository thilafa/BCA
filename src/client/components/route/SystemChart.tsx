import { useState } from 'react'
import type { Location, SystemId } from '@core/data/reference'
import type { PlanView } from '@core/plan/buildPlan'
import { stopColor } from '../manifest/manifestModel'
import { buildChartModel, CHART_SIZE, defaultSystem, projectSystem, SYSTEM_TABS } from './routeModel'

export interface SystemChartProps {
  plan: PlanView
  locations: Location[]
  /** controlled system; when omitted the chart keeps its own tab state */
  system?: SystemId
  currentLocation: string | null
}

const HALF = 12

export function SystemChart({ plan, locations, system, currentLocation }: SystemChartProps): React.JSX.Element {
  const [picked, setPicked] = useState<SystemId>(() => defaultSystem(plan, locations, currentLocation))
  const active = system ?? picked
  const model = buildChartModel(plan, locations, active, currentLocation)
  const dots = [...projectSystem(locations, active).points.values()]

  return (
    <section className="system-chart" aria-label="System chart">
      <div className="system-tabs" role="tablist">
        {SYSTEM_TABS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={s === active}
            className={`touch-target ${s === active ? 'on' : ''}`}
            onClick={() => setPicked(s)}
          >
            {s.toUpperCase()}
          </button>
        ))}
      </div>
      <svg viewBox={`0 0 ${CHART_SIZE.width} ${CHART_SIZE.height}`} role="img" aria-label={`${active.toUpperCase()} route chart`}>
        {dots.map((p) => (
          <circle key={p.id} className="chart-dot" cx={p.x} cy={p.y} r={3} data-testid="chart-dot" />
        ))}
        {model.segments.map((seg, i) => (
          <polyline key={i} className="chart-route" data-testid="chart-route" fill="none" points={seg.map((s) => `${s.point.x},${s.point.y}`).join(' ')} />
        ))}
        {model.gates.map((g) => (
          <g key={g.point.id} className="chart-gate" data-testid="chart-gate">
            <rect x={g.point.x - HALF / 1.4} y={g.point.y - HALF / 1.4} width={HALF * 1.4} height={HALF * 1.4} transform={`rotate(45 ${g.point.x} ${g.point.y})`} />
            <text x={g.point.x + 14} y={g.point.y + 4}>
              {g.label}
            </text>
          </g>
        ))}
        {model.stops.map((s) => {
          const tag = stopColor(plan.stops[s.number - 1]!)
          return (
          <g key={s.number} className={`chart-stop ${tag ? '' : 'pickup-only'}`.trim()} data-testid="chart-stop" style={tag ? ({ '--tag': tag } as React.CSSProperties) : undefined}>
            <title>{s.point.name}</title>
            <rect x={s.point.x - HALF} y={s.point.y - HALF} width={HALF * 2} height={HALF * 2} />
            <text x={s.point.x} y={s.point.y + 5} textAnchor="middle">
              {s.number}
            </text>
          </g>
          )
        })}
        {model.current && (
          <g className="chart-you" data-testid="chart-you">
            <path d={`M ${model.current.x - 14} ${model.current.y - 14} l 20 8 l -20 8 l 6 -8 z`} />
            <text x={model.current.x - 16} y={model.current.y + 28}>
              YOU
            </text>
          </g>
        )}
      </svg>
    </section>
  )
}
