'use client'

/**
 * 固定文案批量放行：操作人粘贴已审定的名单和纯文本信件，预览、勾选，再按批放行。
 * 不走「跟进信」页的每日上限和 30 天筛选；发出去仍走现有发信门禁。
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE, clampBatchSize, nextBatch } from '@/lib/crm/fixed-copy/batch'
import { classifyRelease, isRetryableKind, type ReleaseKind } from '@/lib/crm/fixed-copy/classify'

interface PreviewRow {
  index: number
  ok: boolean
  error: string | null
  contactId: string | null
  name: string | null
  recipient: string | null
  subject: string | null
  body: string | null
  requestId: string | null
}

interface RowState {
  ticked: boolean
  kind: ReleaseKind | null
  message: string | null
}

const SAMPLE = `[
  {"email":"guest@example.com","subject":"Hello","body":"Plain text letter."}
]`

export default function FixedCopyPage({ params }: { params: { id: string } }) {
  const clientId = params.id
  const [text, setText] = useState('')
  const [rows, setRows] = useState<PreviewRow[] | null>(null)
  const [state, setState] = useState<Record<number, RowState>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [batchSize, setBatchSize] = useState(DEFAULT_BATCH_SIZE)

  const ready = useMemo(() => (rows ?? []).filter((r) => r.ok), [rows])
  const tickedReady = ready.filter((r) => state[r.index]?.ticked && state[r.index]?.kind !== 'sent' && state[r.index]?.kind !== 'unknown')
  const retryable = ready.filter((r) => isRetryableKind(state[r.index]?.kind ?? null))

  const preview = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/fixed-copy/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      })
      const json = (await res.json().catch(() => ({}))) as { rows?: PreviewRow[]; error?: string }
      if (!res.ok || !json.rows) throw new Error(json.error ?? '预览失败')
      setRows(json.rows)
      const next: Record<number, RowState> = {}
      for (const row of json.rows) next[row.index] = { ticked: false, kind: null, message: row.error }
      setState(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : '预览失败')
    } finally {
      setBusy(false)
    }
  }

  const sendOne = async (row: PreviewRow): Promise<void> => {
    if (!row.ok || !row.contactId || !row.subject || !row.body || !row.requestId || !row.recipient) return
    setState((prev) => ({ ...prev, [row.index]: { ticked: true, kind: prev[row.index]?.kind ?? null, message: '正在发送…' } }))
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/fixed-copy/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactId: row.contactId, subject: row.subject, body: row.body, requestId: row.requestId, expectedRecipient: row.recipient,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reason?: string; duplicate?: boolean }
      const view = classifyRelease({ ok: res.ok && json.ok === true, status: res.status, reason: json.reason, duplicate: json.duplicate })
      const detail = json.error ? `${view.label}：${json.error}` : view.label
      setState((prev) => ({ ...prev, [row.index]: { ticked: view.retryable, kind: view.kind, message: detail } }))
    } catch {
      setState((prev) => ({ ...prev, [row.index]: { ticked: false, kind: 'unknown', message: '网络出错，这封有没有发出去还不确定。先别重发。' } }))
    }
  }

  const release = async (pool: PreviewRow[]) => {
    if (busy || pool.length === 0) return
    const batch = nextBatch(pool, batchSize)
    if (!window.confirm(`放行 ${batch.length} 封固定文案，从销售邮箱逐封发给客人。确定吗？`)) return
    setBusy(true)
    for (const row of batch) await sendOne(row)
    setBusy(false)
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <Link data-crm-back href={`/dashboard/clients/${clientId}/crm/manage`} className="text-sm text-me-charcoal/60">← 管理</Link>
      <h1 data-crm-legacy-title className="mt-2 text-2xl font-black text-me-charcoal">固定文案批量放行</h1>
      <p className="mt-1 text-sm text-me-charcoal/70">
        把已经审定的名单和纯文本信件贴进来。系统只匹配当前客户下的联系人，预览后由你勾选，再按批放行。
        每封都会走现有发信检查（近 7 天频次、拒联、退订、已订和其他记录、每小时和每天的发送上限）。不会因为「跟进信」页的每日筛选被挡住。
      </p>
      <textarea
        aria-label="导入名单"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        placeholder={SAMPLE}
        className="mt-4 w-full rounded border border-me-charcoal/20 px-2 py-2 text-sm"
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button disabled={busy || text.trim() === ''} onClick={() => void preview()} className="rounded-lg bg-me-charcoal px-3 py-2 text-sm font-bold text-white disabled:opacity-40">预览名单</button>
        <label className="text-sm text-me-charcoal">
          每批
          <input
            aria-label="每批封数"
            type="number"
            min={1}
            max={MAX_BATCH_SIZE}
            value={batchSize}
            onChange={(e) => setBatchSize(clampBatchSize(Number(e.target.value)))}
            className="mx-1 w-16 rounded border border-me-charcoal/20 px-2 py-1"
          />
          封（最多 {MAX_BATCH_SIZE}）
        </label>
      </div>
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {rows && (
        <>
          <p className="mt-4 text-sm font-bold text-me-charcoal">预览 {rows.length} 行，可发 {ready.length} 封。</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy || tickedReady.length === 0} onClick={() => void release(tickedReady)} className="rounded-lg bg-green-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">放行勾上的这一批</button>
            <button disabled={busy || retryable.length === 0} onClick={() => void release(retryable)} className="rounded-lg border border-me-charcoal/20 px-3 py-2 text-sm font-bold text-me-charcoal disabled:opacity-40">只继续未成功 / 限流的</button>
          </div>
          <ul className="mt-4 space-y-3">
            {rows.map((row) => {
              const s = state[row.index] ?? { ticked: false, kind: null, message: row.error }
              return (
                <li key={row.index} className="rounded-xl border border-me-charcoal/10 bg-white p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold text-me-charcoal">{row.name ?? '未匹配'}</span>
                    <span className="text-xs text-me-charcoal/60">{row.recipient ?? '无邮箱'}</span>
                  </div>
                  <p className="mt-1 text-sm text-me-charcoal">{row.subject}</p>
                  <p className="mt-1 whitespace-pre-wrap text-xs text-me-charcoal/70">{row.body}</p>
                  {!row.ok && <p className="mt-2 text-sm text-red-700">{row.error}</p>}
                  {row.ok && (
                    <label className="mt-2 flex items-center gap-2 text-sm font-bold text-me-charcoal">
                      <input
                        type="checkbox"
                        disabled={busy || s.kind === 'sent' || s.kind === 'unknown'}
                        checked={s.ticked}
                        onChange={() => setState((prev) => ({ ...prev, [row.index]: { ...s, ticked: !s.ticked } }))}
                      />
                      这封可以发
                    </label>
                  )}
                  {s.message && <p className={`mt-2 text-sm ${s.kind === 'sent' ? 'text-green-700' : s.kind === 'rate_limited' ? 'text-amber-700' : 'text-red-700'}`}>{s.message}</p>}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
