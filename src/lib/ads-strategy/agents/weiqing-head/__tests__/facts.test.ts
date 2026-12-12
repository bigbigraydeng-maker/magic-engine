/**
 * 卫青 · 主脑读数：只读、只读这家客户；巡察太旧不排；目标卡挑对；花费分页合计；币种对不上不合计；
 * 每个组的结果种类从它最新一条带设置的快照判；框从客户配置读。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingSupabase, type FakeDb } from '@/lib/ads-line-selftest/__tests__/recording-supabase'
import { adsetIdsToType, adsetTypesFrom, dataThroughOf, loadHeadFacts, pageLikesAdsetIds, patrolFromRow, pickCurrency, pickGoalCard, zeroSpendDayOf } from '../facts'
import { CLIENT, TODAY, YESTERDAY, adsetSpendFacts, diag, goal, no, ok, patrol, qualifiedBlock, unit } from './fixtures'

const autoFetch = vi.hoisted(() => vi.fn())
vi.mock('@/lib/strategy/auto-fetch', () => ({ autoFetchMetricValue: autoFetch }))
const followupLoad = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ads-strategy/war-map/followup-load', () => ({ loadAdFollowupDetail: followupLoad }))
const FOLLOWUP = { unreadable: false, groups: [], inWindow: 0, outsideWindow: 0, rateWithin24h: 1 }
const google = vi.hoisted(() => ({ resolve: vi.fn(), creds: vi.fn(), fetch: vi.fn() }))
vi.mock('@/lib/google-ads/creds-loader', () => ({ resolveCustomerId: google.resolve }))
vi.mock('@/lib/google-ads/client', () => ({ loadGoogleAdsCreds: google.creds, fetchSpendByChannelResult: google.fetch }))
const GOOGLE_SPEND = { from: '2026-12-01', to: '2026-12-14', currency: 'NZD', byChannel: { SEARCH: 50, VIDEO: 200 } }

/** 新西兰 12-15 早上 09:00 */
const NOW = new Date('2026-12-14T20:00:00Z')
const OTHER = 'test-client-other'

function goalRow(over: Record<string, unknown> = {}) {
  return {
    id: 'g-active', client_id: CLIENT, title: '12 月拿 60 个留资', status: 'active', primary_metric_key: 'leads_count', primary_metric_label: '留资',
    baseline_value: 0, target_value: 60, target_direction: 'increase', period_start: '2026-12-01', period_end: '2026-12-31',
    budget_amount: 3000, budget_currency: 'NZD', created_at: '2026-11-30T00:00:00Z', ...over,
  }
}

