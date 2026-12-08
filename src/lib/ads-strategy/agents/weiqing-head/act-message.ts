/**
 * 卫青 · 主脑：早报里「AI 在框里自己做了什么 / 哪几件没自己做」那一段，以及跟着变的最后一行。纯函数。
 *
 * 规矩：做了的写清改前改后和为什么，带记录号，告诉 PM 怎么撤；没做成的照实写内核给的原因，
 * 不说「广告没变」这种没核过的话；没自己做的每件一句为什么（本来就不是广告动作的不重复列）。
 * 一件都没交、或交了内核明确没做时，最后一行照旧「只提议」；交了但说不准结果的，最后一行指去健康页记录。
 *
 * 🔴 撤回只指健康页「申请撤回 → 批准撤回」那条已有的路（PM 本人批、回读平台、撤完同类动作改回要人批）。
 *    早报是服务器经主机器人推的，服务器收不到回复；不在消息里承诺「回复机器人就能撤」。
 */
import { APP_BASE } from '@/lib/pm-todo/binding-request-items'
import { FOOTER, money } from './message'
import { NOT_A_MOVE_REASON } from './act-plan'
import { DONE_STATUSES, UNKNOWN_STATUSES, type ActOutcome, type HeadActRecord } from './act'
import type { HeadProgress } from './types'

export function healthHref(clientId: string): string {
  return `${APP_BASE}/dashboard/clients/${clientId}/ads-health`
}

function currencyOf(p: HeadProgress): string {
  if (p.spend.ok) return p.spend.value.currency
  return p.frame.ok && p.frame.value ? p.frame.value.currency : ''
}

function what(o: ActOutcome, cur: string, done = true): string {
  const name = `「${o.adsetName ?? o.adsetId}」`
  const per = (cents: number) => money(cents / 100, cur)
  return o.kind === 'pause'
    ? `${done ? '停了' : '停'}${name}（原来每天 ${per(o.beforeCents)}）`
    : `${name}每天预算 ${per(o.beforeCents)} → ${per(o.afterCents)}`
}

function intent(o: ActOutcome): string {
  return `${o.kind === 'pause' ? '想停' : '想减'}「${o.adsetName ?? o.adsetId}」`
}

function shortId(runId: string | null): string {
  return runId ? `（记录 ${runId.slice(0, 8)}）` : ''
}

function doneLines(done: readonly ActOutcome[], cur: string): string[] {
  if (done.length === 0) return []
  const lines = ['【AI 在框里自己做了】']
  for (const o of done) {
    const earlier = o.status === 'already' ? '（今天早些时候已经做过）' : ''
    lines.push(`${o.no}. ${what(o, cur)}${earlier}——${o.why}${shortId(o.runId)}`)
  }
  return lines
}

function notDoneText(o: ActOutcome): string {
  const why = o.reason ?? '没说原因'
  if (o.status === 'not_done') return `${intent(o)}，系统没让做：${why}`
  if (o.status === 'waiting_pm') return `${intent(o)}，系统要你批：${why}`
  if (o.status === 'in_progress') return `${intent(o)}，已交给系统、还没出结果${shortId(o.runId)}，以健康页「自动处理记录」为准`
  if (o.status === 'failed') return `${intent(o)}，系统报没做成${shortId(o.runId)}：${why}（改没改到广告上以健康页记录为准）`
  return `${intent(o)}，交的时候出错，结果没核实：${why}（以健康页记录为准）`
}

function dryRunLines(rec: HeadActRecord, cur: string): string[] {
  const planned = rec.outcomes.filter(o => o.status === 'dry_run')
  if (planned.length === 0) return []
  return ['【演练：本来会自己做】', ...planned.map(o => `${o.no}. ${what(o, cur, false)}——${o.why}`)]
}

/** 早报正文后面接的这一段；没有要说的 = 空数组。 */
export function actLines(rec: HeadActRecord | null, p: HeadProgress, hadPicks: boolean): string[] {
  if (!rec || rec.mode === 'not_wired') return []
  if (rec.blocked) return hadPicks ? [`（${rec.blocked}）`] : []
  const cur = currencyOf(p)
  const done = rec.outcomes.filter(o => DONE_STATUSES.includes(o.status))
  const failed = rec.outcomes.filter(o => !DONE_STATUSES.includes(o.status) && o.status !== 'dry_run')
  const skipped = rec.skipped.filter(s => s.reason !== NOT_A_MOVE_REASON)
  const notDone = [...failed.map(notDoneText), ...skipped.map(s => `「${s.target}」：${s.reason}`)]
  return [
    ...dryRunLines(rec, cur),
    ...doneLines(done, cur),
    ...(notDone.length > 0 ? ['【这几件 AI 没自己做】', ...notDone.map(t => `· ${t}`)] : []),
  ]
}

/**
 * 最后一行：真做了就说清哪些是做了的、怎么撤；交了但说不准结果的指去健康页；
 * 一件都没交、或交了内核明确没做，才照旧「只提议，没动任何广告」。
 */
export function actFooter(rec: HeadActRecord | null, clientId: string): string {
  const acted = rec !== null && rec.mode === 'acted'
  const anyDone = acted && rec.outcomes.some(o => DONE_STATUSES.includes(o.status))
  const anyUnknown = acted && rec.outcomes.some(o => UNKNOWN_STATUSES.includes(o.status))
  const href = healthHref(clientId)
  if (anyDone) {
    return '上面「AI 在框里自己做了」那几处已经改到广告上' +
      (anyUnknown ? '；写着「还没出结果 / 没做成 / 出错」的几件以健康页记录为准' : '') + '，其余没改到广告上。' +
      `想改回：打开 ${href}，在「自动处理记录」里找到组名和时间对得上的那条，点「申请撤回」再点「批准撤回」；` +
      '撤回后这一类动作改回要你批。'
  }
  if (anyUnknown) {
    return `写着「还没出结果 / 没做成 / 出错」的几件结果还没核实，改没改到广告上以 ${href} 「自动处理记录」为准；其余没改到广告上。` +
      '要纠正哪条，到 Claude 窗口说一句（这个机器人不收回复）。'
  }
  return FOOTER
}
