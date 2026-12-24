// @vitest-environment node
/** runAiHandback with the REAL Supabase client library over a stub network (pickup-db.ts); the store is in memory. */
import { describe, expect, it, vi } from 'vitest'
import { HANDBACK_ACTOR, readHandbackSettings } from '../handback-config'
import { runAiHandback } from '../handback-run'
import { MAX_CALL_USD, type AskModel } from '../handback-judge'
import { recordTakeover } from '../store'
import { takeoverState } from '../state'
import { CLIENT, OTHER, db, email, type Row } from './pickup-db'
import { fakeStore } from './fake-store'

const NOW = new Date('2026-12-24T18:40:00.000Z')
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString()
const person = (id: string, over: Row = {}): Row => ({ id, client_id: CLIENT, display_name: null, primary_email: `${id}@x.co`, primary_phone: null, do_not_contact: false, stage: 'contacted', snooze_until: null, ai_takeover_since: null, ...over })
const mail = (id: string, who: string, d: number, direction: string, raw: string, client = CLIENT): Row =>
  ({ id, client_id: client, contact_id: who, channel: 'email', direction, source: 'microsoft_mail', source_ref: `m-${id}`, occurred_at: ago(d), summary: null, raw, metadata: direction === 'outbound' ? { counterparty: `${who}@x.co`, subject: 'Trip' } : { subject: 'Re: Trip' } })
const pair = (who: string, d: number): Row[] => [mail(`${who}1`, who, d + 2, 'inbound', 'What is the group size?'), mail(`${who}2`, who, d, 'outbound', 'It is a small group.')]

const LIVE = { mode: 'live', ai_daily_usd: 1, time_zone: 'Pacific/Auckland' }
function world(handback: unknown = LIVE): Record<string, Row[]> {
  return {
    clients: [{ id: CLIENT, leads_config: { ai_handback: handback, trade_domains: ['agency.co'] } }],
    contacts: [person('a'), person('b'), person('q', { stage: 'quoted' }), person('t', { primary_email: 't@agency.co' }), person('w'), person('on', { ai_takeover_since: ago(3) })],
    client_pipeline_stages: ['contacted', 'quoted'].map((stage_key, i) => ({ client_id: CLIENT, stage_key, marketing_action: 'nurture', is_terminal: false, sort_order: i })),
    ad_strategy_configs: [{ client_id: CLIENT, qualified_stage_keys: ['quoted'] }],
    contact_touchpoints: [...pair('a', 10), ...pair('b', 20), ...pair('q', 10), ...pair('t', 10), mail('w1', 'w', 9, 'inbound', 'What is the group size?'), ...pair('on', 10)],
    contact_automation_events: [], contact_identities: [email('a')], crm_bookings: [], conversations: [], conversation_outbound_log: [],
    platform_oauth_connections: [{ id: 'pc', client_id: CLIENT, provider: 'microsoft_mail', status: 'active', account_id: 'box' }],
    cron_run_logs: [syncRun({})], telephony_call_analyses: [], conversation_messages: [],
  }
}
const noMail = async () => null
/** The model: "waiting" when the guest's question is the last word, else "ai". */
const model: AskModel = async (_s, user) => {
  const last = user.split('\n').filter((l) => l.startsWith('[')).pop() ?? ''
  const waiting = last.includes('GUEST mail')
  return { text: JSON.stringify({ who: waiting ? 'staff' : 'ai', reason: '理由', not_a_guest: false, guest_waiting: waiting, quoted: user.includes('$6,999'), said_no: false, we_owe: false, later_until: null, quote: waiting ? 'What is the group size?' : '' }), inputTokens: 100, outputTokens: 10 }
}
const go = (tables: Record<string, Row[]>, o: { store?: ReturnType<typeof fakeStore>; forceDryRun?: boolean; readMail?: (c: string, m: string) => Promise<string | null>; askModel?: AskModel; runId?: string } = {}, writes: string[] = []) =>
  runAiHandback(db({ ...tables, cron_run_logs: [...tables.cron_run_logs, ...(o.runId === undefined ? [{ id: 'me', job_name: 'crm-ai-handback', started_at: ago(0), summary: null }] : [])] }, writes), { now: NOW, store: (o.store ?? fakeStore()).deps, readMail: o.readMail ?? noMail, forceDryRun: o.forceDryRun, askModel: o.askModel ?? model, runId: o.runId ?? 'me' })
