import { describe, expect, it } from 'vitest'
import { decideMember, markerTag, pauseUntil, readPauseSettings, runPause, type PauseContact, type PauseTouch } from '../conversation-pause'
import { listAudienceMembers } from '../audience-members'

const NOW = new Date('2026-12-25T00:00:00Z')
const TAG = 'in_talks'
const MARK = markerTag(TAG)
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()
const ahead = (days: number) => ago(-days)

const touch = (over: Partial<PauseTouch>): PauseTouch => ({ channel: 'email', direction: 'inbound', occurred_at: ago(1), source: 'microsoft_mail', raw: null, metadata: { automated: false, subject: 'Re: China in March', counterparty: 'guest' }, ...over })
const guest = (over: Partial<PauseContact>): PauseContact => ({ contactId: 'g1', emails: ['jane@example.com'], staff: false, doNotContact: false, booked: false, snoozeUntil: null, touches: [], ...over })
const paused = (c: PauseContact) => { const u = pauseUntil(c, NOW, 30); return u !== null && u > NOW }

describe('pauseUntil: is this guest in a written conversation', () => {
  it('pauses from the guest’s own mail or chat, and ends 30 days after the last contact', () => {
    expect(paused(guest({ touches: [touch({ occurred_at: ago(29) })] }))).toBe(true)
    expect(paused(guest({ touches: [touch({ occurred_at: ago(31) })] }))).toBe(false)
    expect(paused(guest({ touches: [touch({ channel: 'whatsapp', source: 'whatsapp', metadata: {} })] }))).toBe(true)
  })
  it('our own answer keeps the pause going, but only once the guest has written', () => {
    const ours = touch({ direction: 'outbound', occurred_at: ago(3) })
    expect(paused(guest({ touches: [touch({ occurred_at: ago(31) }), ours] }))).toBe(true)
    // Silent for 50 days, and only we keep writing: back to the pool.
    expect(paused(guest({ touches: [touch({ occurred_at: ago(50) }), ours] }))).toBe(false)
    expect(pauseUntil(guest({ touches: [ours] }), NOW, 30)).toBeNull()
  })
  it('a call the guest answered keeps it going; a call alone never starts it', () => {
    const call = touch({ channel: 'phone', direction: 'outbound', source: 'twilio', occurred_at: ago(2), metadata: { outcome: 'spoke' } })
    expect(pauseUntil(guest({ touches: [call] }), NOW, 30)).toBeNull()
    expect(paused(guest({ touches: [touch({ occurred_at: ago(40) }), call] }))).toBe(true)
    expect(paused(guest({ touches: [touch({ occurred_at: ago(40) }), { ...call, metadata: { outcome: 'no_answer' } }] }))).toBe(false)
  })
  it('newsletter opens and clicks, machine mail and out-of-office answers are not a conversation', () => {
    const machine = [
      touch({ source: 'mailchimp', metadata: { email_opened: true, email_clicked: true } }),
      touch({ direction: 'outbound', metadata: { automated: true, subject: 'Your brochure' } }),
      touch({ direction: 'outbound', metadata: { automated: false, counterparty: 'guest', subject: 'Automatic reply: China' } }),
      // Real rows: the mailbox sync filed these under the guest as if they had written.
      touch({ metadata: { automated: false, counterparty: 'guest', subject: 'Undeliverable: Your brochure' } }),
      touch({ metadata: { automated: false, counterparty: 'guest', subject: 'Automatic reply: Tour dates' } }),
    ]
    expect(pauseUntil(guest({ touches: machine }), NOW, 30)).toBeNull()
    expect(paused(guest({ touches: [touch({ occurred_at: ago(45) }), ...machine] }))).toBe(false)
  })
  it('“contact me later” holds until that date, and an absurd date is ignored', () => {
    const old = touch({ occurred_at: ago(60) })
    expect(pauseUntil(guest({ touches: [old], snoozeUntil: ahead(40) }), NOW, 30)?.toISOString()).toBe(ahead(40))
    const note = touch({ channel: 'phone', direction: 'outbound', source: 'me_manual', occurred_at: ago(60), metadata: { callback_at: ahead(20) } })
    expect(pauseUntil(guest({ touches: [old, note] }), NOW, 30)?.toISOString()).toBe(ahead(20))
    expect(paused(guest({ touches: [old], snoozeUntil: '9999-12-31T00:00:00Z' }))).toBe(false)
  })
  it('the client’s own people are never guests', () => {
    expect(pauseUntil(guest({ staff: true, touches: [touch({})] }), NOW, 30)).toBeNull()
  })
})

describe('decideMember: only our own mark is ever taken off', () => {
  const on = { paused: true, booked: false, blocked: false }
  const off = { paused: false, booked: false, blocked: false }
  const m = (tags: string[], status = 'subscribed') => ({ tags, status })
  it('covers the cases', () => {
    expect(decideMember(m([]), on, TAG)).toBe('add')
    expect(decideMember(m([]), off, TAG)).toBe('none')
    expect(decideMember(m([], 'unsubscribed'), on, TAG)).toBe('none')
    expect(decideMember(m([]), { ...on, blocked: true }, TAG)).toBe('none')
    expect(decideMember(m([TAG, MARK]), on, TAG)).toBe('keep')
    expect(decideMember(m([TAG, MARK]), off, TAG)).toBe('release')
    expect(decideMember(m([TAG]), off, TAG)).toBe('foreign')
    // Staff took the pause off by hand: not put back on.
    expect(decideMember(m([MARK]), on, TAG)).toBe('keep')
  })
  it('a guest who booked or refused is not let back in', () => {
    expect(decideMember(m([TAG, MARK]), { ...off, booked: true }, TAG)).toBe('keep')
    expect(decideMember(m([TAG, MARK]), { ...off, blocked: true }, TAG)).toBe('keep')
  })
})

