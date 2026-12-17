/**
 * Browser-side fetch for the travellers on an order and the departure guest list.
 *
 * Client components import this, so it only has type-only imports from the shared CRM
 * modules plus the leaf value lists. A response that is not well formed is an error,
 * never an empty list.
 */

import {
  isBedPref,
  isGender,
  isPassportStatus,
  type GuestListSummary,
  type PassengerFields,
  type PassengerView,
} from '@/lib/crm/booking-passenger-types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strOrNull(v: unknown): string | null | undefined {
  if (v === null) return null
  return typeof v === 'string' ? v : undefined
}

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null
}

/** One traveller from the API; null when any field is malformed. */
export function parsePassenger(v: unknown): PassengerView | null {
  if (!isRecord(v)) return null
  const { id, bookingId, sortOrder, passportName, updatedAt, gender, bedPref, passportStatus } = v
  if (typeof id !== 'string' || typeof bookingId !== 'string' || typeof passportName !== 'string') return null
  if (typeof updatedAt !== 'string' || count(sortOrder) === null) return null
  if (!isBedPref(bedPref) || !isPassportStatus(passportStatus)) return null
  if (gender !== null && !isGender(gender)) return null
  const roomLabel = strOrNull(v.roomLabel)
  const dietary = strOrNull(v.dietary)
  const passportExpiry = strOrNull(v.passportExpiry)
  const note = strOrNull(v.note)
  const sourceNote = strOrNull(v.sourceNote)
  if (roomLabel === undefined || dietary === undefined || passportExpiry === undefined) return null
  if (note === undefined || sourceNote === undefined) return null
  return {
    id,
    bookingId,
    sortOrder: sortOrder as number,
    passportName,
    gender,
    roomLabel,
    bedPref,
    dietary,
    passportStatus,
    passportExpiry,
    note,
    sourceNote,
    updatedAt,
  }
}

export function parseGuestSummary(v: unknown): GuestListSummary | null {
  if (!isRecord(v)) return null
  const orders = count(v.orders)
  const travellersEntered = count(v.travellersEntered)
  const mismatchedOrders = count(v.mismatchedOrders)
  if (orders === null || travellersEntered === null || mismatchedOrders === null) return null
  return { orders, travellersEntered, mismatchedOrders }
}

function passengersBase(clientId: string, bookingId: string): string {
  return `/api/clients/${clientId}/crm/bookings/${bookingId}/passengers`
}

export function guestListUrl(clientId: string, departureId: string, csv: boolean): string {
  const q = new URLSearchParams({ departureId })
  if (csv) q.set('format', 'csv')
  return `/api/clients/${clientId}/crm/bookings/guest-list?${q.toString()}`
}

export type PassengerListResult = { kind: 'ok'; passengers: PassengerView[] } | { kind: 'error' }

export async function fetchPassengers(clientId: string, bookingId: string): Promise<PassengerListResult> {
  try {
    const res = await fetch(passengersBase(clientId, bookingId), { cache: 'no-store' })
    if (!res.ok) return { kind: 'error' }
    const body: unknown = await res.json().catch(() => null)
    if (!isRecord(body) || !Array.isArray(body.passengers)) return { kind: 'error' }
    const passengers = body.passengers.map(parsePassenger)
    if (passengers.some((p) => p === null)) return { kind: 'error' }
    return { kind: 'ok', passengers: passengers as PassengerView[] }
  } catch {
    return { kind: 'error' }
  }
}

export async function fetchGuestSummary(clientId: string, departureId: string): Promise<GuestListSummary | null> {
  try {
    const res = await fetch(guestListUrl(clientId, departureId, false), { cache: 'no-store' })
    if (!res.ok) return null
    return parseGuestSummary(await res.json().catch(() => null))
  } catch {
    return null
  }
}

/** Result of a write. `message` is plain Chinese for the page; the caller re-reads the list on success. */
export type PassengerWriteResult = { ok: true } | { ok: false; message: string }

const ERROR_TEXT: Record<string, string> = {
  stale: '这位客人的资料刚被别人改过，已重新读取，请再改一次。',
  booking_not_active: '这张订单已取消，不能再加客人或改资料。',
  forbidden: '你没有修改客人名单的权限。',
  not_found: '找不到这张订单或这位客人，可能已被删除。',
  'invalid_passenger:too_many': '一张订单最多录入 60 位客人。',
  'invalid_passenger:passportName': '请填写护照姓名（最多 120 个字）。',
  'invalid_passenger:roomLabel': '房间号最多 20 个字。',
  'invalid_passenger:dietary': '饮食要求最多 200 个字。',
  'invalid_passenger:note': '备注最多 500 个字。',
  'invalid_passenger:sourceNote': '信息来源最多 200 个字。',
  'invalid_passenger:passportExpiry': '护照到期日期格式不对。',
}

async function send(url: string, method: string, body: unknown): Promise<PassengerWriteResult> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return { ok: true }
    const data: unknown = await res.json().catch(() => null)
    const code = isRecord(data) && typeof data.error === 'string' ? data.error : ''
    const fallback = res.status === 403 ? ERROR_TEXT.forbidden : '没保存成功，请稍后再试。'
    return { ok: false, message: ERROR_TEXT[code] ?? fallback }
  } catch {
    return { ok: false, message: '网络出错，没保存成功，请稍后再试。' }
  }
}

export function createPassenger(clientId: string, bookingId: string, fields: PassengerFields): Promise<PassengerWriteResult> {
  return send(passengersBase(clientId, bookingId), 'POST', fields)
}

export function updatePassenger(clientId: string, p: PassengerView, patch: PassengerFields): Promise<PassengerWriteResult> {
  return send(`${passengersBase(clientId, p.bookingId)}/${p.id}`, 'PATCH', {
    expectedUpdatedAt: p.updatedAt,
    patch,
  })
}

export function deletePassenger(clientId: string, p: PassengerView): Promise<PassengerWriteResult> {
  return send(`${passengersBase(clientId, p.bookingId)}/${p.id}`, 'DELETE', { expectedUpdatedAt: p.updatedAt })
}
