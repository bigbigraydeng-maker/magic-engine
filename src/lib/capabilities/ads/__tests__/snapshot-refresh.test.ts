import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityImplementation, CapabilityStepContext } from '@/lib/kernel/types'

vi.mock('@/lib/ads-strategy/portfolio/snapshot-sync', () => ({ captureClientSnapshots: vi.fn() }))
import { withSnapshotRefresh } from '../snapshot-refresh'

const step = (runInput: Record<string, unknown> = { ad_account_id: 'act_1' }) =>
  ({ ctx: { clientId: 'client-a' }, runInput }) as unknown as CapabilityStepContext
const ok = { client_id: 'client-a', success: true, accounts: [] }

function build(passed: boolean, kind: 'provider_native' | 'noop' = 'provider_native', rolledBack = true) {
  const capture = vi.fn(async () => ok)
  const capability = {
    actionKey: 'ads.cut_unit_budget',
    version: 1,
    steps: {
      apply: vi.fn(async () => ({ output: { applied: true } })),
      readback: vi.fn(async () => ({ output: { applied: true }, verification: { method: 'x', passed, checks: [] } })),
    },
    rollback: vi.fn(async () => ({ ok: rolledBack, rollbackKind: kind, detail: {} })),
  } as unknown as CapabilityImplementation
  return { capture, wrapped: withSnapshotRefresh(capability, capture as never), capability }
}

afterEach(() => vi.restoreAllMocks())

describe('withSnapshotRefresh', () => {
  it('a confirmed write re-reads only that account, with the ordinary reason', async () => {
    const { wrapped, capture } = build(true)
    await wrapped.steps.readback(step())
    expect(capture.mock.calls).toEqual([['client-a', ['act_1']]])
  })

  it('an unconfirmed write does not, and the result is untouched', async () => {
    const { wrapped, capture } = build(false)
    expect((await wrapped.steps.readback(step())).verification?.passed).toBe(false)
    expect(capture).not.toHaveBeenCalled()
  })

  it.each([
    ['throws', async () => { throw new Error('meta down') }],
    ['is incomplete', async () => ({ ...ok, success: false, error: 'rate limited' })],
  ])('a re-read that %s is logged and never fails the action', async (_, impl) => {
    const { wrapped, capture } = build(true)
    capture.mockImplementation(impl as never)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(wrapped.steps.readback(step())).resolves.toMatchObject({ output: { applied: true }, verification: { passed: true } })
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('a rollback that touched Meta re-reads, even when it did not confirm; a no-op does not', async () => {
    const real = build(true)
    await real.wrapped.rollback?.(step(), {})
    expect(real.capture).toHaveBeenCalledTimes(1)
    const unsure = build(true, 'provider_native', false)
    await unsure.wrapped.rollback?.(step(), {})
    expect(unsure.capture).toHaveBeenCalledTimes(1)
    const noop = build(true, 'noop')
    await noop.wrapped.rollback?.(step(), {})
    expect(noop.capture).not.toHaveBeenCalled()
  })

  it('no account in the input: nothing to re-read; other steps are passed through', async () => {
    const { wrapped, capture, capability } = build(true)
    await wrapped.steps.readback(step({}))
    expect(capture).not.toHaveBeenCalled()
    expect(wrapped.steps.apply).toBe(capability.steps.apply)
  })

  it('refuses a capability without a readback step instead of silently doing nothing', () => {
    expect(() => withSnapshotRefresh({ actionKey: 'ads.pause_unit', version: 1, steps: {} } as never)).toThrow('no readback')
  })
})
