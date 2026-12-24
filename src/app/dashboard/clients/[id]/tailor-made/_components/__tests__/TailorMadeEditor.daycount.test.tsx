// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TailorMadeEditor from '../TailorMadeEditor'
import { blankDay, createBlankItinerary, type TailorMadeItinerary, type TailorMadeRecord } from '@/lib/tailor-made/types'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function record(): TailorMadeRecord {
  const payload = createBlankItinerary('T-1')
  payload.trip.title = 'Demo — 12-Day Tour'
  payload.trip.duration = '12 days'
  payload.trip.facts[0].value = '12 days'
  payload.days = Array.from({ length: 12 }, (_, i) => ({ ...blankDay(i + 1), date: `D${i}`, body: `b${i}` }))
  return {
    id: 'r', client_id: 'c', quote_ref: 'T-1', end_client_name: '', trip_title: payload.trip.title, status: 'draft',
    payload, brochure: null, consultant_name: null, consultant_email: null, sent_at: null, created_at: '', updated_at: '',
  }
}

it('删掉一天，标题 / 天数 / Duration 跟着变成 11 并自动存上', async () => {
  const saved: TailorMadeItinerary[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') saved.push(JSON.parse(String(init.body)).payload)
    return new Response('{"choices":[]}', { status: 200 })
  }))
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}

  render(<TailorMadeEditor clientId="c" record={record()} />)
  fireEvent.click(screen.getByRole('button', { name: /^高级 · 逐项校对/ }))
  fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
  await waitFor(() => expect(saved.length).toBeGreaterThan(0), { timeout: 4000 })

  const last = saved[saved.length - 1]
  expect(last.days).toHaveLength(11)
  expect(last.days[0]).toMatchObject({ day: 1, date: 'D1' })
  expect(last.trip.title).toBe('Demo — 11-Day Tour')
  expect(last.trip.duration).toBe('11 days')
  expect(last.trip.facts[0].value).toBe('11 days')
})
