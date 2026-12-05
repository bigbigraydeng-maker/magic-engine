'use client'

/**
 * 「自动处理记录」：最近 30 天经 ME 内核真实执行过的暂停 / 减预算，
 * 每条带改前改后、读回核对、改前 7 天和改后 7 天的数字（原「改完后的成绩」一节已并进来）。
 * 客户自己看这页（403）不渲染。
 *
 * 撤回（PM 2026-12-06 回「允许」）：内部人员申请 → PM 本人批准才真的撤；撤完同一类动作对这个客户
 * 改成要人批，PM 点「恢复」才改回自动。按钮显不显示只是方便，批不批服务端说了算。
 */

import React, { useCallback, useEffect, useState } from 'react'
import { MeButton, MePanel, MePill } from '@/components/ui/me-primitives'
import type { AutoActionRecord } from '@/lib/ads-strategy/auto-actions/records'
import type { UndoView } from '@/lib/ads-strategy/auto-actions/undo-view'
import type { UndoHoldView } from '@/lib/ads-strategy/auto-actions/load'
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

interface Ready {
  kind: 'ready'
  records: AutoActionRecord[]
  truncated: boolean
  undo: Record<string, UndoView>
  holds: UndoHoldView[]
  canApprove: boolean
}

type LoadState = { kind: 'loading' } | { kind: 'hidden' } | { kind: 'error' } | Ready

/** 页面上点按钮要做的事；视图本身不发请求，方便测。 */
export interface UndoActions {
  request(runId: string): Promise<string>
  decide(runId: string, undo: Extract<UndoView, { state: 'pending' }>, resolution: 'approve' | 'reject'): Promise<string>
  release(actionKey: string): Promise<string>
}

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

function useBusy(): [boolean, string | null, (task: () => Promise<string>) => void] {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const run = (task: () => Promise<string>) => {
    setBusy(true)
    setNote(null)
    task().then(setNote).catch(() => setNote('这次没办成，刷新再看。')).finally(() => setBusy(false))
  }
  return [busy, note, run]
}

function UndoBlock({ record, undo, canApprove, actions }: {
  record: AutoActionRecord; undo: UndoView | undefined; canApprove: boolean; actions: UndoActions
}) {
  const [busy, note, run] = useBusy()
  const system = record.rollback === 'none' ? null : rollbackLine(record)
  return (
    <div className="mt-3 border-t border-black/10 pt-3 text-sm text-me-charcoal">
      {system && <p className="text-me-charcoal/70">系统自己：{system}</p>}
      {!undo && <p className="text-me-charcoal/70">{rollbackLine(record)}</p>}
      {undo?.state === 'done' && <p>已撤回（{formatNzTime(undo.at)}）：{undo.line}</p>}
      {undo?.state === 'blocked' && (
        <p className="text-me-charcoal/70">不能撤回：{undo.reason}{undo.lastTry ? `（上一次：${undo.lastTry}）` : ''}</p>
      )}
      {undo?.state === 'available' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-56">撤回后：{undo.line}。要 PM 本人批准才会改。</span>
          <MeButton variant="secondary" size="sm" disabled={busy} onClick={() => run(() => actions.request(record.runId))}>申请撤回</MeButton>
        </div>
      )}
      {undo?.state === 'pending' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-56">
            等 PM 批准撤回：{undo.line}{undo.requestedBy ? `（${undo.requestedBy} 申请）` : ''}
          </span>
          {canApprove ? (
            <span className="flex gap-2">
              <MeButton variant="secondary" size="sm" disabled={busy} onClick={() => run(() => actions.decide(record.runId, undo, 'approve'))}>批准撤回</MeButton>
              <MeButton variant="ghost" size="sm" disabled={busy} onClick={() => run(() => actions.decide(record.runId, undo, 'reject'))}>不撤</MeButton>
            </span>
          ) : (
            <span className="text-me-charcoal/60">只有 PM 本人能批</span>
          )}
        </div>
      )}
      {note && <p className="mt-2 text-me-charcoal/80" role="status">{note}</p>}
    </div>
  )
}

function RecordRow({ record, undo, canApprove, actions }: {
  record: AutoActionRecord; undo: UndoView | undefined; canApprove: boolean; actions: UndoActions
}) {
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
        <Fact label="改完后的成绩">{effectLine(record)}</Fact>
        <Fact label="谁发起">{initiatorLine(record)}</Fact>
      </dl>
      <UndoBlock record={record} undo={undo} canApprove={canApprove} actions={actions} />
    </li>
  )
}

