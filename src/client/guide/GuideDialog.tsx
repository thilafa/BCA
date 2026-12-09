import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBca } from '../BcaProvider'
import { trapTab, useModalFocus } from '../nav/modalFocus'
import { HELP } from '../help/helpText'
import { guideSteps, type GuideStep, type GuideTarget } from './guideModel'
import { EXPLAINERS, GUIDE, type ExplainerId } from './guideText'

const CARDS: ExplainerId[] = ['route', 'hold', 'manifest', 'second']

function StepRow({ step, hotkey, local, onGo }: { step: GuideStep; hotkey: string; local: boolean; onGo: (t: GuideTarget) => void }): React.JSX.Element {
  const titleId = useId()
  const copy = GUIDE.steps[step.id]
  return (
    <li className={`guide-step${step.done ? ' done' : ''}`} aria-labelledby={titleId}>
      <span className="guide-mark" role="img" aria-label={step.done ? 'DONE' : 'TO DO'}>
        {step.done ? '✓' : '○'}
      </span>
      <span id={titleId} className="guide-step-title">
        {copy.title}
      </span>
      {step.done && step.value && (
        <span className="guide-step-value mono" title={step.value}>
          {step.value}
        </span>
      )}
      {/* the log path and the capture crop are this PC's alone: a second screen is told where to do them */}
      {step.pcOnly && !local ? (
        // only an open step needs telling; a done one keeps its tick and value, with nothing to do
        !step.done && <span className="guide-onpc">{GUIDE.onThePc}</span>
      ) : (
        <button type="button" className="touch-target guide-go" onClick={() => onGo(step.target)}>
          {GUIDE.go}
        </button>
      )}
      {!step.done && <p className="guide-step-text">{copy.text(hotkey)}</p>}
    </li>
  )
}

/**
 * GETTING STARTED: the setup checklist (ticked from the live state, each step with a GO to where it is done) and four
 * "how a run works" cards, each opening a short explainer in the same dialog. Rendered into <body> like the notices
 * modal; only its body scrolls; CLOSE, Escape and a click on the backdrop close it. Closing sends nothing.
 */
export function GuideDialog({ onClose, onGo }: { onClose: () => void; onGo: (t: GuideTarget) => void }): React.JSX.Element {
  const { state, settings, status, local } = useBca()
  const [view, setView] = useState<ExplainerId | null>(null)
  /** the explainer just left by BACK: its card takes the focus back */
  const [cameFrom, setCameFrom] = useState<ExplainerId | null>(null)
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<Partial<Record<ExplainerId, HTMLButtonElement | null>>>({})

  // focus on CLOSE while open, back to where it was after; Tab stays inside (trapTab)
  useModalFocus(true, { initial: () => closeRef.current })

  // Escape is the guide's alone: window listeners under it (the Route map card, the Hold pin and move) never see it.
  // Listening on document, the last stop before window, keeps other document listeners (a help tip's) working.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // a view change starts at the top of the body, with the focus on what replaced the control that was pressed
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    if (view) backRef.current?.focus()
    else if (cameFrom) cardRefs.current[cameFrom]?.focus()
  }, [view, cameFrom])

  const steps = state && settings ? guideSteps(state, settings, status?.log) : null
  const done = steps?.filter((s) => s.done).length ?? 0
  const count = steps ? (done === steps.length ? GUIDE.allSet : GUIDE.done(done, steps.length)) : null
  const hotkey = settings?.capture.hotkey ?? ''
  const explainer = view ? EXPLAINERS[view] : null

  return createPortal(
    <div
      className="guide-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="guide-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={trapTab}>
        <div className="guide-head">
          <h2 id={titleId} className="label guide-title">
            {GUIDE.title}
          </h2>
          {count && <span className={`guide-count${steps && done === steps.length ? ' all-set' : ''}`}>{count}</span>}
          <button ref={closeRef} type="button" className="touch-target primary guide-close" onClick={onClose}>
            {GUIDE.close}
          </button>
        </div>
        <div ref={bodyRef} className="guide-body">
          {explainer && view ? (
            <>
              <div className="guide-explainer-head">
                <button
                  ref={backRef}
                  type="button"
                  className="touch-target guide-back"
                  onClick={() => {
                    setCameFrom(view)
                    setView(null)
                  }}
                >
                  {GUIDE.back}
                </button>
                <h3 className="guide-explainer-title">{explainer.title}</h3>
              </div>
              <p className="guide-intro">{explainer.intro}</p>
              {explainer.steps && (
                <ol className="guide-numbered" aria-label="STEPS">
                  {explainer.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              )}
              {explainer.go && (
                <button type="button" className="touch-target guide-go guide-go-wide" onClick={() => onGo(explainer.go!)}>
                  {GUIDE.go}
                </button>
              )}
              <dl className="guide-terms">
                {explainer.terms.map(({ help }) => (
                  <div key={help} className="guide-term">
                    <dt>{HELP[help].title}</dt>
                    <dd>{HELP[help].body}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <>
              <p className="guide-intro">{GUIDE.intro}</p>
              <h3 className="label">{GUIDE.setUp}</h3>
              {steps ? (
                <ul className="guide-steps">
                  {steps.map((s) => (
                    <StepRow key={s.id} step={s} hotkey={hotkey} local={local} onGo={onGo} />
                  ))}
                </ul>
              ) : (
                <p className="label">WAITING FOR DATA…</p>
              )}
              <h3 className="label">{GUIDE.howRunWorks}</h3>
              <div className="guide-cards">
                {CARDS.map((id) => (
                  <button
                    key={id}
                    ref={(el) => {
                      cardRefs.current[id] = el
                    }}
                    type="button"
                    className="touch-target guide-card"
                    onClick={() => setView(id)}
                  >
                    {EXPLAINERS[id].title}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
