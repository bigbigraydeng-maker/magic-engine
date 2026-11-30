/**
 * After a Meta write (or its rollback) is confirmed, re-read that ad account's settings at once.
 *
 * Why: the daily cap checks on draft, go-live and budget cards add up `ad_entity_snapshots`, and the
 * scheduled capture runs every 6 hours. On 2026-11-30 a budget went 200 -> 160, the cap check still
 * counted 200, and the next card could not be pressed. A rollback matters more: it puts money back
 * while the snapshot still shows the lower number, so the cap would under-count.
 *
 * Uses the ordinary capture: only entities whose settings really changed get a row. It must not become
 * `kernel_post`, which writes a row for every entity of the client
 * (ledger 2026-10-19-kernel-post-snapshot-is-client-wide).
 *
 * The money has already moved, so a failure here must never fail the action: a failed action rolls
 * back by itself. Log it and leave the next scheduled capture to catch up.
 */

import { captureClientSnapshots } from '@/lib/ads-strategy/portfolio/snapshot-sync'
import type { CapabilityImplementation, CapabilityStepContext } from '@/lib/kernel/types'

type Capture = typeof captureClientSnapshots

async function refresh(step: CapabilityStepContext, capture: Capture): Promise<void> {
  const account = (step.runInput as { ad_account_id?: unknown }).ad_account_id
  if (typeof account !== 'string' || !account) return
  try {
    const summary = await capture(step.ctx.clientId, [account])
    if (!summary.success) console.error('[ads] settings re-read after write was incomplete', step.ctx.clientId, summary.error ?? '')
  } catch (err) {
    console.error('[ads] settings re-read after write failed', step.ctx.clientId, err instanceof Error ? err.message : err)
  }
}

export function withSnapshotRefresh(
  capability: CapabilityImplementation,
  capture: Capture = captureClientSnapshots,
): CapabilityImplementation {
  const { readback } = capability.steps
  const { rollback } = capability
  if (!readback) throw new Error(`${capability.actionKey} has no readback step to refresh after`)
  return {
    ...capability,
    steps: {
      ...capability.steps,
      async readback(step) {
        const result = await readback(step)
        if (result.verification?.passed) await refresh(step, capture)
        return result
      },
    },
    ...(rollback && {
      async rollback(step, outputs) {
        const result = await rollback(step, outputs)
        if (result.rollbackKind !== 'noop') await refresh(step, capture)
        return result
      },
    }),
  }
}
