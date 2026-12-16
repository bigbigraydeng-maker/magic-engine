/**
 * Per-client switch for "after a phone call, the AI drafts the letter that was promised".
 *
 * Lives in `clients.leads_config.post_call_draft` (the same client config bag as `follow_up_writer`), never in shared
 * code. Read leniently: missing, not an object, or a bad value = off. The letter itself is written with the client's
 * `follow_up_writer` config; a client without that config gets no draft.
 */

export interface PostCallDraftConfig {
  enabled: boolean
  /** A stored draft nobody handled is hidden (not deleted) after this many days. */
  maxAgeDays: number
}

export const DEFAULT_POST_CALL_MAX_AGE_DAYS = 7
const MIN_AGE_DAYS = 1
const MAX_AGE_DAYS = 30

export const POST_CALL_OFF: PostCallDraftConfig = { enabled: false, maxAgeDays: DEFAULT_POST_CALL_MAX_AGE_DAYS }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function readPostCallDraftConfig(leadsConfig: unknown): PostCallDraftConfig {
  if (!isRecord(leadsConfig)) return POST_CALL_OFF
  const raw = leadsConfig.post_call_draft
  if (!isRecord(raw) || raw.enabled !== true) return POST_CALL_OFF
  const age = raw.max_age_days
  const maxAgeDays =
    typeof age === 'number' && Number.isInteger(age) && age >= MIN_AGE_DAYS && age <= MAX_AGE_DAYS ? age : DEFAULT_POST_CALL_MAX_AGE_DAYS
  return { enabled: true, maxAgeDays }
}
