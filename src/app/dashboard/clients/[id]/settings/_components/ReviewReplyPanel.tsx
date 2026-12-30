'use client'

/** 谷歌评价自动回复：选档位、写注意事项、先看看会怎么回。等人点的回复在 ReviewReplyQueue。 */

import { useCallback, useEffect, useState } from 'react'
import { ReviewReplyQueue } from './ReviewReplyQueue'
import { ReviewReplyPreview } from './ReviewReplyPreview'

type Mode = 'off' | 'draft' | 'auto'

export interface ReviewReplyForm {
  mode: Mode
  auto_min_rating: number
  notes: string
  forbidden_phrases: string[]
  max_replies_per_run: number
  lookback_days: number
}

interface Loaded {
  config: ReviewReplyForm
  connected: boolean
  store_picked: boolean
  killed: boolean
  can_edit: boolean
}

const CHOICES: ReadonlyArray<{ value: Mode; label: string; hint: string }> = [
  { value: 'off', label: '关', hint: '不读评价，也不回' },
  { value: 'draft', label: '先给人看', hint: '每天把回复写好，你点了才发' },
  { value: 'auto', label: '好评自动回', hint: '好评写好就发，其余先给人看' },
]

const TURN_ON_CONFIRM = '打开后，好评的回复会直接发到 Google 上，所有人都看得见。确定打开吗？'

const FIELD = 'mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-cyan-600 focus:outline-none focus:ring-1 focus:ring-cyan-600 disabled:bg-slate-50 disabled:text-slate-600'

async function readJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `没连上（${res.status}）`)
  return body
}

function ConnectionNote({ loaded }: { loaded: Loaded }) {
  const text = loaded.killed
    ? '总刹车拉着，所有客户的评价回复现在都不发。'
    : !loaded.connected
      ? '这个客户的 Google 商家页还没连接，先在上面「Google Business Profile」里连接。没连接之前，打开了也不会回。'
      : !loaded.store_picked
        ? '还没定是哪一家门店，在上面「发到哪一家门店」里选一下。'
        : null
  if (!text) return <p className="text-sm text-emerald-800">Google 商家页已连接，每天上午 10:20（新西兰时间）看一次新评价。</p>
  return <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{text}</p>
}

function ModeChoice({ clientId, form, disabled, onChange }: {
  clientId: string; form: ReviewReplyForm; disabled: boolean; onChange: (patch: Partial<ReviewReplyForm>) => void
}) {
  const name = `review-reply-mode-${clientId}`
  return (
    <fieldset className="mt-4">
      <legend className="text-sm font-bold text-slate-800">怎么回</legend>
      <div className="mt-1 divide-y divide-slate-100">
        {CHOICES.map((c) => (
          <label key={c.value} className="flex cursor-pointer items-start gap-3 py-2">
            <input
              type="radio" name={name} value={c.value} checked={form.mode === c.value}
              onChange={() => onChange({ mode: c.value })}
              // 不能编辑的人仍然可以选「关」
              disabled={disabled && c.value !== 'off'}
              className="mt-0.5 h-4 w-4 flex-shrink-0 accent-cyan-700 disabled:opacity-50"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-800">{c.label}</span>
              <span className="block text-sm text-slate-600">{c.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function Fields({ clientId, form, disabled, onChange }: {
  clientId: string; form: ReviewReplyForm; disabled: boolean; onChange: (patch: Partial<ReviewReplyForm>) => void
}) {
  const id = (key: string) => `review-reply-${key}-${clientId}`
  return (
    <div className="mt-4 space-y-4">
      {form.mode === 'auto' && (
        <div>
          <label htmlFor={id('min')} className="text-sm font-bold text-slate-800">几星起自动回</label>
          <select
            id={id('min')} value={form.auto_min_rating} disabled={disabled}
            onChange={(e) => onChange({ auto_min_rating: Number(e.target.value) })} className={FIELD}
          >
            <option value={4}>4 星和 5 星</option>
            <option value={5}>只有 5 星</option>
          </select>
          <p className="mt-1 text-sm text-slate-600">
            3 星及以下一定先给人看。好评里如果有抱怨、提问，或者回复没过检查，也会先给人看。
          </p>
        </div>
      )}
      <div>
        <label htmlFor={id('notes')} className="text-sm font-bold text-slate-800">写回复时要注意什么</label>
        <textarea
          id={id('notes')} rows={3} maxLength={1000} value={form.notes} disabled={disabled}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="例：我们只供货，不负责安装。客人提到安装也不要接。" className={FIELD}
        />
      </div>
      <div>
        <label htmlFor={id('words')} className="text-sm font-bold text-slate-800">回复里不许出现的词，一行一个</label>
        <textarea
          id={id('words')} rows={3} value={form.forbidden_phrases.join('\n')} disabled={disabled}
          onChange={(e) => onChange({ forbidden_phrases: e.target.value.split('\n') })} className={FIELD}
        />
        <p className="mt-1 text-sm text-slate-600">价格、折扣、退款、保修、网址、电话和邮箱本来就不许出现，不用写。</p>
      </div>
    </div>
  )
}

export function ReviewReplyPanel({ clientId }: { clientId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [form, setForm] = useState<ReviewReplyForm | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const body = await readJson<Loaded>(await fetch(`/api/clients/${clientId}/review-reply/config`))
      setLoaded(body)
      setForm(body.config)
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置读不出来')
    }
  }, [clientId])

  useEffect(() => { void load() }, [load])

  if (!loaded || !form) {
    return error
      ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error} <button type="button" onClick={() => void load()} className="font-semibold underline">再试一次</button>
        </div>
      )
      : <p className="text-sm text-slate-600">正在读设置…</p>
  }

  const change = (patch: Partial<ReviewReplyForm>) => { setSaved(false); setForm({ ...form, ...patch }) }
  const dirty = JSON.stringify(form) !== JSON.stringify(loaded.config)

  const save = async () => {
    if (form.mode === 'auto' && loaded.config.mode !== 'auto' && !window.confirm(TURN_ON_CONFIRM)) return
    setSaving(true)
    setError(null)
    try {
      const body = await readJson<{ config: ReviewReplyForm }>(await fetch(`/api/clients/${clientId}/review-reply/config`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      }))
      setLoaded({ ...loaded, config: body.config })
      setForm(body.config)
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : '没存上')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <ConnectionNote loaded={loaded} />
      <ModeChoice clientId={clientId} form={form} disabled={!loaded.can_edit || saving} onChange={change} />
      <Fields clientId={clientId} form={form} disabled={!loaded.can_edit || saving} onChange={change} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button" onClick={() => void save()} disabled={saving || !dirty}
          className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-bold text-white transition hover:bg-cyan-800 disabled:opacity-50"
        >
          {saving ? '正在保存…' : '保存'}
        </button>
        {saved && !dirty && <span role="status" className="text-sm text-emerald-800">已保存</span>}
        {!loaded.can_edit && <span className="text-sm text-slate-600">你可以把它关掉，打开要找 Magic Engine 内部人员。</span>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {loaded.can_edit && <ReviewReplyPreview clientId={clientId} form={form} disabled={!loaded.connected} />}
      {loaded.can_edit && <ReviewReplyQueue clientId={clientId} canSend={loaded.config.mode !== 'off'} />}
    </div>
  )
}
