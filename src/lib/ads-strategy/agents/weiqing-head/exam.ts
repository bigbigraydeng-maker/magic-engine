/**
 * 卫青 · 主脑：每天自测的考试入口（考卷 docs/specs/2026-12-04-ads-line-six-station-exam.md 第 3 站）。
 *
 * 跟正式跑走同一个 decideFromFacts（拼候选 → 排先后 → 拼消息），只有两处不同：
 *   ① 读数来自这一轮假题的诊断结果（第 1 站刚跑出来的）：装成一条巡察那一行交给正式的 patrolFromRow 拆，
 *      不读库里的巡察行、目标卡、花费和线索跟进；
 *   ② 不调模型，固定走规则排序——考试要可复现、不花钱、不出网。
 * 决定记录写进 cron_run_logs（job = ads-weiqing-head-exam），跟正式那份分开，回头看不会把它当成已执行。
 *
 * 🔴 不推 Telegram（delivery = not_sent_exam），不碰广告平台，不往动作账、飞轮账里写任何东西。
 */
import { cronRunHandle, startCronRunId, type CronRunFinishOpts } from '@/lib/cron/run-logger'
import { nzToday } from '../../promo-window'
import type { Diagnosis } from '../../portfolio/diagnostics/types'
import { patrolFromRow, type HeadFacts } from './facts'
import { decideFromFacts } from './run'
import type { HeadReceipt, Measured } from './types'

export const ADS_WEIQING_HEAD_EXAM_JOB = 'ads-weiqing-head-exam'
export const EXAM_NO_MODEL_REASON = '考试固定走规则排序（可复现、不花钱、不出网）'
const EXAM_SKIPS = '考试只考排先后，不看目标卡、框和花费'

export interface HeadExamInput {
  clientId: string
  label: string
  /** 这一轮第 1 站诊断出来的结果（原样，含没命中的） */
  diagnoses: readonly Diagnosis[]
  /** 假题评估日（账户时区的昨天） */
  evalDate: string
  /** 这一轮自测开始的时刻；第 3 站按它认出这一份 */
  roundStartedAt: string
}

export interface HeadExamRecorder {
  start(): Promise<string>
  finish(id: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  now(): Date
}

const skip = <T>(): Measured<T> => ({ ok: false, reason: EXAM_SKIPS })

/** 把假题诊断装成主脑的读数。纯函数。 */
export function examFacts(input: HeadExamInput, now: Date): HeadFacts {
  return {
    today: nzToday(now.getTime()),
    dataThrough: input.evalDate,
    goal: skip(),
    resultsActual: skip(),
    spend: skip(),
    adsetSpend: skip(),
    adsetTypes: skip(),
    frame: skip(),
    currency: skip(),
    // 假题评估日就当「昨天」：考试考的是拼候选和排先后，不考日期新不新
    patrol: patrolFromRow({ date: input.evalDate, data_completeness: 'complete', payload: { problems: [...input.diagnoses], opportunities: [] } }, input.evalDate),
    zeroSpendDay: null,
    followup: null,
  }
}

export const defaultExamRecorder: HeadExamRecorder = {
  start: () => startCronRunId(ADS_WEIQING_HEAD_EXAM_JOB),
  finish: (id, startedAtMs, opts) => cronRunHandle(ADS_WEIQING_HEAD_EXAM_JOB, id, startedAtMs).finish(opts),
  now: () => new Date(),
}

/** 考一题：决定 → 写决定记录。返回写进去的那份回执。 */
export async function runHeadExam(input: HeadExamInput, recorder: HeadExamRecorder = defaultExamRecorder): Promise<HeadReceipt> {
  const now = recorder.now()
  const id = await recorder.start()
  let draft: Awaited<ReturnType<typeof decideFromFacts>>
  try {
    draft = await decideFromFacts({
      cfg: { clientId: input.clientId, label: input.label },
      facts: examFacts(input, now),
      caller: null,
      noModelReason: EXAM_NO_MODEL_REASON,
    })
  } catch (err) {
    // 出错也要把这一行收口，不留一条永远「在跑」的记录；错因交给自测第 3 站写进依据
    const msg = err instanceof Error ? err.message : String(err)
    await recorder.finish(id, now.getTime(), { processed: 1, completed: 0, failed: 1, error: `exam decide failed: ${msg}`.slice(0, 500) })
    throw err
  }
  const receipt: HeadReceipt = {
    request_id: id,
    trigger: 'exam',
    dry_run: true,
    started_at: now.toISOString(),
    client_ids: [input.clientId],
    exam_round_started_at: input.roundStartedAt,
    clients: [{ ...draft, delivery: 'not_sent_exam', delivery_fix: null }],
    client_errors: [],
    by_design: { proposal_only: true, no_kernel_actions: true, no_ad_platform_calls: true, no_customer_messages: true },
  }
  await recorder.finish(id, now.getTime(), { processed: 1, completed: 1, failed: 0, summary: { ...receipt } })
  return receipt
}
