export interface CargoMarkProps {
  /** the commodity's 2-character cargo mark (codeOf); `??` when it has none */
  mark: string
  /** the commodity the mark stands for: the badge's title */
  commodity: string
}

/**
 * A commodity's cargo mark in a bordered badge, the same one printed on its boxes in the 3D hold. It sits before the
 * commodity name it repeats, so it is hidden from assistive tech: the name beside it is what is read.
 */
export function CargoMark({ mark, commodity }: CargoMarkProps): React.JSX.Element {
  return (
    <span className="cargo-mark mono" aria-hidden="true" title={commodity}>
      {mark}
    </span>
  )
}
