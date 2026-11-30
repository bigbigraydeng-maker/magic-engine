'use client'

/**
 * 广告当天变差的主动提醒开关 + 判定阈值。
 *
 * 每 10 分钟看一次：当天每个结果变贵、昨天就贵、钱花不出去或花超，
 * 都会推给 ME 的人。只提醒，不改任何广告。
 *
 * 三个阈值都先存成字符串草稿，点「保存」才一起提交 —— 勾选框也只改草稿，
 * 避免边输边存把半截数字写进数据库。
 */

import { useCallback, useEffect, useState } from 'react'

interface Settings {
  enabled: boolean
  minSpendMajor: number
  overPct: number
  baselineDays: number
}

interface Draft {
  enabled: boolean
  minSpendMajor: string
  overPct: string
  baselineDays: string
}

function toDraft(s: Settings): Draft {
  return {
    enabled: s.enabled,
    minSpendMajor: String(s.minSpendMajor),
    overPct: String(s.overPct),
    baselineDays: String(s.baselineDays),
  }
}

export function AdsEarlyWarningPanel({ clientId }: { clientId: string }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const load = useCallback(async () => {
    setErr(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/leads-config`)
      const json = (await res.json()) as { config?: { adsEarlyWarning?: Settings }; error?: string }
      if (!res.ok) throw new Error(json.error ?? '加载失败')
      const settings = json.config?.adsEarlyWarning
      if (!settings) throw new Error('这一项只有 ME 的人能看和改')
      setDraft(toDraft(settings))
    } catch (e) {
      setErr(e instanceof Error ? e.message : '加载失败')
    }
  }, [clientId])

  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setErr(null)
    try {
      const payload: Settings = {
        enabled: draft.enabled,
        minSpendMajor: Number(draft.minSpendMajor),
        overPct: Number(draft.overPct),
        baselineDays: Number(draft.baselineDays),
      }
      const res = await fetch(`/api/clients/${clientId}/leads-config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adsEarlyWarning: payload }),
      })
      const json = (await res.json()) as { config?: { adsEarlyWarning?: Settings }; error?: string }
      if (!res.ok) throw new Error(json.error ?? '保存失败')
      const settings = json.config?.adsEarlyWarning
      if (!settings) throw new Error('保存失败')
      setDraft(toDraft(settings))
      setSavedAt(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (err && draft === null) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-xs text-red-600">⚠ {err}</p>
      </div>
    )
  }

  if (draft === null) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-400">加载中...</p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={draft.enabled}
          disabled={saving}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          className="mt-1 h-4 w-4 shrink-0 accent-cyan-600"
        />
        <span>
          <span className="block text-sm font-bold text-slate-800">
            广告当天变差，主动提醒
          </span>
          <span className="mt-1 block text-xs leading-relaxed text-slate-500">
            每 10 分钟看一次。当天每个结果变贵、昨天就贵、钱花不出去或花超，都会推给 ME 的人。只提醒，不改任何广告。
          </span>
        </span>
      </label>

      <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
        <div>
          <label className="block text-sm font-bold text-slate-800" htmlFor={`ew-min-${clientId}`}>
            花到多少才判（广告账户币种）
          </label>
          <input
            id={`ew-min-${clientId}`}
            type="number"
            min={1}
            max={10000}
            value={draft.minSpendMajor}
            disabled={saving}
            onChange={(e) => setDraft({ ...draft, minSpendMajor: e.target.value })}
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-sm font-bold text-slate-800" htmlFor={`ew-pct-${clientId}`}>
            是平时的百分之多少算变差（例如 140 = 贵四成）
          </label>
          <input
            id={`ew-pct-${clientId}`}
            type="number"
            min={110}
            max={500}
            value={draft.overPct}
            disabled={saving}
            onChange={(e) => setDraft({ ...draft, overPct: e.target.value })}
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-sm font-bold text-slate-800" htmlFor={`ew-days-${clientId}`}>
            跟前几天比
          </label>
          <input
            id={`ew-days-${clientId}`}
            type="number"
            min={2}
            max={14}
            value={draft.baselineDays}
            disabled={saving}
            onChange={(e) => setDraft({ ...draft, baselineDays: e.target.value })}
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="rounded-lg bg-cyan-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
        >
          保存
        </button>
      </div>

      {err && <p className="mt-2 text-xs text-red-600">⚠ {err}</p>}
      {!err && savedAt && (
        <p className="mt-2 text-xs text-emerald-600">✓ 已保存（{savedAt}）</p>
      )}
    </div>
  )
}
