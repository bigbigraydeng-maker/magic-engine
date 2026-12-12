/**
 * After a call the guest actually spoke on: should staff keep this guest, or can the AI follow-up take over?
 * PM 2026-12-11 (CTS plan v0.4, "员工 → AI" rule 2). SHADOW ONLY for now: the verdict is shown on the call card for staff
 * to mark right / wrong, and nothing moves a guest because of it. Turned on only once a week of staff marks shows it is right.
 *
 * Read from the call analysis facts that already passed quote verification — no extra model call, no cost.
 * When unsure it keeps the guest with staff (a wrong "keep" costs one call; a wrong "hand over" can lose a booking).
 */

export interface HandoffFact {
  key: string
  value: string
  quote: string
  speaker?: 'customer' | 'employee'
}

export type HandoffVerdict = 'to_ai' | 'stay_staff'

export interface HandoffJudgement {
  verdict: HandoffVerdict
  /** One plain sentence for staff. */
  reason: string
  /** true = no clear signal either way, kept with staff by default. */
  unsure: boolean
}

/** Bump when the rule changes, so marks given to an older rule are not counted against the new one. */
export const HANDOFF_RULE_VERSION = 1

/** Things a guest says only when they are actually planning a trip. */
const HOT_LABEL: Readonly<Record<string, string>> = {
  travel_window: '出发时间',
  party_size: '几个人',
  budget: '预算',
  decision_maker: '谁拍板',
  destination_or_tour: '想去的团',
  competitor: '在比较别家',
  concern: '具体顾虑',
}

/** "Send me the brochure / info / itinerary" — wants material, not a conversation. */
const MATERIAL_ONLY = /\b(?:send|email|e-mail|mail)\b|brochure|catalog(?:ue)?|\binfo(?:rmation)?\b|details|itinerar|发(?:给)?我|寄|邮件|邮箱|资料|行程|目录/i

const byGuest = (f: HandoffFact) => f.speaker === 'customer'

/** `null` = not judged: the guest did not speak, or asked not to be contacted (other rules handle those). */
export function judgeCallHandoff(facts: readonly HandoffFact[], customerSpoke: unknown): HandoffJudgement | null {
  if (customerSpoke !== 'yes') return null
  if (facts.some((f) => f.key === 'do_not_contact')) return null
  const guest = facts.filter(byGuest)
  const hot = Array.from(new Set(guest.map((f) => HOT_LABEL[f.key]).filter((v): v is string => v !== undefined)))
  const wantsCallback = guest.some((f) => f.key === 'callback_time')
  if (hot.length > 0 || wantsCallback) {
    const said = [...hot, ...(wantsCallback ? ['约了回电时间'] : [])].join('、')
    return { verdict: 'stay_staff', reason: `客人在电话里说了${said}，留给员工跟`, unsure: false }
  }
  if (guest.some((f) => f.key === 'not_interested')) {
    return { verdict: 'to_ai', reason: '客人说暂时不考虑，交给 AI 发资料、之后只收月刊', unsure: false }
  }
  if (guest.some((f) => f.key === 'not_ready_now')) {
    return { verdict: 'to_ai', reason: '客人说还没准备好、改天再说，交给 AI 先发资料', unsure: false }
  }
  if (guest.some((f) => f.key === 'next_step' && MATERIAL_ONLY.test(`${f.value} ${f.quote}`))) {
    return { verdict: 'to_ai', reason: '客人只要资料，没说什么时候走、几个人，交给 AI 先发资料', unsure: false }
  }
  return { verdict: 'stay_staff', reason: '电话里没听出明确意思，留给员工', unsure: true }
}

/** Staff's mark on one verdict, kept on the call's CRM touch (`metadata.ai_handoff_feedback`). */
export interface HandoffFeedback {
  verdict: HandoffVerdict
  correct: boolean
  rule: number
  by: string | null
  at: string
}

export function readHandoffFeedback(v: unknown): HandoffFeedback | null {
  const o = (v ?? null) as Record<string, unknown> | null
  if (!o || (o.verdict !== 'to_ai' && o.verdict !== 'stay_staff') || typeof o.correct !== 'boolean' || typeof o.at !== 'string') return null
  return { verdict: o.verdict, correct: o.correct, rule: typeof o.rule === 'number' ? o.rule : 1, by: typeof o.by === 'string' ? o.by : null, at: o.at }
}
