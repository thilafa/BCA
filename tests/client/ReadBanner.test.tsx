import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ReadBanner } from '../../src/client/components/ReadBanner'
import { read } from './readFixtures'

describe('ReadBanner', () => {
  it('shows engine, model, time and the matched contract with REVIEW and DISMISS', () => {
    const onReview = vi.fn()
    const onDismiss = vi.fn()
    render(<ReadBanner read={read()} matchedTitle="CX-2291" onReview={onReview} onDismiss={onDismiss} />)
    const banner = screen.getByRole('status', { name: 'Screen read' })
    expect(banner).toHaveTextContent('CLAUDE')
    expect(banner).toHaveTextContent('claude-opus-5-5')
    expect(banner).toHaveTextContent('2.4 s')
    expect(banner).toHaveTextContent('MATCHED CX-2291')
    fireEvent.click(screen.getByRole('button', { name: 'REVIEW' }))
    fireEvent.click(screen.getByRole('button', { name: 'DISMISS' }))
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
})
