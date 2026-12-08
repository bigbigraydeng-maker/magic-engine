/**
 * Story weekly pack — automatic authorisation rules. Pure functions: no I/O, no `process.env`, no clock.
 *
 * Why: the week waited on a person to press "authorise" and Story stopped when nobody did. A client may now let
 * the system authorise its Story week when every machine check passes; a separate checker looks at results
 * afterwards. Only Story packs: reels, image posts and the week card keep their human approval.
 *
 * Switches: per client `publishing_calendar_config.story_auto_authorize = { enabled: true, basis: "<who said so>" }`
 * (default off; no basis = off), plus one global kill switch that sends every client back to manual authorisation.
 * Nothing here names a client or an industry.
 */
import type { LitePreview, LitePreviewItem } from './service'

/** Global kill switch. Unset, empty or 'false' = automatic authorisation allowed; ANY other value = off. */
export const STORY_AUTO_AUTHORIZE_KILL_ENV = 'STORY_AUTO_AUTHORIZE_OFF'
/** Who the pack row says authorised it: never a person's address. */
export const SYSTEM_AUTHORIZER_EMAIL = 'system:story-auto-authorize'
/** Fixed id for the system authoriser (the column must be filled; it is not a login). */
export const SYSTEM_AUTHORIZER_USER_ID = '00000000-0000-4000-8000-00000000a0a0'
/** Written on a pack's first item when a hold was reported, so the same hold is reported once. */
export const HOLD_MARKER_PREFIX = 'AUTO_AUTHORIZE_HELD:'

const MAX_BASIS_LENGTH = 300
const MAX_LIFETIME_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_LISTED_ITEMS = 5

export interface StoryAutoAuthorizeSettings {
  enabled: boolean
  /** The instruction the authorisation rests on (recorded with it). Null when off. */
  basis: string | null
}

const OFF: StoryAutoAuthorizeSettings = { enabled: false, basis: null }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** On only when `enabled === true` AND a non-empty basis (≤ 300 characters) says why. Anything else is off. */
export function readStoryAutoAuthorize(calendarConfig: unknown): StoryAutoAuthorizeSettings {
  if (!isRecord(calendarConfig)) return OFF
  const section = calendarConfig.story_auto_authorize
  if (!isRecord(section) || section.enabled !== true) return OFF
  const basis = typeof section.basis === 'string' ? section.basis.trim() : ''
  if (basis.length === 0 || basis.length > MAX_BASIS_LENGTH) return OFF
  return { enabled: true, basis }
}

/** Fail-closed: only an unset, empty or 'false' value leaves automatic authorisation allowed. */
export function isAutoAuthorizeKilled(raw: string | undefined): boolean {
  if (raw === undefined) return false
  const value = raw.trim().toLowerCase()
  return value.length > 0 && value !== 'false'
}

export type AutoAuthorizeSkip = 'NOT_DRAFT' | 'NO_FUTURE_SLOT' | 'TOO_FAR_AHEAD'

export type AutoAuthorizePlan =
  | { kind: 'skip'; reason: AutoAuthorizeSkip }
  | { kind: 'check'; lifetimeDays: number }

/**
 * Which drafts to look at, and for how long to authorise them.
 * A draft with no slot left in the future is stale: skipped quietly. The lifetime is the fewest whole days that
 * still cover the last slot; a last slot more than 14 days away waits for a later sweep.
 */
export function planAutoAuthorize(input: { packState: string; slots: string[]; now: Date }): AutoAuthorizePlan {
  if (input.packState !== 'DRAFT') return { kind: 'skip', reason: 'NOT_DRAFT' }
  const nowMs = input.now.getTime()
  const future = input.slots.map((slot) => Date.parse(slot)).filter((ms) => !Number.isNaN(ms) && ms > nowMs)
  if (future.length === 0) return { kind: 'skip', reason: 'NO_FUTURE_SLOT' }
  const days = Math.max(1, Math.ceil((Math.max(...future) - nowMs) / DAY_MS))
  if (days > MAX_LIFETIME_DAYS) return { kind: 'skip', reason: 'TOO_FAR_AHEAD' }
  return { kind: 'check', lifetimeDays: days }
}

/** The machine checks are the preview's: authorise only a draft with nothing blocking. */
export function previewPasses(preview: Pick<LitePreview, 'state' | 'can_authorize' | 'blocking'>): boolean {
  return preview.state === 'DRAFT' && preview.can_authorize && preview.blocking.length === 0
}

/** Same blocking codes = same hold: report it once. Codes, not items, so a hold does not re-fire as slots pass. */
export function holdMarker(blocking: string[]): string {
  return `${HOLD_MARKER_PREFIX}${[...new Set(blocking)].sort().join(',')}`
}

export function shouldReportHold(previousCheck: string | null, marker: string): boolean {
  return previousCheck !== marker
}

export interface MessageWords {
  clientName: string
  packTitle: string
  href: string
  describeProblem: (code: string) => string
  formatSlot: (iso: string) => string
}

function itemLine(item: LitePreviewItem, words: MessageWords): string {
  const why = item.problems.map(words.describeProblem).join('；')
  return `· ${words.formatSlot(item.slot_at)}：${why}`
}

/** One Telegram message for a hold: what is stuck, which items, what happens next, where to look. */
export function holdText(preview: Pick<LitePreview, 'items' | 'blocking'>, words: MessageWords): string {
  const stuck = preview.items.filter((item) => item.problems.length > 0)
  const listed = stuck.slice(0, MAX_LISTED_ITEMS).map((item) => itemLine(item, words))
  const more = stuck.length > MAX_LISTED_ITEMS ? [`· 另外还有 ${stuck.length - MAX_LISTED_ITEMS} 条`] : []
  const packWide = preview.blocking
    .filter((code) => code === 'CLIENT_NOT_ACTIVE' || code === 'PACK_NOT_DRAFT')
    .map((code) => `· 整包：${words.describeProblem(code)}`)
  return [
    `${words.clientName} 的 Story 周包没有自动授权，一条都不会发：${words.packTitle}`,
    `机器检查有 ${stuck.length} 条没过：`,
    ...listed,
    ...more,
    ...packWide,
    '修好后 20 分钟内会自动再查一次，过了就自动授权；也可以在后台手动授权。',
    `看这一周：${words.href}`,
  ].join('\n')
}

/** One Telegram message after an automatic authorisation (once per pack). */
export function authorizedText(
  input: { itemCount: number; firstSlot: string; lastSlot: string; expiresAt: string; basis: string },
  words: Omit<MessageWords, 'describeProblem'>,
): string {
  return [
    `${words.clientName} 的 Story 周包已自动授权（机器检查全过）：${words.packTitle}`,
    `${input.itemCount} 条，${words.formatSlot(input.firstSlot)} 到 ${words.formatSlot(input.lastSlot)}，授权到 ${words.formatSlot(input.expiresAt)}。`,
    `依据：${input.basis}`,
    `要停：在后台这一周点「停」，还没发的就都不发了。${words.href}`,
  ].join('\n')
}
