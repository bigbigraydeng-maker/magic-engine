/**
 * Pause bulk mail for guests who are writing back and forth with staff, and let them back in after N quiet days.
 *
 * PM 2026-12-25: a guest in a normal conversation with us must not get newsletters; with no contact for 30 days they
 * go back to the pool. Pause = one Mailchimp tag that the client's campaigns already exclude. The subscription itself
 * is never touched, and nobody is ever added to the audience.
 *
 * Whose tag is it? Other systems and people put the same tag on by hand. So every tag from here goes on together with
 * a marker tag (`me_auto_<tag>`), in one request, and only a tag with the marker is ever taken off again. The marker
 * lives in Mailchimp, next to the tag: a run that dies half way cannot lose track of it.
 * Marker without the tag = a person took the pause off by hand: left alone until the pause would have ended anyway.
 *
 * Switch, per client: leads_config.newsletter_pause = { "mode": "dry_run" | "live", "tag": "<their tag>", "quiet_days": 30 }.
 * Optional "release_old": [contact ids] = tags somebody else put on that the client has asked us to take off. Only while
 * the guest is quiet. Empty it after the run: left in, it would also undo a tag put back by hand.
 * No entry, or anything unreadable in it = this client is not touched.
 */

import { isDoNotContact } from '@/lib/crm/dnc'
import { buildTouchpointLike } from '@/lib/crm/contact-model'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { isStaffPersonalMail } from '@/lib/crm/staff-personal-mail'
import { callReach, isSystemCall } from '@/lib/crm/ai-takeover/call-reach'
import { isColleagueMail, isMachineMail } from '@/lib/crm/ai-takeover/handback'
import { applyMemberTags, type MailchimpTagsConfig } from './tags'
import type { AudienceMember } from './audience-members'

const DAY_MS = 86_400_000
/** Clocks differ a little; anything further ahead than this is a wrong date, not a contact. */
const FUTURE_SLACK_MS = 5 * 60_000
/** A "contact me later" date further away than this is a slip, not a plan. */
const LATER_MAX_DAYS = 550
const CHAT_CHANNELS: ReadonlySet<string> = new Set(['whatsapp', 'messenger'])

export interface PauseSettings { mode: 'dry_run' | 'live'; tag: string; quietDays: number; releaseOld: readonly string[] }

export function readPauseSettings(leadsConfig: unknown): PauseSettings | null {
  const raw = (leadsConfig as { newsletter_pause?: unknown } | null)?.newsletter_pause as Record<string, unknown> | null | undefined
  if (typeof raw !== 'object' || raw === null || (raw.mode !== 'dry_run' && raw.mode !== 'live')) return null
  const tag = typeof raw.tag === 'string' ? raw.tag.trim() : ''
  const days = raw.quiet_days
  if (tag === '' || typeof days !== 'number' || !Number.isInteger(days) || days < 7 || days > 180) return null
  const old = raw.release_old ?? []
  if (!Array.isArray(old) || !old.every((id): id is string => typeof id === 'string')) return null
  return { mode: raw.mode, tag, quietDays: days, releaseOld: old }
}

export const markerTag = (tag: string): string => `me_auto_${tag}`

export interface PauseTouch {
  channel: string
  direction: 'inbound' | 'outbound'
  occurred_at: string
  source: string | null
  raw: string | null
  metadata: Record<string, unknown> | null
}

export interface PauseContact {
  contactId: string
  /** Every address we know for this guest: they may write from another one than the one on the list. */
  emails: readonly string[]
  /** The client's own people never count as guests. */
  staff: boolean
  doNotContact: boolean
  /** Has an active booking: never put back in the pool from here. */
  booked: boolean
  snoozeUntil: string | null
  touches: readonly PauseTouch[]
}

/** `until` = when the pause ends if nothing else happens; null = no conversation to pause for. */
export function pauseUntil(c: PauseContact, now: Date, quietDays: number): Date | null {
  if (c.staff) return null
  const limit = now.getTime() + FUTURE_SLACK_MS
  let guestWrote = false
  /** The guest's own last word: something they wrote, or a call they answered. */
  let guestLast = -Infinity
  const ours: number[] = []
  let later = c.snoozeUntil === null ? -Infinity : Date.parse(c.snoozeUntil)
  for (const t of c.touches) {
    const at = Date.parse(t.occurred_at)
    if (Number.isNaN(at) || at > limit) continue
    const like = buildTouchpointLike({ contact_id: c.contactId, ...t })
    if (like.callbackAt) later = Math.max(later, Date.parse(like.callbackAt) || -Infinity)
    // Opens, clicks, buttons in the CRM, auto-replies and bounces: nobody wrote anything. The sync files some bounces
    // and out-of-office answers as the guest's own mail, so the subject is judged whichever side it is filed on.
    if (like.engagement || like.action || isMachineMail({ ...t, direction: 'outbound' })) continue
    const colleague = isColleagueMail(t)
    if (isAutomatedTouch(t.source, t.metadata) && !colleague) continue
    const chat = CHAT_CHANNELS.has(t.channel)
    const talked = t.channel === 'phone' && isSystemCall(t.source) && callReach(t.metadata) === 'reached'
    const wrote = t.direction === 'inbound' && (t.channel === 'email' || chat)
    if (wrote) guestWrote = true
    if (wrote || talked) guestLast = Math.max(guestLast, at)
    else if (t.direction === 'outbound' && (colleague || chat || isStaffPersonalMail(t))) ours.push(at)
  }
  // A phone call or a mail from our side alone is not a conversation in writing.
  if (!guestWrote) return null
  // Our answer starts the days again only while the guest is still in it: chasing somebody silent is no conversation.
  const last = Math.max(guestLast, ...ours.filter((at) => at <= guestLast + quietDays * DAY_MS))
  const quietEnd = last + quietDays * DAY_MS
  const asked = later <= now.getTime() + LATER_MAX_DAYS * DAY_MS ? later : -Infinity
  return new Date(Math.max(quietEnd, asked))
}

