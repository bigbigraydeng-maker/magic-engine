/**
 * Reads one client's whole guest book and sorts every guest into a follow-up group (`groups.ts`), plus what happened
 * in the last 7 days. Read-only: not one write. Every read throws on error — a half-read book would show small
 * numbers that look like progress.
 *
 * Used by the page "跟进进度" (live) and by the daily snapshot (`inngest/functions/crm-followup-progress-daily`).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll, fetchAllParallel } from '@/lib/supabase-paginate'
import { isDoNotContact, type DncTouch } from '@/lib/crm/dnc'
import { isHumanFollowup } from '@/lib/crm/lead-followup-due'
import { isMarketingAction, type MarketingAction } from '@/lib/crm/pipeline'
import { engagementFromMetadata } from '@/lib/crm/segments'
import { ENQUIRY_FORM_CHANNELS, isMeTestContact } from '@/lib/crm/enquiry-daily-digest'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { contactKindOf, isSystemAccountName, readDomainRules, type DomainRules } from '@/lib/crm/contact-kind'
import { isAutoReply } from '@/lib/microsoft/auto-reply'
import { hasHumanProgressed } from '@/lib/crm/contact-list-view'
import { senderShapeOf } from '@/lib/crm/enquiry-screen/sender-shape'
import { countGroups, groupOf, type GroupConfig, type GroupCounts, type GroupVerdict, type GuestFacts, DEFAULT_GROUP_CONFIG } from './groups'
import { SYSTEM_CALL_SOURCES } from '@/lib/crm/email-templates/call-evidence'
import { threeStateOf, type StateTouch, type StateVerdict, type Trip } from './three-states'
import { loadTrips } from './three-states-load'

const DAY_MS = 86_400_000
export const WEEK_DAYS = 7

/** Channels where an inbound row is the guest's own words. Messenger is one row per whole thread, so it cannot say who spoke last. */
const GUEST_MESSAGE_CHANNELS: ReadonlySet<string> = new Set(['email', 'whatsapp', 'phone', 'sms'])

interface ContactRow {
  id: string
  display_name: string | null
  do_not_contact: boolean | null
  stage: string | null
  ai_takeover_since: string | null
  snooze_until: string | null
  primary_email: string | null
  primary_phone: string | null
}

interface IdentityRow { contact_id: string; kind: string; value: string }

export interface TouchRow {
  contact_id: string | null
  channel: string
  direction: string | null
  source: string | null
  occurred_at: string
  summary: string | null
  metadata: Record<string, unknown> | null
}

interface StageRow { stage_key: string; marketing_action: string | null; is_terminal: boolean | null }

/** What happened in the last 7 days, counted in guests (not in messages). */
export interface WeekActivity {
  /** Guests a person on our side contacted. */
  guestsContactedByStaff: number
  /** Guests who wrote or rang in their own words. */
  guestsWhoReplied: number
  /** Guests who filled an enquiry form. */
  newEnquiries: number
  /** Guests moved into one of the client's qualified stages. */
  movedToQualified: number
  /** New active bookings. */
  newBookings: number
  /** Guests the AI follow-up took on. */
  takenByAi: number
}

export interface FollowupProgress {
  clientId: string
  at: string
  counts: GroupCounts
  week: WeekActivity
}

/** Contact id → the verdict, for callers that need names per group later. */
export interface FollowupProgressDetail extends FollowupProgress {
  verdicts: Map<string, GroupVerdict>
  /**
   * Contact id → when the guest last filled a form / last spoke / was last called or written to / last opened or
   * clicked a mail of ours, and how many bulk mails without a send row of ours they got in the last 7 days. For callers that
   * list a group.
   */
  dates: Map<string, { lastEnquiryAt: string | null; lastGuestMessageAt: string | null; lastStaffAt: string | null; lastEngagedAt: string | null; bulkLast7Days: number }>
  /** Contact id → the guest's three-state verdict (`three-states.ts`). Whole-book reads only; absent for a one-guest read. */
  states?: Map<string, StateVerdict>
}

function later(a: string | null, b: string): string {
  return a === null || Date.parse(b) > Date.parse(a) ? b : a
}

/** The mail's subject: the sync keeps it in metadata, older rows only in the summary. */
function subjectOf(t: TouchRow): string | null {
  const s = t.metadata?.subject
  return typeof s === 'string' ? s : t.summary
}

