'use client'

/**
 * 「电话后要发的信」：电话里答应了客人下一步，AI 已经按通话内容把信起草好、存着等人看。
 * 这一页不现场起草（和「聊过没下文」不同）：信已经在了，员工对着通话要点看一眼，要改就改，逐封点「放行」或「不发了」。
 * 放行走专用的放行接口：那一刻再查一遍客人和信的内容，才走现有的发信那条路。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { FACT_LABEL } from '../CallAnalysisCard'

interface CheckLine { id: string; status: 'pass' | 'warn' | 'fail'; label: string; detail: string }
interface Point { key: string; value: string; quote: string }
export interface PostCallLetter { id: string; contactId: string; contactName: string | null; recipient: string | null; callStartedAt: string; draftedAt: string; subject: string; body: string; checks: CheckLine[]; points: Point[]; blocked: string | null }

/** `stale` = the text was changed after the checks ran. `done` = this card is finished (sent / discarded / refused for good). */
interface CardState { subject: string; body: string; checks: CheckLine[]; stale: boolean; working: null | 'checking' | 'sending' | 'discarding'; message: { tone: 'ok' | 'bad' | 'unsure'; text: string } | null; done: boolean }

const CHECK_ICON: Record<CheckLine['status'], string> = { pass: '✓', warn: '⚠', fail: '✗' }
const CHECK_TONE: Record<CheckLine['status'], string> = { pass: 'text-green-700', warn: 'text-amber-700', fail: 'text-red-700' }
const MESSAGE_TONE = { ok: 'text-green-700', bad: 'text-red-700', unsure: 'text-amber-700' } as const

function when(iso: string): string {
  const t = new Date(iso)
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function initial(l: PostCallLetter): CardState {
  return { subject: l.subject, body: l.body, checks: l.checks, stale: false, working: null, message: null, done: false }
}

/** A letter can be released only when its checks describe the text as it stands and none of them failed. */
function canRelease(l: PostCallLetter, s: CardState): boolean {
  return l.blocked === null && l.recipient !== null && !s.done && s.working === null && !s.stale && !s.checks.some((c) => c.status === 'fail')
}

async function post(url: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, json: ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown> }
}

const errorOf = (json: Record<string, unknown>, fallback: string): string => (typeof json.error === 'string' ? json.error : fallback)

