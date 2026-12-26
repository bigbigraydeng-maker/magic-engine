'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

interface Pending {
  id: string
  client_id: string
  client_name: string | null
  period_key: string
  created_at: string
}

/** FDE inbox: every auto-generated monthly deck draft still waiting for review. */
export default function PendingMonthlyDecksPage() {
  const [rows, setRows] = useState<Pending[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch('/api/reports/monthly-decks')
      .then(async res => {
        const j = await res.json()
        if (!res.ok || !j.success) throw new Error(j.error ?? '加载失败')
        setRows(j.drafts)
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="p-6 space-y-4 max-w-3xl">
      <h1 className="font-display text-2xl font-bold text-me-charcoal/90">待审月报草稿</h1>
      {loading && <p className="text-sm text-me-charcoal/60">加载中…</p>}
      {error && <p className="text-sm text-[#C2453A]">{error}</p>}
      {!loading && !error && rows.length === 0 && <p className="text-sm text-me-charcoal/60">现在没有待审草稿。</p>}
      <ul className="space-y-2">
        {rows.map(r => (
          <li key={r.id} className="flex items-center justify-between border border-me-charcoal/15 rounded-lg p-3 text-sm">
            <span>{r.client_name ?? r.client_id} · {r.period_key}</span>
            <Link href={`/dashboard/reports/${r.client_id}/monthly/deck-review`} className="text-me-ochre hover:underline">去审核</Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