/** The guest's own words. Not a machine: an out-of-office or a bounce after a bulk send is nobody speaking. */
function isGuestMessage(t: TouchRow): boolean {
  if (t.direction !== 'inbound' || !GUEST_MESSAGE_CHANNELS.has(t.channel)) return false
  if (isAutomatedTouch(t.source, t.metadata)) return false
  // A call the guest made and nobody answered still counts: the guest reached out and is waiting for us.
  return !(t.channel === 'email' && isAutoReply(subjectOf(t)))
}

/**
 * One touch, put into the facts the three states read. A Messenger message in counts as the guest reacting (PM 12-04:
 * a DM is a reaction), even though it cannot say who spoke last in a thread. A personal reply is the shared
 * "a person on our side" judgement, minus calls and typed notes.
 */
export function stateTouchOf(t: TouchRow): StateTouch {
  const dial = t.channel === 'phone' && t.direction === 'outbound' && t.source !== null && SYSTEM_CALL_SOURCES.includes(t.source)
  const talk = t.metadata?.talk_seconds
  const human = isHumanFollowup({ channel: t.channel, direction: t.direction, occurredAt: t.occurred_at, source: t.source, metadata: t.metadata })
  return {
    at: t.occurred_at,
    guestMessage: isGuestMessage(t) || (t.channel === 'messenger' && t.direction === 'inbound' && !isAutomatedTouch(t.source, t.metadata)),
    form: isEnquiry(t),
    click: engagementFromMetadata(t.metadata) === 'click',
    systemDial: dial ? { talkSeconds: typeof talk === 'number' ? talk : null } : null,
    personalReply: human && t.direction === 'outbound' && t.channel !== 'phone' && t.source !== 'me_manual' && t.source !== 'sheet_followup',
  }
}

function isEnquiry(t: TouchRow): boolean {
  return t.direction === 'inbound' && (ENQUIRY_FORM_CHANNELS as readonly string[]).includes(t.channel)
}

function isEngagement(t: TouchRow): boolean {
  return t.direction === 'inbound' && (engagementFromMetadata(t.metadata) !== null || t.source === 'mailchimp')
}

export interface Acc { staff: string | null; guest: string | null; guestChannel: string | null; enquiry: string | null; engaged: string | null; dnc: DncTouch[] }

/** One pass over a guest's touchpoints → the dated facts the groups read. Exported for tests. */
export function touchFacts(touches: readonly TouchRow[]): Acc {
  const a: Acc = { staff: null, guest: null, guestChannel: null, enquiry: null, engaged: null, dnc: [] }
  for (const t of touches) {
    const outcome = typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null
    a.dnc.push({ outcome, flagged: t.metadata?.do_not_contact === true, occurredAt: t.occurred_at })
    if (isEnquiry(t)) a.enquiry = later(a.enquiry, t.occurred_at)
    else if (isEngagement(t)) a.engaged = later(a.engaged, t.occurred_at)
    else if (isGuestMessage(t) && later(a.guest, t.occurred_at) === t.occurred_at) {
      a.guest = t.occurred_at
      a.guestChannel = t.channel
    }
    // A call the guest made and we answered is both: the guest spoke and a person on our side took it.
    if (isHumanFollowup({ channel: t.channel, direction: t.direction, occurredAt: t.occurred_at, source: t.source, metadata: t.metadata })) {
      a.staff = later(a.staff, t.occurred_at)
    }
  }
  return a
}

