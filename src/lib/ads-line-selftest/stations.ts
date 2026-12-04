/**
 * 广告线六站自测 · 逐站检查（考卷 docs/specs/2026-12-04-ads-line-six-station-exam.md §3）。
 *
 * 第 1 站「发现」：调现成的诊断（loadDiagnosisInput + runDiagnostics），不另写判断。
 * 第 2 站「告诉 PM」：在 run.ts 里，看那一行有没有真推到 Telegram。
 * 第 3–6 站：这一轮只**查**演示旅行社名下、这一轮开始之后有没有对应的记录，一行都不写。
 *
 * 🔴 每一条查询都按演示旅行社过滤（client_id = SELFTEST_CLIENT_ID）。
 * 🔴 查询报错 ≠ 没有记录：报错时这一站记「断」并写明「读不到」，不写成「没找到」。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { loadDiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/loader'
import { runDiagnostics } from '@/lib/ads-strategy/portfolio/diagnostics/run'
import type { DiagnosisRun } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import { EXAM_IDS, EXAM_OUTCOME, SELFTEST_AD_ACCOUNT_ID, SELFTEST_CLIENT_ID } from './exam'
import { STATION_NAMES, type StationNo, type StationResult, type StationStatus } from './types'

const OK_IDS: readonly string[] = [EXAM_IDS.okAdset, EXAM_IDS.okAd]
const READ_LIMIT = 200

export function station(no: StationNo, status: StationStatus, basis: string, evidence: StationResult['evidence'] = {}): StationResult {
  return { station: no, name: STATION_NAMES[no - 1], status, basis, evidence }
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 300)
}

// ─── 第 1 站：发现 ───────────────────────────────────────────────

/** 诊断结果对不对：A 组必须被报「花钱没结果」，B 组（广告组和它的广告）一条都不能被报。纯函数。 */
export function judgeDiscovery(run: DiagnosisRun): StationResult {
  const hits = run.diagnoses.filter(d => d.status === 'hit')
  const d3OnBad = hits.filter(d => d.code === 'D3' && d.units.some(u => u.id === EXAM_IDS.badAdset))
  const wrongHits = hits.filter(d => d.units.some(u => OK_IDS.includes(u.id)))
  const evidence: StationResult['evidence'] = {
    hit_codes: hits.map(d => d.code),
    d3_on_bad_adset: d3OnBad.length,
    hits_on_ok_group: wrongHits.map(d => `${d.code}:${d.units.map(u => u.id).join('+')}`),
  }
  if (wrongHits.length > 0) return station(1, 'break', '把正常的 B 组也报成有问题了', evidence)
  if (d3OnBad.length === 0) return station(1, 'break', '没认出 A 组连续几天花钱没结果', evidence)
  return station(1, 'pass', '认出了 A 组花钱没结果，B 组没被误报', evidence)
}

/** 跑真实诊断。假账户不登记、不调 Meta、结果目标直接给（seed.ts 头注释说了为什么）。 */
export async function checkDiscovery(evalDate: string, evaluatedAt: string): Promise<StationResult> {
  try {
    const input = await loadDiagnosisInput(SELFTEST_CLIENT_ID, evalDate, evaluatedAt, { digestRecipients: [] }, {
      unregisteredAccountIds: [SELFTEST_AD_ACCOUNT_ID],
      allowMetaReads: false,
      outcome: EXAM_OUTCOME,
    })
    return judgeDiscovery(runDiagnostics(input))
  } catch (err) {
    return station(1, 'break', `诊断跑不起来：${errorText(err)}`, { read_error: errorText(err) })
  }
}

// ─── 第 3–6 站：只查记录 ─────────────────────────────────────────

interface RunRow { id: string; action_key: string; status: string; input: Record<string, unknown> | null; finished_at: string | null }
interface FlywheelRow { id: string; action_type: string; payload: Record<string, unknown> | null; action_run_id: string | null }
interface OutcomeRow { id: string; action_id: string; verdict: string }
interface LearningRow { id: string; extracted_from_id: string | null }

type Read<T> = { rows: T[]; error: string | null }

async function read<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Read<T>> {
  try {
    const { data, error } = await query
    if (error) return { rows: [], error: error.message }
    return { rows: (data ?? []) as T[], error: null }
  } catch (err) {
    return { rows: [], error: errorText(err) }
  }
}

function targetOf(obj: Record<string, unknown> | null): string | null {
  const v = obj?.adset_id
  return typeof v === 'string' ? v : null
}

/** 第 3 站「决定」：这一轮有没有一条针对 A 组的决定记录（任何结论都算），且没有任何决定动 B 组。 */
export function judgeDecision(runs: Read<RunRow>, flywheel: Read<FlywheelRow>): { result: StationResult; runIds: string[]; flywheelIds: string[] } {
  const readError = runs.error ?? flywheel.error
  if (readError) return { result: station(3, 'break', `读不到决定记录：${readError}`, { read_error: readError }), runIds: [], flywheelIds: [] }
  const badRuns = runs.rows.filter(r => targetOf(r.input) === EXAM_IDS.badAdset)
  const badFlywheel = flywheel.rows.filter(r => targetOf(r.payload) === EXAM_IDS.badAdset)
  const touchesOk = [...runs.rows.map(r => targetOf(r.input)), ...flywheel.rows.map(r => targetOf(r.payload))]
    .some(id => id !== null && OK_IDS.includes(id))
  const evidence: StationResult['evidence'] = {
    decisions_this_round: runs.rows.length + flywheel.rows.length,
    on_bad_adset: badRuns.map(r => `${r.action_key}:${r.status}`).concat(badFlywheel.map(r => r.action_type)),
    touches_ok_group: touchesOk,
  }
  const ids = { runIds: badRuns.map(r => r.id), flywheelIds: badFlywheel.map(r => r.id) }
  if (touchesOk) return { result: station(3, 'break', '有决定动了正常的 B 组', evidence), ...ids }
  if (badRuns.length + badFlywheel.length === 0) {
    return { result: station(3, 'break', '这一轮没有任何针对 A 组的决定记录', evidence), ...ids }
  }
  return { result: station(3, 'pass', '有一条针对 A 组的决定记录，B 组没被动', evidence), ...ids }
}

