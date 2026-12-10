/**
 * Orchestration for the YouTube workflow stages. Pure of I/O: every dependency is injected so the
 * stages are testable and the Inngest functions stay thin. Every stage is fail-closed and always
 * leaves a receipt.
 *
 * Stage 1 (staging, at review approval or from the admin tool): reviewed factory work order -> the checks a
 *   film must pass before any copy exists (four fixed gates + a matching documentary episode) -> credentials
 *   renewed and channel verified -> private upload -> read-back. Then a person links the documentary in
 *   YouTube Studio and records it through ME (long-video-link.ts).
 * Stage 2 (public step): one-time grant consumed -> seven gates computed with evidence ->
 *   publishStagedVideo. The mode comes from the CALLER, never from event data:
 *   - `youtube.public.authorized` (admin tool, authorize-public route) stays dry_run;
 *   - `youtube.go_public.requested` (a person confirmed going public for this film) runs execute,
 *     which still writes nothing unless the grant, all seven gates and the channel check pass,
 *     and reports `published` only after YouTube reads back public. A click never uploads.
 */

import { randomUUID } from 'node:crypto'
import {
  ChannelLockError,
  lockChannel,
  readBackVideo,
  uploadStagingVideo,
} from './client'
import { AUTHORIZATION_TTL_MS, publishStagedVideo, type PublishReceipt } from './publish'
import type { ApprovedWorkOrder, ReceiptRow, StagedVideo, StagingOutcome } from './store'
import type { GateWithNote } from './gate-evidence'
import type { StagingChecks } from './gates-loader'

export const YOUTUBE_STAGING_REQUESTED_EVENT = 'youtube.staging.requested' as const
export const YOUTUBE_PUBLIC_AUTHORIZED_EVENT = 'youtube.public.authorized' as const
export const YOUTUBE_GO_PUBLIC_REQUESTED_EVENT = 'youtube.go_public.requested' as const

export interface StagingEventData {
  requestId: string
  clientId: string
  workOrderId?: string
  contentPostId?: string
}

/** Receipt label for a go-public that rode on the week card's 「同意这一周」 (PM 2026-12-07 「跟」), not a click on the film. */
export const WEEK_CARD_BASIS = 'week_card' as const

export interface PublicAuthorizedEventData {
  clientId: string
  nonce: string
  /** Labels every receipt of this public step with the film; set by the go-public path (click already verified). */
  workOrderId?: string
  /** Set by the go-public path when the authorization is the week card's nod; written into every receipt. */
  basis?: typeof WEEK_CARD_BASIS
}

/**
 * Going public on YouTube for this film. Either a person confirmed going public for it (`nonce` = that click's
 * request id), or — with `weekCard` — its scheduled Facebook go-public just ran under the week card's nod
 * (`nonce` = that run's id, `clickedBy` = who clicked the week card, `clickedAt` = the run's claim time).
 */
export interface GoPublicEventData {
  clientId: string
  nonce: string
  workOrderId: string
  clickedBy: string
  /** ISO time of the click (or of the scheduled run's claim); the one-time grant is dated from it. */
  clickedAt: string
  weekCard?: { cardRunId: string; approvedAt: string }
}

export type PublicStepMode = 'dry_run' | 'execute'

export interface StagingDeps {
  getChannelId: (clientId: string) => Promise<string | null>
  getWorkOrder: (clientId: string, id: string) => Promise<ApprovedWorkOrder | null>
  getContentPost: (clientId: string, id: string) => Promise<ApprovedWorkOrder | null>
  alreadyStaged: (clientId: string, source: { workOrderId: string } | { contentPostId: string }) => Promise<boolean>
  /**
   * Work-order films only, before anything is uploaded: the fixed gates and the documentary match. A film that
   * fails them could never go public, so it gets a `blocked` receipt and no private copy.
   */
  stagingChecks: (clientId: string, workOrderId: string, title: string) => Promise<StagingChecks>
  getToken: (clientId: string) => Promise<string>
  fetchVideo: (url: string) => Promise<Blob>
  saveReceipt: (r: ReceiptRow) => Promise<void>
  fetchImpl?: typeof fetch
}

