// Facebook answered our "go public" call with an error. The error alone does not say whether the reel went public:
// Meta can finish the job and still return a 500 (seen in production 2026-12-14). So the reel is read back before
// anything is recorded, and "we could not read it" is never reported as "it is still a draft".

import { sanitizeFailReason } from '../publish-display'
import type { PromoteDeps } from './types'
import type { PublishTarget } from '../../types'

/** public = it did go public; draft = the last read says it is not; unreadable = nobody knows yet (why: the last miss). */
export type StateAfterError =
  | { state: 'public'; permalink: string | null }
  | { state: 'draft' }
  | { state: 'unreadable'; why: string }

/** Waits before each read: Facebook's own state can trail its answer by a few seconds. Tests do not wait. */
export const ERROR_READBACK_DELAYS_MS: readonly number[] = process.env.VITEST ? [0, 0, 0] : [0, 3_000, 10_000]
/** One hung read must not outlast the 5-minute lease. */
export const ERROR_READ_TIMEOUT_MS = 10_000

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ERROR_READ_TIMEOUT_MS / 1000}s`)), ERROR_READ_TIMEOUT_MS)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** The LAST read decides between draft and unreadable: an early "not yet" proves nothing once later reads fail. */
export async function readStateAfterError(
  deps: Pick<PromoteDeps, 'meta'>, target: PublishTarget, videoId: string,
): Promise<StateAfterError> {
  let last: StateAfterError = { state: 'unreadable', why: 'not read' }
  for (const delay of ERROR_READBACK_DELAYS_MS) {
    if (delay > 0) await wait(delay)
    try {
      const view = await withTimeout(deps.meta.readReel(target, videoId))
      if (view.published) return { state: 'public', permalink: view.permalink }
      last = view.publishedUnconfirmed ? { state: 'unreadable', why: 'answer without the published field' } : { state: 'draft' }
    } catch (e) {
      last = { state: 'unreadable', why: sanitizeFailReason(e instanceof Error ? e.message : String(e)) }
    }
  }
  return last
}