/** `only` = read one guest's rows instead of the whole book (the release re-check: same judgement, small read). */
async function readBook(sb: SupabaseClient, clientId: string, only: string | null = null) {
  const [contacts, touches, stages, bookings, identities, cfg, client] = await Promise.all([
    fetchAll<ContactRow>((from, to) => {
      const q = sb.from('contacts').select('id, display_name, do_not_contact, stage, ai_takeover_since, snooze_until, primary_email, primary_phone').eq('client_id', clientId)
      return (only === null ? q : q.eq('id', only)).order('id', { ascending: true }).range(from, to)
    }),
    // Many pages for a busy client: read them at once. `id` is the tie-break that keeps page edges stable and
    // proves the read is complete (same pattern as the "今天先联系" list).
    fetchAllParallel<TouchRow & { id: string }>(
      (from, to, withCount) => {
        const q = sb.from('contact_touchpoints').select('id, contact_id, channel, direction, source, occurred_at, summary, metadata', withCount ? { count: 'exact' } : undefined).eq('client_id', clientId)
        return (only === null ? q : q.eq('contact_id', only)).order('occurred_at', { ascending: false }).order('id', { ascending: false }).range(from, to)
      },
      (row) => row.id,
    ),
    fetchAll<StageRow>((from, to) =>
      sb.from('client_pipeline_stages').select('stage_key, marketing_action, is_terminal')
        .eq('client_id', clientId).order('stage_key', { ascending: true }).range(from, to)),
    fetchAll<{ contact_id: string; created_at: string }>((from, to) => {
      const q = sb.from('crm_bookings').select('contact_id, created_at').eq('client_id', clientId).eq('status', 'active')
      return (only === null ? q : q.eq('contact_id', only)).order('id', { ascending: true }).range(from, to)
    }),
    // Every address and number a guest has, not just the first one kept on the contact row.
    fetchAll<IdentityRow>((from, to) => {
      const q = sb.from('contact_identities').select('contact_id, kind, value').eq('client_id', clientId).in('kind', ['email', 'phone'])
      return (only === null ? q : q.eq('contact_id', only)).order('id', { ascending: true }).range(from, to)
    }),
    sb.from('ad_strategy_configs').select('qualified_stage_keys').eq('client_id', clientId).maybeSingle(),
    sb.from('clients').select('leads_config').eq('id', clientId).maybeSingle(),
  ])
  if (cfg.error) throw new Error(cfg.error.message)
  if (client.error) throw new Error(client.error.message)
  const rules = readDomainRules((client.data as { leads_config?: unknown } | null)?.leads_config)
  const keys = (cfg.data as { qualified_stage_keys?: unknown } | null)?.qualified_stage_keys
  const qualified = new Set(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [])
  return { contacts, touches, stages, bookings, identities, qualified, rules }
}

async function readWeekEvents(sb: SupabaseClient, clientId: string, sinceIso: string) {
  const [stageEvents, takeovers] = await Promise.all([
    fetchAll<{ contact_id: string; from_stage: string | null; to_stage: string | null }>((from, to) =>
      sb.from('contact_stage_events').select('contact_id, from_stage, to_stage')
        .eq('client_id', clientId).gte('created_at', sinceIso).order('id', { ascending: true }).range(from, to)),
    fetchAll<{ contact_id: string }>((from, to) =>
      sb.from('contact_automation_events').select('contact_id')
        .eq('client_id', clientId).eq('kind', 'ai_takeover_on').gte('created_at', sinceIso).order('id', { ascending: true }).range(from, to)),
  ])
  return { stageEvents, takeovers }
}

function nonEmpty(v: string | null): boolean {
  return v !== null && v.trim() !== ''
}

/**
 * Bulk mails this guest got from us since a moment that have NO send row of ours: the ones the mailbox's own weekly
 * count (every outbound email row, bulk rows included) cannot see, and the per-guest weekly limit must still count.
 *
 * A bulk send is recorded per recipient only for some campaigns. For the rest, what is recorded is the guest opening
 * or clicking it, stamped with the campaign id and (in practice) the campaign's send time; when the mail service
 * gives a later "last action" time, an older campaign opened this week is counted as this week's — the safe side.
 * A guest who never opened a campaign is undercounted here; the send gate's own count is the backstop.
 */
export function unrecordedBulkSince(touches: readonly TouchRow[], sinceMs: number): number {
  const sent = new Set<string>()
  const traced = new Set<string>()
  for (const t of touches) {
    if (t.channel !== 'email' || !(Date.parse(t.occurred_at) >= sinceMs)) continue
    const campaign = typeof t.metadata?.email_campaign_id === 'string' && t.metadata.email_campaign_id !== '' ? t.metadata.email_campaign_id : null
    if (campaign === null) continue
    if (t.direction === 'outbound') sent.add(campaign)
    else traced.add(campaign)
  }
  let n = 0
  for (const c of traced) if (!sent.has(c)) n += 1
  return n
}

