'use client'

/** 等人点的评价回复：看原文、改字、发出或不发。 */

import { useCallback, useEffect, useState } from 'react'

interface Pending {
  runId: string
  expectedDecisionId: string | null
  rating: number | null
  author: string
  reviewText: string
  replyText: string
  reasons: string[]
}

function QueueRow({ clientId, item, canSend, onDone }: {
  clientId: string; item: Pending; canSend: boolean; onDone: (note: string) => void
}) {
  const [text, setText] = useState(item.replyText)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = `review-reply-text-${item.runId}`
  const blocked = busy || !item.expectedDecisionId

  const decide = async (resolution: 'approve' | 'reject') => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/review-reply/${item.runId}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resolution, expectedDecisionId: item.expectedDecisionId, ...(resolution === 'approve' ? { replyText: text } : {}),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(body.error ?? '结果不确定，先刷新看看')
      onDone(resolution === 'approve' ? '已经发到 Google 上了' : '这条不发')
    } catch (e) {
      setError(e instanceof Error ? e.message : '结果不确定，先刷新看看')
      setBusy(false)
    }
  }

  return (
    <li className="py-4 text-sm">
      <p className="font-semibold text-slate-800">{item.author || '匿名'}，{item.rating ?? '?'} 星</p>
      <p className="mt-1 whitespace-pre-line text-slate-700">{item.reviewText || '（只打了星，没有写字）'}</p>
      {item.reasons.length > 0 && <p className="mt-1 text-slate-600">为什么先给你看：{item.reasons.join('；')}</p>}
      <label htmlFor={fieldId} className="mt-3 block font-bold text-slate-800">回复（可以改）</label>
      <textarea
        id={fieldId} rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none focus:ring-1 focus:ring-cyan-600"
      />
      <div className="mt-2 flex flex-wrap gap-3">
        <button
          type="button" onClick={() => void decide('approve')} disabled={blocked || !canSend || text.trim() === ''}
          className="rounded-lg bg-cyan-700 px-4 py-2 font-bold text-white transition hover:bg-cyan-800 disabled:opacity-50"
        >
          {busy ? '正在处理…' : '发出'}
        </button>
        <button
          type="button" onClick={() => void decide('reject')} disabled={blocked}
          className="rounded-lg border border-slate-400 px-4 py-2 font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
        >
          不发
        </button>
      </div>
      {!item.expectedDecisionId && <p className="mt-2 text-red-800">这条的审批记录对不上，点不了，请告诉 Magic Engine。</p>}
      {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
    </li>
  )
}

export function ReviewReplyQueue({ clientId, canSend }: { clientId: string; canSend: boolean }) {
  const [items, setItems] = useState<Pending[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/review-reply/pending`)
      const body = (await res.json().catch(() => ({}))) as { items?: Pending[]; error?: string }
      if (!res.ok || !body.items) throw new Error(body.error ?? '等你点的回复读不出来')
      setItems(body.items)
    } catch (e) {
      setError(e instanceof Error ? e.message : '等你点的回复读不出来')
    }
  }, [clientId])

  useEffect(() => { void load() }, [load])

  return (
    <section className="mt-6 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-bold text-slate-800">等你点的回复</h3>
      {note && <p role="status" className="mt-2 text-sm text-emerald-800">{note}</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error} <button type="button" onClick={() => void load()} className="font-semibold underline">再试一次</button>
        </p>
      )}
      {!canSend && items && items.length > 0 && (
        <p className="mt-2 text-sm text-slate-600">功能关着，这些发不出去。要发就先打开并保存。</p>
      )}
      {!items && !error && <p className="mt-2 text-sm text-slate-600">正在读…</p>}
      {items?.length === 0 && <p className="mt-2 text-sm text-slate-600">现在没有。</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-slate-200">
          {items.map((item) => (
            <QueueRow
              key={item.runId} clientId={clientId} item={item} canSend={canSend}
              onDone={(text) => { setNote(text); setItems((all) => (all ?? []).filter((i) => i.runId !== item.runId)) }}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
