/**
 * 2026-12-08 — "blocked by the fact check → rewrite once with the reason →
 * face the same checks again" (fact-rewrite.ts + runner.ts).
 *
 * No real model anywhere in this file: the generator is a scripted fake and
 * the AI judge is a mock. What IS real: the hard, non-AI fact rule, the
 * on-topic check, the protected-page list, and the two W50 proposals' old and
 * blocked texts (copied from the 2026-W50 step-4 receipt).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApplyAdapter, ApplyAdapterResult, MetaCycleCandidate, MetaCycleClientConfig, MetaCycleGateEvidence } from '../types'
import type { MetaGenerationInput } from '../ai-meta'

const mockJudge = vi.fn()
vi.mock('../fact-check', () => ({
  checkFactPreservation: (...args: unknown[]) => mockJudge(...args),
}))

const mockFetchRank = vi.fn(async (_input: unknown) => ({
  status: 'ranked' as const, rankGroup: 8, url: 'https://example.com/foo', depth: 30,
  fetchedAt: '2026-12-08T00:00:00.000Z', duplicateUrl: false, cost: 0.01,
}))
vi.mock('../rank-check', () => ({ fetchTargetRank: (input: unknown) => mockFetchRank(input) }))

const mockPersist = vi.fn(async (_supabase: unknown, _input: unknown) => undefined)
vi.mock('@/lib/zhuge/action-persister', () => ({
  persistZhugeActions: (supabase: unknown, input: unknown) => mockPersist(supabase, input),
}))

const mockRunGate = vi.fn()
vi.mock('../gate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../gate')>()
  return {
    ...actual,
    resolveGscSiteUrl: async () => 'sc-domain:example.com',
    runGateForCandidate: (...args: unknown[]) => mockRunGate(...args),
  }
})

const CONFIG: MetaCycleClientConfig = {
  clientId: 'client-1', domain: 'example.com', semrushDb: 'nz', maxPagesPerRun: 3, cooldownDays: 30,
  brandVoice: 'factual AU/NZ English', keywordFallbackLocations: [], protectedSlugs: [],
}

function candidate(overrides: Partial<MetaCycleCandidate> = {}): MetaCycleCandidate {
  return {
    pageUrl: 'https://example.com/harbour-walk-guide', slug: 'harbour-walk-guide', keyword: 'harbour walk guide', source: 'gsc',
    position: 8, impressions: 200, ctr: 0.034, searchVolume: 500, keywordDifficulty: 30, ...overrides,
  }
}

const EVIDENCE: MetaCycleGateEvidence = {
  keyword: 'harbour walk guide', searchVolume: 500, keywordDifficulty: 30, snapshotDate: '2026-12-07',
  keywordDataSource: 'dataforseo_primary', keywordDataLocation: 2554, keywordDataNote: 'test',
  competitorTitles: ['Competitor A'], ctsRankingUrl: null, chosenReason: 'test evidence',
}

const OLD = { title: 'Harbour Walk Guide', desc: 'A harbour walk guide: one of the most popular walks, about two hours.' }
const BAD = { title: 'Harbour Walk Guide: The Most Popular Walk', desc: 'The harbour walk guide to the most popular walk. Book now.' }
const GOOD = { title: 'Harbour Walk Guide: Popular Walks', desc: 'Harbour walk guide: one of the most popular walks, about two hours. Plan yours.' }

function fakeSupabase(inserted: unknown[]) {
  return { from: () => ({ insert: async (row: unknown) => { inserted.push(row); return { error: null } } }) } as any
}

/** Same contract as the real adapter: dryRun:true only reads the old text; dryRun:false "applies". */
function fakeAdapter(old: { title: string; desc: string }, realCalls: Array<{ newTitle: string; newDesc: string }> = []): ApplyAdapter {
  return {
    channel: 'pr',
    canEditSlug: async () => true,
    apply: async ({ dryRun, newTitle, newDesc }): Promise<ApplyAdapterResult> => {
      if (dryRun) return { applied: false, newTitle, newDesc, oldTitle: old.title, oldDesc: old.desc, skipReason: 'dry_run' }
      realCalls.push({ newTitle, newDesc })
      return { applied: true, prUrl: 'https://github.com/x/y/pull/1', prNumber: 1, branch: 'feat/x', newTitle, newDesc, oldTitle: old.title, oldDesc: old.desc }
    },
  }
}

