/**
 * 「自动处理记录」数据契约 + 纯函数（不碰数据库、不碰平台）。
 *
 * 一条记录 = Kernel 里一次真实执行过的广告收缩动作（暂停 / 减预算）：
 * 改前 → 改后、读回对不对、改前 7 天和改后 7 天各花了多少钱、来了多少留资 / 开聊。
 * 证据只认 `action_runs` + `action_run_steps`（不新建表，不读本机任务的日志）。
 *
 * 平台中立：`platform` 现在只有 meta 的动作会出现；谷歌接通后在 ACTION_SPECS
 * 里登记它的动作键即可，页面和客户卡片不用改。
 *
 * 结果口径：留资和开聊**分开数，永不相加**（RL-12）；投播放量 / 流量的广告组两样都是 0，只看花费。
 *
 * 「没测成 ≠ 0」：某天整个客户在这个平台都没有日数据 = 那天没拉到，不算；
 * 那天别的对象有数据、这个对象没有 = 平台没给零投放的日子出行，按 $0 算。
 *
 * 日期一律用广告账户自己的时区切（调用方传 `dayOf`），跟日数据的 insight_date 同一口径。
 */

export type AutoActionPlatform = 'meta' | 'google'
export type AutoActionKind = 'pause' | 'cut_budget'
export type AutoActionLevel = 'adset' | 'campaign'

interface ActionSpec {
  readonly platform: AutoActionPlatform
  readonly kind: AutoActionKind
  readonly level: AutoActionLevel
  readonly label: string
}

/** 只登记会让花费变少的动作。加钱类不在这里出现。 */
export const ACTION_SPECS: Readonly<Record<string, ActionSpec>> = {
  'ads.pause_unit': { platform: 'meta', kind: 'pause', level: 'adset', label: '暂停广告组' },
  'ads.pause_campaign': { platform: 'meta', kind: 'pause', level: 'campaign', label: '暂停整个系列' },
  'ads.cut_unit_budget': { platform: 'meta', kind: 'cut_budget', level: 'adset', label: '减广告组日预算' },
  'ads.cut_campaign_budget': { platform: 'meta', kind: 'cut_budget', level: 'campaign', label: '减系列日预算' },
}

export const AUTO_ACTION_KEYS = Object.keys(ACTION_SPECS)
/** 页面上展示的运行状态：成功、没做成、还在跑。 */
export const SHOWN_RUN_STATUSES = ['succeeded', 'failed', 'dead_letter', 'running', 'authorized']
export const WINDOW_DAYS = 7

export type RunOutcome = 'done' | 'failed' | 'in_progress'
export type ReadbackState = 'match' | 'mismatch' | 'not_checked'
export type RollbackState = 'none' | 'rolled_back' | 'rollback_failed'
export type Initiator = 'ads_health_button' | 'system' | 'person'

export interface WindowResult {
  /** 窗口里数据拉到了的天数（≤ 7）。 */
  readonly days: number
  readonly spend: number
  readonly leads: number
  readonly messaging: number
}

export interface AfterWindow {
  /** waiting：改完还不满 7 天；ready：满 7 天。 */
  readonly state: 'waiting' | 'ready'
  /** 改完后已经跑完的整天数（0–7）。 */
  readonly daysElapsed: number
  readonly window: WindowResult | null
}

export interface AutoActionRecord {
  readonly runId: string
  readonly platform: AutoActionPlatform
  readonly actionKey: string
  readonly kind: AutoActionKind
  readonly label: string
  readonly level: AutoActionLevel
  readonly entityId: string
  readonly entityName: string | null
  readonly occurredAt: string
  /** 动作那天（广告账户时区，YYYY-MM-DD）。 */
  readonly actionDate: string
  readonly outcome: RunOutcome
  /** 改动有没有真的写到平台（apply 步成功且确实改了）。没做成的记录也可能已经写过去了。 */
  readonly applied: boolean
  readonly initiator: Initiator
  readonly rationale: string | null
  /** 减预算：分（minor unit）。暂停：null。 */
  readonly beforeBudgetMinor: number | null
  readonly afterBudgetMinor: number | null
  /** 暂停：改前 / 改后状态。减预算：null。 */
  readonly beforeStatus: string | null
  readonly afterStatus: string | null
  readonly readback: ReadbackState
  readonly readbackDetail: string | null
  readonly rollback: RollbackState
  readonly before7d: WindowResult | null
  readonly after7d: AfterWindow
  readonly failure: string | null
}

