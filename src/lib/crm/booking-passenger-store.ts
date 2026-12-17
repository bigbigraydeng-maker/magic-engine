/**
 * Reads and writes for the travellers on a CRM booking.
 *
 * Reads go straight to crm_booking_passengers and ALWAYS filter by client_id. Writes go only
 * through the SQL functions crm_booking_passenger_{create,update,delete}, which scope every
 * lookup by client_id AND booking_id, check the optimistic token, and log to
 * crm_booking_events. The Supabase client is always passed in; this module never imports one.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { callRpc } from './booking-store'
import type { StoreResult } from './booking-types'
import { toPassengerSqlFields } from './booking-passenger-input'
import {
  isBedPref,
  isGender,
  isPassportStatus,
  type PassengerFields,
  type PassengerView,
} from './booking-passenger-types'

const CHUNK_SIZE = 100

/** Never select updated_by (an email) or client_id: the API does not return them. */
const PASSENGER_COLUMNS =
  'id, booking_id, sort_order, passport_name, gender, room_label, bed_pref, dietary, passport_status, passport_expiry, note, source_note, updated_at'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** Map one database row (snake_case) to the API shape; null when anything required is missing. */
export function toPassengerView(raw: unknown): PassengerView | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const bookingId = str(raw.booking_id)
  const passportName = str(raw.passport_name)
  const updatedAt = str(raw.updated_at)
  const sortOrder = typeof raw.sort_order === 'number' ? raw.sort_order : null
  const gender = raw.gender === null || raw.gender === undefined ? null : raw.gender
  if (id === null || bookingId === null || passportName === null || updatedAt === null || sortOrder === null) {
    return null
  }
  if (!isBedPref(raw.bed_pref) || !isPassportStatus(raw.passport_status)) return null
  if (gender !== null && !isGender(gender)) return null
  return {
    id,
    bookingId,
    sortOrder,
    passportName,
    gender,
    roomLabel: str(raw.room_label),
    bedPref: raw.bed_pref,
    dietary: str(raw.dietary),
    passportStatus: raw.passport_status,
    passportExpiry: str(raw.passport_expiry),
    note: str(raw.note),
    sourceNote: str(raw.source_note),
    updatedAt,
  }
}

function bySortOrder(a: PassengerView, b: PassengerView): number {
  return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/**
 * Every traveller on the given bookings of this client, in entry order.
 * A row the mapper cannot read throws: a guest list must never silently drop a person.
 */
export async function listPassengersForBookings(
  db: SupabaseClient,
  clientId: string,
  bookingIds: string[],
): Promise<PassengerView[]> {
  const ids = Array.from(new Set(bookingIds))
  const out: PassengerView[] = []
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const res = await db
      .from('crm_booking_passengers')
      .select(PASSENGER_COLUMNS)
      .eq('client_id', clientId)
      .in('booking_id', ids.slice(i, i + CHUNK_SIZE))
    if (res.error) throw new Error(res.error.message)
    for (const raw of Array.isArray(res.data) ? res.data : []) {
      const view = toPassengerView(raw)
      if (view === null) throw new Error('unmappable passenger row')
      out.push(view)
    }
  }
  return out.sort(bySortOrder)
}

/** A committed write whose returned row could not be read: the caller re-reads the list. */
export type PassengerWrite = { passenger: PassengerView | null }

function writeResult(data: unknown): StoreResult<PassengerWrite> {
  return { ok: true, value: { passenger: toPassengerView(data) } }
}

export async function createPassenger(
  db: SupabaseClient,
  clientId: string,
  bookingId: string,
  fields: PassengerFields,
  actor: string,
): Promise<StoreResult<PassengerWrite>> {
  const res = await callRpc(db, 'crm_booking_passenger_create', {
    p_client_id: clientId,
    p_booking_id: bookingId,
    p_fields: toPassengerSqlFields(fields),
    p_actor: actor,
  })
  return res.ok ? writeResult(res.data) : res
}

export async function updatePassenger(
  db: SupabaseClient,
  clientId: string,
  bookingId: string,
  passengerId: string,
  expectedUpdatedAt: string,
  fields: PassengerFields,
  actor: string,
): Promise<StoreResult<PassengerWrite>> {
  const res = await callRpc(db, 'crm_booking_passenger_update', {
    p_client_id: clientId,
    p_booking_id: bookingId,
    p_passenger_id: passengerId,
    p_expected_updated_at: expectedUpdatedAt,
    p_fields: toPassengerSqlFields(fields),
    p_actor: actor,
  })
  return res.ok ? writeResult(res.data) : res
}

export async function deletePassenger(
  db: SupabaseClient,
  clientId: string,
  bookingId: string,
  passengerId: string,
  expectedUpdatedAt: string,
  actor: string,
): Promise<StoreResult<null>> {
  const res = await callRpc(db, 'crm_booking_passenger_delete', {
    p_client_id: clientId,
    p_booking_id: bookingId,
    p_passenger_id: passengerId,
    p_expected_updated_at: expectedUpdatedAt,
    p_actor: actor,
  })
  return res.ok ? { ok: true, value: null } : res
}
