import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeState, Row } from '@/lib/crm/__tests__/booking-fake-db'
import {
  BOOKING_A1,
  BOOKING_B1,
  CLIENT_A,
  CLIENT_B,
  DEP_A1,
  UPDATED_AT,
  bookingPair,
} from '@/lib/crm/__tests__/booking-fixtures'
import { ADMIN_EMAIL, jsonOf, params, request, seedStandardWorld, setupAuthEnv } from './routes-support'

/**
 * Route tests for the booking traveller endpoints and the departure guest list.
 *
 * The REAL access gate runs; only the session and the database client are replaced. The
 * database is the shared table-shaped fake. Names are made up.
 */

const world = vi.hoisted(() => ({
  sessionEmail: null as string | null,
  fake: null as { state: FakeState; reset: () => void } | null,
}))

vi.mock('@/lib/supabase-server', () => ({
  createServerSupabaseClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: world.sessionEmail === null ? null : { id: 'user-1', email: world.sessionEmail } },
      }),
    },
  }),
}))

vi.mock('@/lib/supabase', async () => {
  const mod = await import('@/lib/crm/__tests__/booking-fake-db')
  const fake = mod.createFakeDb()
  world.fake = { state: fake.state, reset: fake.reset }
  return { supabaseAdmin: fake.db }
})

import { GET as listGET, POST as createPOST } from '../[bookingId]/passengers/route'
import { PATCH as editPATCH, DELETE as removeDELETE } from '../[bookingId]/passengers/[passengerId]/route'
import { GET as guestListGET } from '../guest-list/route'

const PAX_A1 = '50000000-0000-4000-8000-0000000000a1'
const PAX_A2 = '50000000-0000-4000-8000-0000000000a2'
const PAX_B1 = '50000000-0000-4000-8000-0000000000b1'
const MEMBER_A = 'staff@a.test'

function state(): FakeState {
  if (world.fake === null) throw new Error('fake db not initialised')
  return world.fake.state
}

function passengerRow(over: Row): Row {
  return {
    id: PAX_A1,
    client_id: CLIENT_A,
    booking_id: BOOKING_A1,
    sort_order: 1,
    passport_name: 'Test Traveller One',
    gender: null,
    room_label: 'R3',
    bed_pref: 'twin',
    dietary: null,
    passport_status: 'pending',
    passport_expiry: null,
    note: null,
    source_note: null,
    created_at: UPDATED_AT,
    updated_at: UPDATED_AT,
    updated_by: 'staff@a.test',
    ...over,
  }
}

function seedPassengers(): void {
  state().tables.crm_booking_passengers = [
    passengerRow({ id: PAX_A2, sort_order: 2, passport_name: 'Test Traveller Two' }),
    passengerRow({}),
    passengerRow({ id: PAX_B1, client_id: CLIENT_B, booking_id: BOOKING_B1, passport_name: 'Other Client Guest' }),
  ]
}

function makeMemberOfA(): void {
  state().tables.client_portal_users = [
    { email: MEMBER_A, client_id: CLIENT_A, access_type: 'dashboard', scoped_admin: false },
  ]
  state().tables.crm_booking_members = [
    { client_id: CLIENT_A, email: MEMBER_A, granted_by: ADMIN_EMAIL, created_at: UPDATED_AT },
  ]
}

const list = (clientId: string, bookingId: string) =>
  listGET(request('GET'), params(clientId, { bookingId }))
const create = (clientId: string, bookingId: string, body: unknown) =>
  createPOST(request('POST', body), params(clientId, { bookingId }))
const edit = (clientId: string, bookingId: string, passengerId: string, body: unknown) =>
  editPATCH(request('PATCH', body), params(clientId, { bookingId, passengerId }))
const remove = (clientId: string, bookingId: string, passengerId: string, body: unknown) =>
  removeDELETE(request('DELETE', body), params(clientId, { bookingId, passengerId }))
const guestList = (clientId: string, query: string) =>
  guestListGET(request('GET', undefined, query), params(clientId))