export interface RawRunRow {
  id: string
  action_key: string
  input: unknown
  evidence: unknown
  rationale: string | null
  status: string
  triggered_by: string
  last_error: string | null
  created_at: string
  finished_at: string | null
}

export interface RawStepRow {
  run_id: string
  step_key: string
  status: string
  output: unknown
  verification: unknown
}

export interface DailyRow {
  entity_id: string
  insight_date: string
  spend: number | string | null
  leads: number | string | null
  messaging_conversations: number | string | null
  entity_name: string | null
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function addDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function entityIdOf(actionKey: string, input: unknown): string | null {
  const spec = ACTION_SPECS[actionKey]
  if (!spec) return null
  const row = obj(input)
  return str(spec.level === 'adset' ? row.adset_id : row.campaign_id)
}

export function adAccountOf(input: unknown): string | null {
  return str(obj(input).ad_account_id)
}

function outcomeOf(status: string): RunOutcome {
  if (status === 'succeeded') return 'done'
  if (status === 'failed' || status === 'dead_letter') return 'failed'
  return 'in_progress'
}

function initiatorOf(triggeredBy: string, evidence: unknown): Initiator {
  if (str(obj(evidence).source) === 'ads_health_stop_loss') return 'ads_health_button'
  if (triggeredBy === 'human') return 'person'
  return 'system'
}

/** 读回验证在 step 失败前就已落库（gateway 先写产物 / 验证再抛），所以不看 step 状态，只看验证本身。 */
function readbackOf(step: RawStepRow | undefined): { state: ReadbackState; detail: string | null } {
  const v = obj(step?.verification)
  if (typeof v.passed !== 'boolean') return { state: 'not_checked', detail: null }
  const checks = Array.isArray(v.checks) ? v.checks.map(obj) : []
  const detail = checks.map(c => str(c.detail)).filter((d): d is string => d !== null).join('；') || null
  return { state: v.passed ? 'match' : 'mismatch', detail: v.passed ? detail : str(v.failure_reason) ?? detail }
}

/** 撤回步 skipped = 内核判定「没东西可撤」（noop），不是撤失败。 */
function rollbackOf(step: RawStepRow | undefined): RollbackState {
  if (!step || step.status === 'skipped') return 'none'
  return step.status === 'succeeded' ? 'rolled_back' : 'rollback_failed'
}

function appliedOf(apply: RawStepRow | undefined): boolean {
  return apply?.status === 'succeeded' && obj(apply.output).applied !== false
}

interface Change {
  beforeBudgetMinor: number | null
  afterBudgetMinor: number | null
  beforeStatus: string | null
  afterStatus: string | null
}

function changeOf(kind: AutoActionKind, run: RawRunRow, steps: Map<string, RawStepRow>): Change {
  const out = obj(steps.get('apply')?.output)
  if (kind === 'pause') {
    const read = obj(steps.get('readback')?.output)
    return {
      beforeBudgetMinor: null, afterBudgetMinor: null,
      beforeStatus: str(out.prior_effective_status) ?? str(out.prior_status),
      afterStatus: str(read.status_now) ?? str(read.status) ?? 'PAUSED',
    }
  }
  const input = obj(run.input)
  const evidence = obj(run.evidence)
  return {
    beforeBudgetMinor: num(out.prior_daily_budget_cents) ?? num(input.before_cents) ?? num(evidence.current_daily_budget_cents),
    afterBudgetMinor: num(out.new_daily_budget_cents) ?? num(input.after_cents),
    beforeStatus: null,
    afterStatus: null,
  }
}

/**
 * 把 [from, to]（含两端）加起来。`covered` = 这个平台在这个客户下日数据拉到了的日期：
 * 拉到了但这个对象没出行 → 那天按 0；没拉到 → 不算那天。一天都不算 → null（没测成）。
 */
export function sumWindow(rows: readonly DailyRow[], covered: ReadonlySet<string>, from: string, to: string): WindowResult | null {
  const byDate = new Map(rows.map(r => [r.insight_date, r]))
  let days = 0
  let spend = 0
  let leads = 0
  let messaging = 0
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const row = byDate.get(date)
    if (!row && !covered.has(date)) continue
    days += 1
    spend += num(row?.spend) ?? 0
    leads += num(row?.leads) ?? 0
    messaging += num(row?.messaging_conversations) ?? 0
  }
  return days === 0 ? null : { days, spend: Math.round(spend * 100) / 100, leads, messaging }
}

