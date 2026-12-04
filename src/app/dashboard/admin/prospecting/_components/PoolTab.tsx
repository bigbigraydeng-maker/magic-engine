'use client'

/**
 * 出海客户池 — 后台采集工具找到的候选公司（中国出海企业 / 货代 / 海外仓）。
 * 设计稿：docs/specs/2026-12-01-prospect-pool-collector-v0.2.md
 *
 * 这一页只看和标记：不发邮件、不替任何网站填表单。联系仍由人来做，点「已联系」只是记一笔。
 */

import { useCallback, useEffect, useState } from 'react'

interface PoolRow {
  id: string
  domain: string
  company_name: string | null
  company_type: string | null
  region: string | null
  check_state: string
  verdict: string | null
  reason_code: string | null
  evidence: string[]
  contact_page_url: string | null
  business_email: string | null
  business_email_source_url: string | null
  business_email_seen_on: string | null
  refusal_found: boolean
  human_verdict: string | null
  contacted_at: string | null
}

interface PoolData {
  tableMissing: boolean
  rows: PoolRow[]
  counts: Record<string, number>
  spentTodayUsd: number
}

const TYPE_LABEL: Record<string, string> = { exporter: '出口企业', forwarder: '货代', overseas_warehouse: '海外仓', other: '其他' }
const VERDICT_LABEL: Record<string, string> = { qualified: '合格', unsure: '拿不准', rejected: '排除' }
const HUMAN_LABEL: Record<string, string> = { keep: '已留下', remove: '已剔除', contacted: '已联系', refused: '对方拒收' }

type Action = 'keep' | 'remove' | 'contacted' | 'refused'