function db(): FakeDb {
  const daily: Record<string, unknown>[] = []
  for (let d = 1; d <= 14; d++) {
    const date = `2026-12-${String(d).padStart(2, '0')}`
    daily.push({ client_id: CLIENT, ad_account_id: 'act_1', level: 'campaign', entity_id: 'c1', insight_date: date, spend: 60 })
    daily.push({ client_id: CLIENT, ad_account_id: 'act_2', level: 'campaign', entity_id: 'c2', insight_date: date, spend: '40.5' })
    daily.push({ client_id: CLIENT, ad_account_id: 'act_1', level: 'adset', entity_id: 's1', insight_date: date, spend: 999 })
    daily.push({ client_id: OTHER, ad_account_id: 'act_9', level: 'campaign', entity_id: 'c9', insight_date: date, spend: 999 })
  }
  return {
    ads_growth_states: [
      { client_id: CLIENT, date: YESTERDAY, data_completeness: 'complete', payload: {
        problems: [diag('D3', 'a')], opportunities: [diag('O3', 'b')],
        patrolCost: { status: 'ok', staleReason: null, flags: [], summaryLines: [] },
        scorecard: { units: [unit('a')], qualified: qualifiedBlock() },
      } },
      { client_id: CLIENT, date: '2026-12-10', data_completeness: 'complete', payload: {} },
      { client_id: OTHER, date: TODAY, data_completeness: 'complete', payload: { problems: [diag('D1', 'zz')] } },
    ],
    goals: [
      goalRow(),
      goalRow({ id: 'g-draft', status: 'draft', created_at: '2026-12-02T00:00:00Z' }),
      goalRow({ id: 'g-seo', primary_metric_key: 'organic_traffic', created_at: '2026-12-03T00:00:00Z' }),
      goalRow({ id: 'g-other', client_id: OTHER, created_at: '2026-12-04T00:00:00Z' }),
    ],
    ad_daily_insights: daily,
    ad_entity_snapshots: [
      { client_id: CLIENT, ad_account_id: 'act_1', level: 'account', currency: 'NZD', captured_at: '2026-12-14T10:00:00Z' },
      { client_id: CLIENT, ad_account_id: 'act_2', level: 'account', currency: 'NZD', captured_at: '2026-12-14T10:00:00Z' },
      { client_id: OTHER, ad_account_id: 'act_9', level: 'account', currency: 'AUD', captured_at: '2026-12-14T10:00:00Z' },
      // s1：在花钱的收表单组
      adsetSnap('s1', 'c1', 'ON_AD', 'LEAD_GENERATION', '2026-12-14T10:00:00Z'),
      // a：最新一条是「消失了」不带设置 → 用再早一条（WhatsApp 开聊）
      adsetSnap('a', 'c1', null, null, '2026-12-14T10:00:00Z'),
      adsetSnap('a', 'c1', 'WHATSAPP', 'CONVERSATIONS', '2026-12-10T10:00:00Z'),
      // b：私信里的表单，两可 → 按客户配置的主结果（留资）
      adsetSnap('b', 'c2', 'MESSENGER', 'LEAD_GENERATION', '2026-12-12T10:00:00Z'),
      // 太早的一条不读
      adsetSnap('b', 'c2', 'WEBSITE', 'OFFSITE_CONVERSIONS', '2026-10-01T10:00:00Z'),
      // 别家客户同名的组不读
      { ...adsetSnap('s1', 'c9', 'WHATSAPP', 'CONVERSATIONS', '2026-12-14T11:00:00Z'), client_id: OTHER },
    ],
    ad_strategy_configs: [
      { client_id: CLIENT, primary_result: 'lead' },
      { client_id: OTHER, primary_result: 'messaging_started' },
    ],
    client_automation_policies: [
      frameRow(),
      { ...frameRow(), action_key: 'ads.pause_adset', metadata: { not: 'a frame' } },
      { ...frameRow(), client_id: OTHER, metadata: { currency: 'AUD' } },
    ],
  }
}

function adsetSnap(id: string, campaign: string, destination: string | null, goalKey: string | null, at: string) {
  return { client_id: CLIENT, level: 'adset', entity_id: id, campaign_id: campaign, destination_type: destination, optimization_goal: goalKey, captured_at: at }
}

/** 假的框（数跟任何真客户无关） */
function frameRow(over: Record<string, unknown> = {}) {
  return {
    client_id: CLIENT, action_key: 'client_frame.ads', mode: 'require_approval',
    effective_from: '2026-12-01T00:00:00Z', effective_to: null,
    metadata: {
      currency: 'NZD',
      monthly_cap: { amount: 8000, channels: ['meta', 'google_search', 'youtube'] },
      max_cost_per_qualified: { amount: 300, judged_channels: ['meta'] },
      no_touch: ['测试用：不许碰的一件事'], trial_budget: 0, decided_by: '测试', decided_on: '2026-12-01',
    },
    ...over,
  }
}

beforeEach(() => {
  autoFetch.mockReset()
  autoFetch.mockResolvedValue({ ok: true, value: 23, source: 'auto.meta_leads', snapshot_date: YESTERDAY, label: '' })
  followupLoad.mockReset()
  followupLoad.mockResolvedValue({ input: FOLLOWUP, waiting: [] })
  google.resolve.mockReset().mockResolvedValue({ customer_id: '1112223333', source: 'clients_table' })
  google.creds.mockReset().mockReturnValue({ customerId: '1112223333' })
  google.fetch.mockReset().mockResolvedValue({ ok: true, spend: GOOGLE_SPEND })
})

