import type { Location } from '@core/data/reference'
import type { PlanView } from '@core/plan/buildPlan'
import type { PlanDiff } from '@core/plan/diff'

export type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; plan: PlanView; diff: PlanDiff }
  | { status: 'error'; error: string }

const signed = (n: number, digits = 0): string => (Math.abs(n) < 0.05 && digits > 0 ? (0).toFixed(digits) : `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toFixed(digits)}`)

export function ImpactPreview({ preview, locations }: { preview: PreviewState; locations: Map<string, Location> }): React.JSX.Element {
  return (
    <section className="impact" aria-label="IMPACT PREVIEW">
      <h3 className="label">IMPACT PREVIEW</h3>
      {preview.status === 'idle' && <p className="label">NO CHANGES YET</p>}
      {preview.status === 'loading' && <p className="label">CALCULATING…</p>}
      {preview.status === 'error' && <p className="amber">{preview.error}</p>}
      {preview.status === 'ok' && (
        <dl className="run-rows">
          <div>
            <dt className="label">ROUTE</dt>
            <dd>
              {preview.diff.changedLocations.length === 0 && !preview.diff.reordered
                ? 'NO CHANGE'
                : [
                    preview.diff.reordered ? 'REORDERED' : null,
                    ...preview.diff.changedLocations.map((id) => locations.get(id)?.name ?? id)
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </dd>
          </div>
          <div>
            <dt className="label">STOPS</dt>
            <dd className="mono">{signed(preview.diff.stopCountDelta)}</dd>
          </div>
          <div>
            <dt className="label">DISTANCE</dt>
            <dd className="mono">{signed(preview.diff.travelGmDelta, 1)} Gm</dd>
          </div>
          {preview.plan.unfittable.length > 0 && (
            <div className="amber">
              <dt className="label">UNFITTABLE</dt>
              <dd>{preview.plan.unfittable.map((l) => `${l.commodity} ${l.scu} SCU`).join(', ')}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  )
}