const ids = (r: Awaited<ReturnType<typeof go>>) => r.clients[0].handed.map((h) => [h.contact_id, h.write])

/** One run of the hourly job, as its log keeps it. */
const syncRun = (over: Record<string, unknown>) => ({ id: 's', job_name: 'messenger-sync-hourly', started_at: ago(0.02), summary: { mailbox: { results: [{ clientId: CLIENT, mailbox: 'box', truncated: false, ...over }] } } })

describe('readHandbackSettings', () => {
  it('off unless written correctly in full, the money included', () => {
    expect(readHandbackSettings({ ai_handback: LIVE })).toEqual({ mode: 'live', aiDailyUsd: 1, quietDays: 7, waitingHours: 48, dailyMax: 10, timeZone: 'Pacific/Auckland' })
    const wrong = [{}, { mode: 'live' }, { ...LIVE, mode: 'on' }, ...[0, -1, 6, '1', Number.NaN].map((v) => ({ ...LIVE, ai_daily_usd: v })), { ...LIVE, quiet_days: 1 }, { ...LIVE, quiet_days: '7' }, { ...LIVE, waiting_hours: 1 }, { ...LIVE, daily_max: -1 }, { mode: 'live', ai_daily_usd: 1 }, { ...LIVE, time_zone: 'Mars' }, { ...LIVE, time_zone: 1 }]
    for (const bad of [null, {}, ...wrong.map((ai_handback) => ({ ai_handback }))]) expect(readHandbackSettings(bad)).toBeNull()
  })
})

