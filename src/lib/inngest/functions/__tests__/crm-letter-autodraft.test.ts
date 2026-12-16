// @vitest-environment node
/** The daily countdown-letter auto-draft job: one step per letter, the run receipt, and the on-demand narrowing. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../client', () => ({ inngest: { createFunction: () => ({}) }, CLOUD_FN_PREFIX: 'cloud-' }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import { CRON_REGISTRY } from '@/lib/cron/registry'
import { autodraftConfig, type AutodraftDeps, type LetterReceipt } from '@/lib/messaging/letters/draft/run'
import { REFERENCE_BODY, TOUR_A, TOUR_B, planned, registered } from '@/lib/messaging/letters/draft/__tests__/fixtures'
import { LETTER_AUTODRAFT_JOB } from '@/lib/messaging/letters/draft/prod'
import { CRM_LETTER_AUTODRAFT_CRON, CRM_LETTER_AUTODRAFT_EVENT, CRM_LETTER_AUTODRAFT_JOB, finishOpts, handleLetterAutodraftFailure, onlyClientOf, runLetterAutodraft, type LetterAutodraftRunDeps } from '../crm-letter-autodraft'

const A = 'c0000000-0000-4000-8000-000000000001'
const B = 'c0000000-0000-4000-8000-000000000002'
const step = { run: <T>(_id: string, fn: () => Promise<T>) => fn() }

function clientDeps(saved: string[], mode: 'live' | 'dry_run' = 'live'): AutodraftDeps {
  return {
    loadConfig: async () => autodraftConfig({ letter_autodraft: { mode } }),
    loadPlanned: async () => [planned(TOUR_B, 'Line — River Towns', '2027-01-06', '2027-03-25', 2), planned(TOUR_B, 'Line — River Towns', '2027-01-13', '2027-03-25', 2)],
    loadRegistered: async () => [registered(TOUR_A, '2027-01-06', '2027-03-11', 2)],
    loadRecentlyTried: async () => new Set<string>(),
    write: async () => ({ draft: { subject: 'Your tour', body: REFERENCE_BODY.replace('Harbour Lights', 'River Towns') }, model: 'fake:model' }),
    save: async (input) => { saved.push(`${input.clientId}:${input.templateKey}`); return { ok: true } },
    today: () => '2026-12-15',
  }
}

function runDeps(saved: string[], finished: unknown[], mode: 'live' | 'dry_run' = 'live'): LetterAutodraftRunDeps {
  return {
    startRun: async () => undefined,
    finishRun: async (_id, _ms, opts) => { finished.push(opts) },
    listClients: async () => [A, B],
    client: clientDeps(saved, mode),
    now: () => new Date('2026-12-14T17:40:00.000Z'),
  }
}

describe('runLetterAutodraft', () => {
  it('drafts what has a reference, reports what a person must write, and logs one receipt', async () => {
    const saved: string[] = []
    const finished: Array<{ processed?: number; completed?: number; failed?: number; summary?: Record<string, unknown> }> = []
    const out = await runLetterAutodraft(step, runDeps(saved, finished), 'run-1', null)
    expect(out).toEqual({ clients: 2, drafted: 2 })
    expect(saved).toHaveLength(2)
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({ processed: 4, completed: 2, failed: 0 })
    expect(finished[0].summary).toMatchObject({ no_publish: true, drafted: 2, no_reference: 2, needs_person: 2 })
  })

  it('an on-demand run for one client touches only that client, and never one that is not switched on', async () => {
    const saved: string[] = []
    expect(await runLetterAutodraft(step, runDeps(saved, []), 'run-2', B)).toEqual({ clients: 1, drafted: 1 })
    expect(saved.every((s) => s.startsWith(B))).toBe(true)
    expect(await runLetterAutodraft(step, runDeps(saved, []), 'run-3', 'c0000000-0000-4000-8000-00000000dead')).toEqual({ clients: 0, drafted: 0 })
  })

  it('a dry run stores nothing', async () => {
    const saved: string[] = []
    const finished: Array<{ summary?: Record<string, unknown> }> = []
    await runLetterAutodraft(step, runDeps(saved, finished, 'dry_run'), 'run-4', null)
    expect(saved).toEqual([])
    expect(finished[0].summary).toMatchObject({ drafted: 0, would_draft: 2 })
  })
})

describe('receipt and wiring', () => {
  it('counts refused drafts and client errors as failed', () => {
    const letter: Omit<LetterReceipt, 'outcome'> = { templateKey: 'k', sendDate: '2027-01-06', departOn: '2027-03-25', monthsLeft: 2, references: [], detail: null, bodyLength: null, model: null }
    const opts = finishOpts([
      { clientId: A, mode: 'live', today: '2026-12-15', needing: 2, letters: [{ ...letter, outcome: 'check_failed' }, { ...letter, outcome: 'model_failed' }], error: null },
      { clientId: B, mode: 'live', today: '2026-12-15', needing: 0, letters: [], error: 'clients: timeout' },
    ])
    expect(opts).toMatchObject({ processed: 2, completed: 0, failed: 3, error: `${B}: clients: timeout` })
  })

  it('reads client_id only from the on-demand event', () => {
    expect(onlyClientOf({ name: CRM_LETTER_AUTODRAFT_EVENT, data: { client_id: ` ${A} ` } })).toBe(A)
    expect(onlyClientOf({ name: CRM_LETTER_AUTODRAFT_EVENT, data: {} })).toBeNull()
    expect(onlyClientOf({ name: 'inngest/scheduled.timer', data: { client_id: A } })).toBeNull()
  })

  it('the registry schedule is the function\'s cron without the time-zone prefix', () => {
    const entry = CRON_REGISTRY.find((e) => e.jobName === 'crm-letter-autodraft')
    expect(entry?.schedule).toBe(CRM_LETTER_AUTODRAFT_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(LETTER_AUTODRAFT_JOB).toBe(CRM_LETTER_AUTODRAFT_JOB)
  })

  it('a failed run closes its open log row; without a run id there is nothing to close', async () => {
    const closeRun = vi.fn(async () => 'closed' as const)
    expect(await handleLetterAutodraftFailure({ runId: 'run-9', message: 'boom', failedAt: new Date() }, closeRun)).toBe('closed')
    expect(await handleLetterAutodraftFailure({ runId: null, message: 'boom', failedAt: new Date() }, closeRun)).toBe('no_run_id')
    expect(closeRun).toHaveBeenCalledTimes(1)
  })
})