interface BookIndex {
  stageOf: Map<string, { action: MarketingAction | null; terminal: boolean }>
  booked: Set<string>
  touchesOf: Map<string, TouchRow[]>
  emailsOf: Map<string, string[]>
  hasPhone: Set<string>
  rules: DomainRules
}

function bookIndex(book: { stages: StageRow[]; bookings: Array<{ contact_id: string }>; touches: TouchRow[]; identities: IdentityRow[]; rules: DomainRules }): BookIndex {
  const stageOf: BookIndex['stageOf'] = new Map()
  for (const s of book.stages) stageOf.set(s.stage_key, { action: isMarketingAction(s.marketing_action) ? s.marketing_action : null, terminal: s.is_terminal === true })
  const touchesOf = new Map<string, TouchRow[]>()
  for (const t of book.touches) {
    if (t.contact_id === null) continue
    const list = touchesOf.get(t.contact_id)
    if (list) list.push(t)
    else touchesOf.set(t.contact_id, [t])
  }
  const emailsOf = new Map<string, string[]>()
  const hasPhone = new Set<string>()
  for (const i of book.identities) {
    if (i.kind === 'phone') hasPhone.add(i.contact_id)
    else emailsOf.set(i.contact_id, [...(emailsOf.get(i.contact_id) ?? []), i.value])
  }
  return { stageOf, booked: new Set(book.bookings.map((b) => b.contact_id)), touchesOf, emailsOf, hasPhone, rules: book.rules }
}

/**
 * A sender that does not look like a guest enquiring (bulk mail, supplier notice, sales pitch, platform account).
 * Only for a contact nobody has touched in any way: no person moved the stage on, the contact never filled a form,
 * and we never called or wrote. That is the same narrow range as the "今天先联系" list's own rule
 * (`demoteNonEnquirySender`, new-and-untouched only): a guest who enquired is never dropped for an odd address.
 */
export function looksLikeNonEnquiry(c: { stage: string | null; primary_email: string | null; display_name: string | null }, a: Pick<Acc, 'enquiry' | 'staff'>): boolean {
  if (a.enquiry !== null || a.staff !== null || hasHumanProgressed(c.stage)) return false
  return senderShapeOf({ email: c.primary_email, displayName: c.display_name }) !== null
}

function emailsFor(c: ContactRow, index: BookIndex): string[] {
  const emails = [...(index.emailsOf.get(c.id) ?? [])]
  if (nonEmpty(c.primary_email) && !emails.includes(c.primary_email as string)) emails.push(c.primary_email as string)
  return emails
}

/** The three-state verdict for one guest, from the same facts the groups read. */
function stateFor(c: ContactRow, g: GuestFacts, index: BookIndex, touches: readonly TouchRow[], trips: readonly Trip[], now: Date): StateVerdict {
  const trade = contactKindOf(emailsFor(c, index), index.rules) === 'trade'
  return threeStateOf({
    doNotContact: g.doNotContact,
    notGuest: g.notGuest && !trade,
    trade,
    hasEmail: g.hasEmail,
    hasPhone: g.hasPhone,
    hasActiveBooking: g.hasActiveBooking,
    stageAction: g.stageAction,
    stageTerminal: g.stageTerminal,
    stageProgressed: hasHumanProgressed(c.stage),
    trips: [...trips],
    touches: touches.map(stateTouchOf),
  }, now)
}

function guestFacts(c: ContactRow, a: Acc, index: BookIndex, qualified: ReadonlySet<string>, now: Date): GuestFacts {
  const st = c.stage === null ? undefined : index.stageOf.get(c.stage)
  const emails = emailsFor(c, index)
  const snooze = c.snooze_until === null ? NaN : Date.parse(c.snooze_until)
  return {
    doNotContact: isDoNotContact(c.do_not_contact === true, a.dnc),
    // Same judgement as the "今天先联系" list: by email domain, by system-account name, by the test-lead name.
    notGuest: contactKindOf(emails, index.rules) !== 'retail' || isSystemAccountName(c.display_name) || isMeTestContact(c.display_name) || looksLikeNonEnquiry(c, a),
    hasActiveBooking: index.booked.has(c.id),
    stage: c.stage,
    stageAction: st?.action ?? null,
    stageTerminal: st?.terminal ?? false,
    qualified: c.stage !== null && qualified.has(c.stage),
    aiTakeoverSince: c.ai_takeover_since,
    snoozed: Number.isFinite(snooze) && snooze > now.getTime(),
    hasEmail: emails.length > 0,
    hasPhone: nonEmpty(c.primary_phone) || index.hasPhone.has(c.id),
    lastStaffAt: a.staff,
    lastGuestMessageAt: a.guest,
    lastGuestMessageChannel: a.guestChannel,
    lastEnquiryAt: a.enquiry,
    lastEngagedAt: a.engaged,
  }
}

