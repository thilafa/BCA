/**
 * Canvas-corner key: the floor scale. Destinations are listed once, by the chips over the 3D view (DestinationChips).
 * `credit`: the ship hologram is shown, so its model's source is credited.
 */
export function HoldLegend({ credit = false }: { credit?: boolean }): React.JSX.Element {
  return (
    <aside className="hold-legend" aria-label="Hold legend">
      <p className="hold-legend-scale mono">1 SQUARE = 1 SCU</p>
      {credit && (
        <p className="hold-legend-credit">
          Ship model:{' '}
          <a href="https://fleetyards.net" target="_blank" rel="noreferrer">
            FleetYards.net
          </a>
        </p>
      )}
    </aside>
  )
}
