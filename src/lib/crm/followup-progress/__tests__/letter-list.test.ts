import { describe, expect, it, vi } from 'vitest'
import { activityFacts, checkLetterRelease, DEFAULT_LETTER_RULES, latestStaffMailAt, letterRequestId, letterStatus, loadLetterList, staffMailWaiting, RELEASE_REFUSAL, type GuestRows, type LetterFacts, type LetterListDeps } from '../letter-list'
import { emptyCounts, type GroupVerdict } from '../groups'
import type { FollowupProgressDetail } from '../load'
import type { ContactRowLike, TouchpointRowLike } from '@/lib/crm/contact-model'
import { buildTouchpointLike } from '@/lib/crm/contact-model'
import type { ComposePreview } from '@/lib/microsoft/mail-send-new'
import { bookedIdentity, bookedStageKeys, looseName, normPhone, sameAsBookedGuest, type PersonRow } from '../booked-identity'

const NOW = new Date('2026-11-28T02:00:00Z') // 15:00 on 28 Nov in Auckland
const TZ = 'Pacific/Auckland'
const R = DEFAULT_LETTER_RULES
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()
const ahead = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString()

describe('letterStatus — who the AI may draft for', () => {
  const base: LetterFacts = { segment: 'stale_conversation', lastActivityAt: ago(40), callbackAt: null, declined: false, sendTimes: [], lastGuestSignalAt: ago(60), bulkLast7Days: 0 }
  const st = (over: Partial<LetterFacts>) => letterStatus({ ...base, ...over }, NOW)

  it('a quiet guest the staff list would hand to a letter: due', () => {
    expect(st({})).toBe('due')
    expect(st({ segment: 'handoff_sop' })).toBe('due')
  })

  it('anyone the staff list gives to staff today is staff\'s, whatever else is true', () => {
    for (const segment of ['replied', 'callback_due', 'new_untouched', 'reading_site', 'clicked_link', 'retry_channel'] as const) expect(st({ segment }), segment).toBe('staff_today')
  })

  it('anyone that list has parked or excluded is nobody\'s to write to', () => {
    for (const segment of ['nurture_future', 'excluded', 'not_enquiry_suspect'] as const) expect(st({ segment }), segment).toBe('parked')
  })

  it('said no or "not now" and has not come back: the AI does not write', () => {
    expect(st({ declined: true })).toBe('declined')
  })

  it('a callback set for later, or one from the last two weeks, keeps the AI out; an old one does not', () => {
    expect(st({ callbackAt: ahead(20) })).toBe('callback_set')
    expect(st({ callbackAt: ago(3) })).toBe('callback_set')
    expect(st({ callbackAt: ago(R.quietDays + 1) })).toBe('due')
  })

  it('anything human in the quiet days, on either side: the AI stays out', () => {
    expect(st({ lastActivityAt: ago(R.quietDays - 1) })).toBe('recent_activity')
    expect(st({ lastActivityAt: ago(R.quietDays) })).toBe('due')
  })

  it('one letter per guest per 30 days from the sales mailbox, whoever sent it', () => {
    expect(st({ sendTimes: [ago(29)] })).toBe('already_written')
    expect(st({ sendTimes: [ago(31)] })).toBe('due')
  })

  it('stops after two letters with no answer; an answer or a new form starts the count again', () => {
    expect(st({ sendTimes: [ago(80), ago(40)], lastGuestSignalAt: ago(100) })).toBe('no_reply_stop')
    expect(st({ sendTimes: [ago(80), ago(40)], lastGuestSignalAt: ago(60) })).toBe('due')
    expect(st({ sendTimes: [ago(80), ago(40)], lastGuestSignalAt: null })).toBe('no_reply_stop')
  })

  it('bulk mails count toward the weekly limit', () => {
    expect(st({ bulkLast7Days: 1 })).toBe('due')
    expect(st({ bulkLast7Days: 2 })).toBe('weekly_limit')
  })

  it('a date that cannot be read keeps the AI away rather than letting it in', () => {
    expect(st({ lastActivityAt: 'not a date' })).toBe('recent_activity')
    expect(st({ callbackAt: 'not a date' })).toBe('callback_set')
    expect(st({ sendTimes: ['not a date'] })).toBe('already_written')
  })
})

const touch = (over: Partial<TouchpointRowLike>): TouchpointRowLike => ({ contact_id: 'g', channel: 'email', direction: 'outbound', occurred_at: ago(40), source: 'microsoft_mail', raw: null, metadata: null, ...over })
const facts = (rows: TouchpointRowLike[]) => activityFacts(rows.map(buildTouchpointLike))