/** Scripted fake model: returns the given drafts in order and records every prompt input it was given. */
function scriptedModel(...drafts: Array<{ title: string; desc: string }>) {
  const calls: MetaGenerationInput[] = []
  const fn = vi.fn(async (input: MetaGenerationInput) => {
    calls.push(input)
    return drafts[Math.min(calls.length - 1, drafts.length - 1)]
  })
  return { fn, calls }
}

function manualTexts(): string[] {
  return mockPersist.mock.calls.flatMap((c) => {
    const input = c[1] as { output: { top_actions: Array<{ why_now: string }> } }
    return input.output.top_actions.map((a) => a.why_now)
  })
}

beforeEach(() => {
  mockJudge.mockReset()
  mockPersist.mockClear()
  mockRunGate.mockReset()
})

describe('rewrite after a fact-check block', () => {
  it('AI judge blocks the first draft → one rewrite with the reason → the rewrite passes the same checks → applied', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge
      .mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' })
      .mockResolvedValueOnce({ consistent: true, reason: 'no contradiction detected (score 0.10)' })
    const inserted: unknown[] = []
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(BAD, GOOD)

    const result = await runStep4Applied(fakeSupabase(inserted), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    // The site got the REWRITE, never the blocked first draft.
    expect(realCalls).toEqual([{ newTitle: GOOD.title, newDesc: GOOD.desc }])
    expect(inserted).toHaveLength(1)
    // The judge saw both drafts against the same original text.
    expect(mockJudge).toHaveBeenCalledTimes(2)
    expect(mockJudge.mock.calls[0]).toEqual([OLD.title, OLD.desc, BAD.title, BAD.desc])
    expect(mockJudge.mock.calls[1]).toEqual([OLD.title, OLD.desc, GOOD.title, GOOD.desc])
    // The rewrite prompt carried why it was blocked, the softeners it removed, and the blocked text itself.
    expect(model.calls).toHaveLength(2)
    expect(model.calls[1].retryFeedback).toContain('0.92')
    expect(model.calls[1].retryFeedback).toContain('one of')
    expect(model.calls[1].retryFeedback).toContain('about')
    expect(model.calls[1].rejectedDesc).toBe(BAD.desc)
    expect(model.calls[1].currentDesc).toBe(OLD.desc)
    // Receipt: first draft blocked, rewrite passed, applied.
    const p = result.proposals[0]
    expect(p.applied).toBe(true)
    expect(p.rewriteAttempted).toBe(true)
    expect(p.passedAfterRewrite).toBe(true)
    expect(p.attempts?.map((a) => [a.kind, a.passed, a.blockedBy])).toEqual([['first_draft', false, 'ai_fact_judge'], ['rewrite', true, null]])
    expect(result.rewrite).toEqual({ attempted: 1, passedAfterRewrite: 1, appliedAfterRewrite: 1, stillBlocked: 0, passedNotApplied: 0 })
    expect(result.routedManual).toBe(0)
  })

  it('the rewrite is blocked too → nothing applied, one manual item that says where EACH draft got stuck', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge
      .mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' })
      .mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.71 ≥ 0.5 threshold' })
    const inserted: unknown[] = []
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const second = { title: 'Harbour Walk Guide: A Popular Walk', desc: 'Harbour walk guide: one of the popular walks, about two hours long.' }
    const model = scriptedModel(BAD, second, second)

    const result = await runStep4Applied(fakeSupabase(inserted), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(realCalls).toHaveLength(0)
    expect(inserted).toHaveLength(0)
    expect(model.fn).toHaveBeenCalledTimes(2) // default = exactly ONE rewrite, never a third try
    const p = result.proposals[0]
    expect(p.applied).toBe(false)
    expect(p.skipReason).toBe('fact_contradiction_detected')
    expect(p.newDesc).toBe(second.desc)
    expect(p.attempts).toHaveLength(2)
    expect(p.factCheckReason).toContain('0.92')
    expect(p.factCheckReason).toContain('0.71')
    expect(result.rewrite).toEqual({ attempted: 1, passedAfterRewrite: 0, appliedAfterRewrite: 0, stillBlocked: 1, passedNotApplied: 0 })
    expect(result.routedManual).toBe(1)
    const text = manualTexts().join('\n')
    expect(text).toContain('首稿卡在AI 事实核对')
    expect(text).toContain('第 1 次重写稿卡在AI 事实核对')
    expect(text).toContain('0.71')
  })

  it('a rewrite identical to the blocked draft is NOT sent to the judge again (no judge shopping)', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' }).mockResolvedValue({ consistent: true, reason: 'would have passed' })
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(BAD, BAD)

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(mockJudge).toHaveBeenCalledTimes(1)
    expect(realCalls).toHaveLength(0)
    expect(result.proposals[0].attempts?.[1].blockedBy).toBe('unchanged_rewrite')
    expect(result.proposals[0].skipReason).toBe('fact_contradiction_detected')
  })

  it('a rewrite that only changes case, spacing or punctuation is not re-judged either', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' }).mockResolvedValue({ consistent: true, reason: 'would have passed' })
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(BAD, { title: BAD.title.toUpperCase(), desc: `${BAD.desc.replace('. Book', '.  Book')}!` })

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(mockJudge).toHaveBeenCalledTimes(1)
    expect(realCalls).toHaveLength(0)
    expect(result.proposals[0].attempts?.[1].blockedBy).toBe('unchanged_rewrite')
  })

  it('a rewrite that drops a hard fact is stopped by the hard rule — the judge is never asked about it', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValue({ consistent: true, reason: 'would have passed' })
    const old = { title: 'Harbour Walk Guide', desc: 'Harbour walk guide with free cancellation and NZD pricing.' }
    const dropped = { title: 'Harbour Walk Guide: Plan It', desc: 'Harbour walk guide for an easy day out.' }
    const droppedAgain = { title: 'Harbour Walk Guide: Plan Yours', desc: 'Harbour walk guide for a relaxed day out.' }
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(dropped, dropped, droppedAgain)

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(old, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(mockJudge).not.toHaveBeenCalled()
    expect(realCalls).toHaveLength(0)
    const attempts = result.proposals[0].attempts ?? []
    expect(attempts.map((a) => [a.kind, a.blockedBy])).toEqual([['first_draft', 'hard_fact_rule'], ['rewrite', 'hard_fact_rule']])
    expect(attempts[1].droppedFacts).toEqual(expect.arrayContaining(['free cancellation', 'NZD']))
    expect(result.proposals[0].skipReason).toBe('fact_contradiction_detected')
  })

  // 2026-12-11: an over-long title used to be cut at 60 characters (mid-word) and published.
  it('an over-long title is blocked, not cut; the description is still cut once before review', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge
      .mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' })
      .mockResolvedValueOnce({ consistent: true, reason: 'no contradiction detected (score 0.10)' })
    const long = { title: `${GOOD.title} ${'and more walks '.repeat(6)}`.trim(), desc: `${GOOD.desc} ${'More detail here. '.repeat(12)}` }
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(BAD, long)

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(realCalls).toHaveLength(0)
    expect(result.proposals[0].skipReason).toBe('generated_title_incomplete')
    expect(result.proposals[0].newTitle).toBe(long.title)
    expect(result.proposals[0].newDesc.length).toBeLessThanOrEqual(155)
    expect(mockJudge.mock.calls[1]).toEqual([OLD.title, OLD.desc, long.title, result.proposals[0].newDesc])
  })

  it('the generator failing during the rewrite leaves the page blocked and routed to a human', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValue({ consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' })
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    let n = 0
    const model = vi.fn(async (_input: MetaGenerationInput) => {
      n += 1
      if (n > 1) throw new Error('model unavailable')
      return BAD
    })

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model, false)

    expect(realCalls).toHaveLength(0)
    const p = result.proposals[0]
    expect(p.skipReason).toBe('fact_contradiction_detected')
    expect(p.newDesc).toBe(BAD.desc)
    expect(p.attempts?.[1].blockedBy).toBe('generation_failed')
    expect(result.routedManual).toBe(1)
  })

  it('maxFactRewrites: 0 switches the step off; a value above the hard cap is capped at 2 rewrites', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValue({ consistent: false, reason: 'contradiction score 0.9 ≥ 0.5 threshold' })
    const off = scriptedModel(BAD)
    const offResult = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD), { ...CONFIG, maxFactRewrites: 0 }, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], off.fn, true)
    expect(off.fn).toHaveBeenCalledTimes(1)
    expect(offResult.proposals[0].rewriteAttempted).toBe(false)
    expect(offResult.rewrite?.attempted).toBe(0)

    const drafts = [0, 1, 2, 3, 4, 5].map((i) => ({ title: BAD.title, desc: `${BAD.desc} v${'i'.repeat(i)}` }))
    const many = scriptedModel(...drafts)
    await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD), { ...CONFIG, maxFactRewrites: 99 }, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], many.fn, true)
    expect(many.fn).toHaveBeenCalledTimes(3) // 1 first draft + 2 rewrites
  })

  it('an off-topic rewrite is blocked by the on-topic check before any fact check — the same gates in the same order', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValueOnce({ consistent: false, reason: 'contradiction score 0.8 ≥ 0.5 threshold' }).mockResolvedValue({ consistent: true, reason: 'ok' })
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    const model = scriptedModel(BAD, { title: 'Mountain Railway Timetable', desc: 'Timetable for the mountain railway, one of the oldest, about two hours.' })

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    expect(mockJudge).toHaveBeenCalledTimes(1)
    expect(realCalls).toHaveLength(0)
    expect(result.proposals[0].attempts?.[1].blockedBy).toBe('off_topic')
    expect(result.proposals[0].skipReason).toBe('generated_title_off_topic')
  })

  it('an off-topic FIRST draft gets no rewrite (only a fact-check block does)', async () => {
    const { runStep4Applied } = await import('../runner')
    const model = scriptedModel({ title: 'Mountain Railway Timetable', desc: 'Timetable for the mountain railway, one of the oldest, about two hours.' })
    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(OLD), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, true)
    expect(model.fn).toHaveBeenCalledTimes(1)
    expect(mockJudge).not.toHaveBeenCalled()
    expect(result.proposals[0].skipReason).toBe('generated_title_off_topic')
    expect(result.proposals[0].rewriteAttempted).toBe(false)
  })
})