/** Gates that do not pass with evidence (a `pass` without evidence counts as not passing). */
export const notPassing = (gates: GateWithNote[]) => gates
  .filter((g) => g.status !== 'pass' || !g.evidence?.trim())
  .map((g) => ({ id: g.id, reason: g.status === 'pass' ? 'pass without evidence' : g.status }))

export async function runStaging(ev: StagingEventData, deps: StagingDeps): Promise<ReceiptRow> {
  let pendingWritten = false
  let finalRequestId: string = ev.requestId
  const base = {
    requestId: ev.requestId,
    clientId: ev.clientId,
    ...(ev.workOrderId ? { workOrderId: ev.workOrderId } : {}),
    ...(ev.contentPostId ? { contentPostId: ev.contentPostId } : {}),
    stage: 'staging' as const,
  }
  const finish = async (r: Omit<ReceiptRow, keyof typeof base | 'channelId'> & { channelId?: string }) => {
    const row: ReceiptRow = { ...base, channelId: r.channelId ?? 'unknown', ...r }
    if (pendingWritten) row.requestId = finalRequestId
    await deps.saveReceipt(row)
    return row
  }

  let channelId: string | null
  let wo: ApprovedWorkOrder | null
  let documentary: { key: string; place: string; url: string } | null = null
  const hasWorkOrder = Boolean(ev.workOrderId)
  const hasContentPost = Boolean(ev.contentPostId)
  const source = hasWorkOrder ? { workOrderId: ev.workOrderId! } : { contentPostId: ev.contentPostId! }
  try {
    channelId = await deps.getChannelId(ev.clientId)
    if (!channelId) return finish({ status: 'blocked', reason: 'channel_not_configured', noPublish: true })
    if (hasWorkOrder === hasContentPost) {
      return finish({ channelId, status: 'blocked', reason: 'invalid_source', noPublish: true })
    }
    wo = hasWorkOrder
      ? await deps.getWorkOrder(ev.clientId, ev.workOrderId!)
      : await deps.getContentPost(ev.clientId, ev.contentPostId!)
    if (!wo) {
      return finish({ channelId, status: 'blocked', reason: hasWorkOrder ? 'work_order_not_approved' : 'content_post_not_ready', noPublish: true })
    }
    if (await deps.alreadyStaged(ev.clientId, source)) {
      return finish({ channelId, status: 'blocked', reason: 'already_staged', noPublish: true })
    }
    if (hasWorkOrder) {
      const checks = await deps.stagingChecks(ev.clientId, ev.workOrderId!, wo.title)
      const blockingGates = notPassing(checks.gates)
      const match = checks.documentary
      if (blockingGates.length > 0 || match.kind !== 'match') {
        return finish({
          channelId,
          status: 'blocked',
          reason: blockingGates.length > 0 ? 'gates_not_passed' : 'no_matching_documentary',
          noPublish: true,
          detail: { preflight: true, title: wo.title, blockingGates, gates: checks.gates, documentary: match },
        })
      }
      documentary = { key: match.episode.key, place: match.episode.place, url: match.episode.url }
    }
  } catch (err) {
    return finish({ status: 'failed', reason: 'preflight_error', noPublish: true, detail: { error: err instanceof Error ? err.message.slice(0, 300) : 'unknown' } })
  }

  try {
    const token = await deps.getToken(ev.clientId)
    await lockChannel(token, channelId, deps.fetchImpl)
    const video = await deps.fetchVideo(wo.videoUrl)
    // Written immediately BEFORE the upload (not before the token/download steps, which cannot
    // leave anything on the channel): if the process dies mid-upload this row blocks a blind
    // re-upload; a failure before this point leaves no row, so a retry stays possible.
    await deps.saveReceipt({ ...base, channelId, status: 'pending', noPublish: true })
    finalRequestId = randomUUID()
    pendingWritten = true
    const uploaded = await uploadStagingVideo(
      token,
      channelId,
      { title: wo.title, description: wo.description, privacyStatus: 'private', video },
      deps.fetchImpl,
    )
    const back = await readBackVideo(token, uploaded.videoId, deps.fetchImpl)
    const ok = back?.channelId === channelId && back.privacyStatus === 'private'
    return finish({
      channelId,
      videoId: uploaded.videoId,
      status: ok ? 'staged' : 'failed',
      reason: ok ? undefined : 'readback_mismatch',
      noPublish: true,
      detail: { privacyStatus: back?.privacyStatus ?? null, thumbnailUrl: back?.thumbnailUrl ?? null, title: wo.title, documentary },
    })
  } catch (err) {
    const reason = err instanceof ChannelLockError ? 'channel_mismatch' : 'staging_error'
    return finish({
      channelId,
      status: reason === 'channel_mismatch' ? 'blocked' : 'failed',
      reason,
      noPublish: true,
      detail: { error: err instanceof Error ? err.message.slice(0, 300) : 'unknown' },
    })
  }
}