describe('activityFacts — what counts as "something human happened"', () => {
  it('a call nobody answered, a Messenger message either way, a staff note and a guest reply all count', () => {
    expect(facts([touch({ channel: 'phone', source: 'twilio', occurred_at: ago(2), metadata: { answered: false, outcome: 'no_answer' } })]).lastActivityAt).toBe(ago(2))
    expect(facts([touch({ channel: 'messenger', source: 'messenger', occurred_at: ago(3) })]).lastActivityAt).toBe(ago(3))
    expect(facts([touch({ channel: 'messenger', source: 'messenger', direction: 'inbound', occurred_at: ago(1) })]).lastActivityAt).toBe(ago(1))
    expect(facts([touch({ channel: 'phone', source: 'me_manual', occurred_at: ago(4) })]).lastActivityAt).toBe(ago(4))
    expect(facts([touch({ direction: 'inbound', occurred_at: ago(5) })]).lastActivityAt).toBe(ago(5))
  })

  it('a bulk mail, a machine mail and the guest opening a mail are not activity', () => {
    expect(facts([
      touch({ source: 'mailchimp', occurred_at: ago(1) }),
      touch({ metadata: { automated: true }, occurred_at: ago(1) }),
      touch({ source: 'mailchimp', direction: 'inbound', occurred_at: ago(1), metadata: { email_opened: true } }),
      touch({ occurred_at: ago(50) }),
    ]).lastActivityAt).toBe(ago(50))
  })

  it('the callback is the one on the latest record that set one (a re-booked callback wins)', () => {
    expect(facts([
      touch({ channel: 'phone', source: 'me_manual', occurred_at: ago(30), metadata: { callback_at: ago(20) } }),
      touch({ channel: 'phone', source: 'me_manual', occurred_at: ago(10), metadata: { callback_at: ahead(5) } }),
    ]).callbackAt).toBe(ahead(5))
  })

  it('"not interested" stands until the guest comes back', () => {
    const no = touch({ channel: 'phone', source: 'me_manual', occurred_at: ago(30), metadata: { outcome: 'not_interested' } })
    expect(facts([no]).declined).toBe(true)
    expect(facts([no, touch({ direction: 'inbound', occurred_at: ago(5) })]).declined).toBe(false)
    expect(facts([touch({ direction: 'inbound', occurred_at: ago(50) }), no]).declined).toBe(true)
  })
})