export type PauseAction = 'add' | 'release' | 'keep' | 'foreign' | 'none'

/** What to do with one list member, from the guest's state and the tags on them now. Pure. */
export function decideMember(
  m: Pick<AudienceMember, 'status' | 'tags'>,
  g: { paused: boolean; booked: boolean; blocked: boolean; releaseOld?: boolean },
  tag: string,
): PauseAction {
  const has = m.tags.includes(tag)
  const mine = m.tags.includes(markerTag(tag))
  if (mine) return g.paused || g.booked || g.blocked ? 'keep' : 'release'
  if (has) return g.releaseOld === true && !g.paused && !g.booked && !g.blocked ? 'release' : 'foreign'
  // Not subscribed = gets nothing anyway. Do-not-contact has its own permanent tag.
  return g.paused && !g.blocked && m.status === 'subscribed' ? 'add' : 'none'
}

export interface PauseChange { contact_id: string; until: string | null; write: 'would' | 'written' | 'already' | 'failed'; reason?: string }

export interface PauseReceipt {
  dry_run: boolean
  tag: string
  quiet_days: number
  members: number
  /** Guest ids only, never an address. */
  added: PauseChange[]
  released: PauseChange[]
  kept: number
  /** Tagged by somebody else and quiet for longer than the limit (or never wrote): for a person to look at. */
  foreign_quiet: string[]
  foreign_active: number
  /** Tagged by somebody else, and no guest record has this address. */
  foreign_unknown: number
}

/** Members are matched by address; when two guest records share one, either of them is enough to keep the pause. */
export async function runPause(
  contacts: readonly PauseContact[],
  members: readonly AudienceMember[],
  settings: PauseSettings,
  mc: MailchimpTagsConfig,
  opts: { now: Date; dryRun: boolean },
): Promise<PauseReceipt> {
  const byEmail = new Map<string, PauseContact[]>()
  for (const c of contacts) {
    for (const e of new Set(c.emails.map((x) => x.trim().toLowerCase()).filter(Boolean))) byEmail.set(e, [...(byEmail.get(e) ?? []), c])
  }
  const out: PauseReceipt = {
    dry_run: opts.dryRun, tag: settings.tag, quiet_days: settings.quietDays, members: members.length,
    added: [], released: [], kept: 0, foreign_quiet: [], foreign_active: 0, foreign_unknown: 0,
  }
  const tags = [settings.tag, markerTag(settings.tag)]

  for (const m of members) {
    const guests = byEmail.get(m.email.trim().toLowerCase()) ?? []
    if (guests.length === 0) {
      // No record to judge by: a mark of ours stays where it is, somebody else's is only counted.
      if (m.tags.includes(settings.tag) && !m.tags.includes(tags[1])) out.foreign_unknown++
      continue
    }
    const ends = guests.map((g) => pauseUntil(g, opts.now, settings.quietDays)?.getTime() ?? -Infinity)
    const end = Math.max(...ends)
    const paused = end > opts.now.getTime()
    const action = decideMember(m, { paused, booked: guests.some((g) => g.booked), blocked: guests.some((g) => g.doNotContact), releaseOld: guests.some((g) => settings.releaseOld.includes(g.contactId)) }, settings.tag)
    const id = guests[Math.max(0, ends.indexOf(end))].contactId
    if (action === 'keep') out.kept++
    else if (action === 'foreign') { if (paused) out.foreign_active++; else out.foreign_quiet.push(id) }
    else if (action === 'add' || action === 'release') {
      const change: PauseChange = { contact_id: id, until: paused ? new Date(end).toISOString() : null, write: 'would' }
      if (!opts.dryRun) {
        const r = await applyMemberTags(mc, m.email, action === 'add' ? { add: tags } : { remove: tags })
        if (r.status === 'applied') change.write = 'written'
        else if (r.status === 'noop') change.write = 'already'
        else { change.write = 'failed'; change.reason = r.reason }
      }
      out[action === 'add' ? 'added' : 'released'].push(change)
    }
  }
  return out
}

/** The one reading of "do not contact" (crm/dnc.ts), from stored rows. */
export function blockedByRecord(flag: boolean, touches: readonly PauseTouch[]): boolean {
  return isDoNotContact(flag, touches.map((t) => ({
    outcome: typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null,
    flagged: t.metadata?.do_not_contact === true,
    occurredAt: t.occurred_at,
  }))) || touches.some((t) => t.metadata?.outcome === 'not_interested')
}