function HoldBanner({ holds, canApprove, actions }: { holds: UndoHoldView[]; canApprove: boolean; actions: UndoActions }) {
  const [busy, note, run] = useBusy()
  if (holds.length === 0) return null
  return (
    <div className="mt-4 border-y border-black/10 py-3 text-sm text-me-charcoal">
      <p>撤回过之后，下面这几类对这个客户改成了「要人批」，不再自动做：</p>
      <ul className="mt-2 grid gap-2">
        {holds.map(h => (
          <li key={h.actionKey} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-56">{h.label}（{formatNzTime(h.heldAt)} 起）</span>
            {canApprove
              ? <MeButton variant="secondary" size="sm" disabled={busy} onClick={() => run(() => actions.release(h.actionKey))}>恢复自动</MeButton>
              : <span className="text-me-charcoal/60">等 PM 回「恢复」</span>}
          </li>
        ))}
      </ul>
      {note && <p className="mt-2 text-me-charcoal/80" role="status">{note}</p>}
    </div>
  )
}

export function AutoActionsView({ state, actions }: { state: LoadState; actions: UndoActions }) {
  if (state.kind === 'loading' || state.kind === 'hidden') return null
  return (
    <section className="mb-6" aria-label="自动处理记录">
      <MePanel>
        <h3 className="font-display text-base font-semibold tracking-tight">自动处理记录</h3>
        <p className="mt-1 text-sm leading-relaxed text-me-charcoal/70">
          最近 30 天经本系统执行的暂停和减预算，时间按新西兰时间。留资和开聊分开数；投播放量、流量的广告组两样都是 0，只看花费。
        </p>
        {state.kind === 'ready' && <HoldBanner holds={state.holds} canApprove={state.canApprove} actions={actions} />}
        {state.kind === 'error' && <p className="mt-3 text-sm text-me-charcoal/70">这次没读到记录，稍后刷新再看。</p>}
        {state.kind === 'ready' && state.records.length === 0 && (
          <p className="mt-3 text-sm text-me-charcoal/70">最近 30 天没有经本系统执行的暂停或减预算。</p>
        )}
        {state.kind === 'ready' && state.records.length > 0 && (
          <ul className="mt-4 grid gap-3">
            {state.records.map(r => (
              <RecordRow key={r.runId} record={r} undo={state.undo[r.runId]} canApprove={state.canApprove} actions={actions} />
            ))}
          </ul>
        )}
        {state.kind === 'ready' && state.truncated && (
          <p className="mt-2 text-xs text-me-charcoal/60">记录太多，这里只列最新的 {state.records.length} 条。</p>
        )}
      </MePanel>
    </section>
  )
}

async function post(url: string, body: Record<string, unknown> | null): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => ({}))) as { reason?: unknown; error?: unknown }
  const text = typeof json.reason === 'string' ? json.reason : typeof json.error === 'string' ? json.error : null
  return text ?? (res.ok ? '办好了。' : '这次没办成，刷新再看。')
}

async function load(clientId: string): Promise<LoadState> {
  const res = await fetch(`/api/clients/${clientId}/ad-health/auto-actions`)
  if (res.status === 403) return { kind: 'hidden' }
  if (!res.ok) return { kind: 'error' }
  const json = (await res.json()) as Record<string, unknown>
  return {
    kind: 'ready',
    records: Array.isArray(json.records) ? json.records as AutoActionRecord[] : [],
    truncated: json.truncated === true,
    undo: json.undo && typeof json.undo === 'object' ? json.undo as Record<string, UndoView> : {},
    holds: Array.isArray(json.holds) ? json.holds as UndoHoldView[] : [],
    canApprove: json.canApprove === true,
  }
}

export default function AutoActionsPanel({ clientId }: { clientId: string }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    load(clientId)
      .then((next) => { if (alive) setState(next) })
      .catch(() => { if (alive) setState({ kind: 'error' }) })
    return () => { alive = false }
  }, [clientId, tick])

  const after = useCallback(async (task: Promise<string>) => {
    const text = await task
    setTick(t => t + 1)
    return text
  }, [])
  const base = `/api/clients/${clientId}/ad-health/auto-actions`
  const actions: UndoActions = {
    request: (runId) => after(post(`${base}/${runId}/undo`, null)),
    decide: (runId, undo, resolution) => after(post(`${base}/${runId}/undo/decision`, {
      undoRunId: undo.undoRunId, expectedDecisionId: undo.expectedDecisionId, resolution,
    })),
    release: (actionKey) => after(post(`${base}/undo-hold`, { actionKey })),
  }

  return <AutoActionsView state={state} actions={actions} />
}