export interface PublicStepDeps {
  consume: (nonce: string, clientId: string) => Promise<{
    clientId: string
    channelId: string
    videoId: string
    grantedBy: string
    grantedAt: string
  } | null>
  getStaged: (clientId: string, videoId: string) => Promise<StagedVideo | null>
  getChannelId: (clientId: string) => Promise<string | null>
  getToken: (clientId: string) => Promise<string>
  /** The seven gate results for this staged video, each with its evidence or the reason it has none. */
  buildGates: (clientId: string, staged: StagedVideo, accessToken: string) => Promise<GateWithNote[]>
  saveReceipt: (r: ReceiptRow) => Promise<void>
  fetchImpl?: typeof fetch
}

const errText = (err: unknown) => (err instanceof Error ? err.message.slice(0, 300) : 'unknown')

export async function runPublicStep(
  ev: PublicAuthorizedEventData,
  deps: PublicStepDeps,
  mode: PublicStepMode = 'dry_run',
): Promise<ReceiptRow> {
  const requestId = randomUUID()
  const grant = await deps.consume(ev.nonce, ev.clientId)
  const save = async (r: Partial<ReceiptRow> & Pick<ReceiptRow, 'status' | 'channelId'>): Promise<ReceiptRow> => {
    const row: ReceiptRow = {
      requestId, clientId: ev.clientId, stage: 'public_step', noPublish: true, authorizationNonce: ev.nonce,
      ...(ev.workOrderId ? { workOrderId: ev.workOrderId } : {}), ...r,
      ...(ev.basis ? { detail: { ...r.detail, authorizationBasis: ev.basis } } : {}),
    }
    await deps.saveReceipt(row)
    return row
  }
  if (!grant || grant.clientId !== ev.clientId) {
    return save({ status: 'blocked', reason: 'authorization_invalid', channelId: grant?.channelId ?? 'unknown' })
  }
  const who = { channelId: grant.channelId, videoId: grant.videoId, authorizedBy: grant.grantedBy }
  let staged: StagedVideo | null = null
  let gates: GateWithNote[] = []
  let receipt: PublishReceipt
  try {
    staged = await deps.getStaged(grant.clientId, grant.videoId)
    if (!staged || staged.channelId !== grant.channelId) return await save({ ...who, status: 'blocked', reason: 'video_not_staged' })
    // A grant issued before the client's channel was reconfigured must not apply to the new setup.
    if ((await deps.getChannelId(grant.clientId)) !== grant.channelId) {
      return await save({ ...who, status: 'blocked', reason: 'channel_config_changed' })
    }
    const token = await deps.getToken(grant.clientId)
    gates = await deps.buildGates(grant.clientId, staged, token)
    receipt = await publishStagedVideo({
      accessToken: token, clientId: grant.clientId, channelId: grant.channelId, videoId: grant.videoId, gates, mode,
      authorization: { videoId: grant.videoId, channelId: grant.channelId, grantedBy: grant.grantedBy, nonce: ev.nonce, grantedAt: grant.grantedAt },
    }, deps.fetchImpl)
  } catch (err) {
    return save({ ...who, status: 'failed', reason: 'public_step_error', detail: { error: errText(err), mode, gates } })
  }
  return save({
    ...who,
    workOrderId: staged?.workOrderId ?? ev.workOrderId,
    status: receipt.status,
    reason: receipt.reason,
    noPublish: receipt.noPublish,
    detail: { publishRequestId: receipt.requestId, mode, blockingGates: receipt.blockingGates ?? [], gates },
  })
}

