// @vitest-environment node
/** The production wiring: what is read as "registered", and the only write (a switched-off version 1). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const settingsMock = vi.hoisted(() => ({ load: vi.fn(), check: vi.fn(), append: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/crm/email-templates/settings-store', () => ({ loadEmailSettings: settingsMock.load }))
vi.mock('@/lib/crm/email-templates/template-input', () => ({ checkTemplateForSave: settingsMock.check }))
vi.mock('@/lib/crm/email-templates/template-store', () => ({ appendTemplateVersion: settingsMock.append }))

import type { FailoverProvider } from '@/lib/ai/failover-core'
import { createAutodraftDeps, loadRecentlyTried, loadRegisteredLetters, saveDraft } from '../prod'
import { AUTODRAFT_ACTOR } from '../run'
import { TOUR_A, keyOf } from './fixtures'

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const KEY = keyOf(TOUR_A, '2027-01-06', '2027-03-11', 2)
const INPUT = { clientId: CLIENT, templateKey: KEY, name: 'n', subject: 's', body: 'b', changeNote: 'c' }

type Row = Record<string, unknown>
interface Call { table: string; filters: Record<string, unknown>; range: [number, number] | null }

/** A query stub: every builder call returns itself; awaiting it yields what `answer` says for that call. */
function fakeDb(answer: (call: Call) => { data: Row[] | null; error: { message: string } | null }, calls: Call[] = []): SupabaseClient {
  const from = (table: string) => {
    const call: Call = { table, filters: {}, range: null }
    const builder: Record<string, unknown> = {}
    for (const method of ['select', 'order', 'limit']) builder[method] = () => builder
    for (const method of ['eq', 'like', 'gte']) builder[method] = (column: string, value: unknown) => { call.filters[`${method}:${column}`] = value; return builder }
    builder.range = (a: number, b: number) => { call.range = [a, b]; return builder }
    builder.then = (resolve: (v: unknown) => unknown) => { calls.push(call); return Promise.resolve(answer(call)).then(resolve) }
    return builder
  }
  const db: unknown = { from }
  return db as SupabaseClient
}

function row(key: string, version: number, createdBy: string): Row {
  return { template_key: key, version, subject: 's', body: 'b', created_by: createdBy }
}

beforeEach(() => {
  settingsMock.load.mockReset().mockResolvedValue({ kind: 'ok', settings: { guardrails: {} } })
  settingsMock.check.mockReset().mockReturnValue({ errors: [], notices: [] })
  settingsMock.append.mockReset().mockResolvedValue({ ok: true, value: {} })
})

describe('saveDraft', () => {
  it('stores a brand-new key only, switched off, signed as the machine', async () => {
    expect(await saveDraft(fakeDb(() => ({ data: [], error: null })), INPUT)).toEqual({ ok: true })
    expect(settingsMock.append).toHaveBeenCalledTimes(1)
    expect(settingsMock.append.mock.calls[0][1]).toMatchObject({ clientId: CLIENT, templateKey: KEY, baseVersion: null, status: 'disabled', createdBy: AUTODRAFT_ACTOR, factSource: 'none', pickMode: 'none' })
  })
  it('a key that already has a version is reported as existing, not overwritten', async () => {
    settingsMock.append.mockResolvedValue({ ok: false, reason: 'conflict', message: 'exists' })
    expect(await saveDraft(fakeDb(() => ({ data: [], error: null })), INPUT)).toEqual({ ok: false, reason: 'exists', detail: 'store: conflict' })
  })
  it('send settings missing or unreadable: nothing is stored', async () => {
    for (const settings of [{ kind: 'none' }, { kind: 'invalid' }]) {
      settingsMock.load.mockResolvedValue(settings)
      expect((await saveDraft(fakeDb(() => ({ data: [], error: null })), INPUT)).ok).toBe(false)
    }
    expect(settingsMock.append).not.toHaveBeenCalled()
  })
  it('a wording rule refuses it: nothing is stored, and the receipt names the rule without the matched words', async () => {
    settingsMock.check.mockReturnValue({ errors: ['文字红线：banned-phrase（SECRET WORDS）'], notices: [] })
    const out = await saveDraft(fakeDb(() => ({ data: [], error: null })), INPUT)
    expect(out).toEqual({ ok: false, reason: 'refused', detail: 'template rule: 文字红线：banned-phrase' })
    expect(settingsMock.append).not.toHaveBeenCalled()
  })
})

