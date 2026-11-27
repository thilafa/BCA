import { KIND_COLOR, type MapKind } from './mapKinds'

const svgProps = (size: number) => ({
  xmlns: 'http://www.w3.org/2000/svg',
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  'aria-hidden': true,
  focusable: false
})

/**
 * The small icon of a kind of place (Polish 1 §11), matching its 3D look: a planet dot, a smaller moon
 * dot, the station's ring, hub and spokes, the gateway's portal ring, a surface place's chamfered pin.
 */
export function KindIcon({ kind, size = 16 }: { kind: MapKind; size?: number }): React.JSX.Element {
  const c = KIND_COLOR[kind]
  return (
    <svg {...svgProps(size)} className="kind-icon" data-kind={kind}>
      {kind === 'planet' && <circle cx="8" cy="8" r="6" fill={c} />}
      {kind === 'moon' && <circle cx="8" cy="8" r="3.5" fill={c} />}
      {kind === 'station' && (
        <g stroke={c} strokeWidth="1.5" strokeLinecap="round">
          <circle cx="8" cy="8" r="6" fill="none" />
          {[90, 210, 330].map((a) => {
            const r = (a * Math.PI) / 180
            return <line key={a} x1="8" y1="8" x2={(8 + Math.cos(r) * 6).toFixed(2)} y2={(8 - Math.sin(r) * 6).toFixed(2)} />
          })}
          <circle cx="8" cy="8" r="2" fill={c} />
        </g>
      )}
      {kind === 'gateway' && (
        <>
          <circle cx="8" cy="8" r="5" fill={c} fillOpacity="0.25" />
          <circle cx="8" cy="8" r="6.25" fill="none" stroke={c} strokeWidth="1.5" />
        </>
      )}
      {kind === 'surface' && <polygon points="5.4,2 10.6,2 14,5.4 14,10.6 10.6,14 5.4,14 2,10.6 2,5.4" fill={c} />}
    </svg>
  )
}

/** a small target (crosshair) for the card rows' "go there"; it takes its colour from the text (cyan) */
export function TargetIcon({ size = 16 }: { size?: number }): React.JSX.Element {
  return (
    <svg {...svgProps(size)} className="target-icon" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="8" cy="8" r="4.5" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
      <path d="M8 1v3M8 12v3M1 8h3M12 8h3" />
    </svg>
  )
}
