// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import type { JudgedGuest } from '@/lib/crm/ai-takeover/handback-run'
import { buildCrmWaitingItems, defaultCrmWaitingDeps, NAMED, pickWaiting, pushCrmWaitingItems, type CrmWaiting } from '../crm-waiting-items'
import { LANE_OF_KIND } from '../five-kinds'
import type { ManualItem } from '../manual-item-types'

const NOW = new Date('2026-12-29T19:00:00.000Z')
const CHECKED = '2026-12-29T18:40:00.000Z'
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString()
const judged = (id: string, over: Partial<JudgedGuest> = {}): JudgedGuest =>
  ({ contact_id: id, key: 'k', outcome: 'waiting', reason: `${id} 问了行程。`, until: null, last_activity_at: ago(72), guest_last_at: ago(72), ...over })
const waiting = (over: Partial<CrmWaiting> = {}): CrmWaiting => ({ waitingHours: 48, spoke: [], phoneOrForm: 0, weOwe: 0, notJudged: 0, ...over })

const ON = { ai_handback: { mode: 'dry_run', ai_daily_usd: 0.5, time_zone: 'Pacific/Auckland', report_waiting: true } }
type Tables = Record<string, unknown[]>
/** Answers each table with its rows and keeps the requests, so a test can check what was asked and that nothing was written. */
function fake(tables: Tables, asked: Array<{ method: string; url: URL }> = []) {
  const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    asked.push({ method: init?.method ?? 'GET', url })
    return new Response(JSON.stringify(tables[url.pathname.split('/').pop() ?? ''] ?? []), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return createClient('https://proj.supabase.co', 'service-key', { global: { fetch: stub } })
}
const receipt = (guests: JudgedGuest[], over: Record<string, unknown> = {}) =>
  [{ summary: { checked_at: CHECKED, clients: [{ client_id: 'c1', judged: guests, ai: { not_judged: 0 }, error: null, ...over }] } }]

describe('pickWaiting', () => {
  const none = new Set<string>()

  it('only guests past the limit: 47 hours is not late yet, 48 is', () => {
    const got = pickWaiting([judged('early', { guest_last_at: ago(47) }), judged('late', { guest_last_at: ago(48) })], none, NOW, 48)
    expect(got.spoke.map((g) => g.contactId)).toEqual(['late'])
  })

  it('newest first: the guest who has just asked is the one still winnable', () => {
    const got = pickWaiting([judged('old', { guest_last_at: ago(900) }), judged('new', { guest_last_at: ago(50) })], none, NOW, 48)
    expect(got.spoke.map((g) => g.contactId)).toEqual(['new', 'old'])
  })

  it('a guest staff contacted after the receipt is gone the same day', () => {
    expect(pickWaiting([judged('a')], new Set(['a']), NOW, 48).spoke).toEqual([])
  })

  it('keeps "asked by phone or form" and "we promised" apart from guests who wrote; every other verdict stays out', () => {
    const got = pickWaiting([
      judged('form', { guest_last_at: null }), judged('owe', { outcome: 'we_owe' }),
      ...(['ai', 'quoted', 'declined', 'later', 'staff', 'unsure', 'not_a_guest', 'not_waiting'] as const).map((outcome) => judged(outcome, { outcome })),
    ], none, NOW, 48)
    expect(got).toEqual({ spoke: [], phoneOrForm: 1, weOwe: 1 })
  })
})

describe('buildCrmWaitingItems', () => {
  it('nobody waiting → no item', () => {
    expect(buildCrmWaitingItems('c1', 'Acme', waiting({ notJudged: 3 }))).toEqual([])
  })

  it('one item: every count, but only the first few by name', () => {
    const spoke = Array.from({ length: 8 }, (_, i) => ({ name: `Guest${i}`, hours: 72, reason: '问了行程。' }))
    const [item, ...rest] = buildCrmWaitingItems('c1', 'Acme', waiting({ spoke, phoneOrForm: 40, weOwe: 23, notJudged: 2 }))
    expect(rest).toEqual([])
    expect(item.what).toContain('8 位客人自己来问过，满 48 小时还没人回')
    expect(item.what).toContain(`Guest${NAMED - 1}（3 天：问了行程）`)
    expect(item.what).not.toContain(`Guest${NAMED}（`)
    for (const part of ['40 位是电话里问的', '23 位是我们答应过', '还有 2 位今天没来得及判断']) expect(item.what).toContain(part)
    expect(item.href).toBe('https://app.magicengine.com.au/dashboard/clients/c1/crm/all')
  })

  it('goes to the client-side column; the "not computed" one goes to developers', () => {
    expect(LANE_OF_KIND.crm_guest_waiting).toBe('client_side')
    expect(LANE_OF_KIND.crm_guest_waiting_check_failed).toBe('dev')
  })
})

describe('defaultCrmWaitingDeps.load', () => {
  it('off unless the client has it written as true: no receipt is even read', async () => {
    for (const leads_config of [null, {}, { ai_handback: { ...ON.ai_handback, report_waiting: undefined } }, { ai_handback: { ...ON.ai_handback, report_waiting: 'yes' } }, { ai_handback: { report_waiting: true } }]) {
      const asked: Array<{ method: string; url: URL }> = []
      expect(await defaultCrmWaitingDeps.load(fake({ clients: [{ leads_config }] }, asked), 'c1', NOW)).toBeNull()
      expect(asked).toHaveLength(1)
    }
  })

  it('names the guests, drops those staff answered since the receipt, ignores machine mail, writes nothing', async () => {
    const asked: Array<{ method: string; url: URL }> = []
    const sb = fake({
      clients: [{ leads_config: ON }],
      cron_run_logs: receipt([judged('a'), judged('b'), judged('d')]),
      contact_touchpoints: [
        { contact_id: 'a', source: 'microsoft_mail', metadata: { automated: false } },
        { contact_id: 'b', source: 'mailchimp', metadata: {} },
        { contact_id: 'd', source: 'microsoft_mail', metadata: { automated: true } },
      ],
      contacts: [{ id: 'b', display_name: 'Bea Tester' }, { id: 'd', display_name: null }],
    }, asked)
    const got = await defaultCrmWaitingDeps.load(sb, 'c1', NOW)
    expect(got?.spoke.map((g) => g.name)).toEqual(['Bea Tester', '未留姓名'])
    const touches = asked.find((r) => r.url.pathname.endsWith('/contact_touchpoints'))?.url.searchParams
    expect(touches?.get('created_at')).toBe(`gt.${CHECKED}`)
    expect(touches?.get('direction')).toBe('neq.inbound')
    expect(asked.every((r) => r.method === 'GET')).toBe(true)
  })

  it('no usable receipt is an error, never "nobody is waiting"', async () => {
    const clients = [{ leads_config: ON }]
    for (const cron_run_logs of [[], [{ summary: null }], receipt([], { client_id: 'other' }), receipt([], { error: '邮箱没有连上' })]) {
      await expect(defaultCrmWaitingDeps.load(fake({ clients, cron_run_logs }), 'c1', NOW)).rejects.toThrow()
    }
  })
})

describe('pushCrmWaitingItems', () => {
  it('a client whose data cannot be read leaves its own item and does not stop the next client', async () => {
    const items: ManualItem[] = []
    await pushCrmWaitingItems(fake({}), items, ['bad', 'off', 'good'], NOW, (id) => id, {
      load: async (_sb, id) => {
        if (id === 'bad') throw new Error('boom')
        return id === 'off' ? null : waiting({ weOwe: 1 })
      },
    })
    expect(items.map((i) => [i.client_id, i.kind])).toEqual([['bad', 'crm_guest_waiting_check_failed'], ['good', 'crm_guest_waiting']])
    expect(items[0].what).toContain('boom')
  })
})
