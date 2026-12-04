import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { CrmChromeBoundary } from '../CrmChromeBoundary'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Boom(): JSX.Element {
  throw new Error('nav exploded')
}

describe('CrmChromeBoundary', () => {
  it('a throwing nav renders nothing and the page beside it keeps rendering', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <div>
        <CrmChromeBoundary>
          <Boom />
        </CrmChromeBoundary>
        <p>page body</p>
      </div>,
    )
    expect(screen.getByText('page body')).toBeInTheDocument()
  })

  it('renders its children when nothing throws', () => {
    render(<CrmChromeBoundary><nav>top nav</nav></CrmChromeBoundary>)
    expect(screen.getByText('top nav')).toBeInTheDocument()
  })
})
