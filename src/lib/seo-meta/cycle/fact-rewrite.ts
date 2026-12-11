/**
 * SEO Meta-Cycle v1 — "blocked by the fact check → rewrite once with the
 * reason → face the SAME checks again" (PM 2026-12-08).
 *
 * Why: by 2026-W50 not one CTS page had ever been changed. The checks were
 * right every time (W50: a dropped "possibly", a dropped "visa-free entry,
 * NZD pricing") — but a blocked draft was simply discarded and turned into a
 * manual item nobody picked up. The generator never learned WHY it was
 * blocked, so the next week it made the same mistake again.
 *
 * What this file holds is only the bookkeeping and the feedback wording. The
 * checks themselves are untouched and live where they always did
 * (gate.ts / hard-fact-check.ts / fact-check.ts); runner.ts sends every
 * rewrite through exactly the same function as the first draft. Nothing here
 * can pass a draft.
 */

/** Which check stopped a draft. null = it passed every check. */
export type DraftBlock =
  | 'generation_failed'
  | 'preview_failed'
  | 'off_topic'
  | 'incomplete_title'
  | 'hard_fact_rule'
  | 'ai_fact_judge'
  | 'unchanged_rewrite'

export interface MetaCycleDraftAttempt {
  /** 1 = the first draft, 2 = the first rewrite, ... */
  attempt: number
  kind: 'first_draft' | 'rewrite'
  title: string
  desc: string
  passed: boolean
  blockedBy: DraftBlock | null
  reason: string
  droppedFacts: string[]
  addedFacts: string[]
}

export interface RewriteSummary {
  /** Pages whose first draft was blocked by a fact check and got a rewrite. */
  attempted: number
  /** Of those, pages whose rewrite then passed every check. */
  passedAfterRewrite: number
  /** Of those, pages actually changed on the site (always 0 in a dry run). */
  appliedAfterRewrite: number
  /** Pages still blocked after the rewrite — routed to a human. */
  stillBlocked: number
  /** Rewrite passed every check but the page was not changed (dry run, or the site PR failed/did not merge). */
  passedNotApplied: number
}

export const DEFAULT_MAX_FACT_REWRITES = 1
/** A config typo must not turn into an open-ended generate/judge loop (same idea as HARD_MAX_PAGES_PER_RUN). */
export const HARD_MAX_FACT_REWRITES = 2

/** clients.seo_config.meta_cycle_max_fact_rewrites → a safe integer in [0, HARD_MAX]. Anything malformed = the default. */
export function parseMaxFactRewrites(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) return DEFAULT_MAX_FACT_REWRITES
  return Math.min(raw, HARD_MAX_FACT_REWRITES)
}

/** A fact block or an unfinished title earns a rewrite — an off-topic draft, a failed preview or an empty draft do not. */
export function earnsRewrite(attempt: MetaCycleDraftAttempt): boolean {
  return attempt.blockedBy === 'hard_fact_rule' || attempt.blockedBy === 'ai_fact_judge' || attempt.blockedBy === 'incomplete_title'
}

/**
 * Words that soften a claim. The AI judge returns only a score, never the
 * sentence it objected to — so when it blocks a draft, the most useful thing
 * we can tell the generator offline is which softeners it removed (W50:
 * "the most photographed in China — and possibly the world" became "the
 * world's most photographed"). A HINT for the rewrite only: this list never
 * blocks or passes anything.
 */
const QUALIFIERS = [
  'possibly', 'probably', 'perhaps', 'arguably', 'reportedly', 'allegedly', 'likely', 'estimated',
  'one of', 'among the', 'some of', 'up to', 'about', 'around', 'approximately', 'nearly', 'almost',
  'roughly', 'often', 'usually', 'typically', 'generally', 'sometimes', 'might', 'could',
]

export function listLostQualifiers(oldText: string, newText: string): string[] {
  const has = (text: string, q: string): boolean => new RegExp(`\\b${q.replace(/\s+/g, '\\s+')}\\b`, 'i').test(text)
  return QUALIFIERS.filter((q) => has(oldText, q) && !has(newText, q))
}

/** What the generator is told about its blocked draft (English: it goes straight into the generation prompt). */
export function buildRewriteFeedback(attempt: MetaCycleDraftAttempt, oldTitle: string, oldDesc: string): string {
  const parts: string[] = []
  if (attempt.blockedBy === 'incomplete_title') {
    parts.push(`your title is not a finished phrase: ${attempt.reason}`)
    parts.push('write a shorter title that reads as complete on its own, and keep every fact of the current text')
  } else if (attempt.blockedBy === 'hard_fact_rule') {
    parts.push('a strict rule found your text changed the facts of the current text')
    if (attempt.droppedFacts.length > 0) parts.push(`put these exact words back, unchanged: ${attempt.droppedFacts.join('; ')}`)
    if (attempt.addedFacts.length > 0) parts.push(`remove these, the current text never states them: ${attempt.addedFacts.join('; ')}`)
  } else {
    parts.push(`an independent fact checker judged that your text contradicts, strengthens, narrows or adds to the facts of the current text (${attempt.reason})`)
    const lost = listLostQualifiers(`${oldTitle}. ${oldDesc}`, `${attempt.title}. ${attempt.desc}`)
    if (lost.length > 0) parts.push(`you removed these softening words, which makes the claim stronger than the original — keep them: ${lost.join('; ')}`)
    parts.push('stay closer to the current text: keep every concrete detail and every qualifier, do not make any claim stronger, narrower or broader, and add nothing new — only improve wording and keyword placement')
  }
  return parts.join('. ')
}

const BLOCK_LABEL: Record<DraftBlock, string> = {
  generation_failed: 'AI 没写出稿',
  preview_failed: '预览失败',
  off_topic: '跑题检查',
  incomplete_title: '标题完整性检查（半截话或超长）',
  hard_fact_rule: '硬规则（丢了或多加了具体事实）',
  ai_fact_judge: 'AI 事实核对',
  unchanged_rewrite: '重写稿跟被拦下的那一稿一字不差',
}

/** Plain-language "where did each draft get stuck" for the manual to-do item and the receipt. */
export function describeAttempts(attempts: MetaCycleDraftAttempt[]): string {
  return attempts
    .map((a) => {
      const name = a.kind === 'first_draft' ? '首稿' : `第 ${a.attempt - 1} 次重写稿`
      return a.passed ? `${name}通过` : `${name}卡在${BLOCK_LABEL[a.blockedBy ?? 'ai_fact_judge']}：${a.reason}`
    })
    .join('；')
}

/** Same-wording key for two drafts: case, whitespace and punctuation do not make a draft new. */
export function draftFingerprint(title: string, desc: string): string {
  const fold = (t: string): string => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return `${fold(title)}\u0000${fold(desc)}`
}

export function summariseRewrites(
  proposals: Array<{ applied: boolean; rewriteAttempted?: boolean; passedAfterRewrite?: boolean }>,
): RewriteSummary {
  const rewritten = proposals.filter((p) => p.rewriteAttempted)
  return {
    attempted: rewritten.length,
    passedAfterRewrite: rewritten.filter((p) => p.passedAfterRewrite).length,
    appliedAfterRewrite: rewritten.filter((p) => p.passedAfterRewrite && p.applied).length,
    stillBlocked: rewritten.filter((p) => !p.passedAfterRewrite).length,
    passedNotApplied: rewritten.filter((p) => p.passedAfterRewrite && !p.applied).length,
  }
}
