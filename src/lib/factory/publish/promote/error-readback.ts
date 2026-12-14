// Facebook answered our "go public" call with an error. The error alone does not say whether the reel went public:
// Meta can finish the job and still return a 500 (seen in production 2026-12-14). So the reel is read back before
// anything is recorded, and "we could not read it" is never reported as "it is still a draft".

import type { PromoteDeps } from './types'
import type { PublishTarget } from '../../types'

/** public = it did go public; draft = the last read says it is not; unreadable = nobody knows yet. */
export type StateAfterError =
  | { state: 'public'; permalink: string | null }
  | { state: 'draft' }
  | { state: 'unreadable' }

/** Waits before each read: Facebook's own state can trail its answer by a few seconds. Tests do not wait. */
export const ERROR_READBACK_DELAYS_MS: readonly number[] = process.env.VITEST ? [0, 0, 0] : [0, 2_000, 5_000]

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** The LAST read decides between draft and unreadable: an early "not yet" proves nothing once later reads fail. */
export async function readStateAfterError(
  deps: Pick<PromoteDeps, 'meta'>, target: PublishTarget, videoId: string,
): Promise<StateAfterError> {
  let last: StateAfterError = { state: 'unreadable' }
  for (const delay of ERROR_READBACK_DELAYS_MS) {
    if (delay > 0) await wait(delay)
    try {
      const view = await deps.meta.readReel(target, videoId)
      if (view.published) return { state: 'public', permalink: view.permalink }
      last = view.publishedUnconfirmed ? { state: 'unreadable' } : { state: 'draft' }
    } catch {
      last = { state: 'unreadable' }
    }
  }
  return last
}