function rpcArgs(name: string): Record<string, unknown> {
  const call = state().rpcCalls.find((c) => c.name === name)
  if (call === undefined) throw new Error(`rpc ${name} was not called`)
  return call.args
}

beforeEach(() => {
  if (world.fake === null) throw new Error('fake db not initialised')
  world.fake.reset()
  setupAuthEnv()
  seedStandardWorld(state())
  seedPassengers()
  world.sessionEmail = ADMIN_EMAIL
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-12T00:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('GET travellers', () => {
  it('returns this booking\'s travellers in entry order, without client id or editor email, not cached', async () => {
    const res = await list(CLIENT_A, BOOKING_A1)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const text = await res.clone().text()
    const body = (await jsonOf(res)) as { passengers: Array<Record<string, unknown>> }
    expect(body.passengers.map((p) => p.passportName)).toEqual(['Test Traveller One', 'Test Traveller Two'])
    expect(text).not.toContain('client_id')
    expect(text).not.toContain('staff@a.test')
    expect(text).not.toContain('Other Client Guest')
  })

  it('every traveller read is filtered by client_id', async () => {
    await list(CLIENT_A, BOOKING_A1)
    const reads = state().queries.filter((q) => q.table === 'crm_booking_passengers')
    expect(reads.length).toBeGreaterThan(0)
    for (const q of reads) expect(q.eqs).toContainEqual(['client_id', CLIENT_A])
  })

  it('400 for a malformed booking id', async () => {
    const res = await list(CLIENT_A, 'nope')
    expect(res.status).toBe(400)
    expect(await jsonOf(res)).toEqual({ error: 'invalid_id' })
  })
})

describe('cross-client isolation', () => {
  it('a member of client A asking for client B\'s booking under client B\'s URL is refused before any data is read', async () => {
    makeMemberOfA()
    world.sessionEmail = MEMBER_A
    const gateTables = new Set(['client_portal_users', 'crm_booking_members', 'clients'])
    const calls = [
      list(CLIENT_B, BOOKING_B1),
      create(CLIENT_B, BOOKING_B1, { passportName: 'Sneaky Add' }),
      edit(CLIENT_B, BOOKING_B1, PAX_B1, { expectedUpdatedAt: UPDATED_AT, patch: { note: 'x' } }),
      remove(CLIENT_B, BOOKING_B1, PAX_B1, { expectedUpdatedAt: UPDATED_AT }),
      guestList(CLIENT_B, `?departureId=${DEP_A1}`),
    ]
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403)
      expect(await res.text()).not.toContain('Other Client Guest')
    }
    expect(state().rpcCalls).toEqual([])
    for (const q of state().queries) expect(gateTables.has(q.table), q.table).toBe(true)
  })

  it('the same member can read client A\'s travellers', async () => {
    makeMemberOfA()
    world.sessionEmail = MEMBER_A
    const res = await list(CLIENT_A, BOOKING_A1)
    expect(res.status).toBe(200)
  })

  it('client B\'s booking cannot be targeted through client A\'s URL: 404, nothing written, nothing leaked', async () => {
    const calls = [
      list(CLIENT_A, BOOKING_B1),
      create(CLIENT_A, BOOKING_B1, { passportName: 'Sneaky Add' }),
      edit(CLIENT_A, BOOKING_B1, PAX_B1, { expectedUpdatedAt: UPDATED_AT, patch: { note: 'x' } }),
      remove(CLIENT_A, BOOKING_B1, PAX_B1, { expectedUpdatedAt: UPDATED_AT }),
    ]
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(404)
      const text = await res.text()
      expect(JSON.parse(text)).toEqual({ error: 'not_found' })
      expect(text).not.toContain('Other Client Guest')
    }
    expect(state().rpcCalls).toEqual([])
  })

  it('a traveller id from another booking or client reaches SQL scoped to the URL booking and client, and its refusal is a 404', async () => {
    state().rpcErrors.crm_booking_passenger_update = 'passenger_not_found'
    const res = await edit(CLIENT_A, BOOKING_A1, PAX_B1, { expectedUpdatedAt: UPDATED_AT, patch: { note: 'x' } })
    expect(res.status).toBe(404)
    expect(await jsonOf(res)).toEqual({ error: 'not_found' })
    const args = rpcArgs('crm_booking_passenger_update')
    expect(args.p_client_id).toBe(CLIENT_A)
    expect(args.p_booking_id).toBe(BOOKING_A1)
    expect(args.p_passenger_id).toBe(PAX_B1)
  })

  it('the guest list never includes another client\'s order, even on the same departure id', async () => {
    const [bBooking, bDeposit, bBalance] = bookingPair('30000000-0000-4000-8000-0000000000b9', CLIENT_B, {
      booking: { departure_id: DEP_A1, contact_id: 'c1b1b1b1-0000-4000-8000-000000000001' },
    })
    state().tables.crm_bookings.push(bBooking)
    state().tables.crm_booking_milestones.push(bDeposit, bBalance)
    state().tables.crm_booking_passengers.push(
      passengerRow({ id: '50000000-0000-4000-8000-0000000000b9', client_id: CLIENT_B, booking_id: bBooking.id, passport_name: 'Other Client Guest' }),
    )
    const res = await guestList(CLIENT_A, `?departureId=${DEP_A1}&format=csv`)
    expect(res.status).toBe(200)
    expect(await res.text()).not.toContain('Other Client Guest')
    for (const q of state().queries.filter((x) => x.table.startsWith('crm_'))) {
      expect(q.eqs, q.table).toContainEqual(['client_id', CLIENT_A])
    }
  })
})