describe('读数（对着假库真跑查询）', () => {
  it('🔴 只读、每条查询都按这家客户过滤；别家客户的行一行没用上', async () => {
    const fake = makeRecordingSupabase(db())
    const f = await loadHeadFacts(fake.client as never, CLIENT, NOW)
    expect(fake.ops.every(o => o.op === 'select')).toBe(true)
    for (const o of fake.ops) expect(o.filters, o.table).toContainEqual({ op: 'eq', col: 'client_id', val: CLIENT })
    expect([f.today, f.dataThrough]).toEqual([TODAY, YESTERDAY])
    expect(f.patrol.usable && f.patrol.problems.map(d => d.code)).toEqual(['D3'])
    expect(f.patrol.qualified.ok).toBe(true)
    expect(f.goal.ok && f.goal.value.id).toBe('g-active')
    expect(f.resultsActual).toEqual({ ok: true, value: 23 })
    expect(autoFetch).toHaveBeenCalledWith(fake.client, CLIENT, 'leads_count', { goalPeriod: { period_start: '2026-12-01', period_end: YESTERDAY }, now: NOW })
    expect(f.spend.ok && f.spend.value.byDay['2026-12-14']).toBe(100.5)
    expect(f.spend.ok && f.spend.value.to).toBe(YESTERDAY)
    expect(f.currency).toEqual({ ok: true, value: 'NZD' })
    expect(f.zeroSpendDay).toBeNull()
    expect(f.followup).toEqual({ ...FOLLOWUP, aiCatalogue: 0 })
    expect(followupLoad).toHaveBeenCalledWith(fake.client, CLIENT, NOW)
    expect(f.googleSpend).toEqual({ ok: true, value: GOOGLE_SPEND })
    expect(google.fetch).toHaveBeenCalledWith({ customerId: '1112223333' }, '2026-12-01', YESTERDAY)
    expect(f.adsetSpend.ok && f.adsetSpend.value.byAdset.s1['2026-12-14']).toBe(999)
    expect(f.adsetSpend.ok && [f.adsetSpend.value.from, f.adsetSpend.value.to]).toEqual(['2026-11-05', YESTERDAY])
    expect(f.adsetTypes).toEqual({ ok: true, value: {
      a: { campaignId: 'c1', resultType: 'messaging_started' },
      b: { campaignId: 'c2', resultType: 'lead' },
      s1: { campaignId: 'c1', resultType: 'lead' },
    } })
    expect(f.frame.ok && f.frame.value).toMatchObject({ currency: 'NZD', monthlyCap: { amount: 8000 }, maxCostPerQualified: { amount: 300, judgedChannels: ['meta'] }, aiActsInside: false })
  })

  it('没配框 → 框是「没定」（null），不是读不到', async () => {
    const d = db()
    d.client_automation_policies = d.client_automation_policies.filter(r => r.client_id !== CLIENT)
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.frame).toEqual({ ok: true, value: null })
  })

  it('客户没配主结果 → 私信里的表单按开聊算（不猜成留资）', async () => {
    const d = db()
    d.ad_strategy_configs = []
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.adsetTypes.ok && f.adsetTypes.value.b).toEqual({ campaignId: 'c2', resultType: 'messaging_started' })
  })

  it('线索跟进：还在等的人里，留资之后收过目录信（发出或结果未知）的才算 AI 已接；只查这家客户', async () => {
    followupLoad.mockResolvedValue({
      input: { ...FOLLOWUP, inWindow: 3 },
      waiting: [
        { contactId: 'p1', leadAt: '2026-12-12T00:00:00Z' },
        { contactId: 'p2', leadAt: '2026-12-12T00:00:00Z' },
        { contactId: 'p3', leadAt: '2026-12-13T00:00:00Z' },
      ],
    })
    const d = db()
    d.crm_email_send_receipts = [
      { client_id: CLIENT, contact_id: 'p1', template_key: 'catalogue_v1', outcome: 'sent', created_at: '2026-12-14T08:20:00Z' },
      { client_id: CLIENT, contact_id: 'p2', template_key: 'catalogue_v1', outcome: 'blocked', created_at: '2026-12-14T08:20:00Z' },
      { client_id: CLIENT, contact_id: 'p3', template_key: 'catalogue_v1', outcome: 'sent', created_at: '2026-12-12T08:20:00Z' },
      { client_id: OTHER, contact_id: 'p2', template_key: 'catalogue_v1', outcome: 'sent', created_at: '2026-12-14T08:20:00Z' },
    ]
    const fake = makeRecordingSupabase(d)
    const f = await loadHeadFacts(fake.client as never, CLIENT, NOW)
    expect(f.followup).toEqual({ ...FOLLOWUP, inWindow: 3, aiCatalogue: 1 })
    for (const o of fake.ops.filter(x => x.table === 'crm_email_send_receipts')) expect(o.filters).toContainEqual({ op: 'eq', col: 'client_id', val: CLIENT })
  })

  it('🔴 谷歌读不通 → 写原因，不当 0；框里没有谷歌那两样 → 根本不问谷歌', async () => {
    google.resolve.mockResolvedValue({ customer_id: null, source: 'none' })
    expect((await loadHeadFacts(makeRecordingSupabase(db()).client as never, CLIENT, NOW)).googleSpend).toEqual({ ok: false, reason: '这家客户的谷歌广告账户没接进 ME' })
    google.resolve.mockResolvedValue({ customer_id: '1112223333', source: 'clients_table' })
    google.creds.mockReturnValue(null)
    expect((await loadHeadFacts(makeRecordingSupabase(db()).client as never, CLIENT, NOW)).googleSpend).toEqual({ ok: false, reason: '服务器没配谷歌广告接口' })
    google.creds.mockReturnValue({ customerId: '1112223333' })
    google.fetch.mockResolvedValue({ ok: false, status: 403, reason: 'USER_PERMISSION_DENIED' })
    expect((await loadHeadFacts(makeRecordingSupabase(db()).client as never, CLIENT, NOW)).googleSpend).toEqual({ ok: false, reason: '谷歌广告接口没读成：USER_PERMISSION_DENIED' })
    google.fetch.mockClear()
    const d = db()
    d.client_automation_policies = d.client_automation_policies.map(r => (r.client_id === CLIENT ? { ...r, metadata: { ...(r.metadata as Record<string, unknown>), monthly_cap: { amount: 8000, channels: ['meta'] } } } : r))
    const metaOnly = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(metaOnly.googleSpend).toBeUndefined()
    expect(google.fetch).not.toHaveBeenCalled()
  })

  it('🔴 线索跟进读不到（抛错）→ 记成「读不到」，不让整份早报出不来', async () => {
    followupLoad.mockRejectedValue(new Error('crm down'))
    const f = await loadHeadFacts(makeRecordingSupabase(db()).client as never, CLIENT, NOW)
    expect(f.followup).toEqual({ unreadable: true, groups: [], inWindow: 0, outsideWindow: 0, rateWithin24h: null })
  })

  it('🔴 巡察停了好几天 → 数据截止日跟着花费走（最后有花费那天），不假装是昨天', async () => {
    const d = db()
    d.ads_growth_states = d.ads_growth_states.map(r => (r.client_id === CLIENT && r.date === YESTERDAY ? { ...r, date: '2026-12-08' } : r))
    d.ad_daily_insights = d.ad_daily_insights.filter(r => String(r.insight_date) <= '2026-12-12')
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.patrol.usable).toBe(false)
    expect(f.dataThrough).toBe('2026-12-12')
    expect(autoFetch).toHaveBeenCalledWith(expect.anything(), CLIENT, 'leads_count', { goalPeriod: { period_start: '2026-12-01', period_end: '2026-12-12' }, now: NOW })
  })

  it('昨天全客户花费 0（巡察数据齐、在目标期内）→ 记下那一天', async () => {
    const d = db()
    d.ad_daily_insights = d.ad_daily_insights.filter(r => r.insight_date !== YESTERDAY)
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.zeroSpendDay).toBe(YESTERDAY)
  })

  it('🔴 目标期今天才开始 → 不去数结果，直接写原因', async () => {
    const d = db()
    d.goals = [goalRow({ period_start: TODAY })]
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.resultsActual).toEqual({ ok: false, reason: '目标期今天才开始，还没有一天的广告数据' })
    expect(autoFetch).not.toHaveBeenCalled()
  })

  it('🔴 目标期昨天开始、巡察还停在前天 → 说清数据还没跟上，不说「今天才开始」', async () => {
    const d = db()
    d.goals = [goalRow({ period_start: YESTERDAY })]
    d.ads_growth_states = d.ads_growth_states.map(r => (r.client_id === CLIENT && r.date === YESTERDAY ? { ...r, date: '2026-12-13' } : r))
    const f = await loadHeadFacts(makeRecordingSupabase(d).client as never, CLIENT, NOW)
    expect(f.dataThrough).toBe('2026-12-13')
    expect(f.resultsActual).toEqual({ ok: false, reason: '目标期 12-14 才开始，广告数据只到 12-13，还没有目标期里的数' })
    expect(autoFetch).not.toHaveBeenCalled()
  })

  it('结果数读不到 → 写原因，不写 0', async () => {
    autoFetch.mockResolvedValue({ ok: false, reason: 'ad_daily_insights read failed', unknown: true })
    const f = await loadHeadFacts(makeRecordingSupabase(db()).client as never, CLIENT, NOW)
    expect(f.resultsActual).toEqual({ ok: false, reason: '广告结果读不到（ad_daily_insights read failed）' })
  })
})

