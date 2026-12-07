import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ReadBanner } from '../../src/client/components/ReadBanner'
import { read } from './readFixtures'
import { CAPTURE_BLACK_FRAME, CAPTURE_NO_CROP, CAPTURE_WINDOW_NOT_FOUND, READ_TIMED_OUT } from '@shared/protocol'

const empty = { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] }

describe('ReadBanner', () => {
  it('shows engine, model, time and the matched contract with REVIEW and DISCARD', () => {
    const onReview = vi.fn()
    const onDismiss = vi.fn()
    render(<ReadBanner read={read()} matchedTitle="CX-2291" onReview={onReview} onDismiss={onDismiss} />)
    const banner = screen.getByRole('status', { name: 'Screen read' })
    expect(banner).toHaveTextContent('CLAUDE')
    expect(banner).toHaveTextContent('claude-opus-5-5')
    expect(banner).toHaveTextContent('2.4 s')
    expect(banner).toHaveTextContent('MATCHED CX-2291')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'DISCARD' }))
    expect(onReview).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('says NEW CONTRACT when nothing matched, and names the OCR engine', () => {
    render(<ReadBanner read={read({ engine: 'paddle', model: null })} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    const banner = screen.getByRole('status', { name: 'Screen read' })
    expect(banner).toHaveTextContent('OCR')
    expect(banner).toHaveTextContent('NEW CONTRACT')
  })

  it('a read served by OCR after the AI failed is still reviewable and shows the engine chain in amber', () => {
    render(<ReadBanner read={read({ engine: 'paddle', error: 'claude: ReaderUnavailable' })} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByText('claude: ReaderUnavailable')).toHaveClass('amber')
    expect(screen.getByRole('button', { name: 'REVIEW' })).toBeEnabled()
  })

  it('a read with nothing in it is a red banner with the engine chain and no REVIEW', () => {
    const empty = read({
      engine: 'paddle',
      model: null,
      matchedContractId: null,
      fields: { title: null, reward: null, maxBoxSize: null, objectives: [], uncertain: [] },
      error: 'claude: ReaderTimeout; NOTHING RECOGNIZED — CHECK THE CROP'
    })
    render(<ReadBanner read={empty} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    const banner = screen.getByRole('alert', { name: 'Screen read failed' })
    expect(banner).toHaveClass('red')
    expect(banner).toHaveTextContent('claude: ReaderTimeout; NOTHING RECOGNIZED — CHECK THE CROP')
    expect(screen.queryByRole('button', { name: 'REVIEW' })).toBeNull()
    expect(screen.getByRole('button', { name: 'DISMISS' })).toBeInTheDocument()
  })

  it('a read that timed out is a plain amber banner asking to try again, not READ FAILED', () => {
    render(<ReadBanner read={read({ engine: 'paddle', fields: empty, error: READ_TIMED_OUT })} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    const banner = screen.getByRole('status', { name: 'Read timed out' })
    expect(banner).toHaveTextContent(READ_TIMED_OUT)
    expect(banner).toHaveClass('amber')
    expect(banner).not.toHaveTextContent('READ FAILED')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says how many contracts it may belong to when the match is ambiguous', () => {
    render(<ReadBanner read={read()} matchedTitle={null} choices={2} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByRole('status', { name: 'Screen read' })).toHaveTextContent('2 POSSIBLE CONTRACTS')
  })

  it('an uncalibrated read offers CALIBRATE on the PC running BCA', () => {
    const onCalibrate = vi.fn()
    render(<ReadBanner read={read({ fields: empty, error: CAPTURE_NO_CROP })} matchedTitle={null} onCalibrate={onCalibrate} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' })).toHaveTextContent('SET THE CONTRACT CROP FIRST — SETTINGS › CALIBRATE')
    fireEvent.click(screen.getByRole('button', { name: 'CALIBRATE' }))
    expect(onCalibrate).toHaveBeenCalledTimes(1)
  })

  it('on a LAN device (no onCalibrate) the uncalibrated read is just the text', () => {
    render(<ReadBanner read={read({ fields: empty, error: CAPTURE_NO_CROP })} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' })).toHaveTextContent('SET THE CONTRACT CROP FIRST')
    expect(screen.queryByRole('button', { name: 'CALIBRATE' })).toBeNull()
  })

  it('a review banner shows the capture thumbnail', () => {
    const r = read()
    render(<ReadBanner read={r} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    const banner = screen.getByRole('status', { name: 'Screen read' })
    expect(banner.querySelector('img')).toHaveAttribute('src', `/captures/${r.id}.png`)
    expect(within(banner).getByRole('button', { name: 'VIEW' })).toBeInTheDocument()
  })

  it('READ FAILED with a capture (nothing recognized) shows its thumbnail', () => {
    const r = read({ fields: empty, error: 'NOTHING RECOGNIZED — CHECK THE CROP' })
    render(<ReadBanner read={r} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' }).querySelector('img')).toHaveAttribute('src', `/captures/${r.id}.png`)
  })

  it.each([CAPTURE_NO_CROP, CAPTURE_WINDOW_NOT_FOUND, CAPTURE_BLACK_FRAME])('READ FAILED from a capture error has none (%s)', (error) => {
    render(<ReadBanner read={read({ fields: empty, error })} matchedTitle={null} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.getByRole('alert', { name: 'Screen read failed' }).querySelector('img')).toBeNull()
    expect(screen.queryByRole('button', { name: 'VIEW' })).toBeNull()
  })

  it('CALIBRATE is only offered for the missing crop, not for other failures', () => {
    render(<ReadBanner read={read({ fields: empty, error: 'STAR CITIZEN WINDOW NOT FOUND' })} matchedTitle={null} onCalibrate={() => {}} onReview={() => {}} onDismiss={() => {}} />)
    expect(screen.queryByRole('button', { name: 'CALIBRATE' })).toBeNull()
  })
})