describe('loadRegisteredLetters', () => {
  it('keeps the latest version of each countdown key and marks machine drafts by the latest author', async () => {
    const other = keyOf(TOUR_A, '2027-01-06', '2027-05-13', 4)
    const rows = [row(KEY, 1, AUTODRAFT_ACTOR), row(KEY, 2, 'person@example.com'), row(other, 1, AUTODRAFT_ACTOR), row('auto-welcome', 3, 'person@example.com')]
    const calls: Call[] = []
    const out = await loadRegisteredLetters(fakeDb((c) => ({ data: (c.range?.[0] ?? 0) === 0 ? rows : [], error: null }), calls), CLIENT)
    expect(out.map((l) => [l.templateKey, l.version, l.machineDraft])).toEqual([[KEY, 2, false], [other, 1, true]])
    expect(calls[0].filters).toEqual({ 'eq:client_id': CLIENT, 'like:template_key': 'auto-countdown-%' })
  })
  it('reads on until an empty page, even when the server returns short pages', async () => {
    const keys = ['2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15'].map((d) => keyOf(TOUR_A, '2027-01-06', d, 2))
    const calls: Call[] = []
    const db = fakeDb((c) => ({ data: keys.slice(c.range?.[0] ?? 0, (c.range?.[0] ?? 0) + 2).map((k) => row(k, 1, 'person@example.com')), error: null }), calls)
    expect((await loadRegisteredLetters(db, CLIENT)).map((l) => l.templateKey)).toEqual(keys)
    expect(calls.map((c) => c.range?.[0])).toEqual([0, 2, 4, 5])
  })
  it('a read error throws: an unreadable registry is never "nothing registered"', async () => {
    const db = fakeDb((c) => ((c.range?.[0] ?? 0) === 0 ? { data: [row(KEY, 1, 'person@example.com')], error: null } : { data: null, error: { message: 'timeout' } }))
    await expect(loadRegisteredLetters(db, CLIENT)).rejects.toThrow('crm_email_templates: timeout')
  })
})

describe('loadRecentlyTried', () => {
  const run = (clientId: string, letters: Row[]) => ({ summary: { per_client: [{ clientId, letters }] } })
  it('collects this client\'s keys that were written but not stored, from the job\'s own receipts', async () => {
    const calls: Call[] = []
    const data = [
      run(CLIENT, [{ templateKey: 'k-failed', outcome: 'check_failed' }, { templateKey: 'k-dry', outcome: 'would_draft' }, { templateKey: 'k-done', outcome: 'drafted' }, { templateKey: 'k-none', outcome: 'no_reference' }]),
      run('another-client', [{ templateKey: 'k-other', outcome: 'model_failed' }]),
      { summary: null },
    ]
    const now = new Date('2026-12-15T00:00:00.000Z')
    const out = await loadRecentlyTried(fakeDb(() => ({ data, error: null }), calls), CLIENT, 'dry_run', now)
    expect(Array.from(out).sort()).toEqual(['k-dry', 'k-failed'])
    // Live: a letter that was only rehearsed is not held back.
    expect(Array.from(await loadRecentlyTried(fakeDb(() => ({ data, error: null })), CLIENT, 'live', now))).toEqual(['k-failed'])
    expect(calls[0].filters).toEqual({ 'eq:job_name': 'crm-letter-autodraft', 'gte:started_at': '2026-12-08T00:00:00.000Z' })
  })
  it('a read error throws', async () => {
    await expect(loadRecentlyTried(fakeDb(() => ({ data: null, error: { message: 'down' } })), CLIENT, 'live')).rejects.toThrow('cron_run_logs: down')
  })
})

describe('write', () => {
  it('asks the first configured provider only: no second provider is ever billed', async () => {
    const called: string[] = []
    const provider = (name: 'openai' | 'anthropic', fail: boolean): FailoverProvider => ({
      provider: name,
      model: `${name}-model`,
      call: async () => {
        called.push(name)
        if (fail) throw new Error('provider down')
        return { subject: 's', body: 'b' }
      },
    })
    const target = { tourName: 'River Towns', departLabel: '25 March 2027', sendLabel: '6 January 2027', monthsLeft: 2 as const }
    const failing = createAutodraftDeps(fakeDb(() => ({ data: [], error: null })), {}, () => [provider('openai', true), provider('anthropic', false)])
    await expect(failing.write(target, [])).rejects.toThrow()
    expect(called).toEqual(['openai'])
    const working = createAutodraftDeps(fakeDb(() => ({ data: [], error: null })), {}, () => [provider('openai', false), provider('anthropic', false)])
    expect(await working.write(target, [])).toEqual({ draft: { subject: 's', body: 'b' }, model: 'openai:openai-model' })
  })
})
