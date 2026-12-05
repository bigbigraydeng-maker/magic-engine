/**
 * 找人台账 · 断点规则（图纸 §3，考卷 §5）。每条规则对台账事实跑，不认名字、不认客户。
 * 只读：这里不写任何东西回广告平台。
 */

import type { AudienceLedger, Breakpoint, LedgerAudience, SignalTierInput } from './types'
import {
  B1_MAX_TIER_RATIO,
  B1_MIN_FIRST_TIER_30D,
  B1_MIN_TIER_RATIO,
  B1_NO_GAP_LOOKBACK_DAYS,
  B6_EXCLUSION_STALE_DAYS,
  QUALIFIED_SEED_LADDER_STAGES,
  QUALITY_LEAD_GOAL,
} from './thresholds'

/** 'YYYY-MM-DD' 加减天数，按 UTC 算，返回 'YYYY-MM-DD'。 */
export function shiftDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const ms = Date.UTC(y, m - 1, d) + deltaDays * 86_400_000
  const dt = new Date(ms)
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

const label = (a: { name: string | null; id: string }) => a.name ?? a.id

/** 账户编号给人看：尾号四位。 */
const accountLabel = (id: string) => `尾号 ${id.replace(/^act_/, '').slice(-4)} 的账户`

const isUploadedList = (a: LedgerAudience): boolean =>
  a.kind === 'customer_list' || a.kind === 'exclusion'

const uploadedLists = (ledger: AudienceLedger): LedgerAudience[] =>
  ledger.audiences.filter(isUploadedList)

/** 第一档之后，按顺序第一个落在合格区间里的档。 */
function findQualifyingTier(
  tiers: SignalTierInput[],
  firstCount: number,
): { tier: SignalTierInput; ratio: number } | null {
  for (const t of tiers.slice(1)) {
    const ratio = t.count30d / firstCount
    if (ratio >= B1_MIN_TIER_RATIO && ratio <= B1_MAX_TIER_RATIO) return { tier: t, ratio }
  }
  return null
}

function checkB1(ledger: AudienceLedger): Breakpoint | null {
  const { signals, adsets } = ledger
  // 「没有一个组照它找人」：组清单不全、或一个在用的组都没有，这句话都说不成
  if (ledger.adsetScope === 'partial' || adsets.length === 0) return null
  if (signals.mode !== 'live') return null
  if (signals.tiers.length < 2) return null
  const first = signals.tiers[0]
  if (first.count30d < B1_MIN_FIRST_TIER_30D) return null
  const hit = findQualifyingTier(signals.tiers, first.count30d)
  if (!hit) return null
  const cutoff = shiftDay(ledger.asOfDate, -B1_NO_GAP_LOOKBACK_DAYS)
  if (signals.jobMissedDays.some(d => d >= cutoff)) return null
  if (adsets.some(a => a.optimizationGoal === QUALITY_LEAD_GOAL)) return null

  const n = adsets.length
  const pct = Math.round(hit.ratio * 100)
  return {
    code: 'B1',
    title: '回报够格，但没有广告组照它找人',
    detail:
      `第一档「${first.eventName}」近 30 天 ${first.count30d} 条；` +
      `「${hit.tier.eventName}」${hit.tier.count30d} 条，占 ${pct}%；` +
      `近 ${B1_NO_GAP_LOOKBACK_DAYS} 天回报没断。` +
      `近 30 天花过钱或开着的 ${n} 个组没有一个按「合格线索最多」找人。` +
      `另一条要求「账户在商务账户名下」台账查不了，开之前要核。`,
    refs: [
      `signal:${first.eventName}`,
      `signal:${hit.tier.eventName}`,
      ...adsets.map(a => a.id),
    ],
  }
}

function checkB2(ledger: AudienceLedger): Breakpoint | null {
  const { signals } = ledger
  if (signals.mode === 'off') return null
  const missed = signals.jobMissedDays
  if (missed.length === 0) return null
  const shown = missed.slice(0, 8).join('、')
  const tail = missed.length > 8 ? '…' : ''
  const refs = signals.tiers.length > 0
    ? signals.tiers.map(t => `signal:${t.eventName}`)
    : ['ledger:signals']
  return {
    code: 'B2',
    title: '回报断过',
    detail:
      `近 30 天有 ${missed.length} 天每天回报任务没跑（${shown}${tail}）。` +
      `断过 7 天的那段，Facebook 永远补不回来。`,
    refs,
  }
}

