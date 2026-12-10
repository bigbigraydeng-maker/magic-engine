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
 * 🔴 **Why A auto-merges only for this exact head.**
 *
 * An A PR arms auto-merge only when Claude Code has signed
 * off on the current head with no unresolved P0/P1, every required check
 * other than this gate is already green, and every review conversation is
 * resolved. The trial-run check is applied by the caller and can only make
 * this stricter. A push changes the head and drops the sign-off.
 *
 * Ray 2026-12-10: paths that touch a database schema or migration, a Meta
 * token or credential, or code that creates or changes a Meta campaign,
 * budget, or bid use this same bar. `rayHold: true` no longer disables
 * auto-merge and never asks a person to click merge. A missing `rayHold`
 * still fails closed for A, because "we did not check" is not "clear".
 * `changeListUnreadable: true` never arms auto-merge: the comment says why
 * and the next evaluation tries again.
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
 * 「这条 PR 是不是 P0」的三态解析。
 *
 * 只有明确的 `false`（或字符串 `'false'`）才算「不是 P0」。`undefined` / `null` /
 * 读不出来的值一律当成 **是** P0 —— 读不到标签不是「这不是 P0」的证据，
 * 失败必须朝严的方向倒。跟 `draft` / `fork` 同一套约定。
 *
 * @param {unknown} value
 * @returns {'yes'|'no'|'unknown'}
 */
function parseP0(value) {
  if (value === false || value === 'false') return 'no'
  if (value === true || value === 'true') return 'yes'
  // 读不到标签不是「这不是 P0」的证据，所以按 P0 拦住 —— 但要说清是「读不到」，
  // 不是「标了」。一条谎称「这是 P0」的原因会让人去找一个不存在的标签。
  return 'unknown'
}

/**
 * B/C auto-merge.
 *
 * 🔴 **为什么 B/C 不再要任何人签字**（Ray 2026-10-26 拍板「只有 P0 审」）。
 *
 * 旧规则要 Codex 审过当前这次提交。但 Codex 的三个审查工作流在 2026-10-15 被
 * Ray 停用（`disabled_manually`），这一签**永远不会到**—— 于是仓库里每一条 B/C
 * PR 都停在「等 Codex」上，等不到的东西成了默认阻塞。一道永远不会放行的闸不是闸，
 * 是堵。
 *
 * 新规则：B/C 直接开自动合并，**真正的把关交给 GitHub 的必过检查**——
 * `enable` 只是「检查全绿就合」，检查没绿 GitHub 自己不会合。想要人看一眼的那种
 * 改动，在 PR 上打 `p0` 标签：带 `p0` 的必须有 Claude Code 对**当前这次提交**的
 * 签字才开。推了新提交就掉签、自动合并随之关掉。
 *
 * 草稿和 fork 在调用方先拦。库表 / Meta 凭证 / 广告花费不再在这里一票否决：
 * 它们改走 A 级条件（Ray 2026-12-10）。
 *
 * @param {string} risk
 * @param {{p0: 'yes'|'no'|'unknown', claudeSignoff?: {clear?: unknown, reason?: unknown}|null}} input
 * @returns {{pass: boolean, decision: 'enable'|'disable', tier: 'auto'|'signed'|'blocked', reason: string}}
 */
