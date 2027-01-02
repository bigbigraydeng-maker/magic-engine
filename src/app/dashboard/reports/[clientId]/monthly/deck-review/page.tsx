'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'

interface DraftSummary {
  id: string
  period_key: string
  status: 'draft' | 'published' | 'revoked'
  share_expires_at: string | null
  published_at: string | null
}

interface Item {
  title: string
  body: string
}

const EMPTY_ITEMS: Item[] = [
  { title: '', body: '' },
  { title: '', body: '' },
  { title: '', body: '' },
]

const STATUS_LABEL: Record<DraftSummary['status'], string> = {
  draft: '待审草稿',
  published: '已发布',
  revoked: '已撤回',
}

/**
 * /dashboard/reports/[clientId]/monthly/deck-review
 * FDE reviews the auto-generated monthly deck draft, edits the conclusion and next-month
 * priorities, then publishes a private read-only link (or revokes it). Nothing is sent to the client.
 */
export default function DeckReviewPage() {
  const clientId = useParams().clientId as string
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [conclusion, setConclusion] = useState('')
  const [items, setItems] = useState<Item[]>(EMPTY_ITEMS)
  const [previewHtml, setPreviewHtml] = useState('')
  const [days, setDays] = useState(30)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const active = drafts.find(d => d.id === activeId) ?? null
  const base = `/api/reports/${clientId}/monthly-deck`

  const loadDrafts = useCallback(async () => {
    const res = await fetch(base)
    const j = await res.json()
    if (!res.ok || !j.success) throw new Error(j.error ?? '加载失败')
    setDrafts(j.drafts)
    return j.drafts as DraftSummary[]
  }, [base])

  const loadDraft = useCallback(
    async (id: string) => {
      const res = await fetch(`${base}/${id}`)
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error ?? '加载失败')
      const o = j.draft.overrides ?? {}
      setConclusion(typeof o.coreConclusion === 'string' ? o.coreConclusion : '')
      const next: Item[] = [...(Array.isArray(o.nextMonthItems) ? o.nextMonthItems : []), ...EMPTY_ITEMS]
        .slice(0, 3)
        .map((i: Partial<Item>) => ({ title: i.title ?? '', body: i.body ?? '' }))
      setItems(next)
      setPreviewHtml(j.previewHtml)
      setLink('')
    },
    [base],
  )

  useEffect(() => {
    loadDrafts()
      .then(list => {
        if (list[0]) setActiveId(list[0].id)
      })
      .catch(e => setMessage(e.message))
  }, [loadDrafts])

  useEffect(() => {
    if (activeId) loadDraft(activeId).catch(e => setMessage(e.message))
  }, [activeId, loadDraft])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await fn()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    run(async () => {
      const res = await fetch(`${base}/${activeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          overrides: { coreConclusion: conclusion, nextMonthItems: items.filter(i => i.title.trim()) },
        }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error ?? '保存失败')
      await loadDraft(activeId as string)
      setMessage('已保存，预览已刷新')
    })

  const publish = () =>
    run(async () => {
      if (!window.confirm('确认发布？将生成客户专属私密链接（不会自动发给客户，需要你自己发）。')) return
      const res = await fetch(`${base}/${activeId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresInDays: days }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error ?? '发布失败')
      setLink(j.shareUrl)
      await loadDrafts()
      setMessage('已发布。链接只显示这一次，请马上复制。')
    })

  const revoke = () =>
    run(async () => {
      if (!window.confirm('确认撤回？客户手里的链接会立刻失效，且不能恢复。')) return
      const res = await fetch(`${base}/${activeId}/revoke`, { method: 'POST' })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error ?? '撤回失败')
      setLink('')
      await loadDrafts()
      setMessage('已撤回，链接已失效。')
    })

  const editable = active?.status === 'draft' || active?.status === 'revoked'

  return (
    <div className="p-6 space-y-4 max-w-6xl">
      <div className="text-sm text-me-charcoal/45">
        <Link href={`/dashboard/reports/${clientId}/monthly`} className="hover:text-me-charcoal/60">月报</Link>
        {' / '}互动月报审核
      </div>
      <h1 className="font-display text-2xl font-bold text-me-charcoal/90">互动月报审核</h1>

      {drafts.length === 0 && <p className="text-sm text-me-charcoal/60">还没有草稿。每月 1–5 号系统会自动出上个月的草稿（需开启开关）。</p>}

      <div className="flex flex-wrap gap-2">
        {drafts.map(d => (
          <button
            key={d.id}
            onClick={() => setActiveId(d.id)}
            className={`px-3 py-1.5 rounded-lg text-sm border ${d.id === activeId ? 'bg-[#F9BE00] border-[#F9BE00] text-black' : 'border-me-charcoal/20 text-me-charcoal/70'}`}
          >
            {d.period_key} · {STATUS_LABEL[d.status]}
          </button>
        ))}
      </div>

      {message && <p className="text-sm text-me-charcoal/80">{message}</p>}

      {active && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <label className="block text-sm font-medium">第 2 页 核心结论（留空用系统默认）</label>
            <textarea
              value={conclusion}
              onChange={e => setConclusion(e.target.value)}
              disabled={!editable}
              maxLength={1200}
              rows={5}
              className="w-full border border-me-charcoal/20 rounded-lg p-2 text-sm"
            />
            <div className="text-sm font-medium">第 8 页 下月三件大事（留空用系统默认）</div>
            {items.map((it, i) => (
              <div key={i} className="space-y-1">
                <input
                  value={it.title}
                  onChange={e => setItems(items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                  disabled={!editable}
                  maxLength={80}
                  placeholder={`第 ${i + 1} 件：标题`}
                  className="w-full border border-me-charcoal/20 rounded-lg p-2 text-sm"
                />
                <textarea
                  value={it.body}
                  onChange={e => setItems(items.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
                  disabled={!editable}
                  maxLength={400}
                  rows={2}
                  placeholder="说明 / 话术"
                  className="w-full border border-me-charcoal/20 rounded-lg p-2 text-sm"
                />
              </div>
            ))}

            {editable && (
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={save} disabled={busy} className="px-4 py-2 bg-me-charcoal/90 text-white text-sm rounded-lg disabled:opacity-50">保存并刷新预览</button>
                <label className="text-sm">有效期
                  <select value={days} onChange={e => setDays(Number(e.target.value))} className="ml-2 border rounded p-1">
                    <option value={7}>7 天</option>
                    <option value={30}>30 天</option>
                    <option value={90}>90 天</option>
                  </select>
                </label>
                <button onClick={publish} disabled={busy} className="px-4 py-2 bg-[#F9BE00] text-black text-sm font-medium rounded-lg disabled:opacity-50">确认发布，生成私密链接</button>
              </div>
            )}
            {active.status === 'published' && (
              <div className="space-y-2 text-sm">
                <p>已发布，有效期至 {active.share_expires_at ? new Date(active.share_expires_at).toLocaleString('zh-CN') : '—'}。链接不会再次显示；要换新链接请先撤回，再重新发布。</p>
                <button onClick={revoke} disabled={busy} className="px-4 py-2 border border-[#C2453A] text-[#C2453A] rounded-lg disabled:opacity-50">一键撤回链接</button>
              </div>
            )}
            {active.status === 'revoked' && <p className="text-sm text-me-charcoal/60">此链接已撤回（旧链接永久失效）。如需继续给客户看，可修改后重新发布，会生成全新的链接。</p>}
            {link && (
              <div className="p-3 bg-[#F9BE00]/20 rounded-lg text-sm break-all">
                <div className="font-medium mb-1">客户专属链接（只显示这一次）</div>
                <code>{link}</code>
                <div><button onClick={() => navigator.clipboard.writeText(link)} className="mt-2 underline">复制链接</button></div>
              </div>
            )}
          </div>
          <div>
            <div className="text-sm font-medium mb-2">9 页预览</div>
            <iframe title="deck preview" sandbox="allow-scripts" srcDoc={previewHtml} className="w-full h-[560px] border rounded-lg bg-white" />
          </div>
        </div>
      )}
    </div>
  )
}
