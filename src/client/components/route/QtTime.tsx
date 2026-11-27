import { qtText, type QtEstimate } from '@core/plan/qt'

/**
 * An estimated quantum travel time, muted: `≈ 3 MIN QT`. The ≈ is amber while it is the default estimate (no jumps
 * learned for this ship yet) (Polish 3).
 */
export function QtTime({ est, className = 'qt-time' }: { est: QtEstimate; className?: string }): React.JSX.Element {
  return (
    <span className={className} title={est.learned ? 'Estimated from your own jumps with this ship' : 'Default estimate: no jumps learned for this ship yet'}>
      {est.learned ? '≈' : <span className="amber">≈</span>} {qtText(est.seconds)} QT
    </span>
  )
}