describe('巡察那一行', () => {
  const row = (date: string, payload: unknown = {}) => ({ date, payload, data_completeness: 'complete' })

  it('没有行 / 太旧 → 不能用，说清楚', () => {
    expect(patrolFromRow(null, YESTERDAY)).toMatchObject({ usable: false, note: '巡察还没出过结果' })
    expect(patrolFromRow(row('2026-12-12'), YESTERDAY)).toMatchObject({ usable: false, note: '巡察最新一行是 12-12 的，太旧了' })
  })

  it('晚一天 → 能用，注明用的是哪天的', () => {
    expect(patrolFromRow(row('2026-12-13'), YESTERDAY)).toMatchObject({ usable: true, note: '巡察今天还没出新的一行，用的是 12-13 的' })
  })

  it('🔴 日期比昨天还新 → 对不上，不用', () => {
    expect(patrolFromRow(row(TODAY), YESTERDAY)).toMatchObject({ usable: false, note: '巡察最新一行的日期（12-15）比昨天还新，对不上' })
  })

  it('数据不齐的一行 → 能用，但写明有的数可能偏少', () => {
    const p = patrolFromRow({ date: YESTERDAY, payload: {}, data_completeness: 'partial' }, YESTERDAY)
    expect([p.usable, p.completeness, p.note]).toEqual([true, 'partial', '巡察这一行数据不齐，有的数可能偏少'])
  })

  it('数据截止日：巡察能用用巡察那天；不能用就用最后有花费那天；都没有 → null', () => {
    const spend = ok({ from: '2026-12-01', to: YESTERDAY, byDay: { '2026-12-10': 5, '2026-12-11': 0 } })
    expect(dataThroughOf(patrol(), spend)).toBe(YESTERDAY)
    expect(dataThroughOf(patrol({ usable: false, date: '2026-12-08' }), spend)).toBe('2026-12-11')
    expect(dataThroughOf(patrol({ usable: false }), no('读不到'))).toBeNull()
  })

  it('成绩单没算成 / 合格客人没读成 → 合格客人那块写原因', () => {
    expect(patrolFromRow(row(YESTERDAY, { scorecard: { error: 'boom' } }), YESTERDAY).qualified).toEqual({ ok: false, reason: '成绩单没算成：boom' })
    expect(patrolFromRow(row(YESTERDAY, { scorecard: { units: [], qualified: { error: 'crm down' } } }), YESTERDAY).qualified).toEqual({ ok: false, reason: '合格客人没读成：crm down' })
    expect(patrolFromRow(row(YESTERDAY, { scorecard: { units: [] } }), YESTERDAY).qualified).toEqual({ ok: false, reason: '巡察这一行没带合格客人那块' })
  })
})

