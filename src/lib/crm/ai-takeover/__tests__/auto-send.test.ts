// @vitest-environment node
/** The unattended catalogue send: config, who is chosen, idempotency key, and how a batch stops. */
import { describe, expect, it } from 'vitest'
import type { CatalogueActionResult } from '../actions'
import { autoCatalogueConfig, pickupConfigFor, DEFAULT_AUTO_CATALOGUE, type AutoCatalogueConfig } from '../auto-send-config'
import { autoRequestId, chooseAutoSends, runAutoCatalogueForClient, type AutoSendDeps } from '../auto-send'
import type { PickupListRow } from '../pickup-list'

const CLIENT = 'c0000000-0000-4000-8000-000000000001'

function row(contactId: string, over: Partial<PickupListRow> = {}): PickupListRow {
  return {
    contactId, name: '', rule: 'not_reached', keepWithStaff: false, why: '', leadAt: '2026-12-01T00:00:00.000Z', dials: 1,
    lastCallAt: null, lastNote: null, status: 'ready', triggerAt: '2026-12-08T00:00:00.000Z', recipient: `${contactId}@x.co`, sentLast7Days: 0, message: null, ...over,
  }
}

const SENT: CatalogueActionResult = { status: 200, body: { ok: true, sent: true, duplicate: false, versionLabel: '2027', since: null } }
const refused = (reason: string): CatalogueActionResult => ({ status: 409, body: { ok: false, sent: false, reason, message: '' } })

function deps(rows: PickupListRow[], cfg: Partial<AutoCatalogueConfig>, answers: Array<CatalogueActionResult | Error> = []) {
  const sent: Array<{ contactId: string; requestId: string; keep: boolean }> = []
  const d: AutoSendDeps = {
    loadConfig: async () => ({ ...DEFAULT_AUTO_CATALOGUE, mode: 'live', since: '2026-12-08T00:00:00.000Z', ...cfg }),
    loadList: async () => rows,
    send: async ({ row: r, requestId }) => {
      sent.push({ contactId: r.contactId, requestId, keep: r.keepWithStaff })
      const a = answers.shift() ?? SENT
      if (a instanceof Error) throw a
      return a
    },
  }
  return { d, sent }
}

describe('autoCatalogueConfig', () => {
  it('missing or malformed → off, never sends by accident', () => {
    expect(autoCatalogueConfig(null).mode).toBe('off')
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'LIVE' } }).mode).toBe('off')
    expect(autoCatalogueConfig({ auto_catalogue: 'live' }).mode).toBe('off')
  })

  it('catalogue_asked_to_ai: only a real true turns it on, and it reaches the list config', () => {
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'dry_run' } }).catalogueAskToAi).toBe(false)
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'dry_run', catalogue_asked_to_ai: 'true' } }).catalogueAskToAi).toBe(false)
    const on = autoCatalogueConfig({ auto_catalogue: { mode: 'dry_run', catalogue_asked_to_ai: true } })
    expect(on.catalogueAskToAi).toBe(true)
    expect(pickupConfigFor(on)).toMatchObject({ catalogueAskToAi: true })
    expect(pickupConfigFor({ ...on, mode: 'off' })).toBeUndefined()
  })

  it('reads mode, rules and waits; out-of-range numbers fall back to the default', () => {
    const c = autoCatalogueConfig({ auto_catalogue: { mode: 'live', rules: ['never_called', 'nonsense'], not_reached_minutes: 5, never_called_days: 2, daily_max: 10 } })
    expect(c.mode).toBe('live')
    expect([...c.rules]).toEqual(['never_called'])
    expect(c.notReachedMinutes).toBe(120)
    expect(c.neverCalledDays).toBe(2)
    expect(c.dailyMax).toBe(10)
    expect(c.since).toBeNull()
  })

  it('min_calls_before_ai: 1–5 kept and passed to the list; anything else is 1', () => {
    const two = autoCatalogueConfig({ auto_catalogue: { mode: 'live', min_calls_before_ai: 2 } })
    expect(two.minCallsBeforeAi).toBe(2)
    expect(pickupConfigFor(two)).toMatchObject({ minCallsBeforeAi: 2 })
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'live', min_calls_before_ai: 9 } }).minCallsBeforeAi).toBe(1)
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'live', min_calls_before_ai: '2' } }).minCallsBeforeAi).toBe(1)
  })

  it('since: an ISO time is kept; anything else is null', () => {
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'live', since: '2026-12-09T08:00:00+13:00' } }).since).toBe('2026-12-08T19:00:00.000Z')
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'live', since: 'tomorrow' } }).since).toBeNull()
    expect(autoCatalogueConfig({ auto_catalogue: { mode: 'live', since: 1765000000000 } }).since).toBeNull()
  })

  it('defaults: 2 hours after the last unanswered call, 3 days without a call, all three groups', () => {
    const c = autoCatalogueConfig({ auto_catalogue: { mode: 'dry_run' } })
    expect([...c.rules]).toEqual(['not_reached', 'never_called', 'catalogue_asked'])
    expect(pickupConfigFor(c)).toEqual({ neverCalledDays: 3, afterLastCallMinutes: 120, catalogueAskToAi: false, minCallsBeforeAi: 1 })
    expect(pickupConfigFor(autoCatalogueConfig(null))).toBeUndefined()
  })
})