function checkB3(ledger: AudienceLedger): Breakpoint | null {
  if (ledger.adsetScope === 'partial') return null
  const candidates = ledger.audiences.filter(
    a => a.kind === 'lookalike' && a.deliverable !== false && a.includedBy.length === 0 && !a.ownerUnverified,
  )
  if (candidates.length === 0) return null
  const names = candidates.map(label).join('、')
  const unreadable = candidates.filter(a => a.deliverable === null).length
  const extra = unreadable > 0 ? `其中 ${unreadable} 个状态读不到，先算进来。` : ''
  return {
    code: 'B3',
    title: '能投的相似人群没人用',
    detail: `${candidates.length} 个相似人群，近 30 天花过钱或开着的组都没在用：${names}。${extra}`,
    refs: candidates.map(a => a.id),
  }
}

function checkB4(ledger: AudienceLedger): Breakpoint | null {
  const qualified = ledger.audiences.filter(
    a =>
      a.registered &&
      a.registryStage !== null &&
      QUALIFIED_SEED_LADDER_STAGES.includes(a.registryStage) &&
      a.registryExclusion === false,
  )
  if (qualified.length > 0) return null
  return {
    code: 'B4',
    title: '没有照合格客人建的种子',
    detail:
      'ME 登记表里没有一份「已成交」级、不是只拿来排除的名单，所以也没有照合格客人找来的相似人群。' +
      'Facebook 不告诉我们名单里是谁，这一条只认 ME 登记表。',
    refs: ['ledger:registry'],
  }
}

function checkB5(ledger: AudienceLedger): Breakpoint | null {
  const uploadedIds = new Set(uploadedLists(ledger).map(a => a.id))
  const offenders = ledger.adsets.filter(
    a => !a.excludedAudienceIds.some(id => uploadedIds.has(id)),
  )
  if (offenders.length === 0) return null
  const names = offenders.map(label).join('、')
  return {
    code: 'B5',
    title: '广告组没排除已付款客人',
    detail:
      `${offenders.length} 个近 30 天花过钱或开着的组，排除里一份上传名单都没有：${names}。` +
      `排除「填过表的人」这种池子不算排除已付款的人。`,
    refs: offenders.map(a => a.id),
  }
}

function checkB6(ledger: AudienceLedger): Breakpoint | null {
  const stale = ledger.audiences
    .filter(a => a.kind === 'exclusion')
    .map(a => ({ a, days: a.updatedDaysAgo ?? a.ageDays }))
    .filter((x): x is { a: LedgerAudience; days: number } =>
      x.days !== null && x.days > B6_EXCLUSION_STALE_DAYS,
    )
  if (stale.length === 0) return null
  const parts = stale.map(x => `「${label(x.a)}」${x.days} 天没更新`).join('；')
  return {
    code: 'B6',
    title: '排除名单太久没更新',
    detail: `${parts}。超过 ${B6_EXCLUSION_STALE_DAYS} 天算旧，这个天数还没验证过。`,
    refs: stale.map(x => x.a.id),
  }
}

function checkB7(ledger: AudienceLedger): Breakpoint | null {
  if (ledger.adsetScope === 'partial') return null
  const lists = uploadedLists(ledger)
  if (lists.length === 0) return null
  const spending = ledger.spendingAccounts
  if (spending.length === 0) return null
  const spendingSet = new Set(spending)
  // 名单在花钱的账户里，或者在用的组已经用上了（别的账户共享过来的）→ 不算断
  if (lists.some(a => spendingSet.has(a.adAccountId) || a.includedBy.length > 0 || a.excludedBy.length > 0)) return null
  const listAccounts = Array.from(new Set(lists.map(a => a.adAccountId))).map(accountLabel).join('、')
  return {
    code: 'B7',
    title: '名单不在花钱的那个账户',
    detail:
      `上传名单都在${listAccounts}，近 30 天花钱的是${spending.map(accountLabel).join('、')}。` +
      `名单是账户级的，别的账户用不了。`,
    refs: [...lists.map(a => a.id), 'ledger:accounts'],
  }
}

function checkB8(ledger: AudienceLedger): Breakpoint | null {
  if (ledger.registryCount !== 0) return null
  return {
    code: 'B8',
    title: 'ME 名单登记表是空的',
    detail:
      '这个客户在 ME 的名单登记表里一行都没有，哪份名单是什么只能靠 Facebook 给的类型推。',
    refs: ['ledger:registry'],
  }
}

/** 对台账跑八条断点，按 B1..B8 排。 */
export function detectBreakpoints(ledger: AudienceLedger): Breakpoint[] {
  const checks: Array<(l: AudienceLedger) => Breakpoint | null> = [
    checkB1,
    checkB2,
    checkB3,
    checkB4,
    checkB5,
    checkB6,
    checkB7,
    checkB8,
  ]
  const out: Breakpoint[] = []
  for (const check of checks) {
    const hit = check(ledger)
    if (hit) out.push(hit)
  }
  return out
}