describe('runAiHandback', () => {
  it('live: hands over the quiet guests, oldest first; quoted, trade, waiting and already-AI guests are not', async () => {
    const store = fakeStore(); const writes: string[] = []
    const r = await go(world(), { store }, writes)
    expect(ids(r)).toEqual([['b', 'written'], ['a', 'written']])
    expect(r.clients[0].held).toEqual({ quoted: 1, not_retail: 1 })
    expect(r.clients[0].judged.map((x) => [x.contact_id, x.outcome]).sort()).toEqual([['a', 'ai'], ['b', 'ai'], ['w', 'waiting']])
    expect(r.clients[0].ai).toMatchObject({ calls: 6, limit_usd: 1, reused: 0, not_judged: 0 })
    expect(store.events.every((e) => e.actor === HANDBACK_ACTOR && e.kind === 'ai_takeover_on')).toBe(true)
    expect(takeoverState(await store.deps.loadEvents(CLIENT, 'a')).on).toBe(true)
    expect(writes).toEqual([])
  })
  it('dry run, by the client switch or by request, writes nothing', async () => {
    for (const r of [{ t: world({ ...LIVE, mode: 'dry_run' }), f: false }, { t: world(), f: true }]) {
      const store = fakeStore()
      expect(ids(await go(r.t, { store, forceDryRun: r.f }))).toEqual([['b', 'would'], ['a', 'would']])
      expect(store.events).toHaveLength(0)
    }
  })
  it('a client without a valid switch is not touched and a bad one is reported', async () => {
    const store = fakeStore()
    const r = await go(world({ ...LIVE, mode: 'yes' }), { store })
    expect(r.status).toBe('partial'); expect(r.clients[0].handed).toEqual([]); expect(store.events).toHaveLength(0)
    const none = world(); none.clients = [{ id: OTHER, leads_config: { ai_handback: null } }]
    expect((await go(none, { store })).clients.every((c) => c.handed.length === 0)).toBe(true)
  })
  it('daily cap: the rest wait', async () => {
    expect(ids(await go(world({ ...LIVE, daily_max: 1 })))).toEqual([['b', 'written'], ['a', 'waiting']])
  })
  it('a person took the guest back: a click before the read holds, a click during the run wins', async () => {
    const t = world(); t.contact_automation_events = [{ id: 'e1', client_id: CLIENT, contact_id: 'a', kind: 'ai_takeover_off', actor: 'lisa@x.co', created_at: ago(1) }]
    expect(ids(await go(t))).toEqual([['b', 'written']])
    const store = fakeStore()
    await recordTakeover({ clientId: CLIENT, contactId: 'a', kind: 'ai_takeover_on', actor: 'lisa@x.co', reason: null, catalogVersion: null, sourceRef: 'x' }, store.deps)
    expect(ids(await go(world(), { store }))).toEqual([['b', 'written'], ['a', 'skipped']])
  })
  it('a reply that lands between the read and the write keeps the guest with staff', async () => {
    const t = world(); const store = fakeStore(); const load = store.deps.loadEvents
    store.deps.loadEvents = async (c, id) => { if (id === 'b') t.contact_touchpoints.push(mail('a9', 'a', 0.01, 'inbound', 'One more question?')); return load(c, id) }
    expect(ids(await go(t, { store }))).toEqual([['b', 'written'], ['a', 'skipped']])
  })
  it('a booked guest, by order or as the same person under another record, is never handed over', async () => {
    const t = world(); t.crm_bookings = [{ id: 'k', client_id: CLIENT, contact_id: 'a', status: 'active' }, { id: 'k2', client_id: CLIENT, contact_id: 'z', status: 'active' }]
    t.contacts.push(person('z', { primary_email: 'b@x.co' }))
    expect(ids(await go(t))).toEqual([])
  })
  it('what the model reads: whole mails, the call, the chat, and only this guest', async () => {
    const t = world(); t.contact_touchpoints = [mail('a1', 'a', 12, 'inbound', 'What is the group size?'), mail('a2', 'a', 10, 'outbound', 'x'.repeat(255)), ...pair('b', 20)]
    t.contact_touchpoints.push({ id: 'c1', client_id: CLIENT, contact_id: 'a', channel: 'phone', direction: 'outbound', source: 'twilio', source_ref: null, occurred_at: ago(9), summary: null, raw: null, metadata: { customer_spoke: 'yes', call_analysis_id: 'an' } })
    t.telephony_call_analyses = [{ id: 'an', client_id: CLIENT, summary: '客人会看邮件。', facts: [], review_status: 'pending_review' }]
    t.conversations = [{ id: 'cv', client_id: CLIENT, contact_id: 'a', channel: 'messenger' }]
    t.conversation_messages = [{ id: 'm', conversation_id: 'cv', direction: 'inbound', body: 'Hello from chat', sent_at: ago(11), created_at: ago(11) }]
    const seen: string[] = []; const read = vi.fn(async () => 'It is $6,999 each.')
    const r = await go(t, { readMail: read, askModel: async (s, u) => { seen.push(u); return model(s, u) } })
    const mine = seen.find((u) => u.includes('$6,999')) as string
    expect(mine).toContain('客人会看邮件。'); expect(mine).toContain('Hello from chat')
    expect(read).toHaveBeenCalledTimes(1); expect(read).toHaveBeenCalledWith(CLIENT, 'm-a2')
    expect(r.clients[0].judged.map((x) => [x.contact_id, x.outcome]).sort()).toEqual([['a', 'quoted'], ['b', 'ai']])
    expect((await go(t, { readMail: async () => { throw new Error('mailbox down') } })).clients[0].error).toBeNull()
  })
  const receipt = (summary: unknown, over: Row = {}): Row => ({ id: 'old', job_name: 'crm-ai-handback', started_at: ago(1), summary, ...over })
  it('a guest is read again only after something new happened', async () => {
    const t = world(); const first = await go(t)
    t.cron_run_logs.push(receipt(first))
    const ask = vi.fn(model); const second = await go(t, { askModel: ask })
    expect(ask).not.toHaveBeenCalled(); expect(second.clients[0].ai).toMatchObject({ reused: 3, usd: 0 }); expect(second.clients[0].judged).toHaveLength(3)
    t.contact_touchpoints.push(mail('a3', 'a', 8, 'outbound', 'One more thing.'))
    await go(t, { askModel: ask }); expect(ask).toHaveBeenCalledTimes(2)
  })
  it('the day\'s money: earlier runs count, a run without a receipt counts as all of it, its own row does not', async () => {
    const spent = (usd: number, over: Row = {}) => receipt({ clients: [{ client_id: CLIENT, judged: [], ai: { usd } }] }, { started_at: ago(0.1), ...over })
    const calls = async (rows: Row[], runId?: string) => { const t = world({ ...LIVE, ai_daily_usd: 7 * MAX_CALL_USD }); t.cron_run_logs.push(...rows); return (await go(t, { runId })).clients[0].ai }
    expect(await calls([])).toMatchObject({ calls: 6, not_judged: 0 })
    expect(await calls([spent(6 * MAX_CALL_USD)])).toMatchObject({ calls: 0, not_judged: 3 })
    expect(await calls([spent(6 * MAX_CALL_USD, { started_at: ago(1) })])).toMatchObject({ calls: 6 })
    expect(await calls([receipt(null, { started_at: ago(0.1) })])).toMatchObject({ calls: 0 })
    expect(await calls([receipt(null, { id: 'mine', started_at: ago(0) })], 'mine')).toMatchObject({ calls: 6 })
    expect(await calls([], 'lost')).toMatchObject({ calls: 0 })
    for (const usd of [null, -8, 'x']) expect(await calls([spent(usd as never)])).toMatchObject({ calls: 0 })
    expect(await calls([spent(6 * MAX_CALL_USD, { started_at: ago(0.9) })])).toMatchObject({ calls: 0 })
    expect(await calls([receipt({ status: 'off' }, { started_at: ago(0.1) })])).toMatchObject({ calls: 6 })
  })
  it('a remembered verdict dies with the record it was made on: a late mail, an edited note, a new call analysis; not with a newsletter', async () => {
    const start = () => { const t = world(); t.contact_touchpoints.push({ id: 'n1', client_id: CLIENT, contact_id: 'a', channel: 'phone', direction: 'outbound', source: 'me_manual', source_ref: null, occurred_at: ago(11), summary: null, raw: 'will read it', metadata: {} }, { id: 'c1', client_id: CLIENT, contact_id: 'a', channel: 'phone', direction: 'outbound', source: 'twilio', source_ref: null, occurred_at: ago(11.5), summary: null, raw: null, metadata: { customer_spoke: 'yes', call_analysis_id: 'an' } }); return t }
    const after = async (change: (t: Record<string, Row[]>) => void) => { const t = start(); t.cron_run_logs.push(receipt(await go(t, { forceDryRun: true }))); change(t); const ask = vi.fn(model); await go(t, { askModel: ask }); return ask.mock.calls.length }
    expect(await after(() => undefined)).toBe(0)
    expect(await after((t) => t.contact_touchpoints.push(mail('a0', 'a', 11, 'inbound', 'Please ring me about May')))).toBe(2)
    expect(await after((t) => { t.contact_touchpoints.find((x) => x.id === 'n1')!.raw = 'she complained, wants refund' })).toBe(2)
    expect(await after((t) => { t.contact_touchpoints.find((x) => x.id === 'a1')!.metadata = { subject: 'Refund' } })).toBe(2)
    expect(await after((t) => t.telephony_call_analyses.push({ id: 'an', client_id: CLIENT, summary: '客人要退款', facts: [], review_status: 'pending_review' }))).toBe(2)
    expect(await after((t) => t.contact_touchpoints.push({ ...mail('nl', 'a', 1, 'outbound', 'News'), source: 'mailchimp' }))).toBe(0)
  })
  it('a new chat message ends a remembered verdict too, and a verdict on a mail that could not be read is not remembered', async () => {
    const t = world(); t.conversations = [{ id: 'cv', client_id: CLIENT, contact_id: 'a', channel: 'messenger' }]
    t.cron_run_logs.push(receipt(await go(t, { forceDryRun: true }))); t.conversation_messages.push({ id: 'm', conversation_id: 'cv', direction: 'inbound', body: 'Refund please', sent_at: ago(11), created_at: ago(11) })
    const ask = vi.fn(model); await go(t, { askModel: ask }); expect(ask).toHaveBeenCalledTimes(2)
    const c = world(); c.contact_touchpoints = [mail('a1', 'a', 12, 'inbound', 'Hi there'), mail('a2', 'a', 10, 'outbound', 'x'.repeat(255))]
    const store = fakeStore(); const first = await go(c, { store }); expect(ids(first)).toEqual([['a', 'skipped']]); expect(store.events).toHaveLength(0)
    c.cron_run_logs.push(receipt(first)); const again = vi.fn(model); await go(c, { askModel: again, readMail: async () => 'whole' }); expect(again).toHaveBeenCalledTimes(2)
  })
  it('three mail reads at a time, however many guests', async () => {
    const t = world(); t.contact_touchpoints = ['a', 'b'].flatMap((w) => [mail(`${w}0`, w, 20, 'inbound', 'Hi there'), ...[1, 2, 3, 4].map((i) => mail(`${w}${i}`, w, 15 - i, 'outbound', 'x'.repeat(255)))])
    let now = 0; let most = 0; let reads = 0
    await go(t, { readMail: async () => { now++; reads++; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 2)); now--; return 'whole' } })
    expect(reads).toBe(8); expect(most).toBe(3)
  })
  it('a web form alone is seen, and a guest we wait for is still looked at after the window', async () => {
    const t = world(); t.contact_touchpoints = [{ id: 'f', client_id: CLIENT, contact_id: 'a', channel: 'web_form', direction: 'inbound', source: 'web_form', source_ref: null, occurred_at: ago(3), summary: null, raw: 'Can you ring me about May?', metadata: {} }, ...pair('b', 74)]
    t.cron_run_logs.push(receipt({ clients: [{ client_id: CLIENT, ai: { usd: 0 }, judged: [{ contact_id: 'b', key: 'old', outcome: 'later', reason: 'x', until: '2026-12-20', last_activity_at: ago(74), guest_last_at: null }] }] }))
    const r = await go(t); expect(r.clients[0].read).toBe(2); expect(r.clients[0].judged.map((j) => j.contact_id).sort()).toEqual(['a', 'b'])
    // Due yesterday, already shown as staff's: still on today's list.
    t.cron_run_logs = [syncRun({}), receipt({ clients: [{ client_id: CLIENT, ai: { usd: 0 }, judged: [{ contact_id: 'b', key: 'old', outcome: 'staff', reason: 'x', until: '2026-12-23', last_activity_at: ago(74), guest_last_at: null }] }] })]
    expect((await go(t)).clients[0].read).toBe(2)
  })
  it('a mail with an old date that lands while the model reads is seen before the write', async () => {
    const t = world(); const store = fakeStore(); const load = store.deps.loadEvents
    store.deps.loadEvents = async (c, id) => { if (id === 'b') t.contact_touchpoints.push(mail('a9', 'a', 11, 'inbound', 'Please ring me about May')); return load(c, id) }
    expect(ids(await go(t, { store }))).toEqual([['b', 'written'], ['a', 'skipped']])
  })
  it('"later" comes due, on the client\'s own calendar day, also from memory; without a date after a month', async () => {
    const q0 = () => { const w = world(); w.contact_touchpoints = pair('a', 31); return w }
    const later = (until: string | null): AskModel => async (_s, u) => ({ text: JSON.stringify({ who: 'later', reason: '以后再说', not_a_guest: false, guest_waiting: false, quoted: false, said_no: false, we_owe: false, later_until: until, quote: 'What is the group size?' }), inputTokens: u.length, outputTokens: 10 })
    const of = (r: Awaited<ReturnType<typeof go>>, id = 'a') => r.clients[0].judged.find((j) => j.contact_id === id)?.outcome
    const t = world(); const first = await go(t, { askModel: later('2026-12-27') }); expect(of(first)).toBe('later')
    expect(of(await go(world(), { askModel: later('2026-12-25') }))).toBe('staff') // NOW is already the 25th in Auckland
    const old = structuredClone(first); for (const j of old.clients[0].judged) j.until = '2026-12-25'
    t.cron_run_logs.push(receipt(old)); const ask = vi.fn(model); const second = await go(t, { askModel: ask })
    expect(of(second)).toBe('staff'); expect(ask).not.toHaveBeenCalled()
    expect(of(await go(structuredClone(q0()), { askModel: later('9999-12-31') }))).toBe('staff')
    const q = world(); q.contact_touchpoints = [...pair('a', 29), ...pair('b', 31)]
    const undated = await go(q, { askModel: later(null) }); expect(of(undated)).toBe('later'); expect(of(undated, 'b')).toBe('staff')
  })
  it('the receipt keeps no name, address or number, but keeps dates', async () => {
    const t = world(); t.contacts[0].display_name = 'Bo Mary'
    const r = await go(t, { askModel: async (s, u) => { const x = await model(s, u); return { ...x, text: x.text.replace('理由', 'mary（BO，about）在 2026-12-01 留了 mary@x.co 和 +64 21 555 0100') } } })
    expect(r.clients[0].judged.find((j) => j.contact_id === 'a')?.reason).toBe('客人（客人，about）在 2026-12-01 留了 [邮箱] 和 [电话]')
  })
  it('one guest with broken data costs nobody else a verdict, and the money spent is written down', async () => {
    const t = world(); t.conversations = [{ id: 'cv', client_id: CLIENT, contact_id: 'a', channel: 'messenger' }]
    t.conversation_messages = [{ id: 'm', conversation_id: 'cv', direction: 'inbound', body: 'Hi', sent_at: 'no time', created_at: ago(11) }]
    const r = await go(t); expect(r.clients[0].error).toBeNull(); expect(r.clients[0].judged.map((j) => j.contact_id).sort()).toEqual(['b', 'w'])
    expect(r.clients[0].ai).toMatchObject({ calls: 4, not_judged: 1 }); expect(r.clients[0].ai.usd).toBeGreaterThan(0)
  })
  it('a slow mailbox: past the limit no mail is read and no model is asked', async () => {
    const t = world(); t.contact_touchpoints = [mail('a1', 'a', 12, 'inbound', 'Hi there'), ...[1, 2, 3, 4, 5].map((i) => mail(`x${i}`, 'a', 11 - i / 10, 'outbound', 'x'.repeat(255)))]
    let time = 0; const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
    const ask = vi.fn(model); const read = vi.fn(async () => { time = 200_000; return 'whole' })
    try { expect((await go(t, { readMail: read, askModel: ask })).clients[0].ai).toMatchObject({ calls: 0, not_judged: 1 }) } finally { clock.mockRestore() }
    expect(read.mock.calls.length).toBeLessThanOrEqual(3); expect(ask).not.toHaveBeenCalled()
  })
  it('after the time limit nobody new is started, and the receipt says how many are left', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(181_000)
    try { expect((await go(world())).clients[0].ai).toMatchObject({ calls: 0, not_judged: 3 }) } finally { clock.mockRestore() }
  })
  it('a model that does not answer hands nobody over', async () => {
    const store = fakeStore(); const r = await go(world(), { store, askModel: async () => { throw new Error('down') } })
    expect(r.clients[0]).toMatchObject({ handed: [], judged: [], ai: { not_judged: 3 } }); expect(store.events).toHaveLength(0)
  })
  it('a mailbox that has not synced, or is not connected: nobody is judged', async () => {
    const box = (over: Record<string, unknown> = {}) => ({ id: 'pc', client_id: CLIENT, provider: 'microsoft_mail', status: 'active', account_id: 'box', last_synced_at: ago(0), ...over })
    const bad: Array<[unknown[], unknown[]]> = [
      [[], [syncRun({})]], [[box()], []], [[box({ status: 'error' })], [syncRun({})]], [[box(), box({ id: 'p2', account_id: 'other' })], [syncRun({})]],
      ...[{ error: 'x' }, { stoppedEarly: 'x' }, { truncated: true }, { clientId: 'other' }].map((o): [unknown[], unknown[]] => [[box()], [syncRun(o)]]),
    ]
    for (const [boxes, runs] of bad) {
      const t = world(); t.platform_oauth_connections = boxes as never; t.cron_run_logs = runs as never
      const r = await go(t); expect(r.status).toBe('partial'); expect(r.clients[0].error).toContain('同步'); expect(r.clients[0].handed).toEqual([])
    }
  })
  it('do-not-contact, snoozed: held by the runner', async () => {
    const t = world(); t.contacts[0].do_not_contact = true; t.contacts[1].snooze_until = ago(-5)
    expect(ids(await go(t))).toEqual([])
  })
  it('a second run the same day gets no second allowance', async () => {
    const t = world({ ...LIVE, daily_max: 1 }); t.contact_automation_events = [{ id: 'e', client_id: CLIENT, contact_id: 'zz', kind: 'ai_takeover_on', actor: HANDBACK_ACTOR, created_at: ago(0.1) }]
    expect(ids(await go(t))).toEqual([['b', 'waiting'], ['a', 'waiting']])
  })
  it('the system took the guest off before (not a person): not held', async () => {
    const t = world(); t.contact_automation_events = [{ id: 'e', client_id: CLIENT, contact_id: 'a', kind: 'ai_takeover_off', actor: 'system:followup-stopline', created_at: ago(1) }]
    expect(ids(await go(t))).toEqual([['b', 'written'], ['a', 'written']])
  })
  it('without the client\'s qualified stages nobody is judged', async () => {
    const t = world(); t.ad_strategy_configs = []
    const r = await go(t); expect(r.clients[0].error).toContain('合格客人'); expect(r.clients[0].handed).toEqual([])
  })
})