describe('runPause', () => {
  function fake(members: Record<string, string[]>) {
    const posts: unknown[] = []
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body)).tags); return new Response(null, { status: 204 }) }
      const [email, tags] = Object.entries(members)[0]
      return new Response(JSON.stringify({ email_address: email, status: 'subscribed', tags: tags.map((name) => ({ name })) }), { status: 200 })
    }
    return { posts, mc: { apiKey: 'k-us19', audienceId: 'a', fetchImpl }, list: Object.entries(members).map(([email, tags]) => ({ email, status: 'subscribed', tags })) }
  }
  const settings = { mode: 'live' as const, tag: TAG, quietDays: 30, releaseOld: [] as string[] }

  it('dry run writes nothing and keeps addresses out of the receipt', async () => {
    const f = fake({ 'jane@example.com': [] })
    const r = await runPause([guest({ touches: [touch({})] })], f.list, settings, f.mc, { now: NOW, dryRun: true })
    expect(r.added).toMatchObject([{ contact_id: 'g1', write: 'would' }])
    expect(f.posts).toEqual([])
    expect(JSON.stringify(r)).not.toContain('@')
  })
  it('live: tag and marker go on together, and come off together', async () => {
    const a = fake({ 'jane@example.com': [] })
    await runPause([guest({ touches: [touch({})] })], a.list, settings, a.mc, { now: NOW, dryRun: false })
    expect(a.posts).toEqual([[{ name: TAG, status: 'active' }, { name: MARK, status: 'active' }]])
    const b = fake({ 'jane@example.com': [TAG, MARK] })
    const r = await runPause([guest({ touches: [touch({ occurred_at: ago(40) })] })], b.list, settings, b.mc, { now: NOW, dryRun: false })
    expect(r.released).toMatchObject([{ write: 'written' }])
    expect(b.posts).toEqual([[{ name: TAG, status: 'inactive' }, { name: MARK, status: 'inactive' }]])
  })
  it('finds the guest by a second address, and either of two records keeps the pause', async () => {
    const f = fake({ 'work@example.com': [] })
    const talking = guest({ contactId: 'g2', emails: ['jane@example.com', 'Work@Example.com'], touches: [touch({})] })
    const r = await runPause([guest({ emails: ['work@example.com'] }), talking], f.list, settings, f.mc, { now: NOW, dryRun: true })
    expect(r.added.map((x) => x.contact_id)).toEqual(['g2'])
  })
  it('lists quiet guests somebody else tagged, without touching them', async () => {
    const f = fake({ 'jane@example.com': [TAG] })
    const r = await runPause([guest({ touches: [touch({ occurred_at: ago(90) })] })], f.list, settings, f.mc, { now: NOW, dryRun: false })
    expect(r.foreign_quiet).toEqual(['g1'])
    expect(f.posts).toEqual([])
  })
  it('takes an old tag off only for the guests named, and not if they are talking, booked or refused', async () => {
    const named = { ...settings, releaseOld: ['g1'] }
    const quiet = touch({ occurred_at: ago(90) })
    const f = fake({ 'jane@example.com': [TAG] })
    const r = await runPause([guest({ touches: [quiet] })], f.list, named, f.mc, { now: NOW, dryRun: false })
    expect(r.released).toMatchObject([{ contact_id: 'g1', write: 'written' }])
    expect(f.posts).toHaveLength(1)
    for (const g of [guest({ contactId: 'g9', touches: [quiet] }), guest({ touches: [touch({})] }), guest({ touches: [quiet], booked: true }), guest({ touches: [quiet], doNotContact: true })]) {
      const k = fake({ 'jane@example.com': [TAG] })
      expect((await runPause([g], k.list, named, k.mc, { now: NOW, dryRun: false })).released).toEqual([])
      expect(k.posts).toEqual([])
    }
  })
})

describe('settings and the list read', () => {
  it('anything incomplete in the switch means untouched', () => {
    expect(readPauseSettings({ newsletter_pause: { mode: 'dry_run', tag: TAG, quiet_days: 30 } })).toEqual({ mode: 'dry_run', tag: TAG, quietDays: 30, releaseOld: [] })
    for (const bad of [null, {}, { newsletter_pause: { mode: 'on', tag: TAG, quiet_days: 30 } }, { newsletter_pause: { mode: 'live', tag: ' ', quiet_days: 30 } }, { newsletter_pause: { mode: 'live', tag: TAG } }, { newsletter_pause: { mode: 'live', tag: TAG, quiet_days: 30, release_old: 'g1' } }]) {
      expect(readPauseSettings(bad)).toBeNull()
    }
  })
  it('reads every page, and refuses a list that does not add up', async () => {
    const page = (n: number, total: number, from = 0) => new Response(JSON.stringify({ total_items: total, members: Array.from({ length: n }, (_, i) => ({ email_address: `u${from + i}@x.com`, status: 'subscribed', tags: [] })) }))
    const cfg = (fetchImpl: (u: string) => Promise<Response>) => ({ apiKey: 'k-us19', audienceId: 'a', fetchImpl })
    expect(await listAudienceMembers(cfg(async (u) => (u.includes('offset=0&') ? page(1000, 1200) : page(200, 1200, 1000))))).toHaveLength(1200)
    await expect(listAudienceMembers(cfg(async () => page(5, 9)))).rejects.toThrow('不完整')
    await expect(listAudienceMembers(cfg(async () => new Response('', { status: 500 })))).rejects.toThrow('http_500')
  })
})