describe('hard rule: dropping a concrete fact blocks without the AI judge and feeds the missing words to the rewrite', () => {
  const old = { title: 'Harbour Walk Guide', desc: 'Harbour walk guide from Auckland: 3 hours, visa-free entry, NZD pricing.' }
  const dropped = { title: 'Harbour Walk Guide', desc: 'Harbour walk guide from Auckland: 3 hours of views. Book today.' }
  const restored = { title: 'Harbour Walk Guide', desc: 'Harbour walk guide from Auckland: 3 hours, visa-free entry and NZD pricing.' }

  it('the hard rule names "visa-free" and "NZD"; the judge is never asked about the blocked draft; the rewrite restores them and passes', async () => {
    const { runStep4Applied } = await import('../runner')
    mockJudge.mockResolvedValue({ consistent: true, reason: 'no contradiction detected (score 0.05)' })
    const realCalls: Array<{ newTitle: string; newDesc: string }> = []
    // The in-generation retry (2026-10-28) also runs on a hard-rule miss: draft 1 and its retry both drop the facts.
    const model = scriptedModel(dropped, dropped, restored)

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(old, realCalls), CONFIG, '2026-W50', [{ candidate: candidate(), evidence: EVIDENCE }], model.fn, false)

    const p = result.proposals[0]
    expect(p.attempts?.[0].blockedBy).toBe('hard_fact_rule')
    expect(p.attempts?.[0].droppedFacts).toEqual(expect.arrayContaining(['visa-free', 'NZD']))
    expect(model.calls[2].retryFeedback).toContain('visa-free')
    expect(model.calls[2].retryFeedback).toContain('NZD')
    expect(mockJudge).toHaveBeenCalledTimes(1)
    expect(mockJudge.mock.calls[0][3]).toBe(restored.desc)
    expect(realCalls).toEqual([{ newTitle: restored.title, newDesc: restored.desc }])
    expect(p.passedAfterRewrite).toBe(true)
  })

  it('checkHardFactsPreserved: currency codes and condition terms, both directions, without breaking price equivalence', async () => {
    const { checkHardFactsPreserved, listHardFacts } = await import('../hard-fact-check')
    expect(checkHardFactsPreserved('T', 'Tours with visa-free entry, NZD pricing.', 'T', 'Tours with great pricing.').droppedFacts).toEqual(expect.arrayContaining(['visa-free', 'NZD']))
    expect(checkHardFactsPreserved('T', 'Tours to Beijing.', 'T', 'Visa-free tours to Beijing.').addedFacts).toContain('Visa-free')
    expect(checkHardFactsPreserved('T', 'Free cancellation on all tours.', 'T', 'Great tours.').droppedFacts).toContain('Free cancellation')
    // Wording variants of the same condition are the same fact.
    expect(checkHardFactsPreserved('T', 'Visa free entry.', 'T', 'Visa-free entry.').consistent).toBe(true)
    // "No visa required" and "visa-free" are the same fact; "visa required" is the opposite one.
    expect(checkHardFactsPreserved('T', 'No visa required.', 'T', 'Visa-free.').consistent).toBe(true)
    expect(checkHardFactsPreserved('T', 'Visa-free.', 'T', 'Visa required.').consistent).toBe(false)
    // A negating word in front makes it the opposite fact, in both directions.
    expect(checkHardFactsPreserved('T', 'No free cancellation.', 'T', 'Free cancellation.').consistent).toBe(false)
    expect(checkHardFactsPreserved('T', 'Not all-inclusive.', 'T', 'All-inclusive.').consistent).toBe(false)
    expect(checkHardFactsPreserved('T', 'Visa-free entry.', 'T', 'No longer visa-free.').consistent).toBe(false)
    expect(checkHardFactsPreserved('T', 'No\u00a0visa  required.', 'T', 'Visa required.').consistent).toBe(false)
    expect(checkHardFactsPreserved('T', 'Free cancellation.', 'T', 'Free  Cancellations.').consistent).toBe(true)
    // A code attached to an amount is still just that price (pre-existing equivalence).
    expect(checkHardFactsPreserved('Tour — $3,990', 'Book now.', 'Tour — NZD 3990', 'Book now.').consistent).toBe(true)
    expect(listHardFacts('T', 'Visa-free entry, NZD pricing.')).toEqual(expect.arrayContaining(['Visa-free', 'NZD']))
  })
})

