import { describe, expect, it, vi } from 'vitest'
import { isDraftGenerationEnabled, runMonthlyDeckDrafts, type DeckCronDeps } from '../monthly-deck-cron'
import { makeReport } from './deck-fixture'

function deps(over: Partial<DeckCronDeps> = {}): DeckCronDeps {
  return {
    now: new Date('2026-12-01T18:00:00Z'), // 2026-12-02 07:00 NZDT
    dryRun: false,
    listActiveClientIds: async () => ['c1', 'c2'],
    hasDraft: vi.fn(async () => false),
    buildReport: vi.fn(async (id: string) => makeReport({ client_id: id })),
    insertDraft: vi.fn(async () => true),
    ...over,
  }
}

describe('isDraftGenerationEnabled', () => {
  it('is off unless explicitly on', () => {
    expect(isDraftGenerationEnabled(undefined)).toBe(false)
    expect(isDraftGenerationEnabled('')).toBe(false)
    expect(isDraftGenerationEnabled('true')).toBe(false)
    expect(isDraftGenerationEnabled(' ON ')).toBe(true)
  })
})

describe('runMonthlyDeckDrafts', () => {
  it('creates last month drafts with a sanitised snapshot, for the previous month', async () => {
    const d = deps()
    const r = await runMonthlyDeckDrafts(d)
    expect(r).toMatchObject({ status: 'ran', periodKey: '2026-11', created: 2, failed: 0 })
    const call = (d.buildReport as ReturnType<typeof vi.fn>).mock.calls[0]
    expect((call[1] as Date).toISOString()).toBe('2026-11-30T06:00:00.000Z')
    const insert = (d.insertDraft as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(insert.snapshot.usage).toBeNull()
    expect(insert.snapshot.geo.directive_id).toBeNull()
    expect(insert.periodKey).toBe('2026-11')
  })
  it('does nothing outside NZ day 1-5', async () => {
    const d = deps({ now: new Date('2026-12-09T18:00:00Z') })
    const r = await runMonthlyDeckDrafts(d)
    expect(r.status).toBe('skipped_outside_window')
    expect(d.insertDraft).not.toHaveBeenCalled()
    expect(d.buildReport).not.toHaveBeenCalled()
  })
  it('is idempotent: existing drafts are left alone', async () => {
    const d = deps({ hasDraft: vi.fn(async (id: string) => id === 'c1') })
    const r = await runMonthlyDeckDrafts(d)
    expect(r).toMatchObject({ created: 1, existing: 1 })
    expect(d.buildReport).toHaveBeenCalledTimes(1)
  })
  it('counts a race lost on insert as existing, not created', async () => {
    const d = deps({ insertDraft: vi.fn(async () => false) })
    const r = await runMonthlyDeckDrafts(d)
    expect(r).toMatchObject({ created: 0, existing: 2 })
  })
  it('dry run writes and builds nothing', async () => {
    const d = deps({ dryRun: true })
    const r = await runMonthlyDeckDrafts(d)
    expect(r).toMatchObject({ created: 0, wouldCreate: 2 })
    expect(d.buildReport).not.toHaveBeenCalled()
    expect(d.insertDraft).not.toHaveBeenCalled()
  })
  it('one failing client does not stop the rest', async () => {
    const d = deps({
      buildReport: vi.fn(async (id: string) => {
        if (id === 'c1') throw new Error('boom')
        return makeReport({ client_id: id })
      }),
    })
    const r = await runMonthlyDeckDrafts(d)
    expect(r).toMatchObject({ created: 1, failed: 1 })
    expect(r.errors[0]).toContain('c1: boom')
  })
  it('caps clients per run', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `c${i}`)
    const d = deps({ listActiveClientIds: async () => ids })
    const r = await runMonthlyDeckDrafts(d)
    expect(r.created).toBe(40)
  })
})