export interface GoPublicDeps {
  /**
   * Re-reads the Facebook side's record of this click: true only when this person's claim on this film, with this
   * request id and claim time, is there — the event alone is never trusted.
   */
  verifyClick: (ev: GoPublicEventData) => Promise<boolean>
  /** A click older than the one-time grant's life is refused before anything is read or uploaded. */
  now: () => Date
  getChannelId: (clientId: string) => Promise<string | null>
  findStaged: (clientId: string, workOrderId: string) => Promise<StagedVideo | null>
  /** The film's newest private-upload attempt: with nothing staged, its outcome is the reason the click names. */
  lastStaging: (clientId: string, workOrderId: string) => Promise<StagingOutcome | null>
  grant: (g: { nonce: string; clientId: string; channelId: string; videoId: string; grantedBy: string; grantedAt: string }) => Promise<void>
  publicStep: (ev: PublicAuthorizedEventData) => Promise<ReceiptRow>
  saveReceipt: (r: ReceiptRow) => Promise<void>
}

/**
 * One confirmed click (or one week-card scheduled run, see GoPublicEventData) -> verified against the Facebook record -> still within the grant's life -> this film's
 * private upload (made at review approval and linked to its documentary in Studio since) -> one-time grant bound to
 * that video and dated at the click -> public step in execute mode. A click never uploads: a film with no private
 * copy yet gets a `not_staged` receipt, because the documentary link can only be made between upload and public.
 */
export async function runGoPublic(ev: GoPublicEventData, deps: GoPublicDeps): Promise<ReceiptRow> {
  const basis = ev.weekCard ? { authorizationBasis: WEEK_CARD_BASIS, weekCardRunId: ev.weekCard.cardRunId } : null
  const stopped = async (r: Partial<ReceiptRow> & Pick<ReceiptRow, 'status' | 'reason' | 'channelId'>) => {
    const row: ReceiptRow = {
      requestId: randomUUID(), clientId: ev.clientId, stage: 'public_step', noPublish: true,
      workOrderId: ev.workOrderId, authorizationNonce: ev.nonce, authorizedBy: ev.clickedBy, ...r,
      ...(basis ? { detail: { ...r.detail, ...basis } } : {}),
    }
    await deps.saveReceipt(row)
    return row
  }
  let staged: StagedVideo | null
  try {
    if (!(await deps.verifyClick(ev))) return await stopped({ status: 'blocked', reason: 'click_not_found', channelId: 'unknown' })
    const age = deps.now().getTime() - Date.parse(ev.clickedAt)
    if (!(age >= 0 && age <= AUTHORIZATION_TTL_MS)) {
      return await stopped({ status: 'blocked', reason: 'click_expired', channelId: 'unknown', detail: { clickedAt: ev.clickedAt, ageMs: Number.isFinite(age) ? age : null } })
    }
    staged = await deps.findStaged(ev.clientId, ev.workOrderId)
    if (!staged) {
      // Extra information only: a failed lookup still leaves the plain "not uploaded" receipt.
      const staging = await deps.lastStaging(ev.clientId, ev.workOrderId).catch(() => null)
      return await stopped({
        status: 'blocked', reason: 'not_staged', channelId: (await deps.getChannelId(ev.clientId)) ?? 'unknown',
        ...(staging ? { detail: { staging } } : {}),
      })
    }
    await deps.grant({
      nonce: ev.nonce, clientId: ev.clientId, channelId: staged.channelId, videoId: staged.videoId,
      grantedBy: ev.clickedBy, grantedAt: ev.clickedAt,
    })
  } catch (err) {
    return stopped({ status: 'failed', reason: 'go_public_error', channelId: 'unknown', detail: { error: errText(err) } })
  }
  return deps.publicStep({ clientId: ev.clientId, nonce: ev.nonce, workOrderId: ev.workOrderId, ...(ev.weekCard ? { basis: WEEK_CARD_BASIS } : {}) })
}
