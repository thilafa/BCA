const SEP = ' · '

/** A recalc notice with its parts emphasized: stops added in cyan, the distance as a mono value. */
export function NoticeText({ text }: { text: string }): React.JSX.Element {
  const parts = text.split(SEP)
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && SEP}
          <span className={/ADDED$/.test(p) ? 'notice-add' : /\bGm$/.test(p) ? 'mono' : undefined}>{p}</span>
        </span>
      ))}
    </>
  )
}
