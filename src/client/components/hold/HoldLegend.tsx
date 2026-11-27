/**
 * Canvas-corner key: the floor scale. Destinations are listed once, by the chips over the 3D view (DestinationChips);
 * the ship hologram's source is credited in THIRD-PARTY NOTICES, not here.
 */
export function HoldLegend(): React.JSX.Element {
  return (
    <aside className="hold-legend" aria-label="Hold legend">
      <p className="hold-legend-scale mono">1 SQUARE = 1 SCU</p>
    </aside>
  )
}