describe('letterRequestId', () => {
  it('is the same while nothing human happens, and new the moment something does', () => {
    expect(letterRequestId('g1', ago(40))).toBe(letterRequestId('g1', ago(40)))
    expect(letterRequestId('g1', ago(40))).not.toBe(letterRequestId('g1', ago(0)))
    expect(letterRequestId('g1', ago(40))).not.toBe(letterRequestId('g2', ago(40)))
    expect(letterRequestId('g1', null)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

// ── the loader, with a small world ─────────────────────────────────────────────────────────────────────────────────

type G = { id: string; staffAt?: string; verdict?: GroupVerdict; engaged?: string; bulk?: number; touches?: TouchpointRowLike[]; sends?: string[]; snooze?: string }
const warm: GroupVerdict = { inScope: true, group: 'warm' }
/** A guest we spoke with 40 days ago and nothing since: the staff list calls this a conversation that went quiet. */
const quiet = (id: string): TouchpointRowLike[] => [
  touch({ contact_id: id, channel: 'meta_lead_form', source: 'meta_lead_form', direction: 'inbound', occurred_at: ago(60) }),
  touch({ contact_id: id, channel: 'phone', source: 'me_manual', occurred_at: ago(40), metadata: { outcome: 'spoke' } }),
]
const ok = (recent = 0): ComposePreview => ({ canCompose: true, recipient: 'x@example.com', mailbox: 'sales@example.com', sentToContactLast7Days: recent })

function world(guests: G[], over: Partial<LetterListDeps> = {}): LetterListDeps {
  const detail = (only: string | null): FollowupProgressDetail => {
    const verdicts = new Map<string, GroupVerdict>()
    const dates: FollowupProgressDetail['dates'] = new Map()
    for (const g of guests) {
      if (only !== null && g.id !== only) continue
      verdicts.set(g.id, g.verdict ?? warm)
      dates.set(g.id, { lastEnquiryAt: ago(60), lastGuestMessageAt: null, lastStaffAt: g.staffAt ?? ago(40), lastEngagedAt: g.engaged ?? ago(3), bulkLast7Days: g.bulk ?? 0 })
    }
    return { clientId: 'c', at: NOW.toISOString(), counts: emptyCounts(), week: { guestsContactedByStaff: 0, guestsWhoReplied: 0, newEnquiries: 0, movedToQualified: 0, newBookings: 0, takenByAi: 0 }, verdicts, dates }
  }
  const rows = (ids: readonly string[]): GuestRows => ({
    contacts: guests.filter((g) => ids.includes(g.id)).map((g): ContactRowLike => ({ id: g.id, display_name: `Guest ${g.id}`, primary_phone: '+64210000000', primary_email: `${g.id}@example.com`, do_not_contact: false, snooze_until: g.snooze ?? null, stage: 'contacted' })),
    touches: guests.filter((g) => ids.includes(g.id)).flatMap((g) => g.touches ?? quiet(g.id)),
    stageMeta: new Map([['contacted', { label: '已联系', suppressed: false }]]),
    siteReading: new Map(),
  })
  return {
    timeZone: TZ,
    weeklyMax: null,
    loadProgress: async (only) => detail(only),
    loadGuestRows: async (ids) => rows(ids),
    loadSendTimes: async (ids) => new Map(guests.filter((g) => ids.includes(g.id) && g.sends).map((g) => [g.id, g.sends ?? []])),
    loadBookedIdentity: async () => bookedIdentity([]),
    countSentSince: async () => 0,
    loadNames: async (ids) => new Map(ids.map((id) => [id, `Guest ${id}`])),
    compose: vi.fn(async () => ok()),
    ...over,
  }
}

describe('loadLetterList', () => {
  it('only the "still opening our emails" group is ever listed', async () => {
    const list = await loadLetterList(world([{ id: 'w' }, { id: 'a', verdict: { inScope: true, group: 'awaiting_reply' } }, { id: 'q', verdict: { inScope: true, group: 'qualified' } }, { id: 'n', verdict: { inScope: true, group: 'new_lead' } }, { id: 'b', verdict: { inScope: false, why: 'booked' } }]), NOW)
    expect(list.rows.map((r) => r.contactId)).toEqual(['w'])
  })

  it('the guest who opened a mail most recently comes first', async () => {
    const list = await loadLetterList(world([{ id: 'old', engaged: ago(20) }, { id: 'new', engaged: ago(1) }, { id: 'mid', engaged: ago(5) }]), NOW)
    expect(list.rows.map((r) => r.contactId)).toEqual(['new', 'mid', 'old'])
  })

  it('the collisions the review found: each of these guests is left to staff and never mail-checked or drafted', async () => {
    const compose = vi.fn(async () => ok())
    const list = await loadLetterList(world([
      { id: 'due' },
      // a staff member tried to ring yesterday, nobody answered
      { id: 'tried', touches: [...quiet('tried'), touch({ contact_id: 'tried', channel: 'phone', source: 'twilio', occurred_at: ago(1), metadata: { answered: false, outcome: 'no_answer' } })] },
      // staff and the guest are talking on Messenger
      { id: 'chat', touches: [...quiet('chat'), touch({ contact_id: 'chat', channel: 'messenger', source: 'messenger', occurred_at: ago(2) })] },
      // a callback booked for next week, on a note older than the quiet days
      { id: 'cb', touches: [touch({ contact_id: 'cb', channel: 'meta_lead_form', source: 'meta_lead_form', direction: 'inbound', occurred_at: ago(60) }), touch({ contact_id: 'cb', channel: 'phone', source: 'me_manual', occurred_at: ago(20), metadata: { outcome: 'callback_set', callback_at: ahead(7) } })] },
      // the note says the guest is not interested; the stage was never changed
      { id: 'no', touches: [...quiet('no'), touch({ contact_id: 'no', channel: 'phone', source: 'me_manual', occurred_at: ago(30), metadata: { outcome: 'not_interested' } })] },
      // the guest wrote back yesterday
      { id: 'back', touches: [...quiet('back'), touch({ contact_id: 'back', direction: 'inbound', occurred_at: ago(1) })] },
      // snoozed by staff until next month
      { id: 'zz', snooze: ahead(20) },
      { id: 'written', sends: [ago(10)] },
      { id: 'bulk', bulk: 3 },
    ], { compose }), NOW)
    expect(list.rows.map((r) => r.contactId)).toEqual(['due'])
    expect(compose).toHaveBeenCalledTimes(1)
    const left = list.counts.staff_today + list.counts.parked + list.counts.callback_set + list.counts.declined + list.counts.recent_activity + list.counts.already_written + list.counts.weekly_limit
    expect(left).toBe(8)
    expect(list.counts).toMatchObject({ due: 1, already_written: 1, weekly_limit: 1 })
  })

  it('at most the daily number of letters; letters already sent today use up the room', async () => {
    const many: G[] = []
    for (let i = 0; i < 25; i++) many.push({ id: `g${String(i).padStart(2, '0')}`, engaged: ago(i + 1) })
    const none = await loadLetterList(world(many), NOW)
    expect(none.rows).toHaveLength(R.dailyMax)
    expect(none.counts).toMatchObject({ due: 25, sentToday: 0, room: R.dailyMax })
    const some = await loadLetterList(world(many, { countSentSince: async () => 4 }), NOW)
    expect(some.counts).toMatchObject({ sentToday: 4, room: R.dailyMax - 4 })
    expect(some.rows).toHaveLength(R.dailyMax - 4)
    const full = await loadLetterList(world(many, { countSentSince: async () => 50 }), NOW)
    expect(full.counts.room).toBe(0)
    expect(full.rows).toEqual([])
  })

  it('"today" for the daily room starts at the client\'s own midnight', async () => {
    const countSentSince = vi.fn(async () => 0)
    await loadLetterList(world([{ id: 'a' }], { countSentSince }), NOW)
    // 28 Nov 00:00 in Auckland (UTC+13) is 27 Nov 11:00 UTC.
    expect(countSentSince).toHaveBeenCalledWith('2026-11-27T11:00:00.000Z')
  })

  it('the weekly limit is the client\'s own number when it has one, and adds bulk mails the mailbox cannot see', async () => {
    const compose = vi.fn(async (id: string) => ok(id === 'a' ? 1 : 0))
    const list = await loadLetterList(world([{ id: 'a', bulk: 1 }, { id: 'b', bulk: 1 }], { compose }), NOW)
    const byId = new Map(list.rows.map((r) => [r.contactId, r]))
    expect(byId.get('a')).toMatchObject({ status: 'cannot_send', sentLast7Days: 2 })
    expect(byId.get('a')?.message).toContain('含群发')
    expect(byId.get('b')).toMatchObject({ status: 'ready', sentLast7Days: 1, recipient: 'x@example.com' })
    const loose = await loadLetterList(world([{ id: 'a', bulk: 1 }], { compose, weeklyMax: 3 }), NOW)
    expect(loose.rules.weeklyMax).toBe(3)
    expect(loose.rows[0].status).toBe('ready')
  })

  it('a guest the mailbox cannot write to is shown with the reason, not dropped', async () => {
    const list = await loadLetterList(world([{ id: 'a' }], { compose: async () => ({ canCompose: false, message: '这位客人没有邮箱' }) as ComposePreview }), NOW)
    expect(list.rows[0]).toMatchObject({ status: 'cannot_send', message: '这位客人没有邮箱', recipient: null })
  })

  it('a read error is an error, never a short list', async () => {
    await expect(loadLetterList(world([{ id: 'a' }], { loadSendTimes: async () => { throw new Error('log unreadable') } }), NOW)).rejects.toThrow('log unreadable')
    await expect(loadLetterList(world([{ id: 'a' }], { loadGuestRows: async () => { throw new Error('rows unreadable') } }), NOW)).rejects.toThrow('rows unreadable')
    await expect(loadLetterList(world([{ id: 'a' }], { countSentSince: async () => { throw new Error('receipts unreadable') } }), NOW)).rejects.toThrow('receipts unreadable')
    await expect(loadLetterList(world([{ id: 'a' }], { compose: async () => { throw new Error('mailbox down') } }), NOW)).rejects.toThrow('mailbox down')
  })
})

describe('checkLetterRelease — the judgement again, at the moment of release', () => {
  const idOf = async (deps: LetterListDeps) => (await loadLetterList(deps, NOW)).rows[0].requestId

  it('nothing changed since the list: the letter may go', async () => {
    const deps = world([{ id: 'a' }])
    expect(await checkLetterRelease(deps, { contactId: 'a', requestId: await idOf(deps) }, NOW)).toEqual({ ok: true })
  })

  it('reads one guest, not the whole book', async () => {
    const deps = world([{ id: 'a' }, { id: 'b' }])
    const loadProgress = vi.fn(deps.loadProgress)
    const id = await idOf(deps)
    await checkLetterRelease({ ...deps, loadProgress }, { contactId: 'a', requestId: id }, NOW)
    expect(loadProgress).toHaveBeenCalledWith('a')
  })

  it('a staff member rang an hour after the list was opened (nobody answered): the letter is stopped', async () => {
    const before = world([{ id: 'a' }])
    const id = await idOf(before)
    const after = world([{ id: 'a', touches: [...quiet('a'), touch({ contact_id: 'a', channel: 'phone', source: 'twilio', occurred_at: new Date(NOW.getTime() - 60_000).toISOString(), metadata: { answered: false, outcome: 'no_answer' } })] }])
    expect(await checkLetterRelease(after, { contactId: 'a', requestId: id }, NOW)).toMatchObject({ ok: false, reason: 'recent_activity', message: RELEASE_REFUSAL.recent_activity })
  })

  it('the guest replied since: stopped, and it says the guest is no longer in the group', async () => {
    const before = world([{ id: 'a' }])
    const id = await idOf(before)
    const after = world([{ id: 'a', verdict: { inScope: true, group: 'awaiting_reply' } }])
    expect(await checkLetterRelease(after, { contactId: 'a', requestId: id }, NOW)).toMatchObject({ ok: false, reason: 'not_in_group' })
  })

  it('a request id from another round is refused even when the guest is due again', async () => {
    const deps = world([{ id: 'a' }])
    expect(await checkLetterRelease(deps, { contactId: 'a', requestId: letterRequestId('a', ago(90)) }, NOW)).toMatchObject({ ok: false, reason: 'changed' })
  })

  it('a colleague released the same letter a moment ago: refused as already written', async () => {
    const before = world([{ id: 'a' }])
    const id = await idOf(before)
    const after = world([{ id: 'a', sends: [new Date(NOW.getTime() - 30_000).toISOString()] }])
    expect(await checkLetterRelease(after, { contactId: 'a', requestId: id }, NOW)).toMatchObject({ ok: false, reason: 'already_written' })
  })

  it('the day\'s cap was reached while the page was open: refused', async () => {
    const deps = world([{ id: 'a' }])
    const id = await idOf(deps)
    expect(await checkLetterRelease({ ...deps, countSentSince: async () => R.dailyMax }, { contactId: 'a', requestId: id }, NOW)).toMatchObject({ ok: false, reason: 'daily_cap' })
  })

  it('the mailbox or the weekly count now says no: refused with that reason', async () => {
    const deps = world([{ id: 'a', bulk: 1 }])
    const id = await idOf(deps)
    const r = await checkLetterRelease({ ...deps, compose: async () => ok(1) }, { contactId: 'a', requestId: id }, NOW)
    expect(r).toMatchObject({ ok: false, reason: 'mail_check' })
  })

  it('a read error stops the release', async () => {
    const deps = world([{ id: 'a' }])
    await expect(checkLetterRelease({ ...deps, loadGuestRows: async () => { throw new Error('rows unreadable') } }, { contactId: 'a', requestId: 'x' }, NOW)).rejects.toThrow('rows unreadable')
  })
})

// ── the same person as a guest who already booked ──────────────────────────────────────────────────────────────────

describe('sameAsBookedGuest', () => {
  const person = (id: string, over: Partial<PersonRow> = {}): PersonRow => ({ id, display_name: null, primary_email: null, primary_phone: null, ...over })
  const booked = bookedIdentity([person('b1', { display_name: 'Margaret Thompson', primary_email: 'Marg@Example.com', primary_phone: '+64 21 555 1234' })])

  it('matches by email (case and spaces ignored), by the last digits of the phone, by full name and by loose name', () => {
    expect(sameAsBookedGuest(person('g', { primary_email: ' marg@example.com ' }), booked)).toBe(true)
    expect(sameAsBookedGuest(person('g', { primary_phone: '021 555 1234' }), booked)).toBe(true)
    expect(sameAsBookedGuest(person('g', { display_name: 'margaret  THOMPSON' }), booked)).toBe(true)
    expect(sameAsBookedGuest(person('g', { display_name: 'Marg Thompson' }), booked)).toBe(true)
  })

  it('the booked record itself is not its own duplicate', () => {
    expect(sameAsBookedGuest(person('b1', { primary_email: 'marg@example.com' }), booked)).toBe(false)
  })

  it('a different person, a short name or an empty field never matches', () => {
    expect(sameAsBookedGuest(person('g', { display_name: 'Peter Smith', primary_email: 'p@example.com', primary_phone: '+64 21 999 0000' }), booked)).toBe(false)
    expect(sameAsBookedGuest(person('g', { display_name: 'Ann' }), bookedIdentity([person('b2', { display_name: 'Ann' })]))).toBe(false)
    expect(sameAsBookedGuest(person('g'), bookedIdentity([person('b3')]))).toBe(false)
    expect(normPhone('123')).toBe('')
    expect(looseName('Madonna')).toBe('')
  })
})

describe('bookedStageKeys — which of the client\'s own stages mean "already booked"', () => {
  const st = (stage_key: string, sort_order: number | null, marketing_action: string, is_terminal = false) => ({ stage_key, sort_order, marketing_action, is_terminal })
  // A generic pipeline: the stage keys are made up, only the order and the actions matter.
  const pipeline = [
    st('s1', 10, 'nurture'), st('s2', 20, 'nurture'), st('commit', 40, 'suppress'), st('done', 50, 'won', true),
    st('later', 60, 'nurture'), st('lost', 80, 'suppress', true), st('after', 90, 'postsale'), st('junk', 100, 'suppress'),
  ]

  it('won, after-sale, and the stop-marketing step right before won (a deposit with no order yet)', () => {
    expect([...bookedStageKeys(pipeline)].sort()).toEqual(['after', 'commit', 'done'])
  })

  it('an end state before won ("not interested") is never booked; neither is a stage without an order', () => {
    expect(bookedStageKeys([st('lost', 40, 'suppress', true), st('done', 50, 'won', true)])).toEqual(new Set(['done']))
    expect(bookedStageKeys([st('x', null, 'suppress'), st('done', 50, 'won', true)])).toEqual(new Set(['done']))
    expect(bookedStageKeys([st('s', 40, 'nurture'), st('done', 50, 'won', true)])).toEqual(new Set(['done']))
  })
})

describe('the letter list leaves out the same person as a booked guest', () => {
  const bookedTwin = async () => bookedIdentity([{ id: 'paid', display_name: 'Someone Else', primary_email: 'dup@example.com', primary_phone: null }])

  it('a quiet guest whose email belongs to a booked guest is counted, never listed or mail-checked', async () => {
    const compose = vi.fn(async () => ok())
    const list = await loadLetterList(world([{ id: 'dup' }, { id: 'fine' }], { loadBookedIdentity: bookedTwin, compose }), NOW)
    expect(list.rows.map((r) => r.contactId)).toEqual(['fine'])
    expect(list.counts).toMatchObject({ due: 1, same_as_booked: 1 })
    expect(compose).toHaveBeenCalledTimes(1)
  })

  it('a booking entered after the page opened stops the release', async () => {
    const id = (await loadLetterList(world([{ id: 'dup' }]), NOW)).rows[0].requestId
    const r = await checkLetterRelease(world([{ id: 'dup' }], { loadBookedIdentity: bookedTwin }), { contactId: 'dup', requestId: id }, NOW)
    expect(r).toMatchObject({ ok: false, reason: 'same_as_booked', message: RELEASE_REFUSAL.same_as_booked })
  })

  it('no booked list, no letter list: a read error throws', async () => {
    await expect(loadLetterList(world([{ id: 'a' }], { loadBookedIdentity: async () => { throw new Error('bookings unreadable') } }), NOW)).rejects.toThrow('bookings unreadable')
  })
})

// ── our own letter got no answer (PM 2026-12-15) ────────────────────────────────────────────────────────────────────

/** Staff wrote a personal mail from the mailbox `days` ago (the sync stores the other party). */
const staffMail = (id: string, days: number, over: Partial<TouchpointRowLike> = {}): TouchpointRowLike =>
  touch({ contact_id: id, channel: 'email', source: 'microsoft_mail', direction: 'outbound', occurred_at: ago(days), metadata: { counterparty: `${id}@example.com` }, ...over })
const enquiry = (id: string, days = 20): TouchpointRowLike => touch({ contact_id: id, channel: 'meta_lead_form', source: 'meta_lead_form', direction: 'inbound', occurred_at: ago(days) })
const cold: GroupVerdict = { inScope: true, group: 'cold' }

describe('staffMailWaiting / letterStatus — our personal mail got no answer', () => {
  const base: LetterFacts = { segment: 'stale_conversation', lastActivityAt: ago(6), callbackAt: null, declined: false, sendTimes: [], lastGuestSignalAt: ago(20), bulkLast7Days: 0, staffMailAt: ago(6) }
  const st = (over: Partial<LetterFacts>) => letterStatus({ ...base, ...over }, NOW)

  it('due from day 5 to day 14 after the mail, without waiting the quiet days', () => {
    expect(st({})).toBe('due')
    expect(st({ staffMailAt: ago(R.staffMailDays), lastActivityAt: ago(R.staffMailDays) })).toBe('due')
    expect(st({ staffMailAt: ago(R.staffMailDays - 1), lastActivityAt: ago(R.staffMailDays - 1) })).toBe('recent_activity')
    expect(staffMailWaiting({ staffMailAt: ago(R.staffMailMaxDays), lastActivityAt: ago(R.staffMailMaxDays) }, NOW)).toBe(true)
    expect(staffMailWaiting({ staffMailAt: ago(R.staffMailMaxDays + 1), lastActivityAt: ago(R.staffMailMaxDays + 1) }, NOW)).toBe(false)
  })

  it('anything human after the mail, on either side, ends the wait: the ordinary quiet rule applies', () => {
    expect(st({ lastActivityAt: ago(2) })).toBe('recent_activity')
    expect(staffMailWaiting({ staffMailAt: ago(6), lastActivityAt: ago(2) }, NOW)).toBe(false)
  })

  it('no mail on record, or a date that cannot be read: not waiting', () => {
    expect(staffMailWaiting({ staffMailAt: null, lastActivityAt: ago(6) }, NOW)).toBe(false)
    expect(staffMailWaiting({ lastActivityAt: ago(6) }, NOW)).toBe(false)
    expect(staffMailWaiting({ staffMailAt: 'not a date', lastActivityAt: ago(6) }, NOW)).toBe(false)
    expect(staffMailWaiting({ staffMailAt: ago(6), lastActivityAt: null }, NOW)).toBe(false)
  })

  it('a "staff mail" the send log knows is the CRM\'s own letter: not waiting, and one per 30 days stops a second one', () => {
    for (const offsetMin of [0, 10, -10, 29, -300]) {
      const sendTimes = [new Date(Date.parse(ago(6)) + offsetMin * 60_000).toISOString()]
      expect(staffMailWaiting({ staffMailAt: ago(6), lastActivityAt: ago(6), sendTimes }, NOW), String(offsetMin)).toBe(false)
      expect(st({ sendTimes }), String(offsetMin)).toBe('recent_activity')
    }
    expect(staffMailWaiting({ staffMailAt: ago(6), lastActivityAt: ago(6), sendTimes: ['not a date'] }, NOW)).toBe(false)
  })

  it('a letter from before the staff mail does not hold the follow-up back; one sent after it does', () => {
    expect(st({ sendTimes: [ago(8)] })).toBe('due')
    expect(st({ sendTimes: [new Date(Date.parse(ago(6)) - 7 * 3_600_000).toISOString()] })).toBe('due')
    expect(st({ sendTimes: [new Date(Date.parse(ago(6)) + 31 * 60_000).toISOString()] })).toBe('already_written')
    expect(st({ sendTimes: [ago(3)] })).toBe('already_written')
  })

  it('while the staff mail is under a week old it counts toward the weekly limit itself', () => {
    expect(st({ bulkLast7Days: R.weeklyMax - 1 })).toBe('weekly_limit')
    expect(st({ staffMailAt: ago(8), lastActivityAt: ago(8), bulkLast7Days: R.weeklyMax - 1 })).toBe('due')
    // two mails in a row from staff, or any other mail on record that week: the send check would refuse
    expect(st({ mailsLast7Days: R.weeklyMax })).toBe('weekly_limit')
    expect(st({ mailsLast7Days: R.weeklyMax - 1 })).toBe('due')
  })

  it('every other reason to stay out still wins', () => {
    expect(st({ segment: 'replied' })).toBe('staff_today')
    expect(st({ segment: 'excluded' })).toBe('parked')
    expect(st({ declined: true })).toBe('declined')
    expect(st({ callbackAt: ahead(3) })).toBe('callback_set')
    expect(st({ sendTimes: [ago(80), ago(40)], lastGuestSignalAt: ago(100) })).toBe('no_reply_stop')
    expect(st({ bulkLast7Days: R.weeklyMax })).toBe('weekly_limit')
  })
})

describe('latestStaffMailAt', () => {
  it('reads only a personal outbound mail written in the mailbox', () => {
    expect(latestStaffMailAt([staffMail('g', 9), staffMail('g', 6)])).toBe(ago(6))
    expect(latestStaffMailAt([
      staffMail('g', 6, { metadata: { counterparty: 'g@example.com', automated: true } }), // an automatic reply
      staffMail('g', 6, { metadata: {} }), // sent from a CRM template or an AI draft: a follow-up itself
      staffMail('g', 6, { source: 'mailchimp' }), // a bulk mail
      staffMail('g', 6, { direction: 'inbound' }),
      staffMail('g', 6, { channel: 'whatsapp' }),
      staffMail('g', 6, { metadata: { counterparty: 'g@example.com', subject: 'FW: rooming list' } }), // forwarded to a supplier in the guest's thread
      staffMail('g', 6, { metadata: { counterparty: 'g@example.com', subject: ' fwd : your enquiry' } }),
      staffMail('g', 6, { metadata: { counterparty: 'g@example.com', subject: '轉寄：行程' } }),
    ])).toBeNull()
    expect(latestStaffMailAt([staffMail('g', 6, { metadata: { counterparty: 'g@example.com', subject: 'RE: Fwd your quote' } })])).toBe(ago(6))
  })
})

describe('loadLetterList — guests waiting on our own mail', () => {
  const waiting = (id: string, days: number, verdict: GroupVerdict = cold): G => ({ id, verdict, staffAt: ago(days), touches: [enquiry(id), staffMail(id, days)] })

  it('listed from the "cold" and "qualified" groups too, first and longest wait first, with the reason', async () => {
    const list = await loadLetterList(world([{ id: 'quiet' }, waiting('six', 6), waiting('ten', 10, { inScope: true, group: 'qualified' }), waiting('warm7', 7, warm)]), NOW)
    expect(list.rows.map((r) => [r.contactId, r.reason])).toEqual([['ten', 'staff_mail'], ['warm7', 'staff_mail'], ['six', 'staff_mail'], ['quiet', 'quiet']])
    expect(list.rows[0].staffMailAt).toBe(ago(10))
    expect(list.rows[3].staffMailAt).toBeNull()
    expect(list.counts).toMatchObject({ due: 4, dueStaffMail: 3 })
  })

  it('not listed: too early, too late (the backlog), answered, rung since, a machine or template mail, other groups', async () => {
    const compose = vi.fn(async () => ok())
    const list = await loadLetterList(world([
      waiting('early', 4),
      waiting('late', 15),
      waiting('backlog', 60),
      { id: 'answered', verdict: cold, staffAt: ago(6), touches: [enquiry('answered'), staffMail('answered', 6), touch({ contact_id: 'answered', channel: 'email', direction: 'inbound', occurred_at: ago(2) })] },
      { id: 'rung', verdict: cold, staffAt: ago(1), touches: [enquiry('rung'), staffMail('rung', 6), touch({ contact_id: 'rung', channel: 'phone', source: 'twilio', occurred_at: ago(1), metadata: { answered: false, outcome: 'no_answer' } })] },
      { id: 'template', verdict: cold, staffAt: ago(6), touches: [enquiry('template'), staffMail('template', 6, { metadata: {} })] },
      { id: 'auto', verdict: cold, staffAt: ago(6), touches: [enquiry('auto'), staffMail('auto', 6, { metadata: { counterparty: 'a@example.com', automated: true } })] },
      waiting('ai', 6, { inScope: true, group: 'ai' }),
      waiting('later', 6, { inScope: true, group: 'later' }),
      waiting('waiting-reply', 6, { inScope: true, group: 'awaiting_reply' }),
      waiting('booked', 6, { inScope: false, why: 'booked' }),
      waiting('dnc', 6, { inScope: false, why: 'do_not_contact' }),
    ], { compose }), NOW)
    expect(list.rows).toEqual([])
    expect(compose).not.toHaveBeenCalled()
    expect(list.counts.due).toBe(0)
  })

  it('a guest outside the long-quiet group whom nobody contacted lately is not even read', async () => {
    const loadGuestRows = vi.fn(async () => ({ contacts: [], touches: [], stageMeta: new Map(), siteReading: new Map() }))
    await loadLetterList(world([{ id: 'c1', verdict: cold }, { id: 'c2', verdict: cold, staffAt: ago(R.staffMailMaxDays + 2) }], { loadGuestRows }), NOW)
    expect(loadGuestRows).not.toHaveBeenCalled()
  })

  it('a CRM letter the sync stored like a mailbox mail is not a staff mail: no second letter', async () => {
    const list = await loadLetterList(world([{ ...waiting('crm', 6), sends: [ago(6)] }, { ...waiting('crmWarm', 6, warm), sends: [ago(6)] }]), NOW)
    expect(list.rows).toEqual([])
    expect(list.counts).toMatchObject({ due: 0, recent_activity: 1 })
  })

  it('guests waiting on our mail never push the list past the daily number', async () => {
    const many: G[] = []
    for (let i = 0; i < 15; i++) many.push(waiting(`m${String(i).padStart(2, '0')}`, 8))
    const list = await loadLetterList(world([{ id: 'quiet' }, ...many]), NOW)
    expect(list.rows).toHaveLength(R.dailyMax)
    expect(list.rows.every((r) => r.reason === 'staff_mail')).toBe(true)
    expect(list.counts).toMatchObject({ due: 16, dueStaffMail: 15, room: R.dailyMax })
  })

  it('staff wrote twice in a row this week: not listed, the weekly limit would refuse the letter', async () => {
    const twice: G = { id: 'twice', verdict: cold, staffAt: ago(5), touches: [enquiry('twice'), staffMail('twice', 5), touch({ contact_id: 'twice', channel: 'email', source: 'microsoft_mail', direction: 'outbound', occurred_at: new Date(Date.parse(ago(5)) - 5 * 60_000).toISOString(), metadata: { counterparty: 'twice@example.com' } })] }
    const list = await loadLetterList(world([twice]), NOW)
    expect(list.rows).toEqual([])
    expect(list.counts.weekly_limit).toBe(1)
  })

  it('the same person as a booked guest is never listed', async () => {
    const booked = bookedIdentity([{ id: 'other', display_name: 'Someone', primary_email: 'six@example.com', primary_phone: null }])
    const list = await loadLetterList(world([waiting('six', 6)], { loadBookedIdentity: async () => booked }), NOW)
    expect(list.rows).toEqual([])
    expect(list.counts.same_as_booked).toBe(1)
  })

  it('release judges again: a reply or a call after the page was opened stops the letter; nothing since lets it go', async () => {
    const g = waiting('six', 6)
    const list = await loadLetterList(world([g]), NOW)
    const requestId = list.rows[0].requestId
    expect(await checkLetterRelease(world([g]), { contactId: 'six', requestId }, NOW)).toEqual({ ok: true })
    const replied: G = { ...g, touches: [...(g.touches ?? []), touch({ contact_id: 'six', channel: 'email', direction: 'inbound', occurred_at: ago(0) })] }
    expect(await checkLetterRelease(world([replied]), { contactId: 'six', requestId }, NOW)).toMatchObject({ ok: false, reason: 'not_in_group' })
    const sentMeanwhile: G = { ...g, sends: [ago(1)] }
    expect(await checkLetterRelease(world([sentMeanwhile]), { contactId: 'six', requestId }, NOW)).toMatchObject({ ok: false, reason: 'already_written' })
    const tooLate = waiting('six', 15)
    expect(await checkLetterRelease(world([tooLate]), { contactId: 'six', requestId }, NOW)).toMatchObject({ ok: false, reason: 'not_in_group' })
  })
})