function decideBcMerge(risk, { p0, claudeSignoff }) {
  // `!== 'no'` 而不是 `=== 'yes'`：读不到标签不等于「这不是 P0」，失败朝严的方向倒。
  if (p0 !== 'no') {
    if (claudeSignoff && claudeSignoff.clear === true) {
      return {
        pass: true,
        decision: MERGE_DECISION.ENABLE_AUTO_MERGE,
        tier: TIER.AUTO,
        reason: `${risk} 级 · ${p0 === 'yes' ? '标了 p0' : '读不到 p0 标签，按 P0 处理'}：Claude Code 已签过当前这次提交且没有未解决的 P0/P1，机器检查全绿后自动合并`,
      }
    }
    const detail = reviewDetail(claudeSignoff, 'Claude Code 还没签过当前这次提交')
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      reason: `${risk} 级 · ${p0 === 'yes' ? '标了 p0' : '读不到 p0 标签，按 P0 处理'}：${detail}，不开启自动合并`,
    }
  }
  return {
    pass: true,
    decision: MERGE_DECISION.ENABLE_AUTO_MERGE,
    tier: TIER.AUTO,
    reason: `${risk} 级：不是 P0，机器检查全绿后自动合并（要人看一眼就给 PR 打 p0 标签）`,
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
 * A-level auto-merge. Every flag must be the boolean `true` / `false` we
 * expect; a stringly `"true"` does not arm it. `rayHold: true` means the
 * diff touches schema, a Meta credential, or ad spend, and uses this same
 * bar (Ray 2026-12-10). Anything other than boolean `true` or `false` fails
 * closed: the caller did not say whether it checked.
 *
 * @param {{claudeSignoff?: {clear?: unknown, reason?: unknown}|null, requiredChecksGreen?: unknown, conversationsResolved?: unknown, rayHold?: unknown}} input
 * @returns {{pass: boolean, decision: 'enable'|'disable', tier: 'auto'|'signed'|'blocked', reason: string, needsRayMerge: boolean}}
 */
function decideAMerge({ claudeSignoff, requiredChecksGreen, conversationsResolved, rayHold }) {
  if (rayHold !== false && rayHold !== true) {
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      needsRayMerge: false,
      reason: 'A 级：没能确认这批改动是否碰到库表、Meta 凭证或广告花费，不开启自动合并',
    }
  }
  // 🔴 **A 级的两签改成一签**（Ray 2026-10-26 拍板「只有 P0 审」的配套）。
  //    原来要 Codex Astra 和 Claude Code 各一签。Codex 的审查工作流 2026-10-15
  //    被停用，那一签永远不会到 —— 于是 A 级也变成永久阻塞，连「谁都不看一眼」
  //    都不是，是「谁也合不了」。保留签字这道闸（A 级碰的是安全、鉴权、不可逆
  //    副作用），但只认那个真的还在审的身份。
  //    Ray 2026-12-10：库表 / Meta 凭证 / 广告花费不再一票否决，走同一套条件。
  const claudeClear = claudeSignoff?.clear === true
  const scope = rayHold === true ? '（含库表、Meta 凭证或广告花费，同样由合并闸自动合并）' : ''
  if (claudeClear && requiredChecksGreen === true && conversationsResolved === true) {
    return {
      pass: true,
      decision: MERGE_DECISION.ENABLE_AUTO_MERGE,
      tier: TIER.AUTO,
      needsRayMerge: false,
      reason: `A 级：Claude Code 已签过当前这次提交，没有未解决的 P0/P1，必过检查已全绿，审查对话都已解决，自动合并${scope}`,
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
    reason: `A 级：${parts.join('；')}，不开启自动合并`,
  }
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
 *   1c. `changeListUnreadable: true` never auto-merges. The file list, or a
 *       source file needed to see a spend import, could not be read. The
 *       reason says so. The next evaluation tries again. This does not ask
 *       a person to merge.
 *   1d. `rayHold: true` is a known schema / Meta credential / ad-spend diff.
 *       It uses the A-level bar at every risk rating (Ray 2026-12-10). It
 *       does not set `needsRayMerge`.
 *   2. B 和 C 直接开自动合并（Ray 2026-10-26「只有 P0 审」）。把关交给 GitHub 的
 *      必过检查：`enable` 的含义是「检查全绿就合」。要人看一眼的，在 PR 上打
 *      `p0` 标签 —— 带 `p0` 的要 Claude Code 对当前这次提交签字，推新提交就掉签。
 *      子牙 / 魏征 / 狄仁杰的抽查不是输入。
 *   3. A 级要 Claude Code 签过当前这次提交、必过检查全绿、审查对话全解决。
 *      Codex 那一签已去掉：它的审查工作流 2026-10-15 被停用，永远不会到。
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
 * @param {{risk?: unknown, draft?: unknown, fork?: unknown, p0?: unknown, signoff?: unknown, codexReview?: {clear?: unknown, reason?: unknown}|null, claudeSignoff?: {clear?: unknown, reason?: unknown}|null, requiredChecksGreen?: unknown, conversationsResolved?: unknown, rayHold?: unknown, changeListUnreadable?: unknown, unreadableReason?: unknown}} input
 * @returns {{pass: boolean, decision: 'enable'|'disable', tier: 'auto'|'signed'|'blocked', reason: string, needsRayMerge?: boolean}}
 */
export function decideMerge({
  risk,
  draft,
  fork,
  p0,
  signoff: _signoff,
  codexReview: _codexReview,
  claudeSignoff,
  requiredChecksGreen,
  conversationsResolved,
  rayHold,
  changeListUnreadable,
  unreadableReason,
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

  // Rule 1c. An unreadable change list is not a sensitive diff we can merge,
  // and it is not a request for a person to click merge. Only boolean `true`
  // does this; a missing flag is not treated as unreadable (callers that
  // already classified the list omit it).
  if (changeListUnreadable === true) {
    const detail =
      typeof unreadableReason === 'string' && unreadableReason !== ''
        ? unreadableReason
        : '改动清单读不到，这次不开启自动合并，等下次重判'
    return {
      pass: false,
      decision: MERGE_DECISION.DISABLE_AUTO_MERGE,
      tier: TIER.BLOCKED,
      needsRayMerge: false,
      reason: detail,
    }
  }

  // Rule 1d. A known schema / credential / spend diff uses the A bar even
  // when the path rating is B or C. Only the boolean `true` does this.
  // `needsRayMerge` stays false: the gate does not apply that label.
  if (rayHold === true) {
    const decided = decideAMerge({
      claudeSignoff,
      requiredChecksGreen,
      conversationsResolved,
      rayHold: true,
    })
    if (risk !== 'A') {
      decided.reason = decided.reason.replace(/^A 级：/, '碰到库表、Meta 凭证或广告花费，按 A 级条件：')
    }
    return decided
  }

  // Rule 2. B and C arm auto-merge without a Codex review.
  // A missing rayHold does not affect them.
  if (risk === 'B' || risk === 'C') return decideBcMerge(risk, { p0: parseP0(p0), claudeSignoff })

  // Rule 3. A reaches `enable` only when both head sign-offs, the required
  // checks, and the review conversations all agree. See `decideAMerge`.
  if (risk === 'A') {
    return decideAMerge({ claudeSignoff, requiredChecksGreen, conversationsResolved, rayHold })
  }

  // Rule 4. An unrecognised level is not a level we can reason about.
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
