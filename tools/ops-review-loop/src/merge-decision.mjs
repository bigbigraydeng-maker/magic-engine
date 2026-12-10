/**
 * The merge gate: the single place that decides whether a PR may be merged
 * unattended, and the only module in this control plane that can *ask* for
 * auto-merge to be turned on.
 *
 * 🔴 **Why the decision is a pure function and not a workflow step.**
 *
 * The rules that decide "may this land without a human" are the rules an agent
 * under time pressure has the most incentive to bend. If they live as `if`
 * statements inside a YAML job, they can only be tested by running the job, and
 * the only way to check a change to them is to watch a real PR. Here they are a
 * function of those values, so `tests/merge-decision.test.ts` can enumerate the
 * whole input space offline — including the combinations nobody thought to try.
 *
 * 🔴 **Why `enable` is unreachable from any failing branch.**
 *
 * Turning on auto-merge is the only side effect this module can request, and it
 * is the one that removes a human from the loop. So it is not enough for the
 * happy paths to return `enable`; it must be *impossible* for a failing path to
 * do so. Every branch below either returns `disable`, or returns `enable` with
 * `pass: true` and `tier: 'auto'` — and the test asserts that implication over
 * every combination of inputs, not just the ones written by hand. A future edit
 * that adds a fourth way to reach `enable` fails that property test.
 *
 * 🔴 **Why A auto-merges only for this exact head, and some paths never do.**
 *
 * Every revertible PR, including A, arms auto-merge only when Claude Code
 * has signed off on the current head with no unresolved P0/P1, every required
 * check other than this gate is already green, and every review conversation
 * is resolved. A push changes the head and drops the sign-off. Codex is not a
 * signer. `rayHold: true` (irreversible SQL, a Meta credential, an ad
 * campaign / budget / bid write, or a spend / publish / email call) disables
 * every level. A missing `rayHold` fails closed.
 *
 * 🔴 **Why an unrecognised risk is treated as A, not as B.**
 *
 * `risk.mjs` already fails closed on unreadable input, and this module must not
 * undo that. A rating this function does not understand is a rating whose
 * consequences are unknown, so it takes the strictest path — the same one A
 * takes — rather than the permissive one. The reason string says so explicitly,
 * so a reader of the summary can tell "this is A" from "we could not tell, so
 * we assumed A".
 *
 * This module is pure: no I/O, no network, no clock.
 */

/**
 * The two things a caller can be told to do to the auto-merge flag.
 *
 * There is no third value. "Leave it alone" is not a decision this gate makes:
 * a PR that is not enabled is disabled, so a stale `enable` from an earlier run
 * cannot survive a later failing evaluation.
 */
export const MERGE_DECISION = {
  ENABLE_AUTO_MERGE: 'enable',
  DISABLE_AUTO_MERGE: 'disable',
}

/**
 * The three tiers a decision can land in, for reporting.
 *
 * `auto` is the only tier that may carry `decision: 'enable'`. `signed` means
 * the PR cleared the gate but a human merges it. `blocked` means it did not
 * clear the gate.
 */
const TIER = {
  AUTO: 'auto',
  SIGNED: 'signed',
  BLOCKED: 'blocked',
}

/**
 * Revertible work at every level. Ray 2026-12-10: a signature and green
 * checks are the condition, including for B and C. `p0` is no longer a
 * second switch. Drafts, forks, and `rayHold` are rejected by the caller.
 *
 * @param {string} risk
 * @param {{claudeSignoff?: {clear?: unknown, reason?: unknown}|null, requiredChecksGreen?: unknown, conversationsResolved?: unknown, rayHold?: unknown}} input
 * @returns {{pass: boolean, decision: 'enable'|'disable', tier: 'auto'|'signed'|'blocked', reason: string, needsRayMerge: boolean}}
 */
function decideSignedMerge(risk, { claudeSignoff, requiredChecksGreen, conversationsResolved, rayHold }) {
  if (rayHold !== false) {
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      needsRayMerge: false,
      reason: `${risk} 级：没能确认这批改动是否撤不回、会不会改广告或 Meta 凭证、或会不会花钱、对外发布、发邮件，不开启自动合并`,
    }
  }
  const claudeClear = claudeSignoff?.clear === true
  if (claudeClear && requiredChecksGreen === true && conversationsResolved === true) {
    return {
      pass: true,
      decision: MERGE_DECISION.ENABLE_AUTO_MERGE,
      tier: TIER.AUTO,
      needsRayMerge: false,
      reason: `${risk} 级：审查已签过当前这次提交，没有未解决的 P0/P1，必过检查已全绿，审查对话都已解决，自动合并`,
    }
  }
  const parts = []
  if (!claudeClear) parts.push(reviewDetail(claudeSignoff, 'Claude Code 还没签过当前这次提交'))
  if (requiredChecksGreen !== true) parts.push('必过检查还没全绿')
  if (conversationsResolved !== true) parts.push('还有没解决的审查对话')
  return {
    pass: false,
    decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
    tier: TIER.BLOCKED,
    needsRayMerge: false,
    reason: `${risk} 级：${parts.join('；')}，不开启自动合并`,
  }
}

/**
 * @param {{clear?: unknown, reason?: unknown}|null|undefined} review
 * @param {string} fallback
 * @returns {string}
 */
function reviewDetail(review, fallback) {
  if (review && review.clear === true) return ''
  if (review && typeof review.reason === 'string' && review.reason !== '') return review.reason
  return fallback
}

