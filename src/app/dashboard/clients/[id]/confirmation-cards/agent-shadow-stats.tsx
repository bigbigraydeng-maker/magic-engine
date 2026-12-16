'use client'

import { useEffect, useState } from 'react'
import type { ShadowMatchRates } from '@/lib/confirmation-card/agent-shadow/types'

function pct(rate: number | null): string {
  if (rate === null) return '—'
  return `${Math.round(rate * 100)}%`
}

function LineStat({ label, data }: { label: string; data: ShadowMatchRates['ads'] }) {
  return (
    <div className="rounded-xl border border-black/8 bg-[#faf9f6] px-3 py-2">
      <p className="text-xs font-semibold text-me-charcoal/60">{label}</p>
      <p className="mt-1 text-lg font-bold text-me-charcoal">{pct(data.rate)}</p>
      <p className="text-xs text-me-charcoal/55">
        一致 {data.matched} / 已决定 {data.decided}
      </p>
    </div>
  )
}

export function AgentShadowStatsPanel({ clientId }: { clientId: string }) {
  const [stats, setStats] = useState<ShadowMatchRates | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/clients/${clientId}/confirmation-cards`, { cache: 'no-store' })
        const json = (await res.json().catch(() => null)) as { agentShadowStats?: ShadowMatchRates }
        if (!res.ok || !json.agentShadowStats) {
          if (!cancelled) setFailed(true)
          return
        }
        if (!cancelled) setStats(json.agentShadowStats)
      } catch {
        if (!cancelled) setFailed(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [clientId])

  if (failed) return null
  if (!stats) {
    return (
      <section className="rounded-2xl border border-black/10 bg-white p-4" aria-busy="true">
        <p className="text-sm text-me-charcoal/65">正在读 Agent 影子对比…</p>
      </section>
    )
  }

  if (stats.total.decided === 0) return null

  return (
    <section className="rounded-2xl border border-me-ochre/25 bg-me-ochre/5 p-4" aria-label="Agent 影子对比一致率">
      <h2 className="text-sm font-bold text-me-charcoal">Agent 影子对比（只记不算）</h2>
      <p className="mt-1 text-xs leading-relaxed text-me-charcoal/65">
        AI 出卡建议点确认；大瑞的同意 / 修改 / 拒绝记在下面。一致率 = 两边都同意的比例。
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <LineStat label="广告线" data={stats.ads} />
        <LineStat label="社媒线" data={stats.social} />
        <LineStat label="合计" data={stats.total} />
      </div>
    </section>
  )
}