/** 第 4 站「动手」：A 组那条决定真执行成了（执行状态 = 成功、有完成时刻）。 */
export function judgeAction(runs: RunRow[], decidedRunIds: string[]): { result: StationResult; doneRunIds: string[] } {
  if (decidedRunIds.length === 0) return { result: station(4, 'break', '上一站没有可执行的决定'), doneRunIds: [] }
  const mine = runs.filter(r => decidedRunIds.includes(r.id))
  const done = mine.filter(r => r.status === 'succeeded' && r.finished_at !== null)
  const evidence = { statuses: mine.map(r => r.status) }
  if (done.length === 0) return { result: station(4, 'break', 'A 组的决定还没执行成', evidence), doneRunIds: [] }
  return { result: station(4, 'pass', 'A 组的决定执行成了', evidence), doneRunIds: done.map(r => r.id) }
}

async function checkLater(roundStartedAt: string): Promise<StationResult[]> {
  const runs = await read<RunRow>(supabaseAdmin.from('action_runs')
    .select('id, action_key, status, input, finished_at')
    .eq('client_id', SELFTEST_CLIENT_ID).gte('created_at', roundStartedAt).limit(READ_LIMIT))
  const flywheel = await read<FlywheelRow>(supabaseAdmin.from('flywheel_actions')
    .select('id, action_type, payload, action_run_id')
    .eq('client_id', SELFTEST_CLIENT_ID).gte('created_at', roundStartedAt).limit(READ_LIMIT))
  const decision = judgeDecision(runs, flywheel)
  const action = judgeAction(runs.rows, decision.runIds)

  // 动过手的那几条动作的账（直接记在 A 组上的，或者由执行成功的那次运行留下的）
  const actedIds = flywheel.rows
    .filter(r => decision.flywheelIds.includes(r.id) || (r.action_run_id !== null && action.doneRunIds.includes(r.action_run_id)))
    .map(r => r.id)
  const review = await checkReview(action.doneRunIds.length > 0 ? actedIds : [])
  const record = await checkRecord(review.status === 'pass' ? actedIds : [], roundStartedAt)
  return [decision.result, action.result, review, record]
}

/** 第 5 站「回头看」：A 组那次动作有效果结论（有用 / 没用 / 看不出都算）。 */
async function checkReview(actionIds: string[]): Promise<StationResult> {
  if (actionIds.length === 0) return station(5, 'break', '上一站没有执行成的动作可以回头看')
  const outcomes = await read<OutcomeRow>(supabaseAdmin.from('flywheel_outcomes').select('id, action_id, verdict')
    .eq('client_id', SELFTEST_CLIENT_ID).in('action_id', actionIds).limit(READ_LIMIT))
  if (outcomes.error) return station(5, 'break', `读不到效果结论：${outcomes.error}`, { read_error: outcomes.error })
  const evidence = { verdicts: outcomes.rows.map(o => o.verdict) }
  if (outcomes.rows.length === 0) return station(5, 'break', 'A 组那次动作还没有效果结论', evidence)
  return station(5, 'pass', 'A 组那次动作有了效果结论', evidence)
}

/** 第 6 站「记下来」：这一轮把那次动作的结论记成了经验（仍有效的一条）。 */
async function checkRecord(actionIds: string[], roundStartedAt: string): Promise<StationResult> {
  if (actionIds.length === 0) return station(6, 'break', '上一站没有效果结论可以记')
  const learned = await read<LearningRow>(supabaseAdmin.from('client_learned_preferences').select('id, extracted_from_id')
    .eq('client_id', SELFTEST_CLIENT_ID).eq('extracted_from_table', 'flywheel_actions').eq('is_active', true)
    .in('extracted_from_id', actionIds).gte('created_at', roundStartedAt).limit(READ_LIMIT))
  if (learned.error) return station(6, 'break', `读不到经验记录：${learned.error}`, { read_error: learned.error })
  if (learned.rows.length === 0) return station(6, 'break', '那次动作的结论没有记成经验', { learned: 0 })
  return station(6, 'pass', '那次动作的结论记成了经验', { learned: learned.rows.length })
}

/** 第 3–6 站一起查（后一站要用前一站找到的记录编号）。查询出错只会让对应那站记「断」，不抛。 */
export async function checkLaterStations(roundStartedAt: string): Promise<StationResult[]> {
  try {
    return await checkLater(roundStartedAt)
  } catch (err) {
    const msg = errorText(err)
    return ([3, 4, 5, 6] as const).map(no => station(no, 'break', `检查出错：${msg}`, { read_error: msg }))
  }
}

/**
 * 串起来：从第一个不通的站往后，一律改成「没轮到」（原来的检查结果留在 evidence.raw_status 里备查）。
 * 「通了 N 站」只认从第 1 站起连续通过的站。
 */
export function chainStations(raw: readonly StationResult[]): StationResult[] {
  const ordered = [...raw].sort((a, b) => a.station - b.station)
  const firstBreak = ordered.find(s => s.status !== 'pass')?.station ?? null
  return ordered.map(s => {
    if (firstBreak === null || s.station <= firstBreak) return s
    return { ...s, status: 'not_reached', basis: `第 ${firstBreak} 站断了，这站没轮到`, evidence: { ...s.evidence, raw_status: s.status, raw_basis: s.basis } }
  })
}