/** The book, the week's events and the booked trips; a one-guest read skips the last two. */
function readAll(sb: SupabaseClient, clientId: string, sinceIso: string, only: string | null) {
  return Promise.all([
    readBook(sb, clientId, only),
    only === null ? readWeekEvents(sb, clientId, sinceIso) : Promise.resolve({ stageEvents: [], takeovers: [] }),
    only === null ? loadTrips(sb, clientId) : Promise.resolve(null),
  ])
}

/** Everything the page and the snapshot need for one client. */
export async function loadFollowupProgress(
  sb: SupabaseClient,
  clientId: string,
  now: Date = new Date(),
  cfg: GroupConfig = DEFAULT_GROUP_CONFIG,
  /** Read one guest only: the verdict and dates are the same as in the whole book; the counts and the week are that guest's alone. */
  onlyContactId: string | null = null,
): Promise<FollowupProgressDetail> {
  const sinceMs = now.getTime() - WEEK_DAYS * DAY_MS
  const sinceIso = new Date(sinceMs).toISOString()
  const [book, weekEvents, trips] = await readAll(sb, clientId, sinceIso, onlyContactId)

  const index = bookIndex(book)
  const verdicts = new Map<string, GroupVerdict>()
  const dates: FollowupProgressDetail['dates'] = new Map()
  const staffWeek = new Set<string>()
  const repliedWeek = new Set<string>()
  const enquiryWeek = new Set<string>()
  const states = trips === null ? undefined : new Map<string, StateVerdict>()
  for (const c of book.contacts) {
    const touches = index.touchesOf.get(c.id) ?? []
    const a = touchFacts(touches)
    const facts = guestFacts(c, a, index, book.qualified, now)
    const verdict = groupOf(facts, now, cfg)
    verdicts.set(c.id, verdict)
    if (states !== undefined && trips !== null) states.set(c.id, stateFor(c, facts, index, touches, trips.get(c.id) ?? [], now))
    dates.set(c.id, { lastEnquiryAt: a.enquiry, lastGuestMessageAt: a.guest, lastStaffAt: a.staff, lastEngagedAt: a.engaged, bulkLast7Days: unrecordedBulkSince(touches, sinceMs) })
    // The week's numbers count guests: people in the follow-up work or already booked. Staff, trade partners,
    // sales pitches and closed contacts are not "guests who wrote".
    if (!verdict.inScope && verdict.why !== 'booked') continue
    if (a.staff !== null && Date.parse(a.staff) >= sinceMs) staffWeek.add(c.id)
    if (a.guest !== null && Date.parse(a.guest) >= sinceMs) repliedWeek.add(c.id)
    if (a.enquiry !== null && Date.parse(a.enquiry) >= sinceMs) enquiryWeek.add(c.id)
  }

  // Into a qualified stage from outside them: a move between two qualified stages is not a new qualified guest.
  const movedToQualified = new Set(weekEvents.stageEvents.filter((e) => e.to_stage !== null && book.qualified.has(e.to_stage) && !(e.from_stage !== null && book.qualified.has(e.from_stage))).map((e) => e.contact_id))
  return {
    clientId,
    at: now.toISOString(),
    counts: countGroups(verdicts.values()),
    week: {
      guestsContactedByStaff: staffWeek.size,
      guestsWhoReplied: repliedWeek.size,
      newEnquiries: enquiryWeek.size,
      movedToQualified: movedToQualified.size,
      newBookings: book.bookings.filter((b) => Date.parse(b.created_at) >= sinceMs).length,
      takenByAi: new Set(weekEvents.takeovers.map((t) => t.contact_id)).size,
    },
    verdicts,
    dates,
    ...(states !== undefined ? { states } : {}),
  }
}
