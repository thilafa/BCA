/** GUARDED: EJECT and EXIT, the small red striped keys. Inert; the 2 s hold comes with the actions (slice 4). */
export function GuardedKeys(): React.JSX.Element {
  return (
    <div className="grds">
      <button type="button" className="grd" disabled>
        EJECT
      </button>
      <button type="button" className="grd" disabled>
        EXIT
      </button>
    </div>
  )
}