/** 改前窗口：动作那天之前的 7 天（不含当天）。改后窗口：动作第二天起 7 天，只算到昨天。 */
export function windowsFor(
  actionDate: string, today: string, rows: readonly DailyRow[], covered: ReadonlySet<string>,
): { before: WindowResult | null; after: AfterWindow } {
  const before = sumWindow(rows, covered, addDays(actionDate, -WINDOW_DAYS), addDays(actionDate, -1))
  const afterStart = addDays(actionDate, 1)
  const afterEnd = addDays(actionDate, WINDOW_DAYS)
  const lastComplete = addDays(today, -1)
  const end = lastComplete < afterEnd ? lastComplete : afterEnd
  const elapsed = Math.max(0, Math.min(WINDOW_DAYS, daysBetween(actionDate, lastComplete)))
  const window = end < afterStart ? null : sumWindow(rows, covered, afterStart, end)
  return { before, after: { state: elapsed >= WINDOW_DAYS ? 'ready' : 'waiting', daysElapsed: elapsed, window } }
}

export interface BuildInput {
  readonly run: RawRunRow
  readonly steps: readonly RawStepRow[]
  readonly daily: readonly DailyRow[]
  readonly covered: ReadonlySet<string>
  /** 把一个时间点换成广告账户时区的日期（YYYY-MM-DD）。 */
  readonly dayOf: (iso: string) => string
  readonly now: Date
}

export function buildRecord({ run, steps, daily, covered, dayOf, now }: BuildInput): AutoActionRecord | null {
  const spec = ACTION_SPECS[run.action_key]
  const entityId = entityIdOf(run.action_key, run.input)
  if (!spec || !entityId) return null
  const byKey = new Map(steps.map(s => [s.step_key, s]))
  const occurredAt = run.finished_at ?? run.created_at
  const actionDate = dayOf(occurredAt)
  const readback = readbackOf(byKey.get('readback'))
  const windows = windowsFor(actionDate, dayOf(now.toISOString()), daily, covered)
  const named = [...daily].reverse().find(d => d.entity_name)
  const outcome = outcomeOf(run.status)
  return {
    runId: run.id, platform: spec.platform, actionKey: run.action_key, kind: spec.kind,
    label: spec.label, level: spec.level, entityId,
    entityName: named?.entity_name ?? null,
    occurredAt, actionDate, outcome, applied: appliedOf(byKey.get('apply')),
    initiator: initiatorOf(run.triggered_by, run.evidence),
    rationale: run.rationale,
    ...changeOf(spec.kind, run, byKey),
    readback: readback.state, readbackDetail: readback.detail,
    rollback: rollbackOf(byKey.get('rollback')),
    before7d: windows.before, after7d: windows.after,
    failure: outcome === 'failed' ? run.last_error : null,
  }
}
