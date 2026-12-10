'use client'

/**
 * 「批下一周」：给人看的句子。开关关闭时没有同意按钮，也不会去授权。
 */

import { useEffect, useRef, useState } from 'react'

import { ReelGoPublicPreviewPanel, readFactCheck, type ReelGoPublicPreview } from '@/app/dashboard/factory/_components/PromoteReelButton'
import { ReelListRows, defaultChecked, readReelList, type ReelListItem } from './ReelListRows'
import { youtubeFollow, type YouTubeFollowView } from '@/lib/social/week-pack/youtube-follow'

interface CardView {
  run_id: string
  expected_decision_id: string
  fingerprint: string
  what: string
  date: string
  display_scope: string
  status_line: string
  confirm_enabled: boolean
  decline_enabled: boolean
  blocked_reason: string | null
}

interface PackPage {
  success: true
  enabled: boolean
  reel_go_public: boolean
  reel_scheduled?: boolean
  headline: string
  lines: string[]
  posts_line: string
  cadence_line: string
  message: string | null
  card: CardView | null
  reels: Array<{ work_order_id: string; title: string }>
  receipt_lines: string[]
}

type Load = { kind: 'loading' } | { kind: 'error'; text: string } | { kind: 'ready'; page: PackPage }

interface YouTubeLine { text: string; at: string | null; title: string | null; status: string | null }

/** `/youtube/status` → work order id → its newest YouTube result in plain words; anything malformed is dropped. */
function readYouTubeResults(value: unknown): Record<string, YouTubeLine> {
  const results = value && typeof value === 'object' ? (value as { results?: unknown }).results : null
  if (!results || typeof results !== 'object') return {}
  return Object.fromEntries(Object.entries(results as Record<string, unknown>).flatMap(([id, row]) => {
    const r = row && typeof row === 'object' ? (row as { text?: unknown; at?: unknown; title?: unknown; status?: unknown }) : null
    if (!r || typeof r.text !== 'string' || !r.text.trim()) return []
    const title = typeof r.title === 'string' && r.title.trim() ? r.title : null
    return [[id, { text: r.text, at: typeof r.at === 'string' ? r.at : null, title, status: typeof r.status === 'string' ? r.status : null }]]
  }))
}

/** When a YouTube result was written, as MM-DD HH:mm on this computer's clock, so an old line reads as old. */
function stamp(at: string | null): string {
  const d = at ? new Date(at) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `（${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}）`
}

/** One private Short waiting for (or done with) its documentary link in YouTube Studio. */
interface LinkTaskView { workOrderId: string | null; title: string | null; state: 'needs_link' | 'linked' | 'no_match'; what: string | null; how: string | null; href: string }

/** `/youtube/long-video-link` → its tasks; anything malformed is dropped. Only Studio links are kept as links. */
function readLinkTasks(value: unknown): LinkTaskView[] {
  const tasks = value && typeof value === 'object' ? (value as { tasks?: unknown }).tasks : null
  if (!Array.isArray(tasks)) return []
  return tasks.flatMap((t) => {
    const r = t && typeof t === 'object' ? (t as Record<string, unknown>) : null
    const state = r?.state
    if (!r || (state !== 'needs_link' && state !== 'linked' && state !== 'no_match')) return []
    if (typeof r.href !== 'string' || !r.href.startsWith('https://studio.youtube.com/video/')) return []
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
    return [{ workOrderId: str(r.workOrderId), title: str(r.title), state, what: str(r.what), how: str(r.how), href: r.href }]
  })
}

const LONG_VIDEO_PENDING = 'YouTube Shorts：挂没挂纪录片的记录现在读不到，这次点「同意这一周」只发 Facebook，YouTube 一条都不会公开。'
const YOUTUBE_SENT_HINT = '已交给 YouTube 后台。结果要等它跑完，过一会儿点「刷新 YouTube 结果」看。'
const STAGE_SENT_HINT = '已交给 YouTube 后台私享上传（只有自己看得见）。传好后这里会列出要挂哪一集纪录片。'
// PM 2026-12-07 「跟」: in scheduled mode the click also nods YouTube for the ticked videos, inside these limits.
const SCHEDULED_FOLLOWS = '点同意＝勾上的视频到点 Facebook 真发出去之后，YouTube Shorts 跟着发；发前再核一遍检查，没过的、纪录片没挂好的照样不发。你撤掉哪条 Facebook，那条 YouTube 也不发。'