/**
 * Decide what should happen to a PR's auto-merge flag.
 *
 * Rules are applied in order, and the first one that matches wins:
 *
 *   1. A draft is never merged, whatever its risk or sign-off state.
 *   1b. A fork PR is never auto-merged, whatever its risk. `pull_request_target`
 *       hands this workflow a write token; if a fork PR that rates B or C could
 *       reach `enable`, an outside author who fork-and-changes README could
 *       auto-merge into main. Documented in `.github/merge-authorization.md`
 *       and asserted by the caller `check-risk-gate.mjs` — the guard must live
 *       here or a caller that forgets to pass `fork` slips it past.
 *   1c. `rayHold: true` never auto-merges, at any level. That flag is the
 *       irreversible-SQL / Meta credential / ad mutation / outbound exception.
 *   2. A, B, and C that are revertible auto-merge only after Claude has signed
 *      this head, the required checks are green, and review conversations are
 *      resolved. Codex is not a signer. Spot checks are not inputs.
 *   4. Anything else is not auto-merged, and says so in the reason.
 *
 * 🔴 **`fork` uses the same fail-closed convention as `draft`.** Only an
 * explicit `false` clears the fork check; `undefined`, `null` or `true` all
 * block. Three-fold defence in depth: the caller reads
 * `github.event.pull_request.head.repo.full_name != github.repository`, the
 * signature here destructures `fork` (a rename that drops it fails
 * `merge-decision.test.ts`'s property enumeration, not silently succeeds), and
 * this rule fires before any risk-based rule can return `enable`.
 *
 * @param {{risk?: unknown, draft?: unknown, fork?: unknown, p0?: unknown, signoff?: unknown, codexReview?: {clear?: unknown, reason?: unknown}|null, claudeSignoff?: {clear?: unknown, reason?: unknown}|null, requiredChecksGreen?: unknown, conversationsResolved?: unknown, rayHold?: unknown}} input
 * @returns {{pass: boolean, decision: 'enable'|'disable', tier: 'auto'|'signed'|'blocked', reason: string, needsRayMerge?: boolean}}
 */
export function decideMerge({
  risk,
  draft,
  fork,
  p0,
  p0: _p0,
  signoff: _signoff,
  codexReview: _codexReview,
  claudeSignoff,
  requiredChecksGreen,
  conversationsResolved,
  rayHold,
} = {}) {
  // Rule 1. `draft !== false` rather than `draft === true`: a missing or
  // non-boolean `draft` is not evidence that the PR is ready, so it fails
  // closed. Only an explicit `false` opens the gate.
  if (draft !== false) {
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      reason: '草稿 PR 不做合并判定',
    }
  }

  // Rule 1b. Same fail-closed convention as draft. A fork PR that rates B or C
  // would otherwise auto-merge on the fork author's word alone; the write token
  // this workflow holds turns that into a real merge.
  if (fork !== false) {
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      reason: 'fork PR 不自动合并（外部作者的改动一律需要人合）',
    }
  }

  // Rule 1c. An explicit hold disables every level, including a B/C PR whose
  // files were mis-rated. Only the boolean `true` does this.
  if (rayHold === true) {
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      needsRayMerge: true,
      reason: '撤不回的数据库改动、Meta 凭证、广告系列或预算出价，或花钱、对外发布、发邮件，留给 Ray 亲手合',
    }
  }

  // Rule 2. Revertible A, B, and C share one condition: this head is signed,
  // required checks are green, and review conversations are resolved.
  if (risk === 'A' || risk === 'B' || risk === 'C') {
    return decideSignedMerge(risk, { claudeSignoff, requiredChecksGreen, conversationsResolved, rayHold })
  }

  // Rule 4. An unrecognised level is not a level we can reason about.
  void _p0
  void _signoff
  void _codexReview
  return {
    pass: false,
    decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
    tier: TIER.BLOCKED,
    needsRayMerge: false,
    reason: `级别不可识别（${String(risk)}），不开启自动合并`,
  }
}

/**
 * Render the decision as a GitHub step summary, in the language the Product
 * Owner reads.
 *
 * The summary is a *report*, not an input: nothing downstream parses it, so it
 * is free to be prose. It repeats the reason verbatim rather than paraphrasing
 * it, because the reason is the part a human acts on and a summary that says
 * something slightly different from the decision is worse than no summary.
 *
 * @param {{risk?: unknown, reasons?: unknown, decision?: {decision?: unknown, reason?: unknown}|null, ignoredMarkers?: unknown}} input
 * @returns {string}
 */
export function summariseDecision({ risk, reasons, decision, ignoredMarkers } = {}) {
  const reason = decision && typeof decision === 'object' ? decision.reason : undefined
  const lines = [`## 合并闸：${String(risk)} 级 — ${String(reason)}`, '']

  lines.push('- 定级依据：')
  if (Array.isArray(reasons)) {
    for (const item of reasons) lines.push(`  - ${String(item)}`)
  } else {
    lines.push('  - （无）')
  }

  const enabled = decision && typeof decision === 'object' && decision.decision === MERGE_DECISION.ENABLE_AUTO_MERGE
  lines.push(enabled ? '- 自动合并：已开启' : '- 自动合并：已关闭')

  // Only rendered when there is something to report. A permanent "忽略了 0 条"
  // line trains readers to skip the line, which is exactly the line that must
  // not be skipped when the count is not zero.
  if (typeof ignoredMarkers === 'number' && Number.isInteger(ignoredMarkers) && ignoredMarkers > 0) {
    lines.push(`- 忽略了 ${ignoredMarkers} 条非可信身份写的标记`)
  }

  return lines.join('\n')
}
