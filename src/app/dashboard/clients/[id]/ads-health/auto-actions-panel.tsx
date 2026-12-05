'use client'

/**
 * 「自动处理记录」：最近 30 天经 ME 内核真实执行过的暂停 / 减预算，
 * 每条带改前改后、读回核对、改前 7 天和改后 7 天的数字。只读；客户自己看这页（403）不渲染。
 */

import React, { useEffect, useState } from 'react'
import { MePanel, MePill } from '@/components/ui/me-primitives'
import type { AutoActionRecord } from '@/lib/ads-strategy/auto-actions/records'
import {
  PLATFORM_WORDS,
  changeLine,
  effectLine,
  formatNzTime,
  initiatorLine,
  readbackLine,
  rollbackLine,
  windowLine,
} from '@/lib/ads-strategy/auto-actions/describe'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ready'; records: AutoActionRecord[]; truncated: boolean }

const OUTCOME_PILL = {
  done: { tone: 'track', text: '已执行' },
  failed: { tone: 'rej', text: '没改成' },
  in_progress: { tone: 'sched', text: '执行中' },
} as const

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-me-charcoal/60">{label}</dt>
      <dd className="mt-0.5 text-sm leading-snug text-me-charcoal">{children}</dd>
    </div>
  )
}

function RecordRow({ record }: { record: AutoActionRecord }) {
  const pill = OUTCOME_PILL[record.outcome]
  const readback = readbackLine(record)
  return (
    <li className="rounded-2xl border border-black/10 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <MePill tone={pill.tone}>{pill.text}</MePill>
        <span className="text-sm font-semibold text-me-charcoal">{record.label}</span>
        <span className="min-w-0 basis-56 flex-1 truncate text-sm text-me-charcoal/70" title={record.entityName ?? record.entityId}>
          {record.entityName ?? record.entityId}
        </span>
        <span className="text-xs text-me-charcoal/60">{PLATFORM_WORDS[record.platform]} · {formatNzTime(record.occurredAt)}</span>
      </div>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        <Fact label="改了什么">{changeLine(record)}</Fact>
        <Fact label="改完核对">
          <span className={readback.tone === 'bad' ? 'text-[#A3372D]' : undefined}>{readback.text}</span>
        </Fact>
        <Fact label="改前 7 天">{windowLine(record.before7d)}</Fact>
        <Fact label="效果">{effectLine(record)}</Fact>
        <Fact label="谁发起">{initiatorLine(record)}</Fact>
        <Fact label="撤回">{rollbackLine(record)}</Fact>
      </dl>
    </li>
  )
}

export function AutoActionsView({ state }: { state: LoadState }) {
  if (state.kind === 'loading' || state.kind === 'hidden') return null
  return (
    <section className="mb-6" aria-label="自动处理记录">
      <MePanel>
        <h3 className="font-display text-base font-semibold tracking-tight">自动处理记录</h3>
        <p className="mt-1 text-sm leading-relaxed text-me-charcoal/70">
          最近 30 天经本系统执行的暂停和减预算，时间按新西兰时间。留资和开聊分开数；投播放量、流量的广告组两样都是 0，只看花费。
        </p>
        {state.kind === 'error' && <p className="mt-3 text-sm text-me-charcoal/70">这次没读到记录，稍后刷新再看。</p>}
        {state.kind === 'ready' && state.records.length === 0 && (
          <p className="mt-3 text-sm text-me-charcoal/70">最近 30 天没有经本系统执行的暂停或减预算。</p>
        )}
        {state.kind === 'ready' && state.records.length > 0 && (
          <ul className="mt-4 grid gap-3">
            {state.records.map(r => <RecordRow key={r.runId} record={r} />)}
          </ul>
        )}
        {state.kind === 'ready' && state.truncated && (
          <p className="mt-2 text-xs text-me-charcoal/60">记录太多，这里只列最新的 {state.records.length} 条。</p>
        )}
      </MePanel>
    </section>
  )
}

export default function AutoActionsPanel({ clientId }: { clientId: string }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    let alive = true
    fetch(`/api/clients/${clientId}/ad-health/auto-actions`)
      .then(async (res): Promise<LoadState> => {
        if (res.status === 403) return { kind: 'hidden' }
        if (!res.ok) return { kind: 'error' }
        const json = (await res.json()) as { records?: unknown; truncated?: unknown }
        const records = Array.isArray(json.records) ? json.records as AutoActionRecord[] : []
        return { kind: 'ready', records, truncated: json.truncated === true }
      })
      .then((next) => { if (alive) setState(next) })
      .catch(() => { if (alive) setState({ kind: 'error' }) })
    return () => { alive = false }
  }, [clientId])

  return <AutoActionsView state={state} />
}