export function PostCallLetterBoard({ clientId }: { clientId: string }) {
  const [letters, setLetters] = useState<PostCallLetter[] | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [cards, setCards] = useState<Record<string, CardState>>({})
  const cardsRef = useRef<Record<string, CardState>>({})
  const api = `/api/clients/${clientId}/crm/post-call-letters`

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(api)
      const json = (await res.json().catch(() => ({}))) as { letters?: PostCallLetter[]; enabled?: boolean; error?: string }
      if (!res.ok || !json.letters) throw new Error(json.error ?? '读不到电话后的信')
      const next: Record<string, CardState> = {}
      for (const l of json.letters) next[l.id] = initial(l)
      cardsRef.current = next
      setCards(next)
      setEnabled(json.enabled !== false)
      setLetters(json.letters)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '读不到电话后的信')
    }
  }, [api])
  useEffect(() => { void load() }, [load])

  const patch = (id: string, p: Partial<CardState>) => {
    const now = cardsRef.current[id]
    if (!now) return
    cardsRef.current = { ...cardsRef.current, [id]: { ...now, ...p } }
    setCards(cardsRef.current)
  }

  const edit = (id: string, p: { subject?: string; body?: string }) => {
    const now = cardsRef.current[id]
    if (now && !now.done && now.working === null) patch(id, { ...p, stale: true, message: null })
  }

  const recheck = async (l: PostCallLetter) => {
    const before = cardsRef.current[l.id]
    if (!before || before.working !== null) return
    patch(l.id, { working: 'checking', message: null })
    try {
      const out = await post(`/api/clients/${clientId}/crm/contacts/${l.contactId}/email/compose/check`, { subject: before.subject, body: before.body, postCall: true })
      const now = cardsRef.current[l.id]
      const same = now !== undefined && now.subject === before.subject && now.body === before.body
      if (out.status === 200 && Array.isArray(out.json.checks) && same) patch(l.id, { working: null, checks: out.json.checks as CheckLine[], stale: false })
      else patch(l.id, { working: null, message: out.status === 200 ? null : { tone: 'bad', text: errorOf(out.json, '暂时没法检查，稍后再试。') } })
    } catch {
      patch(l.id, { working: null, message: { tone: 'bad', text: '网络出错，没检查成。' } })
    }
  }

  const release = async (l: PostCallLetter) => {
    const s = cardsRef.current[l.id]
    if (!s || !canRelease(l, s)) return
    if (!window.confirm(`把这封信从销售邮箱发给 ${l.contactName ?? '这位客人'}（${l.recipient ?? ''}）。确定吗？`)) return
    patch(l.id, { working: 'sending', message: null })
    try {
      const out = await post(`${api}/release`, { letterId: l.id, subject: s.subject, body: s.body, expectedRecipient: l.recipient })
      if (out.status === 200) return patch(l.id, { working: null, done: true, message: { tone: 'ok', text: out.json.duplicate === true ? '这封之前已经发出过，没有再发第二遍。' : '已发出。' } })
      // 502 / 503 or an unfinished identical send: the outcome is not known, so never invite a resend.
      const unsure = out.status === 502 || out.status === 503 || out.json.reason === 'duplicate_unfinished' || out.json.reason === 'send_unknown'
      const checks = Array.isArray(out.json.checks) ? { checks: out.json.checks as CheckLine[], stale: false } : {}
      patch(l.id, { working: null, ...checks, done: unsure || out.json.final === true, message: { tone: unsure ? 'unsure' : 'bad', text: errorOf(out.json, '发送失败，稍后再试。') + (unsure ? ' 先别重发：看客人的往来记录。' : '') } })
    } catch {
      patch(l.id, { working: null, done: true, message: { tone: 'unsure', text: '网络出错，这封有没有发出去还不确定。先别重发，看客人的往来记录。' } })
    }
  }

  const discard = async (l: PostCallLetter) => {
    const s = cardsRef.current[l.id]
    if (!s || s.done || s.working !== null) return
    if (!window.confirm('这封信不发了，会从这一页拿掉。确定吗？')) return
    patch(l.id, { working: 'discarding', message: null })
    try {
      const out = await post(`${api}/discard`, { letterId: l.id })
      if (out.status === 200) patch(l.id, { working: null, done: true, message: { tone: 'ok', text: '已记下：这封不发。' } })
      else patch(l.id, { working: null, done: out.status === 409, message: { tone: 'bad', text: errorOf(out.json, '没记上，稍后再点一次。') } })
    } catch {
      patch(l.id, { working: null, message: { tone: 'bad', text: '网络出错，没记上。' } })
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 data-crm-legacy-title className="text-2xl font-black text-me-charcoal">电话后要发的信</h1>
      <p className="mt-1 text-sm text-me-charcoal/70">电话里答应了客人下一步（发行程、发报价、回头再聊…），AI 已经按那通电话把信写好放在这里。对着通话要点看一眼，要改就改，点「放行」才会发；不合适就点「不发了」。放行那一刻系统会再查一遍：客人要是已经订团、又来过电话或消息、或者已经有人发过信，这封就不发。</p>
      {!enabled && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">这个客户的「电话后自动起草」现在是关着的，不会有新的信进来；下面是之前留下的，放行不了，可以点「不发了」。</p>}
      {loadError && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{loadError} <button className="underline" onClick={() => void load()}>再试一次</button></p>}
      {letters === null && !loadError && <p className="mt-6 text-sm text-me-charcoal/60">正在读…</p>}
      {letters !== null && letters.length === 0 && <p className="mt-6 rounded-xl border border-me-charcoal/10 bg-white p-4 text-sm text-me-charcoal/70">现在没有等着放行的信。电话聊上了、并且答应了客人下一步，过几分钟信就会出现在这里。</p>}
      {letters !== null && letters.length > 0 && (
        <>
          <p className="mt-4 text-sm font-bold text-me-charcoal">等着你看的 {letters.length} 封</p>
          <ul className="mt-3 space-y-3">
            {letters.map((l) => { const s = cards[l.id]; return s ? <Card key={l.id} letter={l} state={s} clientId={clientId} onEdit={edit} onRecheck={recheck} onRelease={release} onDiscard={discard} /> : null })}
          </ul>
        </>
      )}
    </div>
  )
}

interface CardProps { letter: PostCallLetter; state: CardState; clientId: string; onEdit: (id: string, p: { subject?: string; body?: string }) => void; onRecheck: (l: PostCallLetter) => void; onRelease: (l: PostCallLetter) => void; onDiscard: (l: PostCallLetter) => void }

function Card({ letter: l, state: s, clientId, onEdit, onRecheck, onRelease, onDiscard }: CardProps) {
  const editable = !s.done && s.working === null && l.blocked === null
  const failed = !s.stale && s.checks.some((c) => c.status === 'fail')
  return (
    <li className="rounded-xl border border-me-charcoal/10 bg-white p-3" data-testid="post-call-letter">
      <div className="flex items-baseline justify-between gap-2">
        <Link href={`/dashboard/clients/${clientId}/crm/all?view=all&contact=${l.contactId}`} className="font-bold text-me-charcoal">{l.contactName ?? '（没有名字）'}</Link>
        <span className="text-xs text-me-charcoal/60">{when(l.callStartedAt)} 的电话</span>
      </div>
      <p className="mt-1 text-xs text-me-charcoal/60">发给 {l.recipient ?? '（没有邮箱）'}</p>
      {l.blocked !== null && <p className="mt-1 text-xs text-red-700">现在放行不了：{l.blocked}</p>}
      {l.points.length > 0 && (
        <div className="mt-2 rounded-lg bg-me-charcoal/5 p-2 text-xs text-me-charcoal">
          <p className="font-bold">电话里说了什么（AI 听出来的，请对着信核对）</p>
          <ul className="mt-1 space-y-1">
            {l.points.map((p, i) => <li key={i}><span className="font-bold">{FACT_LABEL[p.key] ?? p.key}：</span>{p.value}{p.quote ? <span className="text-me-charcoal/60">（原话：“{p.quote}”）</span> : null}</li>)}
          </ul>
        </div>
      )}
      <div className="mt-2 space-y-2">
        <input aria-label="主题" disabled={!editable} value={s.subject} onChange={(e) => onEdit(l.id, { subject: e.target.value })} className="w-full rounded border border-me-charcoal/20 px-2 py-1 text-sm" />
        <textarea aria-label="正文" disabled={!editable} value={s.body} onChange={(e) => onEdit(l.id, { body: e.target.value })} rows={9} className="w-full rounded border border-me-charcoal/20 px-2 py-1 text-sm" />
        {s.stale && !s.done && (
          <p className="text-xs text-amber-700">⚠ 你改过这封信，下面的检查是改之前的。<button type="button" disabled={s.working !== null} onClick={() => onRecheck(l)} className="ml-1 underline disabled:opacity-40">{s.working === 'checking' ? '正在检查…' : '重新检查'}</button> 检查过了才能放行。</p>
        )}
        <ul className="text-xs">
          {s.checks.map((c) => <li key={c.id} className={CHECK_TONE[c.status]}>{CHECK_ICON[c.status]} {c.label}{c.detail ? `：${c.detail}` : ''}</li>)}
        </ul>
        {failed && !s.done && <p className="text-xs text-red-700">有检查没过（✗），改好并重新检查后才能放行。</p>}
        {s.message && <p className={`text-sm font-bold ${MESSAGE_TONE[s.message.tone]}`}>{s.message.text}</p>}
        {!s.done && (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canRelease(l, s)} onClick={() => onRelease(l)} className="rounded-lg bg-green-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">{s.working === 'sending' ? '正在发…' : '放行这封'}</button>
            <button type="button" disabled={s.working !== null} onClick={() => onDiscard(l)} className="rounded-lg border border-me-charcoal/20 px-3 py-2 text-sm font-bold text-me-charcoal disabled:opacity-40">{s.working === 'discarding' ? '正在记…' : '不发了'}</button>
          </div>
        )}
      </div>
    </li>
  )
}