describe('POST traveller', () => {
  it('sends client and booking from the URL and the actor from the session, returns 201 with the new traveller', async () => {
    state().rpcData.crm_booking_passenger_create = passengerRow({ id: PAX_A2, sort_order: 3, passport_name: 'New Person' })
    const res = await create(CLIENT_A, BOOKING_A1, {
      passportName: '  New Person ',
      bedPref: 'queen',
      roomLabel: '',
      passportExpiry: '2031-02-03',
    })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await jsonOf(res)) as { passenger: Record<string, unknown> }
    expect(body.passenger.passportName).toBe('New Person')
    expect(rpcArgs('crm_booking_passenger_create')).toEqual({
      p_client_id: CLIENT_A,
      p_booking_id: BOOKING_A1,
      p_fields: { passport_name: 'New Person', bed_pref: 'queen', room_label: null, passport_expiry: '2031-02-03' },
      p_actor: ADMIN_EMAIL,
    })
  })

  it('a source note is passed through; no bed type given leaves it to the database default (tbc)', async () => {
    await create(CLIENT_A, BOOKING_A1, { passportName: 'New Person', sourceNote: ' staff confirmed ' })
    expect(rpcArgs('crm_booking_passenger_create').p_fields).toEqual({
      passport_name: 'New Person',
      source_note: 'staff confirmed',
    })
  })

  it('a committed write whose row cannot be read asks the page to refresh', async () => {
    const res = await create(CLIENT_A, BOOKING_A1, { passportName: 'New Person' })
    expect(res.status).toBe(201)
    expect(await jsonOf(res)).toEqual({ ok: true, needsRefresh: true })
  })

  it.each(['client_id', 'clientId', 'actor', 'actor_email', 'source'])('rejects the forbidden field %s', async (field) => {
    const res = await create(CLIENT_A, BOOKING_A1, { passportName: 'X', [field]: CLIENT_B })
    expect(res.status).toBe(400)
    expect((await jsonOf(res)).error).toBe('forbidden_field')
    expect(state().rpcCalls).toEqual([])
  })

  it.each([
    [{}, 'invalid_passenger:passportName'],
    [{ passportName: '   ' }, 'invalid_passenger:passportName'],
    [{ passportName: 'X', bedPref: 'king' }, 'invalid_passenger:bedPref'],
    [{ passportName: 'X', passportStatus: 'lost' }, 'invalid_passenger:passportStatus'],
    [{ passportName: 'X', gender: 'f' }, 'invalid_passenger:gender'],
    [{ passportName: 'X', passportExpiry: '31/02/2031' }, 'invalid_passenger:passportExpiry'],
    [{ passportName: 'X', roomLabel: 'R'.repeat(21) }, 'invalid_passenger:roomLabel'],
    [{ passportName: 'X', passportNumber: 'E123' }, 'unknown_field:passportNumber'],
  ])('rejects %j with %s', async (body, error) => {
    const res = await create(CLIENT_A, BOOKING_A1, body)
    expect(res.status).toBe(400)
    expect(await jsonOf(res)).toEqual({ error })
    expect(state().rpcCalls).toEqual([])
  })

  it('a cancelled booking answers 409 booking_not_active', async () => {
    state().rpcErrors.crm_booking_passenger_create = 'booking_not_active'
    const res = await create(CLIENT_A, BOOKING_A1, { passportName: 'X' })
    expect(res.status).toBe(409)
    expect((await jsonOf(res)).error).toBe('booking_not_active')
  })

  it('the per-booking limit answers 400 with its code', async () => {
    state().rpcErrors.crm_booking_passenger_create = 'invalid_passenger:too_many'
    const res = await create(CLIENT_A, BOOKING_A1, { passportName: 'X' })
    expect(res.status).toBe(400)
    expect(await jsonOf(res)).toEqual({ error: 'invalid_passenger:too_many' })
  })
})

