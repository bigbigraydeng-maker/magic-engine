/**
 * Types and fixed value lists for the travellers on a CRM booking (one row per person).
 *
 * Leaf module: no imports, safe for both server code and client components.
 * Staff type every value in by hand; nothing here is filled automatically.
 */

export const BED_PREFS = ['queen', 'twin', 'single', 'tbc'] as const
export type BedPref = (typeof BED_PREFS)[number]

export const PASSPORT_STATUSES = ['received', 'pending', 'renewing'] as const
export type PassportStatus = (typeof PASSPORT_STATUSES)[number]

export const GENDERS = ['female', 'male', 'other'] as const
export type Gender = (typeof GENDERS)[number]

/** Same ceiling as crm_bookings.party_size and the SQL create function. */
export const MAX_PASSENGERS_PER_BOOKING = 60

export const PASSPORT_NAME_MAX = 120
export const ROOM_LABEL_MAX = 20
export const DIETARY_MAX = 200
export const PASSENGER_NOTE_MAX = 500
export const SOURCE_NOTE_MAX = 200

/** One traveller as the API returns it. Never carries client_id or the editor's email. */
export interface PassengerView {
  id: string
  bookingId: string
  sortOrder: number
  passportName: string
  gender: Gender | null
  roomLabel: string | null
  bedPref: BedPref
  dietary: string | null
  passportStatus: PassportStatus
  passportExpiry: string | null
  note: string | null
  /** Where the values came from ("guest email 12-12", "staff confirmed"); null = unconfirmed. */
  sourceNote: string | null
  /** Staff send this back as expectedUpdatedAt on edit and delete. */
  updatedAt: string
}

/** The editable fields. On create passportName is required; on edit every key is optional. */
export interface PassengerFields {
  passportName?: string
  gender?: Gender | null
  roomLabel?: string | null
  bedPref?: BedPref
  dietary?: string | null
  passportStatus?: PassportStatus
  passportExpiry?: string | null
  note?: string | null
  sourceNote?: string | null
}

/** The departure-level counts shown above the order list. Numbers only, no personal data. */
export interface GuestListSummary {
  /** Active orders on the departure. */
  orders: number
  /** Travellers entered across those orders. */
  travellersEntered: number
  /** Active orders whose entered traveller count differs from party_size (an unfilled party_size counts as differing). */
  mismatchedOrders: number
}

export const BED_PREF_LABELS: Record<BedPref, string> = {
  queen: '大床',
  twin: '双床',
  single: '单人间',
  tbc: '待定',
}

export const PASSPORT_STATUS_LABELS: Record<PassportStatus, string> = {
  received: '已收到',
  pending: '未收到',
  renewing: '在换新',
}

export const GENDER_LABELS: Record<Gender, string> = {
  female: '女',
  male: '男',
  other: '其他',
}

export function isBedPref(value: unknown): value is BedPref {
  return typeof value === 'string' && (BED_PREFS as readonly string[]).includes(value)
}

export function isPassportStatus(value: unknown): value is PassportStatus {
  return typeof value === 'string' && (PASSPORT_STATUSES as readonly string[]).includes(value)
}

export function isGender(value: unknown): value is Gender {
  return typeof value === 'string' && (GENDERS as readonly string[]).includes(value)
}
