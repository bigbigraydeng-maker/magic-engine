'use client'

import { useEffect, useState } from 'react'
import type { BudgetCardOutcome } from '@/lib/action-submission/budget-outcome'
import { BUDGET_OUTCOME_CHIP, budgetOutcomeClass } from './card-display'

/** `check` = the answer never came back, so the page is asking the server what happened. */
export type PendingAction = 'confirm' | 'decline' | 'check'

const SLOW_SECONDS = 40

function progressText(action: PendingAction, seconds: number): string {
  if (action === 'check') return '没收到回音，正在查有没有改成。请别重复点。'
  if (action === 'decline') return '正在记下「不做」。'
  if (seconds >= SLOW_SECONDS) return '比平时久，还在等结果。请别关页面，也别重复点。'
  return '正在处理，一般要 20 秒左右。请别关页面，也别重复点。'
}

export function CardProgress({ action }: { action: PendingAction }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-900">
      <span
        aria-hidden
        className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-amber-900/30 border-t-amber-900 motion-reduce:animate-none"
      />
      <span role="status">{progressText(action, seconds)}</span>
      {seconds > 0 ? <span aria-hidden className="ml-auto shrink-0 font-normal tabular-nums">已等 {seconds} 秒</span> : null}
    </div>
  )
}

export function CardOutcome({ outcome }: { outcome: BudgetCardOutcome }) {
  return (
    <div
      role={outcome.state === 'failed' ? 'alert' : 'status'}
      data-outcome={outcome.state}
      className={`mt-3 rounded-xl px-4 py-3 text-sm ${budgetOutcomeClass(outcome.state)}`}
    >
      <p className="text-base font-bold">{BUDGET_OUTCOME_CHIP[outcome.state]}</p>
      <p className="mt-1">{outcome.line}</p>
    </div>
  )
}
