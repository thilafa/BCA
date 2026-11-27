// Polish 1 §11: the small SVG icon of each kind of place, in the cards and the map legend.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { KindIcon, TargetIcon } from '../../../src/client/components/map/KindIcon'
import { MapControlsBar } from '../../../src/client/components/map/MapControlsBar'
import { KIND_COLOR, type MapKind } from '../../../src/client/components/map/mapKinds'
import { BodyRow, PlaceRow } from '../../../src/client/components/map/MapTargetCards'

const KINDS: MapKind[] = ['planet', 'moon', 'station', 'gateway', 'surface']

describe('fix round 1: card rows', () => {
  it('a star or a jump point has no body row (it is no planet)', () => {
    const { container } = render(<BodyRow body={{ id: 'pyro', name: 'Pyro', kind: 'star', approx: false }} onFocus={() => {}} />)
    expect(container.innerHTML).toBe('')
  })

  it("a stop with no location colour gets its kind colour on its badge, as on the map; a station's estimated position shows on its row", () => {
    const place = { locationId: 'hub', name: 'Hub', kind: 'station' as const, stopNumbers: [4], color: null, hasElevator: null, approx: true }
    const { container } = render(<PlaceRow place={place} elevator={false} onZoomTo={() => {}} onSelectStop={() => {}} />)
    expect((container.querySelector('.map-badge') as HTMLElement).style.background).toBe('rgb(216, 222, 224)')
    expect(container.querySelector('.map-row-est.amber')).not.toBeNull()
  })
})

describe('KindIcon', () => {
  it('draws each kind as a decorative SVG in its kind colour', () => {
    const { container } = render(
      <>
        {KINDS.map((k) => (
          <KindIcon key={k} kind={k} />
        ))}
      </>
    )
    const svgs = [...container.querySelectorAll('svg')]
    expect(svgs.map((s) => s.dataset.kind)).toEqual(KINDS)
    for (const [i, s] of svgs.entries()) {
      expect(s.getAttribute('aria-hidden')).toBe('true')
      expect(s.innerHTML).toContain(KIND_COLOR[KINDS[i]!])
    }
  })

  it('a planet dot is larger than a moon dot; the station has its ring, hub and spokes; the gateway its ring', () => {
    const r = (k: MapKind): number => Number(render(<KindIcon kind={k} />).container.querySelector('circle')!.getAttribute('r'))
    expect(r('planet')).toBeGreaterThan(r('moon'))
    const station = render(<KindIcon kind="station" />).container
    expect(station.querySelectorAll('circle')).toHaveLength(2)
    expect(station.querySelectorAll('line')).toHaveLength(3)
    const gateway = render(<KindIcon kind="gateway" />).container
    expect(gateway.querySelector('circle[fill="none"]')).not.toBeNull()
  })

  it('the target icon takes the action colour from its text (cyan where it is used)', () => {
    const svg = render(<TargetIcon />).container.querySelector('svg')!
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.innerHTML).toContain('currentColor')
  })
})

describe('the map legend', () => {
  it('keys every kind with its icon and name', () => {
    render(<MapControlsBar view={{ mode: 'system', system: 'stanton' }} bodyName={null} onView={() => {}} onFitRoute={() => {}} onResetView={() => {}} />)
    const key = screen.getByRole('list', { name: 'Map key' })
    const items = within(key).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual(['PLANET', 'MOON', 'STATION', 'GATEWAY'])
    expect(items.map((li) => li.querySelector('svg')?.dataset.kind)).toEqual(['planet', 'moon', 'station', 'gateway'])
  })
})
