'use client'

import { useEffect, useState } from 'react'
import type { InstagramViaMetaState } from '@/lib/meta/instagram-link'

type Loaded = InstagramViaMetaState | { state: 'error' }

/** 一行话说清 Instagram 能不能经这个 Facebook 主页发。读不到 / 出错一律不显示成「可以发布」。 */
export function instagramViaMetaText(value: Loaded): { tone: 'ok' | 'bad' | 'unsure' | 'idle'; text: string } {
  switch (value.state) {
    case 'ready':
      return { tone: 'ok', text: `可以发布：${value.username ? `@${value.username}` : `账号 ${value.igUserId}`}（权限和账号都齐了；跟着 Facebook 发 IG 是下一步的功能，现在还不会发）` }
    case 'missing_scopes':
      return { tone: 'bad', text: `缺权限（缺 ${value.missing.join('、')}）：点「重新授权 Facebook 发布主页」，在 Meta 页面勾上这个主页绑的 Instagram 账号` }
    case 'not_linked':
      return { tone: 'bad', text: '主页没绑 IG 专业号：要先在 Instagram 里把账号设成企业号或创作者号，并绑到这个 Facebook 主页' }
    case 'not_connected':
      return { tone: 'idle', text: 'Facebook 发布主页还没授权，授权后才能看 Instagram' }
    default:
      return { tone: 'unsure', text: '读不到，暂时不能确认（不算可以发布），稍后刷新再看' }
  }
}

const TONE_CLASS = {
  ok: 'bg-emerald-50 text-emerald-900',
  bad: 'bg-red-50 text-red-800',
  unsure: 'bg-amber-50 text-amber-900',
  idle: 'bg-slate-50 text-slate-600',
} as const

export function InstagramViaMetaLine({ clientId }: { clientId: string }) {
  const [loaded, setLoaded] = useState<{ clientId: string; value: Loaded } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/clients/${encodeURIComponent(clientId)}/social-connections/instagram-via-meta`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('unavailable')
        return await response.json() as InstagramViaMetaState
      })
      .then(value => setLoaded({ clientId, value }))
      .catch(() => { if (!controller.signal.aborted) setLoaded({ clientId, value: { state: 'error' } }) })
    return () => controller.abort()
  }, [clientId])
  const value = loaded?.clientId === clientId ? loaded.value : null
  if (!value) return <p role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Instagram：正在向 Meta 实时读取…</p>
  const { tone, text } = instagramViaMetaText(value)
  return <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-xs font-semibold ${TONE_CLASS[tone]}`}>Instagram（经这个主页发，实时读取）：{text}</p>
}
