// @vitest-environment node
/** runAiHandback with the REAL Supabase client library over a stub network (pickup-db.ts); the store is in memory. */
import { describe, expect, it, vi } from 'vitest'
import { HANDBACK_ACTOR, readHandbackSettings } from '../handback-config'
import { runAiHandback } from '../handback-run'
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

function world(handback: unknown = { mode: 'live' }): Record<string, Row[]> {
  return {
    clients: [{ id: CLIENT, leads_config: { ai_handback: handback, trade_domains: ['agency.co'] } }],
    contacts: [person('a'), person('b'), person('q', { stage: 'quoted' }), person('t', { primary_email: 't@agency.co' }), person('w'), person('on', { ai_takeover_since: ago(3) })],
    client_pipeline_stages: ['contacted', 'quoted'].map((stage_key, i) => ({ client_id: CLIENT, stage_key, marketing_action: 'nurture', is_terminal: false, sort_order: i })),
    ad_strategy_configs: [{ client_id: CLIENT, qualified_stage_keys: ['quoted'] }],
    contact_touchpoints: [...pair('a', 10), ...pair('b', 20), ...pair('q', 10), ...pair('t', 10), mail('w1', 'w', 9, 'inbound', 'What is the group size?'), ...pair('on', 10)],
    contact_automation_events: [], contact_identities: [email('a')], crm_bookings: [], conversations: [], conversation_outbound_log: [],
    platform_oauth_connections: [{ id: 'pc', client_id: CLIENT, provider: 'microsoft_mail', status: 'active', account_id: 'box' }],
    cron_run_logs: [syncRun({})], telephony_call_analyses: [],
  }
}
const noMail = async () => null
const go = (tables: Record<string, Row[]>, o: { store?: ReturnType<typeof fakeStore>; forceDryRun?: boolean; readMail?: (c: string, m: string) => Promise<string | null> } = {}, writes: string[] = []) =>
  runAiHandback(db(tables, writes), { now: NOW, store: (o.store ?? fakeStore()).deps, readMail: o.readMail ?? noMail, forceDryRun: o.forceDryRun })
const ids = (r: Awaited<ReturnType<typeof go>>) => r.clients[0].handed.map((h) => [h.contact_id, h.write])

/** One run of the hourly job, as its log keeps it. */
const syncRun = (over: Record<string, unknown>) => ({ id: 's', job_name: 'messenger-sync-hourly', started_at: ago(0.02), summary: { mailbox: { results: [{ clientId: CLIENT, mailbox: 'box', truncated: false, ...over }] } } })

describe('readHandbackSettings', () => {
  it('off unless written correctly in full', () => {
    expect(readHandbackSettings({ ai_handback: { mode: 'live' } })).toEqual({ mode: 'live', quietDays: 7, dailyMax: 10, staffNames: [], offers: [] })
    for (const bad of [null, {}, { ai_handback: {} }, { ai_handback: { mode: 'on' } }, { ai_handback: { mode: 'live', quiet_days: 1 } }, { ai_handback: { mode: 'live', quiet_days: '7' } }, { ai_handback: { mode: 'live', daily_max: -1 } }, { ai_handback: { mode: 'live', staff_names: [1] } }]) expect(readHandbackSettings(bad)).toBeNull()
  })
})

