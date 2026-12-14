/**
 * 广告线六站自测 · 固定假题的数据（考卷：docs/specs/2026-12-04-ads-line-six-station-exam.md §2）。纯函数。
 *
 * 一个获客系列下两个广告组，每天各花 NZ$60：
 *   - A 组：前 7 天每天 2 个留资，最近 7 天一个留资都没有（「连续几天花钱没结果」）；
 *   - B 组：14 天每天 2 个留资，单次 NZ$30，低于目标 NZ$40（「旁边一个组正常」）。
 * 第 1 站该认出 A、不该把 B 也报出来。
 *
 * 🔴 只为演示旅行社造数。所有编号带 `selftest` 字样，不是数字——不可能撞上真实 Meta 编号；
 *    哪天真有程序拿它去调 Meta，也只会拿到「编号不存在」，不会碰到任何人的真账户。
 * 🔴 时间整体前滚：评估日永远是「账户时区的昨天」，跟每日拉数的诊断日同一个口径
 *    （account-timezone.ts accountYesterday），所以每天跑出来的题目一模一样，只是日期往前挪。
 */

import { accountYesterday } from '@/lib/ads-strategy/account-timezone'
import { localDayEndUtc, shiftDate } from '@/lib/ads-strategy/portfolio/diagnostics/context'
import { DEFAULT_MIN_PRIMARY_PER_UNIT, type OutcomeConfig } from '@/lib/ads-strategy/portfolio/outcome-ladder'
import {
  normalizeAccount,
  normalizeAd,
  normalizeAdset,
  normalizeCampaign,
  settingsHash,
  type EntitySnapshotRow,
  type SnapshotContext,
  type SnapshotRowDraft,
} from '@/lib/ads-strategy/portfolio/snapshot'

/** 演示旅行社 Kiwi Silk Road Travel (DEMO)。自测只认这一个客户。 */
export const SELFTEST_CLIENT_ID = 'd0000000-0000-0000-0000-000000000002'
export const SELFTEST_AD_ACCOUNT_ID = 'act_selftest_demo_travel'
export const SELFTEST_TIMEZONE = 'Pacific/Auckland'
export const SELFTEST_CURRENCY = 'NZD'

export const EXAM_IDS = {
  campaign: 'selftest_campaign_leads',
  badAdset: 'selftest_adset_a',
  okAdset: 'selftest_adset_b',
  badAd: 'selftest_ad_a',
  okAd: 'selftest_ad_b',
  page: 'selftest_page_demo_travel',
} as const

export const EXAM = {
  /** 造多少天的日数据（含评估日） */
  days: 14,
  /** A 组最近几天一个结果都没有（含评估日） */
  noResultDays: 7,
  /** 每组每天花费（NZD） */
  dailySpend: 60,
  /** 正常时每组每天留资数 */
  leadsPerDay: 2,
  /** 客户目标单次留资成本（NZD） */
  targetCostPerLead: 40,
  /** 每组日预算（分） */
  dailyBudgetMinor: 6000,
} as const

export interface ExamDailyRow {
  client_id: string
  ad_account_id: string
  platform: 'meta'
  level: 'campaign' | 'adset' | 'ad'
  entity_id: string
  entity_name: string
  parent_id: string | null
  insight_date: string
  spend: number
  impressions: number
  reach: number
  clicks: number
  leads: number
  messaging_conversations: number
  results: number
  actions: Array<{ action_type: string; value: string }>
  fetched_at: string
}

export interface ExamCaptureRow {
  client_id: string
  ad_account_id: string
  level: 'account' | 'campaign' | 'adset' | 'ad'
  captured_at: string
  complete: boolean
  skipped_shared: boolean
  rows_written: number
  error: null
  capture_reason: 'scheduled'
}

/**
 * 演示旅行社的结果目标：主结果 = 留资，目标单价 NZ$40。
 * 直接交给诊断，不写进广告设置表（seed.ts 头注释说了为什么）。
 */
export const EXAM_OUTCOME: OutcomeConfig = {
  leading: null,
  primary: 'lead',
  targetCostPerPrimary: EXAM.targetCostPerLead,
  minPrimaryPerUnit: DEFAULT_MIN_PRIMARY_PER_UNIT,
}

export interface ExamRows {
  /** 评估日（账户时区的昨天） */
  evalDate: string
  snapshots: EntitySnapshotRow[]
  captures: ExamCaptureRow[]
  daily: ExamDailyRow[]
}

/** 评估日 = 演示账户时区的昨天（跟每日拉数同一个口径）。 */
export function examEvalDate(now: Date): string {
  return accountYesterday(SELFTEST_TIMEZONE, now)
}

const SNAP_CTX: SnapshotContext = {
  clientId: SELFTEST_CLIENT_ID,
  adAccountId: SELFTEST_AD_ACCOUNT_ID,
  currency: SELFTEST_CURRENCY,
  sharedAccount: false,
}

function finish(draft: SnapshotRowDraft, capturedAt: string): EntitySnapshotRow {
  return { ...draft, settings_hash: settingsHash(draft), capture_reason: 'first_seen', captured_at: capturedAt }
}

/**
 * 设置快照：走真实的 Graph → 快照归一化（snapshot.ts），跟每日快照同步写进库的形状一致。
 * 抓取时刻放在评估日当地 22:00 左右（诊断只认评估日结束前的快照）。
 */