describe('PATCH and DELETE traveller', () => {
  it('PATCH passes the token and only the given fields', async () => {
    state().rpcData.crm_booking_passenger_update = passengerRow({ dietary: 'No pork' })
    const res = await edit(CLIENT_A, BOOKING_A1, PAX_A1, { expectedUpdatedAt: UPDATED_AT, patch: { dietary: 'No pork' } })
    expect(res.status).toBe(200)
    expect(rpcArgs('crm_booking_passenger_update')).toEqual({
      p_client_id: CLIENT_A,
      p_booking_id: BOOKING_A1,
      p_passenger_id: PAX_A1,
      p_expected_updated_at: UPDATED_AT,
      p_fields: { dietary: 'No pork' },
      p_actor: ADMIN_EMAIL,
    })
  })

  it('PATCH rejects a forbidden field nested in patch, an empty patch and a malformed passenger id', async () => {
    const nested = await edit(CLIENT_A, BOOKING_A1, PAX_A1, { expectedUpdatedAt: UPDATED_AT, patch: { client_id: CLIENT_B } })
    expect(nested.status).toBe(400)
    expect((await jsonOf(nested)).error).toBe('forbidden_field')
    const empty = await edit(CLIENT_A, BOOKING_A1, PAX_A1, { expectedUpdatedAt: UPDATED_AT, patch: {} })
    expect(await jsonOf(empty)).toEqual({ error: 'invalid_patch' })
    const badId = await edit(CLIENT_A, BOOKING_A1, 'nope', { expectedUpdatedAt: UPDATED_AT, patch: { note: 'x' } })
    expect(await jsonOf(badId)).toEqual({ error: 'invalid_id' })
    expect(state().rpcCalls).toEqual([])
  })

  it('a stale token is a 409 that does not echo the SQL text', async () => {
    state().rpcErrors.crm_booking_passenger_update = `conflict:stale:${PAX_A1}`
    const res = await edit(CLIENT_A, BOOKING_A1, PAX_A1, { expectedUpdatedAt: UPDATED_AT, patch: { note: 'x' } })
    expect(res.status).toBe(409)
    const text = await res.text()
    expect(JSON.parse(text).error).toBe('stale')
    expect(text).not.toContain(PAX_A1)
  })

  it('DELETE needs the token and sends the actor from the session', async () => {
    const missing = await remove(CLIENT_A, BOOKING_A1, PAX_A1, {})
    expect(missing.status).toBe(400)
    const res = await remove(CLIENT_A, BOOKING_A1, PAX_A1, { expectedUpdatedAt: UPDATED_AT })
    expect(res.status).toBe(200)
    expect(await jsonOf(res)).toEqual({ ok: true, deleted: PAX_A1 })
    expect(rpcArgs('crm_booking_passenger_delete')).toEqual({
      p_client_id: CLIENT_A,
      p_booking_id: BOOKING_A1,
      p_passenger_id: PAX_A1,
      p_expected_updated_at: UPDATED_AT,
      p_actor: ADMIN_EMAIL,
    })
  })
})

