// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import HeroPicker from '../HeroPicker'
import { HERO_CHOICES } from '@/lib/tailor-made/hero-rules'

afterEach(cleanup)

const tiles = () => screen.getAllByRole('listitem')

describe('HeroPicker', () => {
  it('opens on the current picture\'s place, not all 50+ pictures', () => {
    render(<HeroPicker clientId="c1" choices={HERO_CHOICES} current="kyoto" onPick={() => {}} />)
    fireEvent.click(screen.getByText('换一张…'))
    expect(tiles()).toHaveLength(6)
    expect(screen.getByRole('button', { name: '日本6' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('search finds across places; 全部 shows everything', () => {
    render(<HeroPicker clientId="c1" choices={HERO_CHOICES} current="kyoto" onPick={() => {}} />)
    fireEvent.click(screen.getByText('换一张…'))
    fireEvent.change(screen.getByLabelText('搜索封面图'), { target: { value: '天坛' } })
    expect(tiles().length).toBeGreaterThan(0)
    expect(tiles().every((li) => li.textContent?.includes('天坛'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^全部\d+$/ }))
    expect(tiles()).toHaveLength(HERO_CHOICES.length)
  })

  it('confirmation mode offers 自动 and reports the pick', () => {
    const onPick = vi.fn()
    render(<HeroPicker clientId="c1" choices={HERO_CHOICES} current="beijing" allowAuto isAuto onPick={onPick} />)
    fireEvent.click(screen.getByText('换一张…'))
    fireEvent.click(screen.getByText('自动（按行程选）'))
    expect(onPick).toHaveBeenCalledWith('auto')
  })
})
