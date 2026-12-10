/**
 * 卫青 · 主脑在客户框里动手：读广告组现状 → 挑（act-plan）→ 一件一件交给内核（经注入的 submit）。
 *
 * 🔴 主脑这边不碰内核、不碰平台、不写库：真正提交的函数由 Inngest 那一层注入，这里只认它的形状。
 * 🔴 演练（dryRun）：照样读、照样挑，一件都不交，记录写「演练」。
 * 🔴 没注入动手的口子（考试、测试）→ 一件都不做，记录写「没接」。
 * 🔴 每件交出去之后不管成没成都照实记：做了 / 早做过 / 内核没让做（带原因）/ 出错。
 */
import { planFrameActions, type ActKind, type ActPlan, type LiveView, type PlannedAction, type SkippedPick } from './act-plan'
import type { HeadExecution, HeadProgress, HeadCandidate, RankOutcome } from './types'

export type ActSubmitStatus = 'done' | 'already' | 'in_progress' | 'waiting_pm' | 'not_done' | 'failed'

/** 交给内核的一件（形状跟提交层对得上，主脑这边不 import 提交层）。 */
export interface ActSubmitRequest {
  clientId: string
  goalId: string
  kind: ActKind
  cycleDate: string
  adAccountId: string
  adsetId: string
  beforeCents: number
  afterCents: number
  triggeredByRef: string
  rationale: string
  evidence: Record<string, unknown>
}

export interface ActSubmitResult {
  status: ActSubmitStatus
  runId: string
  reason?: string | null
}

export interface HeadActDeps {
  loadLive(clientId: string, now: Date): Promise<LiveView>
  submit(req: ActSubmitRequest): Promise<ActSubmitResult>
}

export interface ActOutcome extends PlannedAction {
  status: ActSubmitStatus | 'dry_run' | 'error'
  runId: string | null
  reason: string | null
}

/** 一个客户一天的动手记录（机器可读，进运行记录）。 */
export interface HeadActRecord {
  /** acted = 真交给内核了；dry_run = 演练只挑不交；not_wired = 没接动手的口子 */
  mode: 'acted' | 'dry_run' | 'not_wired'
  blocked: string | null
  outcomes: ActOutcome[]
  skipped: SkippedPick[]
}

export interface ActDraftView {
  client_id: string
  progress: HeadProgress
  candidates: HeadCandidate[]
  rank: RankOutcome
}

/** 挑：读不到现状或没接口子都不抛，照实写进 blocked。 */
export async function planForDraft(d: ActDraftView, act: HeadActDeps | undefined, now: Date, today: string): Promise<ActPlan | null> {
  if (!act) return null
  let live: LiveView
  try {
    live = await act.loadLive(d.client_id, now)
  } catch (err) {
    live = { ok: false, reason: (err instanceof Error ? err.message : String(err)).slice(0, 120) }
  }
  return planFrameActions({ frame: d.progress.frame, goal: d.progress.goal, candidates: d.candidates, rank: d.rank, live, now, today })
}

export function submitRequestFor(d: ActDraftView, a: PlannedAction, ctx: { runLogId: string; today: string }): ActSubmitRequest | null {
  if (!d.progress.goal.ok) return null
  return {
    clientId: d.client_id,
    goalId: d.progress.goal.value.id,
    kind: a.kind,
    cycleDate: ctx.today,
    adAccountId: a.adAccountId,
    adsetId: a.adsetId,
    beforeCents: a.beforeCents,
    afterCents: a.afterCents,
    triggeredByRef: `ads-weiqing-head:${ctx.runLogId}:${a.candidateId}`,
    rationale: `卫青早报在客户框里自己做：${a.why}`,
    evidence: { source: 'ads-weiqing-head', candidate_id: a.candidateId, code: a.code, before_cents: a.beforeCents, after_cents: a.afterCents },
  }
}

/** 交一件，出错不抛（早报照样要发出去），照实记 error。 */
export async function submitOne(act: HeadActDeps, req: ActSubmitRequest | null, a: PlannedAction): Promise<ActOutcome> {
  if (!req) return { ...a, status: 'error', runId: null, reason: '没有生效的目标卡，交不了' }
  try {
    const r = await act.submit(req)
    return { ...a, status: r.status, runId: r.runId, reason: r.reason ?? null }
  } catch (err) {
    return { ...a, status: 'error', runId: null, reason: (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 160) }
  }
}

/** 做成了（含今天早些时候已做过）。 */
export const DONE_STATUSES: ReadonlyArray<ActOutcome['status']> = ['done', 'already']
/** 交了但说不准改没改到广告上：还在跑、内核报失败、交的时候出错。 */
export const UNKNOWN_STATUSES: ReadonlyArray<ActOutcome['status']> = ['in_progress', 'failed', 'error']

/** 这一家这一轮到底碰没碰广告，照实算（拒了、要人批的算没碰；说不准的单独一档，不当没碰）。 */
export function executionOf(rec: HeadActRecord | null): HeadExecution {
  if (!rec || rec.mode !== 'acted') return 'proposal_only_not_executed'
  if (rec.outcomes.some(o => DONE_STATUSES.includes(o.status))) return 'acted_inside_frame'
  if (rec.outcomes.some(o => UNKNOWN_STATUSES.includes(o.status))) return 'submitted_result_unknown'
  return 'proposal_only_not_executed'
}

export function dryRunOutcomes(plan: ActPlan): ActOutcome[] {
  return plan.actions.map(a => ({ ...a, status: 'dry_run' as const, runId: null, reason: null }))
}