describe('挑目标卡 / 币种 / 没花钱那天', () => {
  const base = goalRow()

  it('生效中优先；只认按广告结果算的；占位卡、往下降的、没目标数的不要', () => {
    expect(pickGoalCard([goalRow({ id: 'd', status: 'draft' }), base]).ok && (pickGoalCard([goalRow({ id: 'd', status: 'draft' }), base]) as { value: { id: string } }).value.id).toBe('g-active')
    const draftOnly = pickGoalCard([goalRow({ id: 'd', status: 'draft', primary_metric_key: 'messaging_started' })])
    expect(draftOnly.ok && [draftOnly.value.id, draftOnly.value.status]).toEqual(['d', 'draft'])
    const asText = pickGoalCard([goalRow({ baseline_value: '0', target_value: '80', budget_amount: '2000' })])
    expect(asText.ok && [asText.value.baseline, asText.value.target, asText.value.budget]).toEqual([0, 80, 2000])
    for (const bad of [{ primary_metric_key: 'signups_count' }, { title: '[Migration] Unassigned Backlog' }, { target_direction: 'decrease' }, { target_value: 0 }, { target_value: 'abc' }]) {
      expect(pickGoalCard([goalRow(bad)])).toEqual({ ok: false, reason: '这个月没有按广告结果（留资或开聊）算的目标卡' })
    }
  })

  it('币种：每个账户取最新；花过钱的账户缺币种或币种不一样 → 不合计', () => {
    const rows = [{ ad_account_id: 'a', currency: 'NZD' }, { ad_account_id: 'a', currency: 'AUD' }, { ad_account_id: 'b', currency: 'NZD' }]
    expect(pickCurrency(rows, ['a', 'b'])).toEqual({ ok: true, value: 'NZD' })
    expect(pickCurrency(rows, ['a', 'c'])).toEqual({ ok: false, reason: '有 1 个花过钱的广告账户读不到币种' })
    expect(pickCurrency([...rows, { ad_account_id: 'c', currency: 'USD' }], ['a', 'c'])).toEqual({ ok: false, reason: '广告账户币种不一样（NZD、USD），合计不了' })
    expect(pickCurrency([], [])).toEqual({ ok: false, reason: '近 30 天没有广告账户快照，不知道币种' })
  })

  it('没花钱那天只在：巡察是昨天的、数据齐、昨天在目标期内、读到的花费是 0', () => {
    const spend = ok({ from: '2026-12-01', to: YESTERDAY, byDay: { '2026-12-13': 50 } })
    expect(zeroSpendDayOf(ok(goal()), patrol(), spend, YESTERDAY)).toBe(YESTERDAY)
    expect(zeroSpendDayOf(ok(goal()), patrol({ completeness: 'partial' }), spend, YESTERDAY)).toBeNull()
    expect(zeroSpendDayOf(ok(goal()), patrol({ date: '2026-12-13' }), spend, YESTERDAY)).toBeNull()
    expect(zeroSpendDayOf(ok(goal({ periodStart: TODAY })), patrol(), spend, YESTERDAY)).toBeNull()
    expect(zeroSpendDayOf(ok(goal()), patrol(), no('读不到'), YESTERDAY)).toBeNull()
    expect(zeroSpendDayOf(ok(goal()), patrol(), ok({ from: '2026-12-01', to: YESTERDAY, byDay: { [YESTERDAY]: 3 } }), YESTERDAY)).toBeNull()
  })
})

