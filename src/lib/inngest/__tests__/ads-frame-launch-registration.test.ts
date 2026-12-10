// @vitest-environment node
/**
 * The frame auto-launch functions are registered, event-triggered (no cron), never retried
 * (a retry could double-launch or double-notify), and run one draft per client at a time.
 */
import { describe, expect, it } from 'vitest'
import { cloudFunctions } from '../functions'
import { CLOUD_FN_PREFIX } from '../client'
import { ADS_FRAME_DRAFT_BUILT, ADS_FRAME_LAUNCH_LIVE } from '../ads-events'

interface FnInternals {
  opts: { triggers?: { cron?: string; event?: string }[]; retries?: number; concurrency?: unknown }
}
function internals(fn: unknown): FnInternals {
  return fn as FnInternals
}

describe('frame auto-launch registration', () => {
  it('review → launch: on ads.frame_draft.built, no retries, one at a time per client', () => {
    const fn = cloudFunctions.find((f) => f.id() === `${CLOUD_FN_PREFIX}ads-frame-review-launch`)
    expect(fn).toBeDefined()
    const opts = internals(fn).opts
    expect(opts.triggers?.[0]?.event).toBe(ADS_FRAME_DRAFT_BUILT)
    expect(opts.triggers?.[0]?.cron).toBeUndefined()
    expect(opts.retries).toBe(0)
    expect(JSON.stringify(opts.concurrency)).toContain('client_id')
  })

  it('data readout: on ads.frame_launch.live', () => {
    const fn = cloudFunctions.find((f) => f.id() === `${CLOUD_FN_PREFIX}ads-frame-launch-readout`)
    expect(fn).toBeDefined()
    expect(internals(fn).opts.triggers?.[0]?.event).toBe(ADS_FRAME_LAUNCH_LIVE)
  })
})
