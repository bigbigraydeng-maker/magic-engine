import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { applyUndoHold, ensureUndoPolicy, listUndoHolds, releaseHoldOfFailedUndo, releaseUndoHold, undoHoldOf } from '../undo-hold'

interface Result { data: unknown; error: { message: string } | null }
interface Op { table: string; method: string; args: unknown[] }

/** Minimal chainable query builder: every call is recorded, results are served from queues. */
function fakeDb(opts: { single?: Result[]; list?: Result[]; insert?: Result[] } = {}) {
  const ops: Op[] = []
  const single = [...(opts.single ?? [])]
  const list = [...(opts.list ?? [])]
  const insert = [...(opts.insert ?? [])]
  const from = (table: string) => {
    let kind: 'select' | 'update' | 'insert' = 'select'
    const record = (method: string, args: unknown[]) => { ops.push({ table, method, args }) }
    const builder: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'in', 'order', 'limit']) {
      builder[m] = (...args: unknown[]) => { record(m, args); return builder }
    }
    builder.update = (...args: unknown[]) => { kind = 'update'; record('update', args); return builder }
    builder.insert = (...args: unknown[]) => { kind = 'insert'; record('insert', args); return builder }
    builder.maybeSingle = () => {
      record('maybeSingle', [])
      return Promise.resolve(single.shift() ?? { data: null, error: null })
    }
    builder.then = (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) => {
      const r = kind === 'insert' ? insert.shift() ?? { data: null, error: null } : list.shift() ?? { data: [], error: null }
      return Promise.resolve(r).then(resolve, reject)
    }
    return builder
  }
  return { sb: { from } as unknown as SupabaseClient, ops }
}

const ok = (data: unknown): Result => ({ data, error: null })
const now = new Date('2026-12-06T01:00:00Z')
const args = { clientId: 'c1', actionKey: 'ads.cut_unit_budget', sourceRunId: 'src-1', undoRunId: 'undo-1', by: 'kernel:x', now }
const mark = { prior_mode: 'auto_approve', source_run_id: 'src-1', undo_run_id: 'undo-1', held_at: '2026-12-06T01:00:00.000Z', held_by: 'kernel:x' }

const opsOf = (ops: Op[], method: string) => ops.filter(o => o.method === method)
const eqPairs = (ops: Op[]) => opsOf(ops, 'eq').map(o => o.args as [string, unknown])

describe('undoHoldOf', () => {
  it('reads a well-formed mark', () => {
    expect(undoHoldOf({ keep: 1, undo_hold: mark })).toEqual(mark)
  })
  it.each([
    null, undefined, 'x', [], {}, { undo_hold: null },
    { undo_hold: { ...mark, prior_mode: 'require_approval' } },
    { undo_hold: { ...mark, source_run_id: 1 } },
    { undo_hold: { ...mark, undo_run_id: undefined } },
    { undo_hold: { ...mark, held_at: 5 } },
    { undo_hold: { ...mark, held_by: null } },
  ])('rejects malformed metadata %#', metadata => {
    expect(undoHoldOf(metadata)).toBeNull()
  })
})