describe('GET guest-list', () => {
  it('counts orders, travellers and orders whose traveller count differs from party size', async () => {
    // BOOKING_A1 has party_size null (fixture default) and two travellers → counted as differing.
    const res = await guestList(CLIENT_A, `?departureId=${DEP_A1}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await jsonOf(res)).toEqual({ orders: 1, travellersEntered: 2, mismatchedOrders: 1 })
  })

  it('a matching party size is not counted as differing', async () => {
    state().tables.crm_bookings[0].party_size = 2
    const res = await guestList(CLIENT_A, `?departureId=${DEP_A1}`)
    expect(await jsonOf(res)).toEqual({ orders: 1, travellersEntered: 2, mismatchedOrders: 0 })
  })

  it('CSV: one row per traveller, values with commas, quotes and line breaks are quoted, formulas are neutralised', async () => {
    state().tables.crm_booking_passengers[0].dietary = 'Vegetarian, no "spicy"'
    state().tables.crm_booking_passengers[0].note = 'Line one\nLine two'
    state().tables.crm_booking_passengers[1].room_label = '=HYPERLINK("x")'
    const res = await guestList(CLIENT_A, `?departureId=${DEP_A1}&format=csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="guest-list-2027-03-12.csv"')
    // Response.text() drops a leading byte-order mark, so read the raw bytes.
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer())
    expect(text.startsWith('\uFEFF订单客人,')).toBe(true)
    expect(text).toContain('"Vegetarian, no ""spicy"""')
    expect(text).toContain('"Line one\nLine two"')
    expect(text).toContain(`"'=HYPERLINK(""x"")"`)
    // header + two travellers, CRLF line ends (the quoted note keeps its own \n)
    expect(text.split('\r\n').filter((l) => l !== '')).toHaveLength(3)
  })

  it('CSV has a source column: the written source, or 未确认 when none was recorded', async () => {
    state().tables.crm_booking_passengers[0].source_note = 'guest email 12-12'
    const text = await (await guestList(CLIENT_A, `?departureId=${DEP_A1}&format=csv`)).text()
    const lines = text.split('\r\n').filter((l) => l !== '')
    const header = lines[0].split(',')
    const col = header.indexOf('信息来源')
    expect(col).toBeGreaterThan(0)
    const sources = lines.slice(1).map((l) => l.split(',')[col])
    expect(sources.sort()).toEqual(['guest email 12-12', '未确认'].sort())
  })

  it('an order with nobody entered still appears once in the CSV', async () => {
    state().tables.crm_booking_passengers = []
    const text = await (await guestList(CLIENT_A, `?departureId=${DEP_A1}&format=csv`)).text()
    expect(text).toContain('（还没录入客人）')
  })

  it.each([
    ['', 'invalid_id'],
    ['?departureId=none', 'invalid_id'],
    [`?departureId=${DEP_A1}&format=xlsx`, 'invalid_format'],
  ])('%s → 400 %s', async (query, error) => {
    const res = await guestList(CLIENT_A, query)
    expect(res.status).toBe(400)
    expect(await jsonOf(res)).toEqual({ error })
  })

  it('a failed read is a 500, never a partial list', async () => {
    state().failTables.add('crm_booking_passengers')
    const res = await guestList(CLIENT_A, `?departureId=${DEP_A1}&format=csv`)
    expect(res.status).toBe(500)
  })
})
