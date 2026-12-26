import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Records every chained filter so we can assert the conditional-update guards are present. */
const calls = vi.hoisted(() => ({ log: [] as Array<[string, unknown[]]>, rows: [{ id: 'd1' }] as unknown[] }))
vi.mock('@/lib/supabase', () => {
  const chain: Record<string, unknown> = {}
  for (const m of ['update', 'upsert', 'select', 'eq', 'in', 'order', 'limit']) {
    chain[m] = (...args: unknown[]) => {
      calls.log.push([m, args])
      return chain
    }
  }
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: calls.rows, error: null })
  return { supabaseAdmin: { from: () => chain } }
})

import { publishDraft, revokeDraft, saveOverrides, insertDraftIfMissing } from '../monthly-deck-store'
import { makeReport } from './deck-fixture'

const has = (m: string, ...args: unknown[]) =>
  calls.log.some(([name, a]) => name === m && JSON.stringify(a) === JSON.stringify(args))

beforeEach(() => {
  calls.log.length = 0
  calls.rows = [{ id: 'd1' }]
})

describe('monthly deck store guards', () => {
  it('publish is scoped by client and only from draft/revoked', async () => {
    expect(await publishDraft({ clientId: 'c1', draftId: 'd1', tokenHash: 'h', expiresAt: new Date(), email: null })).toBe(true)
    expect(has('eq', 'client_id', 'c1')).toBe(true)
    expect(has('in', 'status', ['draft', 'revoked'])).toBe(true)
  })
  it('revoke only touches a published row of that client', async () => {
    await revokeDraft({ clientId: 'c1', draftId: 'd1', email: null })
    expect(has('eq', 'client_id', 'c1')).toBe(true)
    expect(has('eq', 'status', 'published')).toBe(true)
  })
  it('save never edits a published (frozen) row', async () => {
    await saveOverrides({ clientId: 'c1', draftId: 'd1', overrides: {}, email: null })
    expect(has('in', 'status', ['draft', 'revoked'])).toBe(true)
    expect(has('eq', 'client_id', 'c1')).toBe(true)
  })
  it('reports no-match as false', async () => {
    calls.rows = []
    expect(await publishDraft({ clientId: 'c1', draftId: 'x', tokenHash: 'h', expiresAt: new Date(), email: null })).toBe(false)
    expect(await revokeDraft({ clientId: 'c1', draftId: 'x', email: null })).toBe(false)
  })
  it('insert ignores duplicates so a retry never overwrites a reviewed draft', async () => {
    await insertDraftIfMissing({ clientId: 'c1', periodKey: '2026-11', snapshot: makeReport() })
    expect(calls.log.some(([m, a]) => m === 'upsert' && (a[1] as { ignoreDuplicates?: boolean }).ignoreDuplicates === true)).toBe(true)
  })
})