function asText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() && !/[{}[\]]/.test(value) ? value : fallback
}

export function readPreview(value: unknown): ReelGoPublicPreview | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.preview_token !== 'string' || row.preview_token.length < 8) return null
  const text = (item: unknown) => (typeof item === 'string' ? item : '')
  return {
    preview_token: row.preview_token,
    page_id: text(row.page_id),
    video_id: text(row.video_id),
    caption: text(row.caption),
    first_comment: text(row.first_comment),
    mode: text(row.mode),
    fact_check: readFactCheck(row.fact_check),
  }
}

function isPage(value: unknown): value is PackPage {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<PackPage>
  return row.success === true && typeof row.enabled === 'boolean' && typeof row.headline === 'string' && Array.isArray(row.lines)
}

export function WeekPackApproval({ clientId }: { clientId: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [seen, setSeen] = useState<Record<string, string>>({})
  const [openPreview, setOpenPreview] = useState<(ReelGoPublicPreview & { work_order_id: string }) | null>(null)
  const [weekReels, setWeekReels] = useState<{ publishHour: number; items: ReelListItem[] } | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [reelsError, setReelsError] = useState<string | null>(null)
  // True only when this client's YouTube Shorts outlet is really connected; anything else keeps the card as it was.
  const [youtube, setYoutube] = useState(false)
  // Whether anything records the long video linked in Studio yet; without it no Short can go public on a click.
  const [longVideoReady, setLongVideoReady] = useState(false)
  // Previewed videos the click would really turn public (not ones already public that would only be synced).
  const [promotable, setPromotable] = useState<Set<string>>(new Set())
  // Newest YouTube result per video (this week's list + the client's last 7 days), only read when connected.
  const [youtubeResults, setYoutubeResults] = useState<Record<string, YouTubeLine>>({})
  // True once the results were really read: only then can "no result yet" mean "not uploaded yet".
  const [youtubeResultsRead, setYoutubeResultsRead] = useState(false)
  const [youtubeHint, setYoutubeHint] = useState<string | null>(null)
  // Private Shorts and their documentary link in Studio: a Short goes public on YouTube only once linked.
  const [linkTasks, setLinkTasks] = useState<LinkTaskView[]>([])
  // Only the latest list request may write state (a slow first read must not overwrite a newer one).
  const reelsSeq = useRef(0)
  const youtubeSeq = useRef(0)
  const linkSeq = useRef(0)

  async function loadWeekReels() {
    const seq = ++reelsSeq.current
    setWeekReels(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/daily-list?scope=week`)
      if (seq !== reelsSeq.current) return
      if (res.status === 403) {
        setReelsError('批视频要全局管理员：你这次点同意只会批 Story，视频不会批。')
        return
      }
      const json: unknown = await res.json().catch(() => null)
      if (seq !== reelsSeq.current) return
      const parsed = readReelList(json)
      if (!res.ok || parsed === null) {
        setReelsError('下周的视频清单没读出来，不要当成没有视频。现在点同意只会批 Story，视频不会批；刷新后再批视频。')
        return
      }
      setWeekReels({ publishHour: parsed.publishHour, items: parsed.items })
      setChecked(defaultChecked(parsed.items))
      setReelsError(null)
    } catch {
      if (seq === reelsSeq.current) setReelsError('下周的视频清单没读出来，不要当成没有视频。现在点同意只会批 Story，视频不会批；刷新后再批视频。')
    }
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/clients/${clientId}/week-pack`)
        const json: unknown = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok || !isPage(json)) {
          const error = json && typeof json === 'object' ? asText((json as { error?: unknown }).error, '') : ''
          setLoad({ kind: 'error', text: error || '整包这一栏读不到，请刷新。不要当成这一周没有内容。' })
          return
        }
        setLoad({ kind: 'ready', page: json })
        if (json.reel_scheduled === true) void loadWeekReels()
      } catch {
        if (!cancelled) setLoad({ kind: 'error', text: '整包这一栏读不到，请刷新。不要当成这一周没有内容。' })
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/clients/${clientId}/youtube/outlet`)
        const json: unknown = await res.json().catch(() => null)
        const body = res.ok && json && typeof json === 'object' ? (json as { connected?: unknown; long_video_record_ready?: unknown }) : null
        if (cancelled) return
        setYoutube(body?.connected === true)
        setLongVideoReady(body?.long_video_record_ready === true)
      } catch {
        if (!cancelled) setYoutube(false)
      }
    })()
    return () => { cancelled = true }
  }, [clientId])

  /** This week's videos by id plus every video with a YouTube result in the last 7 days (kept after a reload). */
  async function loadYouTubeResults(idsCsv: string) {
    const seq = ++youtubeSeq.current
    try {
      const res = await fetch(`/api/clients/${clientId}/youtube/status?recent=1${idsCsv ? `&workOrderIds=${idsCsv}` : ''}`)
      const json: unknown = await res.json().catch(() => null)
      if (seq !== youtubeSeq.current) return
      if (!res.ok) return
      setYoutubeResults(readYouTubeResults(json))
      setYoutubeResultsRead(true)
    } catch {
      // The YouTube line is extra information; the card works the same without it.
    }
  }

  async function loadLinkTasks() {
    const seq = ++linkSeq.current
    try {
      const res = await fetch(`/api/clients/${clientId}/youtube/long-video-link`)
      const json: unknown = await res.json().catch(() => null)
      if (seq !== linkSeq.current) return
      if (res.ok) setLinkTasks(readLinkTasks(json))
    } catch {
      // Without the list no film counts as linked, so the button simply does not name YouTube.
    }
  }

  function refreshYouTube(idsCsv: string) {
    void loadYouTubeResults(idsCsv)
    void loadLinkTasks()
  }

  /** Week films with no YouTube result yet (approved before uploads started at approval) -> queue their private upload. */
  async function stagePrivate(ids: string[]) {
    setBusy(true)
    let failed = 0
    for (const workOrderId of ids) {
      const res = await fetch(`/api/clients/${clientId}/youtube/stage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workOrderId }),
      }).catch(() => null)
      if (!res?.ok) failed += 1
    }
    setBusy(false)
    setYoutubeHint(failed === 0 ? STAGE_SENT_HINT : `${STAGE_SENT_HINT}其中 ${failed} 条没排上，刷新后再点一次。`)
  }

  const clickPublishes = load.kind === 'ready' && load.page.reel_go_public && !load.page.reel_scheduled
  const nowReelIds = clickPublishes && load.kind === 'ready' ? load.page.reels.map((reel) => reel.work_order_id).join(',') : ''
  useEffect(() => {
    if (youtube && clickPublishes) refreshYouTube(nowReelIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtube, clickPublishes, nowReelIds, load])
  // Scheduled mode: read where each week video stands on YouTube, so the card can say which ones follow at the hour.
  const scheduledReelIds = weekReels ? weekReels.items.map((item) => item.work_order_id).join(',') : ''
  useEffect(() => {
    if (youtube && scheduledReelIds) refreshYouTube(scheduledReelIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtube, scheduledReelIds])

  function toggle(id: string) {
    setChecked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function send(action: 'confirm' | 'decline' | 'revoke', card: CardView | null) {
    setBusy(true)
    setNote(null)
    try {
      const reelScheduled = load.kind === 'ready' && load.page.reel_scheduled === true
      const reel_approvals =
        reelScheduled && action === 'confirm' && weekReels
          ? weekReels.items
              .filter((item) => checked.has(item.work_order_id) && item.selectable && item.fingerprint)
              .map((item) => ({
                work_order_id: item.work_order_id,
                fingerprint: item.fingerprint,
                publish_on: item.publish_on,
              }))
          : []
      const preview_tokens = reelScheduled
        ? []
        : Object.entries(seen).map(([work_order_id, preview_token]) => ({ work_order_id, preview_token }))
      const res = await fetch(`/api/clients/${clientId}/week-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          run_id: card?.run_id,
          fingerprint: card?.fingerprint,
          expected_decision_id: card?.expected_decision_id,
          preview_tokens,
          reel_approvals,
        }),
      })
      const json: unknown = await res.json().catch(() => null)
      if (!res.ok || !isPage(json)) {
        const error = json && typeof json === 'object' ? asText((json as { error?: unknown }).error, '') : ''
        setNote(error || '没点成，请刷新后再试。')
        return
      }
      if (youtube && action === 'confirm' && preview_tokens.length > 0) setYoutubeHint(YOUTUBE_SENT_HINT)
      setLoad({ kind: 'ready', page: json })
      setSeen({})
      setPromotable(new Set())
      setOpenPreview(null)
      if (json.reel_scheduled === true) void loadWeekReels()
    } catch {
      setNote('没点成，请刷新后再试。')
    } finally {
      setBusy(false)
    }
  }

  async function preview(workOrderId: string) {
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`/api/factory/work-orders/${workOrderId}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: false }),
      })
      const json: unknown = await res.json().catch(() => null)
      const preview = readPreview(json)
      if (!res.ok || !preview) {
        const error = json && typeof json === 'object' ? asText((json as { error?: unknown }).error, '') : ''
        setNote(error || '预览没做成，请再到视频工厂点一次。')
        return
      }
      setSeen((current) => {
        const next = { ...current }
        delete next[workOrderId]
        return next
      })
      setPromotable((current) => {
        const next = new Set(current)
        next.delete(workOrderId)
        return next
      })
      setOpenPreview({ ...preview, work_order_id: workOrderId })
    } catch {
      setNote('预览没做成，请再到视频工厂点一次。')
    } finally {
      setBusy(false)
    }
  }

  if (load.kind === 'loading') return <section id="approve-week" className="rounded-2xl border border-black/10 bg-white p-4 text-sm text-me-charcoal/70">正在看下一周的整包。</section>
  if (load.kind === 'error') return <section id="approve-week" className="rounded-2xl border border-[#8F2B22]/30 bg-white p-4 text-sm font-medium text-[#8F2B22]">{load.text}</section>

  const page = load.page
  // While the list is still loading the click would send no reels and read as "send none": wait for it.
  const reelsLoading = page.reel_scheduled === true && weekReels === null && reelsError === null
  // Used only in click-publishes mode (scheduled mode counts its own followers with followOf above).
  // Only videos previewed before the click go public, and on YouTube only those whose private copy has its documentary
  // linked in Studio (the long-video gate) — so the button names YouTube, with a count, only for those.
  const linkedIds = new Set(linkTasks.flatMap((t) => (t.state === 'linked' && t.workOrderId ? [t.workOrderId] : [])))
  const youtubeCount = youtube && longVideoReady && page.reel_go_public ? [...promotable].filter((id) => linkedIds.has(id)).length : 0
  const youtubeNow = youtubeCount > 0 && page.reels.length > 0
  const reelIds = new Set(page.reels.map((reel) => reel.work_order_id))
  const earlierYouTube = Object.entries(youtubeResults).filter(([id]) => !reelIds.has(id))
  const needsLink = linkTasks.filter((t) => t.state === 'needs_link')
  const notUploaded = youtubeResultsRead ? page.reels.map((reel) => reel.work_order_id).filter((id) => !youtubeResults[id]) : []
  const approvable = weekReels
    ? weekReels.items.filter((item) => checked.has(item.work_order_id) && item.selectable && item.fingerprint)
    : []
  const checkedReelCount = approvable.length
  // Scheduled mode only: per ticked video, whether YouTube follows at the hour as things stand (null = not shown).
  const linkOf = new Map(linkTasks.flatMap((t) => (t.workOrderId ? [[t.workOrderId, t.state] as const] : [])))
  const followOf = (id: string): YouTubeFollowView | null =>
    youtube && youtubeResultsRead ? youtubeFollow({ result: youtubeResults[id] ?? null, link: linkOf.get(id) ?? null }) : null
  const followCount = approvable.filter((item) => followOf(item.work_order_id)?.follows === true).length
  const followNote = youtube && youtubeResultsRead ? `，其中 ${followCount} 条到点同时发 YouTube` : ''
  return (
    <section id="approve-week" className="space-y-3 rounded-2xl border-2 border-me-ochre bg-white p-5">
      <div>
        <p className="text-xs font-bold text-me-ochre">这周你要做的一件事</p>
        <h2 className="text-xl font-bold text-me-charcoal">批下一周</h2>
        <p className="text-sm font-semibold text-me-charcoal">{page.headline}</p>
      </div>
      {page.message && <p className="text-sm font-medium text-me-charcoal">{page.message}</p>}
      {page.card && (
        <div className="space-y-1 rounded-xl bg-[#f6f7f2] p-3 text-sm text-me-charcoal">
          <p className="font-semibold">{page.card.status_line}</p>
          {page.card.blocked_reason && <p className="text-[#8F2B22]">{page.card.blocked_reason}</p>}
        </div>
      )}
      <details className="text-sm text-me-charcoal/80">
        <summary className="cursor-pointer text-xs font-semibold text-me-charcoal/70">这一批包含什么、怎么算的（点开看）</summary>
        <div className="mt-2 space-y-1">
          {page.card && (
            <>
              <p>{page.card.what}</p>
              <p>{page.card.date}</p>
              <p>{page.card.display_scope}</p>
            </>
          )}
          <ul className="space-y-1">
            {page.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p>{page.posts_line}</p>
          <p className="text-xs text-me-charcoal/70">{page.cadence_line}</p>
        </div>
      </details>
      {page.reel_scheduled ? (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-me-charcoal">下周的视频{weekReels ? `（${weekReels.items.length} 条）` : ''}</h3>
          {reelsError && <p className="text-sm font-medium text-[#8F2B22]">{reelsError}</p>}
          {weekReels === null && !reelsError && (
            <p className="text-sm text-me-charcoal/70">正在读下周的视频。</p>
          )}
          {weekReels && weekReels.items.length === 0 && (
            <p className="text-sm text-me-charcoal/70">下周还没有排了日子的视频。</p>
          )}
          {weekReels && weekReels.items.length > 0 && (
            <ReelListRows
              items={weekReels.items}
              publishHour={weekReels.publishHour}
              checked={checked}
              onToggle={toggle}
              disabled={busy}
              renderExtra={(item) => {
                const follow = checked.has(item.work_order_id) && item.selectable ? followOf(item.work_order_id) : null
                return follow && <p className={`text-xs ${follow.follows ? 'font-semibold text-me-charcoal' : 'text-me-charcoal/70'}`}>{follow.text}</p>
              }}
            />
          )}
          <p className="text-xs text-me-charcoal/70">勾上的视频会在各自那天 {weekReels?.publishHour ?? 18}:00 自动公开到主页；没勾的这一周不发。公开前可以在「已授权、还没公开」里撤回。</p>
          {youtube && <p className="text-xs text-me-charcoal/70">{SCHEDULED_FOLLOWS}</p>}
          {youtube && weekReels && weekReels.items.length > 0 && !youtubeResultsRead && (
            <p className="text-xs text-me-charcoal/70">每条视频 YouTube 那边走到哪了现在读不到，所以这里不说哪几条会跟；到点照样再核一遍，过了才发。</p>
          )}
        </div>
      ) : (
        page.reel_go_public && page.reels.length > 0 && (
          <ul className="space-y-2">
            {page.reels.map((reel) => (
              <li key={reel.work_order_id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-me-charcoal">{reel.title}</span>
                <button type="button" disabled={busy} onClick={() => void preview(reel.work_order_id)} className="rounded-lg border border-black/15 px-2 py-1 text-xs font-semibold">
                  {seen[reel.work_order_id] ? '已看过' : '先预览'}
                </button>
                {youtube && youtubeResults[reel.work_order_id] && (
                  <span className="text-xs text-me-charcoal/70">YouTube：{youtubeResults[reel.work_order_id].text}{stamp(youtubeResults[reel.work_order_id].at)}</span>
                )}
              </li>
            ))}
            {openPreview && (
              <li>
                <ReelGoPublicPreviewPanel
                  preview={openPreview}
                  actions={(
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSeen((current) => ({ ...current, [openPreview.work_order_id]: openPreview.preview_token }))
                        if (openPreview.mode === 'promote') setPromotable((current) => new Set(current).add(openPreview.work_order_id))
                        setOpenPreview(null)
                      }}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >我看过了</button>
                  )}
                />
              </li>
            )}
            <li className="text-xs text-me-charcoal/70">看过公开内容之后，这条才会算预览过。还没看过的不会公开。预览只有几分钟，过了要再点一次。</li>
          </ul>
        )
      )}
      {youtube && page.reel_go_public && !page.reel_scheduled && (
        <div className="space-y-1 text-xs text-me-charcoal/70">
          {!longVideoReady && <p>{LONG_VIDEO_PENDING}</p>}
          {youtubeHint && <p>{youtubeHint}</p>}
          {needsLink.length > 0 && (
            <>
              <p className="font-semibold">YouTube 要先挂纪录片（{needsLink.length} 条，挂好之前这几条点了也不会发 YouTube）：</p>
              <ul className="space-y-1">
                {needsLink.map((t) => (
                  <li key={t.href}>
                    {t.what}{' '}
                    <a href={t.href} target="_blank" rel="noreferrer" className="font-semibold underline">打开 YouTube 工作室</a>
                    {t.how && (
                      <details>
                        <summary className="cursor-pointer">怎么挂、挂完怎么记</summary>
                        <p>{t.how}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {notUploaded.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void stagePrivate(notUploaded)} className="font-semibold underline disabled:opacity-40">
              这周还有 {notUploaded.length} 条没传 YouTube：先传私享版（只有自己看得见）
            </button>
          )}
          {earlierYouTube.length > 0 && (
            <>
              <p className="font-semibold">最近 7 天 YouTube 那边：</p>
              <ul className="space-y-1">
                {earlierYouTube.map(([id, line]) => <li key={id}>{line.title ?? '一条视频'}：{line.text}{stamp(line.at)}</li>)}
              </ul>
            </>
          )}
          <button type="button" onClick={() => refreshYouTube(nowReelIds)} className="block font-semibold underline">
            刷新 YouTube 结果
          </button>
        </div>
      )}
      {page.receipt_lines.length > 0 && (
        <ul className="space-y-1 text-sm text-me-charcoal">
          {page.receipt_lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
        </ul>
      )}
      {note && <p className="text-sm font-medium text-[#8F2B22]">{note}</p>}
      {page.enabled && (
        <div className="flex flex-wrap gap-2">
          {page.card && (
            <button type="button" disabled={busy || !page.card.confirm_enabled || reelsLoading} onClick={() => void send('confirm', page.card)} className="rounded-lg bg-me-ochre px-3 py-1.5 text-sm font-bold text-me-charcoal disabled:opacity-40">
              {!page.reel_scheduled ? (youtubeNow ? `同意这一周（视频发 Facebook，其中 ${youtubeCount} 条同时发 YouTube Shorts）` : '同意这一周') : reelsError ? '同意这一周（只批 Story，视频这次不批）' : `同意这一周（视频 ${checkedReelCount} 条${followNote}）`}
            </button>
          )}
          {page.card && (
            <button type="button" disabled={busy || !page.card.decline_enabled} onClick={() => void send('decline', page.card)} className="rounded-lg border border-black/15 px-3 py-1.5 text-sm font-semibold disabled:opacity-40">
              这一周先不发
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void send('revoke', page.card)} className="rounded-lg border border-black/15 px-3 py-1.5 text-sm font-semibold disabled:opacity-40">
            停掉还没发出去的
          </button>
        </div>
      )}
    </section>
  )
}
