/**
 * 试用页「客人跟进一览」：顶上一排栏目（人数 + 超时人数），点一栏看这一栏的客人，按该先处理谁排好。
 * 只读：不发信、不改客人状态。现有页面一处没动，这一页只能从链接进。
 */

import Link from 'next/link'
import { groupMeta, type FollowupGroup } from '@/lib/crm/followup-progress/groups'
import { LANES, laneMeta, type Lane, type PipelineTrial } from '@/lib/crm/pipeline-trial/lanes'
import type { SystemSendDay } from '@/lib/crm/pipeline-trial/system-sends'

/** How many guests one lane lists. The page says so when there are more. */
export const LANE_LIST_MAX = 200

function LaneCard({ href, active, label, total, overdue, overdueLabel, rule, available }: { href: string; active: boolean; label: string; total: number; overdue: number; overdueLabel: string | null; rule: string; available: boolean }): JSX.Element {
  const body = (
    <>
      <div className="text-[13px] text-me-charcoal/75">{label}</div>
      <div className="my-1 text-[26px] font-bold leading-none tabular-nums text-me-charcoal">{available ? total : '—'}</div>
      {available && overdueLabel !== null && overdue > 0 ? (
        <span className="inline-block rounded-full bg-[#FBE4E1] px-2 py-0.5 text-[12px] font-semibold text-[#B3261E]">{overdueLabel} {overdue}</span>
      ) : available && overdueLabel !== null ? (
        <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700">没有超时的</span>
      ) : null}
      <div className="mt-1.5 text-[11.5px] leading-snug text-me-charcoal/60">{rule}</div>
    </>
  )
  const cls = `block rounded-xl border-2 bg-white p-3 ${active ? 'border-me-charcoal' : 'border-transparent'}`
  return available ? <Link href={href} className={cls}>{body}</Link> : <div className={`${cls} opacity-70`}>{body}</div>
}

function dayLabel(day: string): string {
  const [, m, d] = day.split('-')
  return `${Number(m)} 月 ${Number(d)} 日`
}

export function PipelineTrialView({ clientId, trial, lane, systemSends, loadMs }: { clientId: string; trial: PipelineTrial; lane: Lane; systemSends: SystemSendDay[]; loadMs: number }): JSX.Element {
  const base = `/dashboard/clients/${clientId}/crm`
  const meta = laneMeta()
  const groups = groupMeta()
  const all = trial.rows.filter((r) => r.lane === lane)
  const rows = all.slice(0, LANE_LIST_MAX)
  const outside = Object.entries(trial.outside) as Array<[FollowupGroup, number]>
  return (
    <>
      <div className="mb-4 rounded-lg border border-me-yellow bg-me-yellow/15 px-4 py-2.5 text-[13px] text-me-charcoal">
        这是试用页，只用来看：不会发信，也不会改任何客人的状态。你平时用的页面没有变。觉得哪里好用、哪里别扭，告诉 Magic Engine。
      </div>
      <h1 className="mb-3 text-xl font-semibold text-me-charcoal">客人跟进一览</h1>
      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {LANES.map((l) => {
          const s = trial.lanes.find((x) => x.lane === l)
          return <LaneCard key={l} href={`${base}/pipeline-trial?lane=${l}`} active={l === lane} label={meta[l].label} total={s?.total ?? 0} overdue={s?.overdue ?? 0} overdueLabel={meta[l].overdueLabel} rule={meta[l].rule} available={s?.available ?? false} />
        })}
      </div>

      <section className="rounded-xl bg-white p-4">
        <h2 className="text-[15px] font-semibold text-me-charcoal">{meta[lane].label}（{all.length} 位）</h2>
        <p className="mb-2 mt-0.5 text-[12.5px] text-me-charcoal/65">
          {lane === 'new_today' || lane === 'first_contact' ? '超时的排最前面，等得最久的先打；还在时限内的排在后面，最新进来的在前。' : lane === 'staff' ? '客人在等回话的排最前面；其余按最久没人联系的先排。' : lane === 'ai' ? '这些客人现在由 AI 跟进，不用你打。' : '最久没人联系的排最前面。'}
        </p>
        {rows.length === 0 ? (
          <p className="rounded border border-me-charcoal/15 bg-me-ivory p-3 text-sm text-me-charcoal">这一栏现在没有人。</p>
        ) : (
          <ul>
            {rows.map((r) => (
              <li key={r.contactId} className="flex items-center gap-3 border-t border-me-charcoal/10 py-2.5 text-sm">
                <span className="w-40 shrink-0 truncate font-medium text-me-charcoal">{r.name}</span>
                <span className="min-w-0 flex-1 text-[13px] text-me-charcoal/80">{r.why}</span>
                {r.overdue ? <span className="shrink-0 rounded-full bg-[#FBE4E1] px-2 py-0.5 text-[12px] font-semibold text-[#B3261E]">超时</span> : null}
                <Link className="shrink-0 rounded-lg bg-me-charcoal px-3 py-1.5 text-[13px] text-white" href={`${base}/all?view=all&contact=${r.contactId}`} target="_blank" rel="noreferrer">打开客人记录</Link>
              </li>
            ))}
          </ul>
        )}
        {all.length > rows.length ? <p className="mt-3 text-[12.5px] text-me-charcoal/70">这里只列前 {LANE_LIST_MAX} 位，这一栏一共 {all.length} 位。</p> : null}
        <p className="mt-3 text-[12.5px] leading-relaxed text-me-charcoal/60">「打开客人记录」会在新标签页打开你平时用的客人页面，电话和信都在那里处理。时间只认系统里记下的电话、邮件和 WhatsApp；用自己手机打的看不到。</p>
      </section>

      <section className="mt-4 rounded-xl bg-white p-4">
        <h2 className="text-[15px] font-semibold text-me-charcoal">系统这几天替你发了什么</h2>
        {systemSends.length === 0 ? (
          <p className="mt-1 text-[13px] text-me-charcoal/70">最近 7 天系统没有自动发过信。</p>
        ) : (
          <ul className="mt-1">
            {systemSends.map((s) => (
              <li key={s.day} className="flex gap-3 border-t border-me-charcoal/10 py-2 text-[13px] text-me-charcoal/85 first:border-t-0">
                <span className="w-24 shrink-0 tabular-nums text-me-charcoal/60">{dayLabel(s.day)}</span>
                <span>系统自动发出 {s.sent} 封信</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-4 text-[12.5px] leading-relaxed text-me-charcoal/65">
        <p>另有 {trial.outsideTotal} 位还没成交的客人不在上面几栏里{outside.length > 0 ? '：' : '。'}{outside.map(([g, n]) => `${groups[g].label} ${n} 位`).join('；')}{outside.length > 0 ? '。' : ''}</p>
        <p className="mt-1">这一页的分法和「跟进进度」页是同一套，只是多了时限。这次读数用了 {(loadMs / 1000).toFixed(1)} 秒。</p>
      </section>
    </>
  )
}