describe('每个组算哪种结果', () => {
  const snap = (id: string, destination: string | null, goalKey: string | null, campaign = 'c1') => ({ entity_id: id, campaign_id: campaign, destination_type: destination, optimization_goal: goalKey, captured_at: '' })

  it('按最新一条带设置的快照判；不带设置的跳过；播放量、官网点击判成 null', () => {
    const rows = [
      snap('x', null, null), snap('x', 'ON_AD', 'LEAD_GENERATION'), snap('x', 'WHATSAPP', 'CONVERSATIONS'),
      snap('v', null, 'THRUPLAY', 'c2'), snap('w', 'WEBSITE', 'LINK_CLICKS', 'c3'),
    ]
    expect(adsetTypesFrom(rows, 'lead')).toEqual({
      x: { campaignId: 'c1', resultType: 'lead' },
      v: { campaignId: 'c2', resultType: null },
      w: { campaignId: 'c3', resultType: null },
    })
  })

  it('要判的组 = 在花钱的组 + 合格客人记在组上的；没花钱、没合格客人的组不判', () => {
    const spend = ok(adsetSpendFacts('2026-12-01', YESTERDAY, { a: 10, zero: 0, s9: 5 }))
    expect(adsetIdsToType(spend, patrol())).toEqual(['a', 'b', 's9'])
    expect(adsetIdsToType(no('读不到'), patrol({ qualified: no('没读成') }))).toEqual([])
  })
})

