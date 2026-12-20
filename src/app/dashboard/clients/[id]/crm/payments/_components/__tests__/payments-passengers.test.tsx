/**
 * Travellers on the 付款总览 page: expand a row to see / add / edit travellers, values with no
 * source note show as 未确认 (grey), and the departure header counts and links to the CSV.
 * Names are made up.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { OrdersTable } from '../OrdersTable'
import { GuestListHeader } from '../GuestListHeader'
import { changedFields } from '../PassengerForm'
import { parsePassenger } from '../passengers-api'
import { makeRow } from './payments-fixtures'
import type { PassengerView } from '@/lib/crm/booking-passenger-types'

const CLIENT = 'c1'
const BOOKING = 'b1'
const DEP = '20000000-0000-4000-8000-0000000000a1'

function passenger(over: Partial<PassengerView> = {}): PassengerView {
  return {
    id: 'p1',
    bookingId: BOOKING,
    sortOrder: 1,
    passportName: 'Test Traveller One',
    gender: null,
    roomLabel: 'R3',
    bedPref: 'twin',
    dietary: null,
    passportStatus: 'pending',
    passportExpiry: null,
    note: null,
    sourceNote: null,
    updatedAt: '2026-10-12T00:00:00.000Z',
    ...over,
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let passengers: PassengerView[]
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  passengers = [
    passenger(),
    passenger({ id: 'p2', sortOrder: 2, passportName: 'Test Traveller Two', bedPref: 'queen', sourceNote: 'guest email 12-12' }),
  ]
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/guest-list')) return json(200, { orders: 3, travellersEntered: 5, mismatchedOrders: 1 })
    if (url.endsWith(`/bookings/${BOOKING}/passengers`) && method === 'GET') return json(200, { passengers })
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') return json(200, { ok: true })
    return json(404, { error: 'not_found' })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderTable(onTravellersChanged = vi.fn(), status: 'active' | 'cancelled' = 'active') {
  render(
    <OrdersTable
      clientId={CLIENT}
      rows={[makeRow({ bookingId: BOOKING, contactId: 'k1', contactName: '甲', partySize: 3, status })]}
      today="2026-10-13"
      page={1}
      pageCount={1}
      total={1}
      emptyText="无"
      refreshing={false}
      onPage={vi.fn()}
      onOpenRow={vi.fn()}
      onTravellersChanged={onTravellersChanged}
    />,
  )
}

describe('travellers panel', () => {
  it('expands a row without opening the drawer and lists travellers in order', async () => {
    const onOpenRow = vi.fn()
    render(
      <OrdersTable
        clientId={CLIENT}
        rows={[makeRow({ bookingId: BOOKING, contactId: 'k1', contactName: '甲', partySize: 3 })]}
        today="2026-10-13"
        page={1}
        pageCount={1}
        total={1}
        emptyText="无"
        refreshing={false}
        onPage={vi.fn()}
        onOpenRow={onOpenRow}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '客人名单' }))
    expect(onOpenRow).not.toHaveBeenCalled()
    expect(await screen.findByText('1. Test Traveller One')).toBeTruthy()
    expect(screen.getByText('2. Test Traveller Two')).toBeTruthy()
    expect(screen.getByText(/已录入 2 位 · 订单人数 3/)).toBeTruthy()
    expect(screen.getByText('人数对不上，请核对')).toBeTruthy()
  })

  it('values with no source note are greyed and marked 未确认; sourced ones show the source', async () => {
    renderTable()
    fireEvent.click(screen.getByRole('button', { name: '客人名单' }))
    await screen.findByText('1. Test Traveller One')
    const lines = document.querySelectorAll('[data-confirmed]')
    expect(lines[0].getAttribute('data-confirmed')).toBe('no')
    expect(lines[0].className).toContain('text-me-charcoal/50')
    expect(lines[0].textContent).toContain('未确认')
    expect(lines[1].getAttribute('data-confirmed')).toBe('yes')
    expect(lines[1].textContent).not.toContain('未确认')
    expect(screen.getByText('来源：guest email 12-12')).toBeTruthy()
  })

  it('adding a traveller posts only typed fields, defaults bed to 待定, re-reads and tells the page', async () => {
    const changed = vi.fn()
    renderTable(changed)
    fireEvent.click(screen.getByRole('button', { name: '客人名单' }))
    fireEvent.click(await screen.findByRole('button', { name: '＋ 加一位客人' }))
    expect((screen.getByLabelText('床型') as HTMLSelectElement).value).toBe('tbc')
    fireEvent.change(screen.getByLabelText('护照姓名'), { target: { value: ' New Person ' } })
    fireEvent.change(screen.getByLabelText('信息来源（空着 = 未确认）'), { target: { value: 'staff confirmed' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    const post = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST')
    expect(post).toBeTruthy()
    const body = JSON.parse(String((post?.[1] as RequestInit).body)) as Record<string, unknown>
    expect(body.passportName).toBe('New Person')
    expect(body.bedPref).toBe('tbc')
    expect(body.sourceNote).toBe('staff confirmed')
  })

  it('a failed save shows a plain message and does not tell the page anything changed', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH') return json(409, { error: 'stale' })
      return json(200, { passengers })
    })
    const changed = vi.fn()
    renderTable(changed)
    fireEvent.click(screen.getByRole('button', { name: '客人名单' }))
    fireEvent.click((await screen.findAllByRole('button', { name: '修改' }))[0])
    fireEvent.change(screen.getByLabelText('房间（如 R3）'), { target: { value: 'R4' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText(/刚被别人改过/)).toBeTruthy()
    expect(changed).not.toHaveBeenCalled()
  })

  it('a cancelled order can only remove travellers', async () => {
    renderTable(vi.fn(), 'cancelled')
    fireEvent.click(screen.getByRole('button', { name: '客人名单' }))
    await screen.findByText('1. Test Traveller One')
    expect(screen.queryByRole('button', { name: '修改' })).toBeNull()
    expect(screen.queryByRole('button', { name: '＋ 加一位客人' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '删除' })).toHaveLength(2)
  })
})

describe('changedFields', () => {
  it('sends only what changed when editing', () => {
    const p = passenger()
    const draft = {
      passportName: p.passportName,
      gender: '' as const,
      roomLabel: 'R4',
      bedPref: p.bedPref,
      dietary: '',
      passportStatus: p.passportStatus,
      passportExpiry: '',
      note: '',
      sourceNote: ' staff confirmed ',
    }
    expect(changedFields(p, draft)).toEqual({ roomLabel: 'R4', sourceNote: 'staff confirmed' })
  })
})

describe('parsePassenger', () => {
  it('rejects a traveller without the sourceNote field rather than guessing', () => {
    const raw = JSON.parse(JSON.stringify(passenger())) as Record<string, unknown>
    expect(parsePassenger(raw)).not.toBeNull()
    delete raw.sourceNote
    expect(parsePassenger(raw)).toBeNull()
  })
})

describe('GuestListHeader', () => {
  it('shows the counts line and a CSV link for the departure', async () => {
    render(<GuestListHeader clientId={CLIENT} departureId={DEP} version={0} />)
    expect(await screen.findByText('3 单 · 已录入 5 位客人 · 1 单人数对不上')).toBeTruthy()
    const link = screen.getByRole('link', { name: '导出客人名单（CSV）' })
    expect(link.getAttribute('href')).toBe(
      `/api/clients/${CLIENT}/crm/bookings/guest-list?departureId=${DEP}&format=csv`,
    )
  })

  it('says it cannot count instead of showing zeros when the read fails', async () => {
    fetchMock.mockImplementation(async () => json(500, { error: 'x' }))
    render(<GuestListHeader clientId={CLIENT} departureId={DEP} version={0} />)
    expect(await screen.findByText('客人名单暂时统计不出来')).toBeTruthy()
  })
})
