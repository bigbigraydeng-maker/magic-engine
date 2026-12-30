'use client'

/** 「先看看」：按页面上现在的设置写出回复给人看，不发。 */

import { useState } from 'react'
import type { ReviewReplyForm } from './ReviewReplyPanel'

interface PreviewItem {
  review_name: string
  rating: number | null
  author: string | null
  review_text: string
  reply_text: string
  route: 'auto' | 'person'
  reasons: string[]
}

interface Receipt { status: string; error: string | null; waiting: number; items: PreviewItem[] }

export function ReviewReplyPreview({ clientId, form, disabled }: {
  clientId: string; form: ReviewReplyForm; disabled: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async () => {
    setBusy(true)
    setError(null)
    setReceipt(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/review-reply/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      })
      const body = (await res.json().catch(() => ({}))) as { receipt?: Receipt; error?: string }
      if (!res.ok || !body.receipt) throw new Error(body.error ?? '没看成，稍后再试')
      setReceipt(body.receipt)
    } catch (e) {
      setError(e instanceof Error ? e.message : '没看成，稍后再试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6 border-t border-slate-200 pt-4">
      <button
        type="button" onClick={() => void run()} disabled={busy || disabled}
        className="rounded-lg border border-cyan-700 px-4 py-2 text-sm font-bold text-cyan-800 transition hover:bg-cyan-50 disabled:opacity-50"
      >
        {busy ? '正在写…' : '先看看会怎么回'}
      </button>
      <p className="mt-1 text-sm text-slate-600">最多写 5 条给你看，不会发出去。</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      {receipt && receipt.status !== 'done' && <p role="alert" className="mt-2 text-sm text-red-800">{receipt.error ?? '没看成'}</p>}
      {receipt?.status === 'done' && receipt.items.length === 0 && (
        <p role="status" className="mt-2 text-sm text-slate-700">没有还没回的评价。</p>
      )}
      {receipt?.status === 'done' && receipt.items.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-200">
          {receipt.items.map((item) => (
            <li key={item.review_name} className="py-3 text-sm">
              <p className="font-semibold text-slate-800">{item.author ?? '匿名'}，{item.rating ?? '?'} 星</p>
              <p className="mt-1 text-slate-600">{item.review_text || '（只打了星，没有写字）'}</p>
              <p className="mt-2 text-slate-900">{item.reply_text}</p>
              <p className="mt-1 text-slate-600">
                {item.route === 'auto' ? '会自动发' : `会先给人看：${item.reasons.join('；')}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
