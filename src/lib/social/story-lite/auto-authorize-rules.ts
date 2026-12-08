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

/** Pack-wide codes of the preview that also stop the system. */
const PACK_WIDE_CODES = new Set(['CLIENT_NOT_ACTIVE', 'PACK_NOT_DRAFT'])
/** Raised by the system when no item is left to send (every remaining one already passed or was missed). */
export const NOTHING_TO_SEND = 'NOTHING_TO_SEND'
/** Reason recorded on an item the system leaves out because its time passed before the week was authorised. */
export const MISSED_BEFORE_AUTHORIZE_REASON = 'SLOT_PASSED_BEFORE_AUTHORIZE'

export interface SystemVerdict {
  /** Codes that stop the authorisation (empty = authorise). */
  blocking: string[]
  /** Pending items whose time already passed: recorded as missed, never sent late. */
  overdueItemIds: string[]
  /** Slots of the items that will be authorised to send, sorted. */
  sendableSlots: string[]
  /** The items a hold message lists: the overdue and already-missed ones are left out (they are not the problem). */
  listedItems: LitePreviewItem[]
}

/**
 * The system's reading of the same preview a person sees. One difference only: an item whose time already passed
 * does not hold the whole week back — it is left out (recorded as missed, never sent late) and the rest goes ahead.
 * Every other check is the person's, unchanged.
 */
export function systemVerdict(preview: Pick<LitePreview, 'items' | 'blocking'>): SystemVerdict {
  const overdueItemIds: string[] = []
  const sendableSlots: string[] = []
  const listedItems: LitePreviewItem[] = []
  const codes: string[] = []
  for (const item of preview.items) {
    if (item.status === 'MISSED') continue
    if (item.status === 'PENDING' && item.problems.includes('SLOT_IN_PAST')) {
      overdueItemIds.push(item.item_id)
      continue
    }
    listedItems.push(item)
    codes.push(...item.problems)
    if (item.status === 'PENDING') sendableSlots.push(item.slot_at)
  }
  codes.push(...preview.blocking.filter((code) => PACK_WIDE_CODES.has(code)))
  if (sendableSlots.length === 0) codes.push(NOTHING_TO_SEND)
  return { blocking: [...new Set(codes)], overdueItemIds, sendableSlots: sendableSlots.sort(), listedItems }
}

/** Same channel, same moment, same file = the same story, whichever pack it sits in. */
export function storyKey(item: { channel: string; slot_at: string; media_sha256: string }): string {
  const ms = Date.parse(item.slot_at)
  const slot = Number.isNaN(ms) ? `INVALID:${item.slot_at}` : new Date(ms).toISOString()
  return `${item.channel}|${slot}|${item.media_sha256}`
}

/**
 * True when a pending, still-future item of this draft is already in another pack that is live or newer.
 * Two packs holding the same story must never both be authorised: that would publish it twice.
 */
export function duplicatesTakenStory(
  items: Array<{ channel: string; slot_at: string; media_sha256: string; status: string }>,
  taken: ReadonlySet<string>,
  now: Date,
): boolean {
  return items.some((item) => {
    const ms = Date.parse(item.slot_at)
    return item.status === 'PENDING' && !Number.isNaN(ms) && ms > now.getTime() && taken.has(storyKey(item))
  })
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
    .filter((code) => PACK_WIDE_CODES.has(code) || code === NOTHING_TO_SEND)
    .map((code) => `· 整包：${code === NOTHING_TO_SEND ? '没有还能发的条目了' : words.describeProblem(code)}`)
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
  input: { itemCount: number; missedCount: number; firstSlot: string; lastSlot: string; expiresAt: string; basis: string },
  words: Omit<MessageWords, 'describeProblem'>,
): string {
  const missed = input.missedCount > 0 ? [`另有 ${input.missedCount} 条授权前已过点，记成「错过」，不补发。`] : []
  return [
    `${words.clientName} 的 Story 周包已自动授权（机器检查全过）：${words.packTitle}`,
    `${input.itemCount} 条，${words.formatSlot(input.firstSlot)} 到 ${words.formatSlot(input.lastSlot)}，授权到 ${words.formatSlot(input.expiresAt)}。`,
    ...missed,
    `依据：${input.basis}`,
    `要停：在后台这一周点「停」，还没发的就都不发了。${words.href}`,
  ].join('\n')
}