describe('applyUndoHold', () => {
  it('no active rule → no_rule and no write', async () => {
    const { sb, ops } = fakeDb({ single: [ok(null)] })
    expect(await applyUndoHold(sb, args)).toBe('no_rule')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it.each(['require_approval', 'disabled', 'notify_only'])('rule already in mode %s → already_manual, no write', async mode => {
    const { sb, ops } = fakeDb({ single: [ok({ id: 'p1', mode, metadata: {} })] })
    expect(await applyUndoHold(sb, args)).toBe('already_manual')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('auto_approve → held: update is conditioned on id AND mode=auto_approve, keeps other metadata, adds the mark', async () => {
    const { sb, ops } = fakeDb({ single: [ok({ id: 'p1', mode: 'auto_approve', metadata: { keep: 'me' } }), ok({ id: 'p1' })] })
    expect(await applyUndoHold(sb, args)).toBe('held')
    const update = opsOf(ops, 'update')[0].args[0] as Record<string, unknown>
    expect(update).toEqual({
      mode: 'require_approval',
      metadata: { keep: 'me', undo_hold: mark },
      updated_by: 'undo-hold:kernel:x',
    })
    // only mode and metadata are touched (no spend cap / validity fields)
    expect(Object.keys(update).sort()).toEqual(['metadata', 'mode', 'updated_by'])
    const eqs = eqPairs(ops)
    expect(eqs).toContainEqual(['id', 'p1'])
    expect(eqs).toContainEqual(['mode', 'auto_approve'])
  })

  it('looks up only the active rule of this client and action key', async () => {
    const { sb, ops } = fakeDb({ single: [ok(null)] })
    await applyUndoHold(sb, args)
    expect(eqPairs(ops)).toEqual(expect.arrayContaining([['client_id', 'c1'], ['action_key', 'ads.cut_unit_budget']]))
    expect(opsOf(ops, 'is')[0].args).toEqual(['effective_to', null])
  })

  it('lost a race: someone else already made it manual → already_manual', async () => {
    const { sb } = fakeDb({ single: [
      ok({ id: 'p1', mode: 'auto_approve', metadata: {} }),
      ok(null),
      ok({ id: 'p1', mode: 'require_approval', metadata: {} }),
    ] })
    expect(await applyUndoHold(sb, args)).toBe('already_manual')
  })

  it('update matched nothing and the rule is still auto → throws (fail closed)', async () => {
    const { sb } = fakeDb({ single: [
      ok({ id: 'p1', mode: 'auto_approve', metadata: {} }),
      ok(null),
      ok({ id: 'p1', mode: 'auto_approve', metadata: {} }),
    ] })
    await expect(applyUndoHold(sb, args)).rejects.toThrow('没有撤')
  })

  it('db errors throw', async () => {
    await expect(applyUndoHold(fakeDb({ single: [{ data: null, error: { message: 'boom' } }] }).sb, args)).rejects.toThrow('boom')
    await expect(applyUndoHold(fakeDb({ single: [ok({ id: 'p1', mode: 'auto_approve', metadata: {} }), { data: null, error: { message: 'boom2' } }] }).sb, args)).rejects.toThrow('boom2')
  })
})

describe('releaseUndoHold', () => {
  it('no rule → not_held', async () => {
    const { sb, ops } = fakeDb({ single: [ok(null)] })
    expect(await releaseUndoHold(sb, { clientId: 'c1', actionKey: 'k', by: 'pm@x.com' })).toBe('not_held')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('require_approval WITHOUT the undo_hold mark (set by a person) → not_held, never touched', async () => {
    const { sb, ops } = fakeDb({ single: [ok({ id: 'p1', mode: 'require_approval', metadata: { note: 'manual' } })] })
    expect(await releaseUndoHold(sb, { clientId: 'c1', actionKey: 'k', by: 'pm@x.com' })).toBe('not_held')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('carries the mark but mode is not require_approval → not_held', async () => {
    for (const mode of ['auto_approve', 'disabled']) {
      const { sb, ops } = fakeDb({ single: [ok({ id: 'p1', mode, metadata: { undo_hold: mark } })] })
      expect(await releaseUndoHold(sb, { clientId: 'c1', actionKey: 'k', by: 'pm@x.com' })).toBe('not_held')
      expect(opsOf(ops, 'update')).toHaveLength(0)
    }
  })

  const heldRow = (metadata: Record<string, unknown> = { undo_hold: mark }) =>
    ok({ id: 'p1', action_key: 'ads.cut_unit_budget', mode: 'require_approval', metadata })
  const autonomy = (mode: string | null) => ok(mode === null ? null : { autonomy_mode: mode })

  it('marked + require_approval, client on bounded auto → released to auto: mark removed, other metadata kept, update conditioned on mode', async () => {
    const { sb, ops } = fakeDb({ single: [heldRow({ keep: 1, undo_hold: mark }), autonomy('bounded_auto'), ok({ id: 'p1' })] })
    expect(await releaseUndoHold(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', by: 'pm@x.com' })).toBe('released')
    expect(opsOf(ops, 'update')[0].args[0]).toEqual({ mode: 'auto_approve', metadata: { keep: 1 }, updated_by: 'undo-release:pm@x.com' })
    expect(eqPairs(ops)).toContainEqual(['mode', 'require_approval'])
    expect(eqPairs(ops)).toContainEqual(['id', 'p1'])
    expect(ops.some(o => o.table === 'ad_strategy_configs')).toBe(true)
  })

  it('released while the client is now on observe (or has no config) → mark removed but mode stays require_approval (not the stale prior_mode)', async () => {
    for (const mode of ['observe', null]) {
      const { sb, ops } = fakeDb({ single: [heldRow(), autonomy(mode), ok({ id: 'p1' })] })
      expect(await releaseUndoHold(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', by: 'pm@x.com' })).toBe('released_still_manual')
      expect(opsOf(ops, 'update')[0].args[0]).toEqual({ mode: 'require_approval', metadata: {}, updated_by: 'undo-release:pm@x.com' })
    }
  })

  it('lost the race (update matched no row) → not_held; db error throws', async () => {
    const lost = fakeDb({ single: [heldRow(), autonomy('bounded_auto'), ok(null)] })
    expect(await releaseUndoHold(lost.sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', by: 'pm@x.com' })).toBe('not_held')
    const badCfg = fakeDb({ single: [heldRow(), { data: null, error: { message: 'cfg down' } }] })
    await expect(releaseUndoHold(badCfg.sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', by: 'pm@x.com' })).rejects.toThrow('cfg down')
    expect(opsOf(badCfg.ops, 'update')).toHaveLength(0)
    const bad = fakeDb({ single: [heldRow(), autonomy('bounded_auto'), { data: null, error: { message: 'nope' } }] })
    await expect(releaseUndoHold(bad.sb, { clientId: 'c1', actionKey: 'k', by: 'pm@x.com' })).rejects.toThrow('nope')
  })
})

describe('releaseHoldOfFailedUndo', () => {
  const held = (undoRunId: string) =>
    ok({ id: 'p1', action_key: 'ads.cut_unit_budget', mode: 'require_approval', metadata: { undo_hold: { ...mark, undo_run_id: undoRunId } } })

  it('the hold this undo put on, no other undo since → lifted, mode follows the client autonomy, tagged with the undo id', async () => {
    const others = ok([
      { id: 'undo-1', status: 'running', finished_at: null }, // itself
      { id: 'undo-0', status: 'succeeded', finished_at: '2026-12-05T00:00:00.000Z' }, // finished before this hold
    ])
    const { sb, ops } = fakeDb({ single: [held('undo-1'), ok({ autonomy_mode: 'bounded_auto' }), ok({ id: 'p1' })], list: [others] })
    expect(await releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1' })).toBe('released')
    expect(opsOf(ops, 'update')[0].args[0]).toEqual({ mode: 'auto_approve', metadata: {}, updated_by: 'undo-failed:undo-1' })
  })

  it('🔴 another undo succeeded after this hold (it found the row already held) → hold stays', async () => {
    const others = ok([{ id: 'undo-2', status: 'succeeded', finished_at: '2026-12-06T02:00:00.000Z' }])
    const { sb, ops } = fakeDb({ single: [held('undo-1')], list: [others] })
    expect(await releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1' })).toBe('not_held')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('another undo still waiting or running → hold stays', async () => {
    for (const status of ['pending_approval', 'authorized', 'queued', 'running']) {
      const { sb, ops } = fakeDb({ single: [held('undo-1')], list: [ok([{ id: 'undo-2', status, finished_at: null }])] })
      expect(await releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1' })).toBe('not_held')
      expect(opsOf(ops, 'update')).toHaveLength(0)
    }
  })

  it('reading other undos fails → throws, hold not touched', async () => {
    const { sb, ops } = fakeDb({ single: [held('undo-1')], list: [{ data: null, error: { message: 'runs down' } }] })
    await expect(releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1' })).rejects.toThrow('runs down')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('a hold put on by a different undo → not touched', async () => {
    const { sb, ops } = fakeDb({ single: [held('undo-other')] })
    expect(await releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1' })).toBe('not_held')
    expect(opsOf(ops, 'update')).toHaveLength(0)
  })

  it('no rule / no mark / not require_approval → not touched', async () => {
    for (const row of [
      ok(null),
      ok({ id: 'p1', action_key: 'k', mode: 'require_approval', metadata: {} }),
      ok({ id: 'p1', action_key: 'k', mode: 'auto_approve', metadata: { undo_hold: mark } }),
    ]) {
      const { sb, ops } = fakeDb({ single: [row] })
      expect(await releaseHoldOfFailedUndo(sb, { clientId: 'c1', actionKey: 'k', undoRunId: 'undo-1' })).toBe('not_held')
      expect(opsOf(ops, 'update')).toHaveLength(0)
    }
  })
})

describe('listUndoHolds', () => {
  it('empty key list → no query', async () => {
    const { sb, ops } = fakeDb()
    expect(await listUndoHolds(sb, 'c1', [])).toEqual([])
    expect(ops).toHaveLength(0)
  })
  it('returns only require_approval rows that carry a valid mark', async () => {
    const { sb } = fakeDb({ list: [ok([
      { action_key: 'a', mode: 'require_approval', metadata: { undo_hold: mark } },
      { action_key: 'b', mode: 'auto_approve', metadata: { undo_hold: mark } },
      { action_key: 'c', mode: 'require_approval', metadata: {} },
    ])] })
    expect(await listUndoHolds(sb, 'c1', ['a', 'b', 'c'])).toEqual([{ actionKey: 'a', mark }])
  })
  it('throws on db error', async () => {
    const { sb } = fakeDb({ list: [{ data: null, error: { message: 'bad' } }] })
    await expect(listUndoHolds(sb, 'c1', ['a'])).rejects.toThrow('bad')
  })
})

describe('ensureUndoPolicy', () => {
  it('no rule → inserts a require_approval rule for the undo action (30 min ttl, zero spend cap)', async () => {
    const { sb, ops } = fakeDb({ single: [ok(null)] })
    expect(await ensureUndoPolicy(sb, 'c1', 'fde@x.com', now)).toBeNull()
    expect(opsOf(ops, 'insert')[0].args[0]).toMatchObject({
      client_id: 'c1', action_key: 'ads.undo_auto_action', mode: 'require_approval',
      spend_cap_per_run_usd: 0, decision_ttl_seconds: 1800, effective_to: null, updated_by: 'undo-card:fde@x.com',
    })
  })
  it('existing require_approval → nothing inserted', async () => {
    const { sb, ops } = fakeDb({ single: [ok({ id: 'p', mode: 'require_approval', metadata: {} })] })
    expect(await ensureUndoPolicy(sb, 'c1', 'fde@x.com', now)).toBeNull()
    expect(opsOf(ops, 'insert')).toHaveLength(0)
  })
  it.each(['auto_approve', 'disabled'])('existing %s rule → refuses, never overrides', async mode => {
    const { sb, ops } = fakeDb({ single: [ok({ id: 'p', mode, metadata: {} })] })
    expect(await ensureUndoPolicy(sb, 'c1', 'fde@x.com', now)).toContain('不是要人批')
    expect(opsOf(ops, 'insert')).toHaveLength(0)
  })
  it('insert error but a concurrent writer made it require_approval → ok', async () => {
    const { sb } = fakeDb({ single: [ok(null), ok({ id: 'p', mode: 'require_approval', metadata: {} })], insert: [{ data: null, error: { message: 'dup' } }] })
    expect(await ensureUndoPolicy(sb, 'c1', 'fde@x.com', now)).toBeNull()
  })
  it('insert error and still no rule → refuses', async () => {
    const { sb } = fakeDb({ single: [ok(null), ok(null)], insert: [{ data: null, error: { message: 'dup' } }] })
    expect(await ensureUndoPolicy(sb, 'c1', 'fde@x.com', now)).toContain('没能写上')
  })
})