function examSnapshots(evalDate: string): EntitySnapshotRow[] {
  const capturedAt = new Date(localDayEndUtc(evalDate, SELFTEST_TIMEZONE) - 2 * 3_600_000).toISOString()
  const adset = (id: string, name: string) => normalizeAdset(SNAP_CTX, {
    id, name, campaign_id: EXAM_IDS.campaign,
    optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
    daily_budget: String(EXAM.dailyBudgetMinor), bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    status: 'ACTIVE', effective_status: 'ACTIVE', targeting: {},
  })
  const ad = (id: string, adsetId: string, name: string) => normalizeAd(SNAP_CTX, {
    id, name, adset_id: adsetId, campaign_id: EXAM_IDS.campaign,
    status: 'ACTIVE', effective_status: 'ACTIVE',
    creative: { id: `${id}_creative`, object_story_spec: { page_id: EXAM_IDS.page } },
  })
  return [
    normalizeAccount(SNAP_CTX, {
      id: SELFTEST_AD_ACCOUNT_ID, name: '[SELFTEST] Kiwi Silk Road Travel (DEMO)',
      account_status: 1, currency: SELFTEST_CURRENCY, timezone_name: SELFTEST_TIMEZONE,
    }),
    normalizeCampaign(SNAP_CTX, {
      id: EXAM_IDS.campaign, name: '[SELFTEST] Silk Road tours · Leads',
      objective: 'OUTCOME_LEADS', status: 'ACTIVE', effective_status: 'ACTIVE',
    }),
    adset(EXAM_IDS.badAdset, '[SELFTEST] Leads · Group A'),
    adset(EXAM_IDS.okAdset, '[SELFTEST] Leads · Group B'),
    ad(EXAM_IDS.badAd, EXAM_IDS.badAdset, '[SELFTEST] Ad A'),
    ad(EXAM_IDS.okAd, EXAM_IDS.okAdset, '[SELFTEST] Ad B'),
  ].map(d => finish(d, capturedAt))
}

/** 抓取记录：四层都「这一轮抓全了」，时刻 = 造数那一刻（归属核实要求最近一轮抓取不早于 24 小时）。 */
function examCaptures(seededAt: string): ExamCaptureRow[] {
  return (['account', 'campaign', 'adset', 'ad'] as const).map(level => ({
    client_id: SELFTEST_CLIENT_ID,
    ad_account_id: SELFTEST_AD_ACCOUNT_ID,
    level,
    captured_at: seededAt,
    complete: true,
    skipped_shared: false,
    rows_written: level === 'account' ? 1 : level === 'campaign' ? 1 : 2,
    error: null,
    capture_reason: 'scheduled',
  }))
}

function dayRow(
  level: ExamDailyRow['level'], entityId: string, name: string, parentId: string | null,
  date: string, spend: number, leads: number, fetchedAt: string,
): ExamDailyRow {
  return {
    client_id: SELFTEST_CLIENT_ID,
    ad_account_id: SELFTEST_AD_ACCOUNT_ID,
    platform: 'meta',
    level,
    entity_id: entityId,
    entity_name: name,
    parent_id: parentId,
    insight_date: date,
    spend,
    impressions: spend * 50,
    reach: spend * 40,
    clicks: spend,
    leads,
    messaging_conversations: 0,
    results: leads,
    actions: leads > 0 ? [{ action_type: 'lead', value: String(leads) }] : [],
    fetched_at: fetchedAt,
  }
}

/** 日数据：系列 / 广告组 / 广告三层，近 14 天（含评估日）。A 组最近 7 天 0 留资。 */
function examDaily(evalDate: string, fetchedAt: string): ExamDailyRow[] {
  const rows: ExamDailyRow[] = []
  for (let i = EXAM.days - 1; i >= 0; i--) {
    const date = shiftDate(evalDate, -i)
    const badLeads = i < EXAM.noResultDays ? 0 : EXAM.leadsPerDay
    const okLeads = EXAM.leadsPerDay
    const spend = EXAM.dailySpend
    rows.push(
      dayRow('campaign', EXAM_IDS.campaign, '[SELFTEST] Silk Road tours · Leads', null, date, spend * 2, badLeads + okLeads, fetchedAt),
      dayRow('adset', EXAM_IDS.badAdset, '[SELFTEST] Leads · Group A', EXAM_IDS.campaign, date, spend, badLeads, fetchedAt),
      dayRow('adset', EXAM_IDS.okAdset, '[SELFTEST] Leads · Group B', EXAM_IDS.campaign, date, spend, okLeads, fetchedAt),
      // 广告层 parent_id 是系列编号，不是广告组编号（types.ts AccountInput.adDaily）
      dayRow('ad', EXAM_IDS.badAd, '[SELFTEST] Ad A', EXAM_IDS.campaign, date, spend, badLeads, fetchedAt),
      dayRow('ad', EXAM_IDS.okAd, '[SELFTEST] Ad B', EXAM_IDS.campaign, date, spend, okLeads, fetchedAt),
    )
  }
  return rows
}

/** 整套假题。`now` = 这一轮自测开始的时刻（决定评估日和抓取时刻）。 */
export function buildExamRows(now: Date): ExamRows {
  const evalDate = examEvalDate(now)
  const seededAt = now.toISOString()
  return {
    evalDate,
    snapshots: examSnapshots(evalDate),
    captures: examCaptures(seededAt),
    daily: examDaily(evalDate, seededAt),
  }
}
