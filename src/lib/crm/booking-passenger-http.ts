/**
 * HTTP helpers shared by the booking traveller routes. Server-side only.
 *
 * Every response that carries traveller data is marked no-store: passport names and
 * dietary notes must not sit in a shared or browser cache.
 */

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StoreResult } from './booking-types'
import { storeFailureResponse } from './booking-http'
import type { PassengerWrite } from './booking-passenger-store'

export function noStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store')
  return response
}

/** True when the booking exists and belongs to this client (active or cancelled). */
export async function bookingBelongsToClient(
  db: SupabaseClient,
  clientId: string,
  bookingId: string,
): Promise<boolean> {
  const res = await db
    .from('crm_bookings')
    .select('id')
    .eq('id', bookingId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (res.error) throw new Error(res.error.message)
  return res.data !== null && res.data !== undefined
}

/** Map a traveller write to its response. A committed write whose row cannot be read asks for a refresh. */
export function passengerWriteResponse(result: StoreResult<PassengerWrite>, status: number): NextResponse {
  if (!result.ok) return storeFailureResponse(result)
  if (result.value.passenger === null) {
    return noStore(NextResponse.json({ ok: true, needsRefresh: true }, { status }))
  }
  return noStore(NextResponse.json({ passenger: result.value.passenger }, { status }))
}