describe('protected pages never reach generation or rewrite', () => {
  it('a protected slug is stopped in step 3 — the gate, the generator and the judge are never called for it', async () => {
    const { runStep3Gate, runStep4Applied, GATE_REASON } = await import('../runner')
    const config = { ...CONFIG, protectedSlugs: ['harbour-walk-guide'] }
    const model = scriptedModel(BAD, GOOD)
    const adapter = fakeAdapter(OLD)

    const step3 = await runStep3Gate({} as any, adapter, config, [candidate()])
    expect(step3.passed).toHaveLength(0)
    expect(step3.failures[0].reason).toBe(GATE_REASON.PROTECTED_PAGE)
    expect(mockRunGate).not.toHaveBeenCalled()

    const step4 = await runStep4Applied(fakeSupabase([]), adapter, config, '2026-W50', step3.passed, model.fn, false)
    expect(model.fn).not.toHaveBeenCalled()
    expect(mockJudge).not.toHaveBeenCalled()
    expect(step4.proposals).toHaveLength(0)
    expect(step4.rewrite).toEqual({ attempted: 0, passedAfterRewrite: 0, appliedAfterRewrite: 0, stillBlocked: 0, passedNotApplied: 0 })
  })
})

// ── Replay of the two real 2026-W50 proposals ─────────────────────────────────
// Old text and blocked draft are the real ones from the W50 step-4 receipt
// (client seo_config.brand_terms includes "cts"). The model and the judge are
// FAKES: this proves the plumbing (what gets fed back, what gets re-checked,
// what gets applied) — it says nothing about whether the real model will
// write a rewrite the real judge accepts. That is what the ledger card's
// verify step is for.
describe('replay: 2026-W50 blocked proposals (fake model, fake judge, real hard rule)', () => {
  const cfg = { ...CONFIG, brandTerms: ['cts'] }

  it('liziba-station-chongqing-guide: judge blocked "the world\'s most photographed"; the rewrite is told it removed "possibly"', async () => {
    const { runStep4Applied } = await import('../runner')
    const old = {
      title: "Liziba: China's Most Photographed Train Station",
      desc: "Liziba Station is the most photographed railway station in China — and possibly the world. Here's everything you need to know: what it is, how to visit, and how to get the best shot.",
    }
    const w50Draft = {
      title: "Liziba Station Chongqing: China's Most Photographed",
      desc: "Liziba Station in Chongqing is the world's most photographed railway station. Learn what makes it unique, how to visit, and tips for the best photos.",
    }
    const rewrite = {
      title: "Liziba: China's Most Photographed Train Station",
      desc: 'Liziba Station is the most photographed railway station in China — and possibly the world. What it is, how to visit and get the best shot.',
    }
    expect(rewrite.desc.length).toBeLessThanOrEqual(155)
    // Fake judge: objects exactly to the overclaim the real judge scored 0.92 in W50.
    mockJudge.mockImplementation(async (_ot: string, _od: string, _nt: string, newDesc: string) =>
      newDesc.includes("world's most photographed")
        ? { consistent: false, reason: 'contradiction score 0.92 ≥ 0.5 threshold' }
        : { consistent: true, reason: 'no contradiction detected (score 0.12)' })
    const model = scriptedModel(w50Draft, rewrite)
    const c = candidate({ slug: 'liziba-station-chongqing-guide', pageUrl: 'https://example.com/blog/liziba-station-chongqing-guide' })

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(old), cfg, '2026-W50', [{ candidate: c, evidence: { ...EVIDENCE, keyword: 'liziba station chongqing' } }], model.fn, true)

    const p = result.proposals[0]
    expect(p.attempts?.[0]).toMatchObject({ kind: 'first_draft', passed: false, blockedBy: 'ai_fact_judge' })
    expect(model.calls[1].retryFeedback).toContain('possibly')
    expect(p.attempts?.[1]).toMatchObject({ kind: 'rewrite', passed: true })
    expect(p.newDesc).toBe(rewrite.desc)
    expect(p.applied).toBe(false) // dry run: nothing is ever written
    expect(result.rewrite).toEqual({ attempted: 1, passedAfterRewrite: 1, appliedAfterRewrite: 0, stillBlocked: 0, passedNotApplied: 1 })
  })

  it('forbidden-city-travel-guide: the hard rule now catches the dropped "visa-free" and "NZD" itself (in W50 only the AI judge did)', async () => {
    const { runStep4Applied } = await import('../runner')
    const old = {
      title: 'Forbidden City Tour Guide: Beijing Imperial Palace | CTS',
      desc: "Plan your Forbidden City tour: skip the queues with a guided visit, explore 980 buildings across 72 hectares, and learn the stories of 24 emperors. Part of CTS Tours' Beijing itineraries from NZ — visa-free entry, NZD pricing.",
    }
    const w50Draft = {
      title: 'Forbidden City Tour Guide: Beijing Imperial Palace',
      desc: 'Explore the Forbidden City: 980 buildings across 72 hectares, home to 24 emperors. Skip-the-line guided tours from NZ. Plan your Beijing visit today.',
    }
    const rewrite = {
      title: 'Forbidden City Tour Guide: Beijing Imperial Palace',
      desc: 'Forbidden City tour: 980 buildings across 72 hectares, stories of 24 emperors. Beijing itineraries from NZ — visa-free entry, NZD pricing.',
    }
    expect(rewrite.desc.length).toBeLessThanOrEqual(155)
    mockJudge.mockResolvedValue({ consistent: true, reason: 'no contradiction detected (score 0.08)' })
    const model = scriptedModel(w50Draft, w50Draft, rewrite)
    const c = candidate({ slug: 'forbidden-city-travel-guide', pageUrl: 'https://example.com/forbidden-city-travel-guide' })

    const result = await runStep4Applied(fakeSupabase([]), fakeAdapter(old), cfg, '2026-W50', [{ candidate: c, evidence: { ...EVIDENCE, keyword: 'forbidden city' } }], model.fn, true)

    const p = result.proposals[0]
    expect(p.attempts?.[0]).toMatchObject({ kind: 'first_draft', passed: false, blockedBy: 'hard_fact_rule' })
    expect(p.attempts?.[0].droppedFacts).toEqual(expect.arrayContaining(['visa-free', 'NZD']))
    expect(model.calls[2].retryFeedback).toContain('visa-free')
    expect(model.calls[2].retryFeedback).toContain('NZD')
    // The judge only ever saw the rewrite — the hard rule stopped the W50 draft before it.
    expect(mockJudge).toHaveBeenCalledTimes(1)
    expect(p.attempts?.[1]).toMatchObject({ kind: 'rewrite', passed: true })
    expect(p.newDesc).toBe(rewrite.desc)
  })
})

