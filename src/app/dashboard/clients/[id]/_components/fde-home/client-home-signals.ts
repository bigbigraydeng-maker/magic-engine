import type { StatusTone } from '@/components/ui/me-theme'

export type TodayActionPriority = 'high' | 'normal'

export interface TodayAction {
  id: string
  priority: TodayActionPriority
  title: string
  description: string
  href: string
  cta: string
}

export interface HomeStatusCard {
  label: string
  value: string
  sub: string
  tone: StatusTone
  href: string
  linkLabel: string
}

export interface ClientHomeSignals {
  loading: boolean
  headline: string
  updatedAt: string | null
  cards: HomeStatusCard[]
  todayActions: TodayAction[]
}

type AdVerdict = 'healthy' | 'watch' | 'alert' | 'insufficient_history' | 'paused'

const VERDICT_TONE: Record<AdVerdict, StatusTone> = {
  alert: 'rej',
  watch: 'exec',
  healthy: 'track',
  insufficient_history: 'attn',
  paused: 'attn',
}

export function toneForAdVerdict(v: string | null | undefined): StatusTone {
  if (!v || !(v in VERDICT_TONE)) return 'attn'
  return VERDICT_TONE[v as AdVerdict]
}

export function summarizeLiveSpend(accounts: Array<{ active?: Array<{ spendToday: number | null; dailyBudget: number | null }> }>): {
  spend: number | null
  budget: number | null
} {
  let spend = 0
  let budget = 0
  let spendKnown = false
  let budgetKnown = false
  for (const acc of accounts) {
    for (const row of acc.active ?? []) {
      if (row.spendToday != null) {
        spend += row.spendToday
        spendKnown = true
      }
      if (row.dailyBudget != null) {
        budget += row.dailyBudget
        budgetKnown = true
      }
    }
  }
  return { spend: spendKnown ? spend : null, budget: budgetKnown ? budget : null }
}

export function executionProgressTone(done: number, open: number): StatusTone {
  if (open === 0) return 'track'
  const ratio = done / Math.max(done + open, 1)
  if (ratio >= 0.55) return 'track'
  if (ratio >= 0.35) return 'exec'
  return 'rej'
}

export function fmtHomeMoney(n: number | null, currency = 'NZD'): string {
  if (n == null) return '—'
  return `$${n.toFixed(0)} ${currency}`
}

type HealthLatest = { headline?: string; overall_verdict?: string; insight_date?: string }

export function adCardSpendFromLive(
  healthLatest: HealthLatest | null | undefined,
  live: { view?: { accounts?: Parameters<typeof summarizeLiveSpend>[0]; readAtIso?: string } } | null | undefined,
): { spendLine: string; tone: StatusTone; readAtIso: string | null } {
  let spendLine = healthLatest?.headline ?? '打开广告健康看详情'
  let tone = toneForAdVerdict(healthLatest?.overall_verdict)
  let readAtIso: string | null = null
  if (live?.view) {
    if (live.view.readAtIso) readAtIso = live.view.readAtIso
    const sums = summarizeLiveSpend(live.view.accounts ?? [])
    if (sums.spend != null && sums.budget != null) {
      spendLine = `今天 ${fmtHomeMoney(sums.spend)} / 日预算约 ${fmtHomeMoney(sums.budget)}`
    } else if (sums.spend != null) {
      spendLine = `今天已花 ${fmtHomeMoney(sums.spend)}`
    }
    if (healthLatest?.overall_verdict === 'alert') tone = 'rej'
  }
  return { spendLine, tone, readAtIso }
}