describe('chooseAutoSends', () => {
  it('only ready rows with an address, in a switched-on rule', () => {
    const rows = [row('a'), row('b', { status: 'tomorrow' }), row('c', { status: 'cannot_send' }), row('d', { recipient: null }),
      row('e', { rule: 'catalogue_asked', keepWithStaff: true }), row('f', { rule: 'never_called' })]
    expect(chooseAutoSends(rows, new Set(['not_reached', 'catalogue_asked'])).map((r) => r.contactId)).toEqual(['a', 'e'])
  })
})

describe('autoRequestId', () => {
  it('is a UUID, the same for the same guest + rule + enquiry, different otherwise', () => {
    const a = autoRequestId(CLIENT, 'a', 'not_reached', '2026-12-01T00:00:00.000Z')
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(autoRequestId(CLIENT, 'a', 'not_reached', '2026-12-01T00:00:00.000Z')).toBe(a)
    expect(autoRequestId(CLIENT, 'a', 'never_called', '2026-12-01T00:00:00.000Z')).not.toBe(a)
    expect(autoRequestId(CLIENT, 'a', 'not_reached', '2026-12-05T00:00:00.000Z')).not.toBe(a)
  })
})

describe('runAutoCatalogueForClient', () => {
  it('off: reads nothing and sends nothing', async () => {
    const { d, sent } = deps([row('a')], { mode: 'off' })
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r).toMatchObject({ mode: 'off', chosen: 0, guests: [] })
    expect(sent).toEqual([])
  })

  it('no switch-on time: nothing is read or sent (the backlog never goes by accident)', async () => {
    const { d, sent } = deps([row('a')], { since: null })
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r).toMatchObject({ stoppedBy: 'since_not_set', chosen: 0, guests: [] })
    expect(sent).toEqual([])
  })

  it('dry_run: records who would get it and sends nothing', async () => {
    const { d, sent } = deps([row('a'), row('b', { status: 'queued' })], { mode: 'dry_run' })
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.listed).toEqual({ ready: 1, queued: 1 })
    expect(r.guests.map((g) => [g.contactId, g.outcome])).toEqual([['a', 'would']])
    expect(sent).toEqual([])
  })

  it('live: sends in list order through the button\'s action; a staff-asked guest stays with staff', async () => {
    const { d, sent } = deps([row('a'), row('e', { rule: 'catalogue_asked', keepWithStaff: true })], {})
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.guests.map((g) => [g.contactId, g.outcome])).toEqual([['a', 'sent'], ['e', 'sent']])
    expect(sent.map((s) => [s.contactId, s.keep])).toEqual([['a', false], ['e', true]])
    expect(sent[0].requestId).toBe(autoRequestId(CLIENT, 'a', 'not_reached', '2026-12-01T00:00:00.000Z'))
  })

  it('a refusal about this guest moves on to the next guest', async () => {
    const { d } = deps([row('a'), row('b')], {}, [refused('booked_elsewhere')])
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.guests.map((g) => [g.contactId, g.outcome, g.reason])).toEqual([['a', 'refused', 'booked_elsewhere'], ['b', 'sent', null]])
    expect(r.stoppedBy).toBeNull()
  })

  it('a guest with no usable first name is skipped, the rest of the batch still goes (2026-12-14: one stopped 20 others)', async () => {
    const { d } = deps([row('a'), row('b'), row('c')], {}, [refused('guest_name_missing')])
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.guests.map((g) => [g.contactId, g.outcome])).toEqual([['a', 'refused'], ['b', 'sent'], ['c', 'sent']])
    expect(r.stoppedBy).toBeNull()
  })

  it.each(['quota', 'no_mailbox', 'catalogue_expired', 'settings_unavailable', 'catalogue_render_failed'])('a refusal about the mailbox or settings (%s) stops the batch', async (reason) => {
    const { d, sent } = deps([row('a'), row('b'), row('c')], {}, [refused(reason)])
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.guests.map((g) => g.outcome)).toEqual(['refused', 'not_tried', 'not_tried'])
    expect(r.stoppedBy).toBe(reason)
    expect(sent).toHaveLength(1)
  })

  it('an outcome the send cannot confirm stops the batch; a throw counts as unknown, never "not sent"', async () => {
    const unknown: CatalogueActionResult = { status: 409, body: { ok: false, sent: 'unknown', reason: 'send_unknown', message: '' } }
    const a = await runAutoCatalogueForClient(CLIENT, deps([row('a'), row('b')], {}, [unknown]).d)
    expect(a.guests.map((g) => g.outcome)).toEqual(['unknown', 'not_tried'])
    const b = await runAutoCatalogueForClient(CLIENT, deps([row('a'), row('b')], {}, [new Error('boom')]).d)
    expect(b.guests.map((g) => [g.outcome, g.reason])).toEqual([['unknown', 'internal_error'], ['not_tried', null]])
  })

  it('sent but the AI mark did not take: the same request is replayed once (no second mail) and counts as sent', async () => {
    const half: CatalogueActionResult = { status: 409, body: { ok: false, sent: true, reason: 'takeover_write_failed', message: '' } }
    const dup: CatalogueActionResult = { status: 200, body: { ok: true, sent: true, duplicate: true, versionLabel: '2027', since: null } }
    const { d, sent } = deps([row('a')], {}, [half, dup])
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.guests.map((g) => [g.outcome, g.reason])).toEqual([['sent', null]])
    expect(sent.map((s) => s.requestId)).toEqual([sent[0].requestId, sent[0].requestId])
  })

  it('still half after the replay: recorded as half, the batch goes on', async () => {
    const half: CatalogueActionResult = { status: 409, body: { ok: false, sent: true, reason: 'takeover_write_failed', message: '' } }
    const r = await runAutoCatalogueForClient(CLIENT, deps([row('a'), row('b')], {}, [half, half]).d)
    expect(r.guests.map((g) => g.outcome)).toEqual(['half', 'sent'])
  })

  it('a replayed request is recorded as duplicate (the send layer did not mail twice)', async () => {
    const dup: CatalogueActionResult = { status: 200, body: { ok: true, sent: true, duplicate: true, versionLabel: '2027', since: null } }
    const r = await runAutoCatalogueForClient(CLIENT, deps([row('a')], {}, [dup]).d)
    expect(r.guests[0].outcome).toBe('duplicate')
  })

  it('a list that cannot be read is an error on the receipt, nothing sent', async () => {
    const { d, sent } = deps([], {})
    d.loadList = async () => { throw new Error('contacts: timeout') }
    const r = await runAutoCatalogueForClient(CLIENT, d)
    expect(r.error).toBe('contacts: timeout')
    expect(sent).toEqual([])
  })
})
