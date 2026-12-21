/**
 * Pure request-body parsers for the booking traveller routes.
 *
 * No I/O. Every function turns an untrusted JSON body into typed fields or a plain error
 * code ('invalid_passenger:<field>', 'unknown_field:<key>', ...). The route owns the HTTP
 * status. Forbidden fields (client_id, actor, ...) are already rejected by readBookingBody.
 */

import {
  hasControlChars,
  readExpectedUpdatedAt,
  readIsoDate,
  rejectUnknownKeys,
  type ParseResult,
} from './booking-input'
import {
  DIETARY_MAX,
  PASSENGER_NOTE_MAX,
  PASSPORT_NAME_MAX,
  SOURCE_NOTE_MAX,
  ROOM_LABEL_MAX,
  isBedPref,
  isGender,
  isPassportStatus,
  type PassengerFields,
} from './booking-passenger-types'

const FIELD_KEYS = [
  'passportName',
  'gender',
  'roomLabel',
  'bedPref',
  'dietary',
  'passportStatus',
  'passportExpiry',
  'note',
  'sourceNote',
] as const

type FieldKey = (typeof FIELD_KEYS)[number]

/** Optional free text: trimmed, empty becomes null, at most `max` characters. */
function readOptionalText(raw: unknown, max: number, allowNewline: boolean): string | null | undefined {
  if (raw === null) return null
  if (typeof raw !== 'string') return undefined
  if (hasControlChars(raw, allowNewline)) return undefined
  const text = raw.trim()
  if (text.length === 0) return null
  return text.length <= max ? text : undefined
}

function readPassportName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || hasControlChars(raw, false)) return undefined
  const name = raw.trim()
  return name.length >= 1 && name.length <= PASSPORT_NAME_MAX ? name : undefined
}

/** Validate one field. `undefined` = invalid; anything else is the normalised value. */
function readField(key: FieldKey, raw: unknown): unknown {
  switch (key) {
    case 'passportName':
      return readPassportName(raw)
    case 'gender':
      return raw === null || isGender(raw) ? raw : undefined
    case 'roomLabel':
      return readOptionalText(raw, ROOM_LABEL_MAX, false)
    case 'bedPref':
      return isBedPref(raw) ? raw : undefined
    case 'dietary':
      return readOptionalText(raw, DIETARY_MAX, false)
    case 'passportStatus':
      return isPassportStatus(raw) ? raw : undefined
    case 'passportExpiry':
      return readIsoDate(raw, true)
    case 'note':
      return readOptionalText(raw, PASSENGER_NOTE_MAX, true)
    case 'sourceNote':
      return readOptionalText(raw, SOURCE_NOTE_MAX, false)
  }
}

/** Read the editable fields from a plain object. Unknown keys and bad values are errors. */
export function parsePassengerFields(
  raw: Record<string, unknown>,
  requireName: boolean,
): ParseResult<PassengerFields> {
  const unknown = rejectUnknownKeys(raw, FIELD_KEYS)
  if (unknown !== null) return { ok: false, error: unknown }
  if (requireName && !('passportName' in raw)) {
    return { ok: false, error: 'invalid_passenger:passportName' }
  }
  const out: Record<string, unknown> = {}
  for (const key of FIELD_KEYS) {
    if (!(key in raw)) continue
    const value = readField(key, raw[key])
    if (value === undefined) return { ok: false, error: `invalid_passenger:${key}` }
    out[key] = value
  }
  return { ok: true, value: out as PassengerFields }
}

/** POST body: the fields themselves, passportName required. */
export function parseCreatePassengerBody(body: Record<string, unknown>): ParseResult<PassengerFields> {
  return parsePassengerFields(body, true)
}

const PATCH_KEYS = ['expectedUpdatedAt', 'patch'] as const

/** PATCH body: { expectedUpdatedAt, patch: { ...fields } }. */
export function parseUpdatePassengerBody(
  body: Record<string, unknown>,
): ParseResult<{ expectedUpdatedAt: string; patch: PassengerFields }> {
  const unknown = rejectUnknownKeys(body, PATCH_KEYS)
  if (unknown !== null) return { ok: false, error: unknown }
  const expected = readExpectedUpdatedAt(body)
  if (!expected.ok) return expected
  const patchRaw = body.patch
  if (typeof patchRaw !== 'object' || patchRaw === null || Array.isArray(patchRaw)) {
    return { ok: false, error: 'invalid_patch' }
  }
  const fields = parsePassengerFields(patchRaw as Record<string, unknown>, false)
  if (!fields.ok) return fields
  if (Object.keys(fields.value).length === 0) return { ok: false, error: 'invalid_patch' }
  return { ok: true, value: { expectedUpdatedAt: expected.value, patch: fields.value } }
}

const SNAKE: Record<FieldKey, string> = {
  passportName: 'passport_name',
  gender: 'gender',
  roomLabel: 'room_label',
  bedPref: 'bed_pref',
  dietary: 'dietary',
  passportStatus: 'passport_status',
  passportExpiry: 'passport_expiry',
  note: 'note',
  sourceNote: 'source_note',
}

/** The JSON object the SQL write functions take (snake_case keys, only the keys given). */
export function toPassengerSqlFields(fields: PassengerFields): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of FIELD_KEYS) {
    if (key in fields) out[SNAKE[key]] = fields[key] ?? null
  }
  return out
}
