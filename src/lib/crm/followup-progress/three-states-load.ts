/**
 * The booked trips behind the three follow-up states (`three-states.ts`): each active booking's departure date, plus
 * the departure's return date or the tour's length when the catalogue has them. Read-only; every read throws on error.
 *
 * Catalogue facts come only through `tour-catalog/booking-facts` (the one place the CRM may read the catalogue from).
 * The departure's current date wins over the date stored on the booking, as in the booking tracker: sales may have
 * moved the trip.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { loadBookingDepartureFacts, loadBookingTourFacts, type BookingDepartureFacts, type BookingTourFacts } from '@/lib/tour-catalog/booking-facts'
import type { Trip } from './three-states'

export interface TripBookingRow { contact_id: string; departure_depart_on: string | null; departure_id: string | null; tour_id: string | null }

/** "21 days", "12 Days / 11 Nights" → 21, 12. Anything else → null (the caller's default length applies). */
export function tourDaysOf(durationText: string | null): number | null {
  const m = /(\d+)\s*day/i.exec(durationText ?? '')
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Pure: join bookings to their departure and tour. A booking with no departure date anywhere is no trip. */
export function tripsByContact(
  bookings: readonly TripBookingRow[],
  departures: ReadonlyMap<string, BookingDepartureFacts>,
  tours: ReadonlyMap<string, BookingTourFacts>,
): Map<string, Trip[]> {
  const out = new Map<string, Trip[]>()
  for (const b of bookings) {
    const dep = b.departure_id ? departures.get(b.departure_id) : undefined
    const departOn = dep?.departOn ?? b.departure_depart_on ?? null
    if (departOn === null) continue
    const tourId = dep?.tourId ?? b.tour_id ?? null
    const tour = tourId !== null ? tours.get(tourId) : undefined
    const trip: Trip = { departOn, returnOn: dep?.returnOn ?? null, tourDays: tourDaysOf(tour?.durationText ?? null) }
    out.set(b.contact_id, [...(out.get(b.contact_id) ?? []), trip])
  }
  return out
}

export async function loadTrips(sb: SupabaseClient, clientId: string): Promise<Map<string, Trip[]>> {
  const bookings = await fetchAll<TripBookingRow>((from, to) => sb.from('crm_bookings').select('contact_id, departure_depart_on, departure_id, tour_id')
    .eq('client_id', clientId).eq('status', 'active').order('id', { ascending: true }).range(from, to))
  const depIds = bookings.map((b) => b.departure_id).filter((id): id is string => typeof id === 'string')
  const departures = await loadBookingDepartureFacts(sb, clientId, depIds)
  const tourIds = [...bookings.map((b) => b.tour_id), ...[...departures.values()].map((d) => d.tourId)].filter((id): id is string => typeof id === 'string')
  const tours = await loadBookingTourFacts(sb, clientId, tourIds)
  return tripsByContact(bookings, departures, tours)
}
