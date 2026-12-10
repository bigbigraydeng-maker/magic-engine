/**
 * Every morning, the films on each client's upcoming week card that have no private YouTube copy yet get one
 * queued — so the documentary can be linked in Studio before the week-card click (a click never uploads).
 *
 * This only queues `youtube.staging.requested`. The staging job itself still checks the film's fixed gates and its
 * documentary match before anything is uploaded, uploads PRIVATE only, and reads the result back. Nothing here goes
 * public, posts, or contacts anyone.
 *
 * Which films: the week card's films dated inside that week (loadTargetWeekReels; an undated film is not authorized
 * by a click, so it is not uploaded either). Which clients: weekly loop on AND a YouTube
 * channel bound AND an active authorization for that channel (outlet.ts). Platform-shared: no client is named here.
 *
 * Retries: a film whose last attempt was stopped (gates, no documentary) or failed without leaving a video is tried
 * again the next day — at most once per film per New Zealand day (the event id carries the date). A film with a
 * private copy, a video left on the channel, or an upload still running is never sent again.
 */

import { nzDateKey } from '@/lib/social/week-pack/cadence'

/**
 * Uploads queued per morning across all clients. YouTube's default daily quota fits about six uploads per project;
 * four leaves room for an approval-time upload and the go-public calls on the same day. The rest wait a day.
 */
export const AUTO_STAGE_PER_RUN_CAP = 4

export const YOUTUBE_AUTO_STAGE_REQUESTED = 'youtube.auto_stage.requested'

export interface AutoStageFilm {
  workOrderId: string
  title: string
}

/** What the YouTube receipts say about one film's private copy. */
export type FilmCopyState = 'none' | 'retryable' | 'has_copy' | 'in_progress'

export type AutoStageSkip = 'has_copy' | 'in_progress' | 'cap_reached'

export interface ReceiptFact {
  workOrderId: string
  stage: string
  status: string
  videoId: string | null
  createdAt: string
}

/**
 * Same rule the staging job uses to refuse a second upload (store.ts hasStagingAttempt): a staged copy, or a failed
 * attempt that left a video, means "has a copy"; the newest staging attempt still pending means "in progress".
 * Anything else that was tried (stopped by checks, failed with no video) can be tried again. Pure.
 */
export function copyStateOf(receipts: readonly ReceiptFact[]): FilmCopyState {
  const staging = receipts
    .filter((r) => r.stage === 'staging')
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  if (staging.some((r) => r.status === 'staged' || (r.status === 'failed' && r.videoId))) return 'has_copy'
  if (receipts.some((r) => r.status === 'published')) return 'has_copy'
  if (staging[0]?.status === 'pending') return 'in_progress'
  return staging.length > 0 ? 'retryable' : 'none'
}

export interface ClientPlan {
  clientId: string
  queue: AutoStageFilm[]
  skipped: Array<{ workOrderId: string; why: AutoStageSkip }>
}

/** Films without a copy, in week-card order, until the cap. Pure. */
export function planClient(
  clientId: string,
  films: readonly AutoStageFilm[],
  states: ReadonlyMap<string, FilmCopyState>,
  budget: number,
): ClientPlan {
  const plan: ClientPlan = { clientId, queue: [], skipped: [] }
  for (const film of films) {
    const state = states.get(film.workOrderId) ?? 'none'
    if (state === 'has_copy' || state === 'in_progress') {
      plan.skipped.push({ workOrderId: film.workOrderId, why: state })
      continue
    }
    if (plan.queue.length >= budget) {
      plan.skipped.push({ workOrderId: film.workOrderId, why: 'cap_reached' })
      continue
    }
    plan.queue.push(film)
  }
  return plan
}

export interface StagingEvent {
  id: string
  name: string
  data: { requestId: string; clientId: string; workOrderId: string; trigger: 'auto_stage' }
}

/** One event per film per New Zealand day: a same-day rerun of this job cannot queue the film twice. */
export function stagingEvent(name: string, clientId: string, workOrderId: string, requestId: string, now: Date): StagingEvent {
  return {
    id: `youtube-staging-auto:${workOrderId}:${nzDateKey(now.toISOString())}`,
    name,
    data: { requestId, clientId, workOrderId, trigger: 'auto_stage' },
  }
}