describe('涨粉组', () => {
  it('优化目标是主页涨粉 → 标成涨粉组（结果种类不算留资也不算开聊）；别的组不带这个标记', () => {
    const rows = [
      { entity_id: 'pl', campaign_id: 'c1', destination_type: 'ON_PAGE', optimization_goal: 'PAGE_LIKES', captured_at: '' },
      { entity_id: 'x', campaign_id: 'c2', destination_type: 'ON_AD', optimization_goal: 'LEAD_GENERATION', captured_at: '' },
    ]
    expect(adsetTypesFrom(rows, 'lead')).toEqual({
      pl: { campaignId: 'c1', resultType: null, pageLikes: true },
      x: { campaignId: 'c2', resultType: 'lead' },
    })
  })

  it('认出来的涨粉组；种类读不到 → 一个也不认', () => {
    expect(pageLikesAdsetIds(ok({ z: { campaignId: null, resultType: null, pageLikes: true }, a: { campaignId: null, resultType: 'lead' }, b: { campaignId: null, resultType: null, pageLikes: true } }))).toEqual(['b', 'z'])
    expect(pageLikesAdsetIds(no('读不到'))).toEqual([])
  })

  it('🔴 没有涨粉组 → 不多查一次库，早报不出这一行', async () => {
    const fake = makeRecordingSupabase(db())
    const f = await loadHeadFacts(fake.client as never, CLIENT, NOW)
    expect(f.pageLikes).toBeUndefined()
    expect(fake.ops.filter(o => o.table === 'ad_daily_insights' && o.filters.some(x => x.op === 'in'))).toEqual([])
  })

  it('🔴 有涨粉组 → 只读这家客户这几个组的花费和 Meta 报的新增粉丝；动作读不到的那天记成 null，不是 0', async () => {
    const d = db()
    d.ad_entity_snapshots.push(adsetSnap('pl', 'c1', 'ON_PAGE', 'PAGE_LIKES', '2026-12-14T10:00:00Z'))
    for (let day = 1; day <= 14; day++) {
      const date = `2026-12-${String(day).padStart(2, '0')}`
      const actions = day === 13 ? null : [{ action_type: 'like', value: '4' }, { action_type: 'post_engagement', value: '90' }]
      d.ad_daily_insights.push({ client_id: CLIENT, ad_account_id: 'act_1', level: 'adset', entity_id: 'pl', insight_date: date, spend: '30', actions })
      d.ad_daily_insights.push({ client_id: OTHER, ad_account_id: 'act_9', level: 'adset', entity_id: 'pl', insight_date: date, spend: 999, actions: [{ action_type: 'like', value: '999' }] })
    }
    const fake = makeRecordingSupabase(d)
    const f = await loadHeadFacts(fake.client as never, CLIENT, NOW)
    expect(fake.ops.every(o => o.op === 'select')).toBe(true)
    for (const o of fake.ops) expect(o.filters, o.table).toContainEqual({ op: 'eq', col: 'client_id', val: CLIENT })
    expect(f.adsetTypes.ok && f.adsetTypes.value.pl).toEqual({ campaignId: 'c1', resultType: null, pageLikes: true })
    expect(f.pageLikes?.ok && f.pageLikes.value.byAdset.pl['2026-12-14']).toEqual({ spend: 30, likes: 4 })
    expect(f.pageLikes?.ok && f.pageLikes.value.byAdset.pl['2026-12-13']).toEqual({ spend: 30, likes: null })
    expect(f.pageLikes?.ok && Object.keys(f.pageLikes.value.byAdset)).toEqual(['pl'])
  })
})
