import { BodyPanel } from './BodyPanel'
import { EmotePanel } from './EmotePanel'
import { FootMatrix } from './FootMatrix'
import { HealthPanel } from './HealthPanel'
import { OutsidePanel } from './OutsidePanel'

/**
 * The on-foot view: the prototype's on-foot rows. Health, Body, then Warnings · status over Outside; the Emotes panel
 * fills the two lower rows. Readings come from the frame's actor section only; an unavailable one reads `—`.
 */
export function FootView(): React.JSX.Element {
  return (
    <>
      <div className="row foot3">
        <section className="pn hpw">
          <h3>HEALTH</h3>
          <HealthPanel />
        </section>
        <section className="pn fill">
          <h3>BODY</h3>
          <BodyPanel />
        </section>
        <div className="right">
          <section className="pn">
            <h3>WARNINGS · STATUS</h3>
            <FootMatrix />
          </section>
          <section className="pn">
            <h3>OUTSIDE</h3>
            <OutsidePanel />
          </section>
        </div>
      </div>
      <section className="pn fill emo">
        <h3>EMOTES</h3>
        <EmotePanel />
      </section>
    </>
  )
}