describe('fact-rewrite helpers', () => {
  it('parseMaxFactRewrites: default 1, 0 allowed, capped at 2, junk = default', async () => {
    const { parseMaxFactRewrites } = await import('../fact-rewrite')
    expect(parseMaxFactRewrites(undefined)).toBe(1)
    expect(parseMaxFactRewrites(0)).toBe(0)
    expect(parseMaxFactRewrites(2)).toBe(2)
    expect(parseMaxFactRewrites(30)).toBe(2)
    expect(parseMaxFactRewrites(-1)).toBe(1)
    expect(parseMaxFactRewrites(1.5)).toBe(1)
    expect(parseMaxFactRewrites('3')).toBe(1)
  })

  it('roster reads meta_cycle_max_fact_rewrites from the client config (missing = 1)', async () => {
    const { loadMetaCycleClientConfigForDryRun, toClientConfig } = await import('../roster')
    const fakeClients = (seoConfig: unknown) => {
      const row = { id: 'client-x', domain: 'example.co.nz', semrush_db: 'nz', seo_config: seoConfig }
      const chain = { select: () => chain, eq: () => chain, not: () => chain, maybeSingle: async () => ({ data: row, error: null }) }
      return { from: () => chain } as unknown as import('@supabase/supabase-js').SupabaseClient
    }
    const dflt = await loadMetaCycleClientConfigForDryRun(fakeClients({}), 'client-x')
    expect(dflt && toClientConfig(dflt).maxFactRewrites).toBe(1)
    const off = await loadMetaCycleClientConfigForDryRun(fakeClients({ meta_cycle_max_fact_rewrites: 0 }), 'client-x')
    expect(off && toClientConfig(off).maxFactRewrites).toBe(0)
  })

  it('the generation prompt shows the blocked draft next to the reason', async () => {
    const { buildPrompt } = await import('../ai-meta')
    const p = buildPrompt({
      keyword: 'k', pageUrl: 'https://example.co.nz/p', searchVolume: null, keywordDifficulty: null, position: null, ctr: null,
      brandVoice: 'v', competitorTitles: [], currentTitle: 'OLD-T', currentDesc: 'OLD-D',
      retryFeedback: 'REASON-Z', rejectedTitle: 'REJECTED-T', rejectedDesc: 'REJECTED-D',
    })
    for (const s of ['OLD-T', 'OLD-D', 'REASON-Z', 'REJECTED-T', 'REJECTED-D']) expect(p).toContain(s)
  })
})