export default function PoolTab() {
  const [data, setData] = useState<PoolData | null>(null)
  const [verdict, setVerdict] = useState('qualified')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [importText, setImportText] = useState('')
  const [busyId, setBusyId] = useState('')

  const load = useCallback(async () => {
    setError('')
    const qs = new URLSearchParams()
    if (verdict !== 'all') qs.set('verdict', verdict)
    const res = await fetch(`/api/admin/prospecting/pool?${qs}`)
    const body = (await res.json()) as PoolData & { error?: string }
    if (!res.ok) { setError(body.error ?? '加载失败'); return }
    setData(body)
  }, [verdict])

  useEffect(() => { void load() }, [load])

  async function mark(row: PoolRow, action: Action) {
    if (action === 'refused' && !window.confirm(`标记「${row.domain}」对方拒收？这家以后永远不再列为可联系，撤不掉。`)) return
    setBusyId(row.id); setError(''); setMessage('')
    const res = await fetch(`/api/admin/prospecting/pool/${row.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    })
    const body = (await res.json()) as { error?: string }
    setBusyId('')
    if (!res.ok) { setError(body.error ?? '操作失败'); return }
    await load()
  }

  async function runImport() {
    setError(''); setMessage('')
    const lines = importText.split('\n').map((l) => l.trim()).filter(Boolean)
    const res = await fetch('/api/admin/prospecting/pool', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines }),
    })
    const body = (await res.json()) as { imported?: number; skipped?: number; error?: string }
    if (!res.ok) { setError(body.error ?? '导入失败'); return }
    setMessage(`已记下 ${body.imported ?? 0} 家，${body.skipped ?? 0} 行看不懂已跳过`)
    setImportText('')
    await load()
  }

  if (data?.tableMissing) {
    return <p className="rounded-xl border border-me-charcoal/10 bg-white p-4 text-sm text-me-charcoal/70">还没建表：这个功能的数据库表还没上线，上线后这里才会有内容。</p>
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-me-charcoal/70">
        后台每天自动找中国出海企业、货代、海外仓，读它们自己的官网，合格的放进这里。它不发邮件、不替你填别人网站的表单，联系仍由你来做。
      </p>
      {data && (
        <p className="text-sm text-me-charcoal/70">
          合格 {data.counts.qualified ?? 0} · 拿不准 {data.counts.unsure ?? 0} · 排除 {data.counts.rejected ?? 0} · 网站没测成 {data.counts.unreadable ?? 0} · 近 24 小时花费约 US${data.spentTodayUsd}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="text-me-charcoal/70">看哪些：</label>
        <select value={verdict} onChange={(e) => setVerdict(e.target.value)} className="rounded-md border border-me-charcoal/15 px-2 py-1">
          <option value="qualified">合格</option>
          <option value="unsure">拿不准</option>
          <option value="rejected">排除</option>
          <option value="all">全部</option>
        </select>
      </div>
      {error && <p className="text-sm text-[#C2453A]">{error}</p>}
      {message && <p className="text-sm text-[#5C8A4A]">{message}</p>}

      <div className="overflow-x-auto rounded-xl border border-me-charcoal/10 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-me-ivory text-xs text-me-charcoal/60">
            <tr><th className="p-2">公司</th><th className="p-2">类型 / 地区</th><th className="p-2">官网</th><th className="p-2">公开业务邮箱（出处）</th><th className="p-2">官网原话</th><th className="p-2">操作</th></tr>
          </thead>
          <tbody>
            {(data?.rows ?? []).length === 0 && (
              <tr><td colSpan={6} className="p-4 text-me-charcoal/50">还没有记录。开关打开并跑过一次之后，这里才会出现公司。</td></tr>
            )}
            {(data?.rows ?? []).map((row) => (
              <tr key={row.id} className="border-t border-me-charcoal/10 align-top">
                <td className="p-2">
                  <div className="font-medium">{row.company_name ?? row.domain}</div>
                  <div className="text-xs text-me-charcoal/50">{row.verdict ? VERDICT_LABEL[row.verdict] : row.check_state}{row.human_verdict ? ` · ${HUMAN_LABEL[row.human_verdict]}` : ''}</div>
                </td>
                <td className="p-2">{row.company_type ? TYPE_LABEL[row.company_type] : '—'}<div className="text-xs text-me-charcoal/50">{row.region ?? ''}</div></td>
                <td className="p-2">
                  <a className="text-me-ochre underline" href={`https://${row.domain}`} target="_blank" rel="noreferrer noopener">{row.domain}</a>
                  {row.contact_page_url && <div><a className="text-xs underline" href={row.contact_page_url} target="_blank" rel="noreferrer noopener">联系页</a></div>}
                </td>
                <td className="p-2">
                  {row.business_email ? (
                    <>
                      <div>{row.business_email}</div>
                      <div className="text-xs text-me-charcoal/50">来自 <a className="underline" href={row.business_email_source_url ?? '#'} target="_blank" rel="noreferrer noopener">官网页面</a> · {row.business_email_seen_on} · 未发现拒收声明（不等于对方同意）</div>
                    </>
                  ) : row.refusal_found ? <span className="text-[#C2453A]">官网写了谢绝推销，未记邮箱</span> : '—'}
                </td>
                <td className="max-w-xs p-2 text-xs text-me-charcoal/70">{row.evidence.map((q, i) => <div key={i}>“{q}”</div>)}</td>
                <td className="p-2">
                  <div className="flex flex-wrap gap-1">
                    {(['keep', 'remove', 'contacted', 'refused'] as Action[]).map((a) => (
                      <button key={a} disabled={busyId === row.id || row.human_verdict === 'refused'} onClick={() => void mark(row, a)}
                        className="rounded border border-me-charcoal/20 px-2 py-0.5 text-xs hover:bg-me-ivory disabled:opacity-40">
                        {a === 'keep' ? '留下' : a === 'remove' ? '剔除' : a === 'contacted' ? '已联系' : '对方拒收'}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-xl border border-me-charcoal/10 bg-white p-4">
        <p className="text-sm font-medium">把已经联系过的公司贴进来（每行一个官网地址），避免重复打扰</p>
        <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={4}
          className="mt-2 w-full rounded-md border border-me-charcoal/15 p-2 text-sm" placeholder="例如：https://example.com" />
        <button onClick={() => void runImport()} disabled={!importText.trim()} className="mt-2 rounded-md bg-me-charcoal px-3 py-1.5 text-sm text-white disabled:opacity-40">记下这些公司</button>
      </div>
    </div>
  )
}