describe('runAiHandback', () => {
  it('live: hands over the quiet guests, oldest first; quoted, trade, waiting and already-AI guests are not', async () => {
    const store = fakeStore(); const writes: string[] = []
    const r = await go(world(), { store }, writes)
    expect(ids(r)).toEqual([['b', 'written'], ['a', 'written']])
    expect(r.clients[0].held).toEqual({ quoted: 1, not_retail: 1, waiting_staff: 1 })
    expect(store.events.every((e) => e.actor === HANDBACK_ACTOR && e.kind === 'ai_takeover_on')).toBe(true)
    expect(takeoverState(await store.deps.loadEvents(CLIENT, 'a')).on).toBe(true)
    expect(writes).toEqual([])
  })
  it('dry run, by the client switch or by request, writes nothing', async () => {
    for (const r of [{ t: world({ mode: 'dry_run' }), f: false }, { t: world(), f: true }]) {
      const store = fakeStore()
      expect(ids(await go(r.t, { store, forceDryRun: r.f }))).toEqual([['b', 'would'], ['a', 'would']])
      expect(store.events).toHaveLength(0)
    }
  })
  it('a client without a valid switch is not touched and a bad one is reported', async () => {
    const store = fakeStore()
    const r = await go(world({ mode: 'yes' }), { store })
    expect(r.status).toBe('partial'); expect(r.clients[0].handed).toEqual([]); expect(store.events).toHaveLength(0)
    const none = world(); none.clients = [{ id: OTHER, leads_config: { ai_handback: null } }]
    expect((await go(none, { store })).clients.every((c) => c.handed.length === 0)).toBe(true)
  })
  it('daily cap: the rest wait', async () => {
    expect(ids(await go(world({ mode: 'live', daily_max: 1 })))).toEqual([['b', 'written'], ['a', 'waiting']])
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
  it('a cut-off mail: the whole text decides; unreadable stays with staff', async () => {
    const t = world(); t.contact_touchpoints = [mail('a1', 'a', 12, 'inbound', 'What is the group size?'), mail('a2', 'a', 10, 'outbound', 'x'.repeat(255))]
    const read = vi.fn(async () => 'It is a small group.')
    expect(ids(await go(t, { readMail: read }))).toEqual([['a', 'written']])
    expect(read).toHaveBeenCalledWith(CLIENT, 'm-a2')
    expect((await go(t, { readMail: async () => 'It is $6,999 each.' })).clients[0].held).toEqual({ quoted: 1 })
    expect((await go(t)).clients[0].held).toEqual({ mail_unread: 1 })
    expect((await go(t, { readMail: async () => { throw new Error('mailbox down') } })).clients[0].held).toEqual({ mail_unread: 1 })
  })
  it('a call summary keeps the guest with staff', async () => {
    const t = world(); t.telephony_call_analyses = [{ id: 'an', client_id: CLIENT, summary: '客人询问价格。' }]
    t.contact_touchpoints.push({ id: 'c1', client_id: CLIENT, contact_id: 'a', channel: 'phone', direction: 'outbound', source: 'twilio', source_ref: null, occurred_at: ago(9), summary: null, raw: null, metadata: { customer_spoke: 'yes', talk_seconds: 40, call_analysis_id: 'an' } })
    expect(ids(await go(t))).toEqual([['b', 'written']])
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
  it('do-not-contact, snoozed, a CRM letter as the only answer: held by the runner', async () => {
    const t = world(); t.contacts[0].do_not_contact = true; t.contacts[1].snooze_until = ago(-5)
    expect(ids(await go(t))).toEqual([])
    const u = world(); u.conversations = [{ id: 'v', client_id: CLIENT, contact_id: 'a', channel: 'email' }]; u.conversation_outbound_log = [{ id: 'l', client_id: CLIENT, conversation_id: 'v', status: 'sent', messaging_type: 'email', created_at: ago(10) }]
    expect(ids(await go(u))).toEqual([['b', 'written']])
  })
  it('a second run the same day gets no second allowance', async () => {
    const t = world({ mode: 'live', daily_max: 1 }); t.contact_automation_events = [{ id: 'e', client_id: CLIENT, contact_id: 'zz', kind: 'ai_takeover_on', actor: HANDBACK_ACTOR, created_at: ago(0.1) }]
    expect(ids(await go(t))).toEqual([['b', 'waiting'], ['a', 'waiting']])
  })
  it('the system took the guest off before (not a person): not held; more cut-off mails than the limit: not read', async () => {
    const t = world(); t.contact_automation_events = [{ id: 'e', client_id: CLIENT, contact_id: 'a', kind: 'ai_takeover_off', actor: 'system:followup-stopline', created_at: ago(1) }]
    expect(ids(await go(t))).toEqual([['b', 'written'], ['a', 'written']])
    const u = world(); u.contact_touchpoints = [mail('a1', 'a', 12, 'inbound', 'What is the group size?'), ...Array.from({ length: 13 }, (_, i) => mail(`s${i}`, 'a', 10, 'outbound', 'x'.repeat(255)))]
    const read = vi.fn(async () => 'It is a small group.')
    expect((await go(u, { readMail: read })).clients[0].held).toEqual({ mail_unread: 1 }); expect(read).not.toHaveBeenCalled()
  })
  it('without the client\'s qualified stages nobody is judged', async () => {
    const t = world(); t.ad_strategy_configs = []
    const r = await go(t); expect(r.clients[0].error).toContain('合格客人'); expect(r.clients[0].handed).toEqual([])
  })
})
