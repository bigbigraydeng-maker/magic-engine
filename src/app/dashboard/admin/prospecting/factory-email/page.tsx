'use client'

/**
 * 工厂公开邮箱批量确认放行：贴名单 → 预览每一封 → 负责人确认一次 → 按节奏进发送队列。
 * 当前只有演练模式：记录会写，但一封都不会真发。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  DEFAULT_BATCH_LIMIT, DEFAULT_INTERVAL_SECONDS, MAX_BATCH_LIMIT, MIN_INTERVAL_SECONDS,
  clampBatchLimit, clampIntervalSeconds,
} from '@/lib/prospecting/factory-email/limits'

interface PreviewItem {
  index: number
  ok: boolean
  error: string | null
  warnings: string[]
  factoryName: string | null
  category: string | null
  email: string | null
  sourceChannel: string | null
  website: string | null
  subject: string | null
  body: string | null
}

interface Preview {
  batchId: string | null
  fingerprint: string | null
  batchLimit: number
  minIntervalSeconds: number
  ready: number
  blocked: number
  items: PreviewItem[]
  mode: 'dry_run' | 'live'
}

interface Progress {
  done: number
  lastLine: string
  finished: boolean
}

const SAMPLE = `工厂名,主营品类,官网,公开邮箱,来源渠道
Example Bags Co,canvas tote bags,https://example.com,sales@example.com,官网联系页`

const API = '/api/admin/prospecting/factory-email'

export default function FactoryEmailBatchPage() {
  const [text, setText] = useState('')
  const [batchLimit, setBatchLimit] = useState(DEFAULT_BATCH_LIMIT)
  const [interval, setIntervalSeconds] = useState(DEFAULT_INTERVAL_SECONDS)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const ready = useMemo(() => (preview?.items ?? []).filter((i) => i.ok), [preview])
  const blocked = useMemo(() => (preview?.items ?? []).filter((i) => !i.ok), [preview])

  const runPreview = async () => {
    setBusy(true)
    setError(null)
    setConfirmed(false)
    setProgress(null)
    try {
      const res = await fetch(`${API}/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, batchLimit, minIntervalSeconds: interval }),
      })
      const json = (await res.json().catch(() => ({}))) as Partial<Preview> & { error?: string }
      if (!res.ok || !json.items) throw new Error(json.error ?? '预览失败')
      setPreview(json as Preview)
    } catch (e) {
      setPreview(null)
      setError(e instanceof Error ? e.message : '预览失败')
    } finally {
      setBusy(false)
    }
  }

  const tick = async (batchId: string, done: number) => {
    try {
      const res = await fetch(`${API}/batches/${batchId}/dispatch`, { method: 'POST' })
      const json = (await res.json().catch(() => ({}))) as { kind?: string; retryAfterSeconds?: number; status?: string; note?: string | null; reason?: string; error?: string }
      if (!res.ok) {
        setProgress({ done, lastLine: json.error ?? '这一步没跑成，已停下。', finished: true })
        return
      }
      if (json.kind === 'done') {
        setProgress({ done, lastLine: '这一批处理完了。', finished: true })
        return
      }
      if (json.kind === 'day_cap') {
        setProgress({ done, lastLine: '过去 24 小时的总量已到上限，已停下，明天再继续。', finished: true })
        return
      }
      const next = json.kind === 'processed' ? done + 1 : done
      const line = json.kind === 'processed' ? `第 ${next} 封：${json.note ?? json.status ?? ''}`
        : json.kind === 'held' ? (json.reason ?? '这封先不发。') : '按节奏等下一封…'
      setProgress({ done: next, lastLine: line, finished: false })
      const waitSeconds = json.kind === 'wait' ? (json.retryAfterSeconds ?? 5) : (preview?.minIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS)
      timer.current = setTimeout(() => void tick(batchId, next), Math.min(waitSeconds, 120) * 1000)
    } catch {
      setProgress({ done, lastLine: '网络出错，已停下。结果先当作不明，刷新后看记录。', finished: true })
    }
  }

  const confirm = async () => {
    if (!preview?.batchId || !preview.fingerprint || busy || confirmed) return
    const word = preview.mode === 'live' ? '真实发出' : '演练（不会真发）'
    if (!window.confirm(`确认放行这一批 ${ready.length} 封工厂询盘邮件，模式：${word}。只能确认一次，确定吗？`)) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`${API}/batches/${preview.batchId}/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution: 'confirm', fingerprint: preview.fingerprint, confirmCount: ready.length }),
      })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || json.ok !== true) throw new Error(json.error ?? '没有放行')
      setConfirmed(true)
      setProgress({ done: 0, lastLine: '已放行，开始按节奏处理…', finished: false })
      void tick(preview.batchId, 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : '没有放行')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <Link href="/dashboard/admin/prospecting" className="text-sm text-me-charcoal/60">← 外联后台</Link>
      <h1 className="mt-2 text-2xl font-black text-me-charcoal">工厂公开邮箱批量确认放行</h1>
      <p className="mt-1 text-sm text-me-charcoal/70">
        贴入工厂名单（工厂名、主营品类、官网、公开邮箱、来源渠道）。系统校验邮箱、去重、查「不再联系」名单和以前联系过的记录，套用固定的简体中文询盘信。负责人确认一次后才进发送队列。
      </p>
      <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm font-bold text-amber-800">当前是演练模式：会写发送记录，但一封邮件都不会真的发出去。</p>

      <textarea
        aria-label="工厂名单"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder={SAMPLE}
        className="mt-4 w-full rounded border border-me-charcoal/20 px-2 py-2 font-mono text-xs"
      />
      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-me-charcoal">
        <label>
          这一批最多
          <input aria-label="每批封数" type="number" min={1} max={MAX_BATCH_LIMIT} value={batchLimit}
            onChange={(e) => setBatchLimit(clampBatchLimit(Number(e.target.value)))}
            className="mx-1 w-16 rounded border border-me-charcoal/20 px-2 py-1" />
          封（上限 {MAX_BATCH_LIMIT}）
        </label>
        <label>
          每封间隔
          <input aria-label="间隔秒数" type="number" min={MIN_INTERVAL_SECONDS} value={interval}
            onChange={(e) => setIntervalSeconds(clampIntervalSeconds(Number(e.target.value)))}
            className="mx-1 w-20 rounded border border-me-charcoal/20 px-2 py-1" />
          秒（最快 {MIN_INTERVAL_SECONDS} 秒）
        </label>
        <button disabled={busy || text.trim() === ''} onClick={() => void runPreview()}
          className="rounded-lg bg-me-charcoal px-3 py-2 font-bold text-white disabled:opacity-40">预览名单</button>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {preview && (
        <>
          <p className="mt-5 text-sm font-bold text-me-charcoal">
            共 {preview.items.length} 行：可发 {ready.length} 封，拦下 {blocked.length} 行。每封间隔 {preview.minIntervalSeconds} 秒。
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button disabled={busy || confirmed || !preview.batchId || ready.length === 0} onClick={() => void confirm()}
              className="rounded-lg bg-green-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">
              {confirmed ? '已确认放行' : `确认放行这 ${ready.length} 封（只能点一次）`}
            </button>
            {preview.batchId && (
              <a href={`${API}/batches/${preview.batchId}?format=csv`} className="text-sm font-bold text-me-charcoal underline">下载这一批的发送记录</a>
            )}
          </div>
          {progress && (
            <p className="mt-3 rounded-lg bg-me-charcoal/5 p-3 text-sm text-me-charcoal">
              已处理 {progress.done} / {ready.length}。{progress.lastLine}{progress.finished ? '' : ' 请保持这个页面开着。'}
            </p>
          )}
          <ul className="mt-4 space-y-3">
            {preview.items.map((item) => (
              <li key={item.index} className={`rounded-xl border p-3 ${item.ok ? 'border-me-charcoal/10 bg-white' : 'border-red-200 bg-red-50'}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-bold text-me-charcoal">{item.index + 1}. {item.factoryName ?? '（没有工厂名）'}</span>
                  <span className="text-xs text-me-charcoal/60">{item.email ?? '无邮箱'} · 来源：{item.sourceChannel ?? item.website ?? '未填'}</span>
                </div>
                {!item.ok && <p className="mt-1 text-sm text-red-700">不发：{item.error}</p>}
                {item.warnings.map((w) => <p key={w} className="mt-1 text-sm text-amber-700">注意：{w}</p>)}
                {item.ok && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-me-charcoal">{item.subject}</summary>
                    <p className="mt-2 whitespace-pre-wrap text-xs text-me-charcoal/70">{item.body}</p>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
