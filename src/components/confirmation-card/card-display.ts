import type { BudgetCardOutcome, BudgetOutcomeState } from '@/lib/action-submission/budget-outcome'
import type { CardStatus } from '@/lib/confirmation-card/view'

export const STATUS_CHIP_LABEL: Record<CardStatus, string> = {
  waiting: '待确认',
  confirmed: '已确认（还没开始做）',
  declined: '不做',
  expired: '已过期',
  voided: '已作废',
}

const DEADLINE_RE = /请在\s*(\d+)月(\d+)日\s*(\d{1,2}):(\d{2})/

export function touchesMetaAds(what: string): boolean {
  return !what.startsWith('记下')
}

export function expiryBadgeText(expiresLabel: string): string {
  if (/23:59/.test(expiresLabel)) {
    return '今天 23:59 前有效（新西兰时间）'
  }
  const match = DEADLINE_RE.exec(expiresLabel)
  if (!match) return '30 分钟内有效'
  const now = new Date()
  const year = now.getFullYear()
  const month = Number(match[1]) - 1
  const day = Number(match[2])
  const hour = Number(match[3])
  const minute = Number(match[4])
  const deadline = new Date(year, month, day, hour, minute, 0, 0)
  if (deadline.getTime() < now.getTime() - 12 * 60 * 60 * 1000) {
    deadline.setFullYear(year + 1)
  }
  const remainingMs = deadline.getTime() - now.getTime()
  const mins = Math.max(0, Math.ceil(remainingMs / 60_000))
  return `30 分钟内有效 · 还剩 ${mins} 分钟`
}

export function isMutedStatus(status: CardStatus): boolean {
  return status === 'expired' || status === 'voided'
}

export function addCreativeChipClass(chip: string): string {
  if (chip === '已做完') return 'bg-emerald-100 text-emerald-900'
  if (chip === '没做成') return 'bg-red-100 text-red-900'
  return 'bg-sky-100 text-sky-900'
}

/** Filter buttons count cards; whether each one is done is written on the card itself. */
export const FILTER_LABEL: Record<CardStatus, string> = { ...STATUS_CHIP_LABEL, confirmed: '已确认' }

export const BUDGET_OUTCOME_CHIP: Record<BudgetOutcomeState, string> = {
  done: '已改好',
  failed: '没有确认改成',
  working: '正在改',
  unknown: '还不能确定',
}

export function budgetOutcomeClass(state: BudgetOutcomeState): string {
  if (state === 'done') return 'bg-emerald-100 text-emerald-900'
  if (state === 'failed') return 'bg-red-100 text-red-900'
  return 'bg-amber-100 text-amber-900'
}

export function visibleStatusChip(card: {
  status: CardStatus
  addCreativeStatusChip?: string | null
  budgetOutcome?: BudgetCardOutcome | null
}): string {
  if (card.budgetOutcome) return BUDGET_OUTCOME_CHIP[card.budgetOutcome.state]
  return card.addCreativeStatusChip?.trim() || STATUS_CHIP_LABEL[card.status]
}
