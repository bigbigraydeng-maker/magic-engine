/**
 * Guest list for one departure: every ACTIVE order on it, its travellers, and the
 * deposit / balance state of the order. Read-only; every query filters by client_id.
 *
 * Reuses the overview building blocks (row mapper, milestone grouping, booking view, list row)
 * so the payment state here is the same one the 付款总览 list shows. If any read fails or a
 * row cannot be mapped, the error propagates: the page shows an error, never half a list.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import type { TravelBookingRule } from './industry/travel-booking-rule'
import type { BookingRow, CatalogFacts } from './booking-types'
import { OVERVIEW_HARD_CAP, type OverviewListRow } from './booking-overview-types'
import { listContactNamesForClient } from './booking-overview-reads'
import { groupMilestones } from './booking-overview-load'
import { buildOverviewEntries } from './booking-overview'
import { toOverviewListRows } from './booking-overview-list'
import { listMilestonesForBookings, loadCatalogFacts, toBookingRow } from './booking-store-reads'
import { listPassengersForBookings } from './booking-passenger-store'
import type { GuestListSummary, PassengerView } from './booking-passenger-types'

const BOOKING_COLUMNS =
  'id, contact_id, tour_id, departure_id, departure_depart_on, booked_on, party_size, is_cruise, status, cancel_note, note, created_at, updated_at'

export interface GuestListBooking {
  row: OverviewListRow
  passengers: PassengerView[]
}

export interface GuestList extends GuestListSummary {
  departureId: string
  bookings: GuestListBooking[]
}

/**
 * True when the entered traveller count does not match the order's party size.
 * An unfilled party size can never match, so it is flagged too: it is the same
 * "go and check this order" signal for staff.
 */
export function travellerCountMismatch(partySize: number | null, travellers: number): boolean {
  return partySize === null || partySize !== travellers
}

export function summariseGuestList(bookings: GuestListBooking[]): GuestListSummary {
  let travellersEntered = 0
  let mismatchedOrders = 0
  for (const b of bookings) {
    travellersEntered += b.passengers.length
    if (travellerCountMismatch(b.row.partySize, b.passengers.length)) mismatchedOrders += 1
  }
  return { orders: bookings.length, travellersEntered, mismatchedOrders }
}

async function listActiveBookingsOnDeparture(
  db: SupabaseClient,
  clientId: string,
  departureId: string,
): Promise<BookingRow[]> {
  const raw = await fetchAll(
    (from, to) =>
      db
        .from('crm_bookings')
        .select(BOOKING_COLUMNS)
        .eq('client_id', clientId)
        .eq('departure_id', departureId)
        .eq('status', 'active')
        .order('id', { ascending: true })
        .range(from, to),
    OVERVIEW_HARD_CAP,
  )
  return raw.map((row) => {
    const booking = toBookingRow(row)
    if (booking === null) throw new Error('unmappable booking row')
    return booking
  })
}

function byNameThenId(a: GuestListBooking, b: GuestListBooking): number {
  const an = a.row.contactName ?? ''
  const bn = b.row.contactName ?? ''
  if (an !== bn) return an.localeCompare(bn, 'zh')
  return a.row.bookingId < b.row.bookingId ? -1 : a.row.bookingId > b.row.bookingId ? 1 : 0
}

/** Load the guest list for one departure of this client. Another client's departure id simply has no orders. */
export async function loadDepartureGuestList(
  db: SupabaseClient,
  clientId: string,
  rule: TravelBookingRule,
  today: string,
  departureId: string,
): Promise<GuestList> {
  const bookings = await listActiveBookingsOnDeparture(db, clientId, departureId)
  const ids = bookings.map((b) => b.id)
  const [milestones, passengers, names, facts] = await Promise.all([
    listMilestonesForBookings(db, clientId, ids),
    listPassengersForBookings(db, clientId, ids),
    listContactNamesForClient(db, clientId, bookings.map((b) => b.contactId)),
    bookings.length === 0
      ? Promise.resolve<CatalogFacts>({ tours: new Map(), departures: new Map() })
      : loadCatalogFacts(db, clientId, Array.from(new Set(bookings.map((b) => b.tourId))), [departureId]),
  ])
  const entries = buildOverviewEntries(groupMilestones(bookings, milestones), facts, rule, today)
  const rows = toOverviewListRows(entries, names)
  const byBooking = new Map<string, PassengerView[]>()
  for (const p of passengers) {
    const list = byBooking.get(p.bookingId)
    if (list === undefined) byBooking.set(p.bookingId, [p])
    else list.push(p)
  }
  const out = rows.map((row) => ({ row, passengers: byBooking.get(row.bookingId) ?? [] })).sort(byNameThenId)
  return { departureId, ...summariseGuestList(out), bookings: out }
}
