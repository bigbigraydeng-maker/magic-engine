/**
 * PM 2026-12-10: "今后把需要我点的这个环节删除掉". Building a PAUSED draft no longer waits
 * for a click when the client's frame lets AI act inside it. Going live, budget and every
 * other card still need a person.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createCapabilities } from '@/lib/capabilities'
import { ACTION_REGISTRY } from '@/lib/kernel/registry'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import { CLIENT_A, makeFixture } from '@/lib/kernel/__tests__/fixtures'
import { issueConfirmationCard, type CardClicker } from '@/lib/confirmation-card'
import { ConfirmationCardError } from '@/lib/confirmation-card/errors'
import {
  confirmByStandingRule,
  STANDING_CONFIRMER,
  standingConfirmAllowed,
} from '@/lib/confirmation-card/standing-confirm'
import { CLIENT_FRAME_ACTION_KEY } from '../frame/client-frame'
import type { AdDraft } from '../ad-draft'
import type { CreateDraftDeps, CreateDraftOutcome } from '../draft-and-gate'
import { draftIsNewPausedCampaign } from '../paused-draft-standing'
import { issuePausedDraftCardOrBuild } from '../paused-draft-submit'

const AGENT: CardClicker = { kind: 'agent', email: 'agent@example.com' }

const REVIEW = {
  adAccountId: 'act_test',
  accounts: [{ ad_account_id: 'act_test', currency: 'NZD', daily_cap_cents: 10000, owned_by_client: true }],
  clientCapCents: 20000,
  liveDeliveringCents: 0,
  campaignShapes: null,
}

function draft(over: Partial<AdDraft> = {}): AdDraft {
  return {
    kind: 'lead_form',
    clientId: CLIENT_A,
    campaignName: 'warm audience',
    adSetName: 'warm group',
    dailyBudget: 20,
    durationDays: 7,
    geoCountries: ['NZ'],
    pageId: 'page-1',
    leadFormId: 'form-1',
    creatives: [{ name: 'A', primaryText: 'Thanks for watching', headline: 'Still thinking?', imageHash: 'hash-1' }],
    ...over,
  }
}

function fixture(frameMode: 'auto_approve' | 'require_approval' | 'deny' | null) {
  const f = makeFixture({
    registry: ACTION_REGISTRY,
    startAt: '2026-12-10T09:00:00.000Z',
    capabilities: (sb) => ({ [CONFIRMATION_ACTION_KEY]: createCapabilities(sb)[CONFIRMATION_ACTION_KEY] }),
  })
  if (frameMode) {
    f.tables.client_automation_policies.push({
      id: 'frame-1',
      client_id: CLIENT_A,
      action_key: CLIENT_FRAME_ACTION_KEY,
      mode: frameMode,
      policy_version: 1,
      spend_cap_per_run_usd: 0,
      decision_ttl_seconds: 900,
      effective_from: '2026-12-01T00:00:00.000Z',
      effective_to: null,
      updated_by: 'pm',
      metadata: { currency: 'NZD', monthly_cap: { amount: 5000, channels: ['meta'] }, no_touch: [], trial_budget: 0 },
    })
  }
  return f
}

function outcome(status: CreateDraftOutcome['status']): CreateDraftOutcome {
  return { actionId: 'action-1', status, summary: 'summary', findings: [], readback: '回读记下了' }
}

function ask(f: ReturnType<typeof fixture>, item = draft(), review = REVIEW, askerIsOperator = true) {
  const createPaused = vi.fn(async (_d: AdDraft, _deps: CreateDraftDeps) => outcome('awaiting_approval'))
  const resolveDeps = vi.fn(async (): Promise<CreateDraftDeps | null> => ({
    supabase: f.supabase,
    adAccountId: 'act_test',
    accessToken: 'tok',
  }))
  const run = () => issuePausedDraftCardOrBuild({
    kernel: f.kernel,
    clientId: CLIENT_A,
    clicker: AGENT,
    draft: item,
    accountLabel: '这位客户的广告账户',
    review,
    resolveDeps,
    createPaused,
    askerIsOperator,
  })
  return { run, createPaused, resolveDeps }
}

describe('paused draft builds under the client frame, no click', () => {
  it('① builds the paused draft at once when the frame lets AI act, and credits no person', async () => {
    const f = fixture('auto_approve')
    const { run, createPaused } = ask(f)
    const result = await run()
    expect(createPaused).toHaveBeenCalledTimes(1)
    expect(result.built?.queued).toBe(true)
    expect(result.built?.wroteMeta).toBe(true)
    expect(result.built?.resultLine).toContain('没等人点')
    expect(result.built?.resultLine).toContain('开投仍要本人点')
    expect(result.card.status).toBe('confirmed')
    const approvals = f.tables.authorization_decisions.filter((row) => row.verdict === 'allow')
    expect(approvals).toHaveLength(1)
    expect(approvals[0]?.decided_by_user).toBe(STANDING_CONFIRMER)
    const hold = f.tables.flywheel_actions.find((row) => row.action_type === 'ads.paused_draft_hold')
    expect((hold?.payload as { status?: string }).status).toBe('built')
  })

  it('does not build twice when the same draft is asked again', async () => {
    const f = fixture('auto_approve')
    const { run, createPaused } = ask(f)
    await run()
    await expect(run()).rejects.toThrow(/已经在建或已经送审/)
    expect(createPaused).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['no frame', null],
    ['frame still needs a person', 'require_approval'],
    ['frame withdrawn', 'deny'],
  ] as const)('keeps waiting for a person when %s', async (_name, mode) => {
    const f = fixture(mode)
    const { run, createPaused } = ask(f)
    const result = await run()
    expect(createPaused).not.toHaveBeenCalled()
    expect(result.built).toBeNull()
    expect(result.card.status).toBe('waiting')
    expect(result.waitingReason).toBeTruthy()
  })

  it('keeps waiting when a hard check is red (over the daily cap), and builds nothing', async () => {
    const f = fixture('auto_approve')
    const tight = { ...REVIEW, accounts: [{ ...REVIEW.accounts[0], daily_cap_cents: 1000 }] }
    const { run, createPaused } = ask(f, draft(), tight)
    const result = await run()
    expect(createPaused).not.toHaveBeenCalled()
    expect(result.built).toBeNull()
    expect(result.card.status).toBe('waiting')
  })

  it("keeps waiting when the client's own staff asked, even with the frame on", async () => {
    const f = fixture('auto_approve')
    const { run, createPaused } = ask(f, draft(), REVIEW, false)
    const result = await run()
    expect(createPaused).not.toHaveBeenCalled()
    expect(result.built).toBeNull()
    expect(result.card.status).toBe('waiting')
  })

  it('does not report "nothing built" when recording fails after Meta was written', async () => {
    const f = fixture('auto_approve')
    let failWrites = false
    const realFrom = f.supabase.from.bind(f.supabase)
    vi.spyOn(f.supabase, 'from').mockImplementation(((table: string) => {
      if (!failWrites || table !== 'flywheel_actions') return realFrom(table)
      const chain: Record<string, unknown> = {}
      chain.eq = () => chain
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: { message: 'db down' } })
      return { update: () => chain }
    }) as typeof f.supabase.from)
    const { run, createPaused } = ask(f)
    createPaused.mockImplementationOnce(async () => {
      failWrites = true
      return outcome('awaiting_approval')
    })
    await expect(run()).rejects.toBeInstanceOf(ConfirmationCardError)
    expect(createPaused).toHaveBeenCalledTimes(1)
  })

  it('only a brand-new paused campaign qualifies; adding into live ones still needs a person', () => {
    expect(draftIsNewPausedCampaign(draft())).toBe(true)
    expect(draftIsNewPausedCampaign(draft({ existingCampaignId: 'c1' }))).toBe(false)
    expect(draftIsNewPausedCampaign(draft({ existingAdSetId: 'as1' }))).toBe(false)
  })
})

describe('② going live, budget and other cards still need a person', () => {
  it('standing confirm is allowed for paused-draft cards only', () => {
    expect(standingConfirmAllowed('meta-paused-draft:abc')).toBe(true)
    for (const subject of ['go-live:abc', 'budget-set:abc', 'tuesday-budget:abc', 'meta-listing-draft:abc', 'pause:abc']) {
      expect(standingConfirmAllowed(subject)).toBe(false)
    }
  })

  it.each(['go-live:0123456789ab', 'budget-set:0123456789ab'])(
    'refuses to confirm a %s card even with the frame on, and the card stays waiting',
    async (subjectKey) => {
      const f = fixture('auto_approve')
      const card = await issueConfirmationCard(f.kernel, {
        clientId: CLIENT_A,
        clicker: AGENT,
        facts: {
          subjectKey,
          what: '开投这个广告',
          account: '这位客户的广告账户',
          amount: '每天 20 NZD',
          date: '今天',
          scope: '1 个系列',
          hardChecks: [{ label: '预算', state: 'green', reason: '' }],
        },
      })
      const attempt = confirmByStandingRule(f.kernel, {
        clientId: CLIENT_A,
        runId: card.runId,
        expectedDecisionId: card.expectedDecisionId,
        fingerprint: card.fingerprint,
        ruleNote: 'test',
      })
      await expect(attempt).rejects.toBeInstanceOf(ConfirmationCardError)
      await expect(attempt).rejects.toThrow(/要人点/)
      const run = f.tables.action_runs.find((row) => row.id === card.runId)
      expect(run?.status).toBe('pending_approval')
    },
  )

  it('refuses any run that is not a confirmation card, such as a budget raise', async () => {
    const f = fixture('auto_approve')
    const deps = {
      ...f.kernel,
      requireRun: async () => ({
        id: 'run-x',
        client_id: CLIENT_A,
        action_key: 'ads.adset_budget_increase',
        status: 'pending_approval',
        input: { subject_key: 'meta-paused-draft:abc' },
        authorization_decision_id: 'd-1',
      }),
    } as unknown as typeof f.kernel
    await expect(confirmByStandingRule(deps, {
      clientId: CLIENT_A,
      runId: 'run-x',
      expectedDecisionId: 'd-1',
      fingerprint: 'x',
      ruleNote: 'test',
    })).rejects.toThrow(/找不到这张确认卡/)
    expect(f.tables.authorization_decisions).toHaveLength(0)
  })

  it('the standing confirm is wired only into the paused-draft build, nowhere near go-live or budget', () => {
    const goLive = ['src/lib/ads-go-live/decide.ts', 'src/lib/ads-budget-card/flow.ts', 'src/lib/confirmation-card/decide.ts']
    for (const file of goLive) expect(readFileSync(file, 'utf8')).not.toContain('confirmByStandingRule')
    expect(readFileSync('src/lib/ads-strategy/paused-draft-submit.ts', 'utf8')).toContain('confirmByStandingRule')
  })
})

describe('③ what the standing rule builds is always paused', () => {
  it('the auto path never turns anything on', () => {
    for (const file of [
      'src/lib/ads-strategy/paused-draft-submit.ts',
      'src/lib/ads-strategy/paused-draft-standing.ts',
      'src/lib/confirmation-card/standing-confirm.ts',
    ]) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).not.toContain('activatePublished')
      expect(source, file).not.toMatch(/status:\s*'ACTIVE'/)
    }
  })

  it('the default build is the paused publisher, which writes every layer as PAUSED', () => {
    expect(readFileSync('src/lib/ads-strategy/paused-draft-submit.ts', 'utf8'))
      .toContain('args.createPaused ?? createDraftForApproval')
    expect(readFileSync('src/lib/ads-strategy/draft-and-gate.ts', 'utf8')).toContain('publishDraftPaused(')
    const publisher = readFileSync('src/lib/meta/ad-publisher.ts', 'utf8')
    const campaign = publisher.slice(publisher.indexOf('function campaignBody'), publisher.indexOf('function adSetBodyFor'))
    expect(campaign).toContain("status: 'PAUSED'")
  })
})
