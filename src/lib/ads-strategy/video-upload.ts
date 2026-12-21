// Uploads a finished video that passed the three checks into the client's ad account.
// Upload only: it creates no ad, opens nothing and changes no budget. Nobody has to confirm it
// (PM 2026-12-21). Every attempt is one ledger row, so the same file is never sent twice.

import { randomUUID } from 'node:crypto'
import type { KernelDeps } from '@/lib/kernel/deps'
import { acceptUploadedVideoId, ASSET_UPLOAD_REFUSED, type AdmitOutcome } from './admit-finished-asset'

type Sb = KernelDeps['supabase']
/** Kept from the retired upload card, so attempts recorded before it was removed still count. */
export const VIDEO_UPLOAD_ACTION = 'ads.video_upload_hold'
/** `holding` and `declined` only exist on rows written by the retired card. */
export type UploadStatus = 'holding' | 'writing' | 'executed' | 'failed' | 'declined'
export type UploadState = 'none' | 'waiting' | 'busy'

export interface VideoUploadAttempt {
  status: UploadStatus
  attemptId: string
  workOrderId: string
  accountId: string
  fileUrl: string
  videoId: string | null
  wrote: boolean
  resultLine?: string
}

export interface VideoUploadExec {
  currentFileUrl(workOrderId: string): Promise<string | null>
  accountRegistered(accountId: string): Promise<boolean>
  token(): Promise<string | null>
  /** `rejected` = Meta definitely did not take the file. Anything else may have arrived. */
  upload(accountId: string, fileUrl: string, token: string): Promise<{ ok: true; videoId: string } | { ok: false; error: string; rejected?: boolean }>
  readBack(accountId: string, videoId: string, token: string): Promise<{ ok: true; videoId: string } | { ok: false; error: string }>
  remember(workOrderId: string, videoId: string, accountId: string): Promise<{ ok: true } | { ok: false; error: string }>
}

export interface UploadRequest {
  clientId: string
  workOrderId: string
  accountId: string
  fileUrl: string
}

export type UploadOutcome = { ok: true; videoId: string; accountId: string } | { ok: false; error: string }

interface AttemptRow { readonly id: string; readonly createdAt: string; readonly payload: VideoUploadAttempt }

const UNREADABLE_LEDGER = '上传台账读不出来，没有上传。'
const IN_PROGRESS = '上次上传还没记完，没有再传一次。'
/** An attempt still `writing` after this long was interrupted; its outcome is unknown. */
export const STALE_WRITING_MS = 30 * 60 * 1000

export async function uploadFinishedVideo(sb: Sb, request: UploadRequest, exec: VideoUploadExec): Promise<UploadOutcome> {
  if (!request.fileUrl.startsWith('https://')) return refused('成片地址不对，没有上传。')
  const before = await rowsFor(sb, request.clientId, request.workOrderId)
  if (!before) return refused(UNREADABLE_LEDGER)
  const sent = before.find((row) => sentButUnrecorded(row, request))
  if (sent) return resume(sb, request, sent, exec)
  const blocked = blockedBy(before, request.fileUrl) ?? await guard(exec, request)
  if (blocked) return refused(blocked)
  const mine = await claim(sb, request)
  if (!mine) return refused('上传台账没存住，没有上传。')
  const lost = lostRace(await rowsFor(sb, request.clientId, request.workOrderId), mine, request.fileUrl)
  if (lost) {
    await save(sb, request.clientId, mine, { ...mine.payload, status: 'failed', resultLine: lost })
    return refused(lost)
  }
  const done = await perform(mine.payload, exec)
  // If this ledger write fails the video is still in the account and on the order, so it counts as done.
  await save(sb, request.clientId, mine, {
    ...mine.payload,
    status: done.ok ? 'executed' : 'failed',
    wrote: done.wrote,
    videoId: done.videoId,
    resultLine: done.reason,
  })
  await retireHeld(sb, request.clientId, before)
  if (!done.ok || !done.videoId) return refused(done.reason)
  return { ok: true, videoId: done.videoId, accountId: request.accountId }
}

/** Meta gave an id for this file but the order never got it: read it back, never send again. */
function sentButUnrecorded(row: AttemptRow, request: UploadRequest): boolean {
  const p = row.payload
  return p.wrote && Boolean(p.videoId) && p.fileUrl === request.fileUrl && p.accountId === request.accountId
}

async function resume(sb: Sb, request: UploadRequest, row: AttemptRow, exec: VideoUploadExec): Promise<UploadOutcome> {
  const blocked = await guard(exec, request)
  if (blocked) return refused(blocked)
  const token = await exec.token()
  if (!token) return refused('没有这个客户的广告授权，没有上传。')
  const done = await confirmAndRemember(row.payload, String(row.payload.videoId), token, exec)
  await save(sb, request.clientId, row, { ...row.payload, status: done.ok ? 'executed' : 'failed', resultLine: done.reason })
  if (!done.ok || !done.videoId) return refused(done.reason)
  return { ok: true, videoId: done.videoId, accountId: request.accountId }
}

function lostRace(rows: AttemptRow[] | null, mine: AttemptRow, fileUrl: string): string | null {
  if (!rows) return UNREADABLE_LEDGER
  const others = rows.filter((row) => row.id !== mine.id)
  if (others.some((row) => fresh(row) && byAge(row, mine) < 0)) return IN_PROGRESS
  return others.some((row) => row.payload.fileUrl === fileUrl && row.payload.wrote) ? '这条成片已经传过一次，没有再传。' : null
}

function fresh(row: { createdAt: string; payload: { status: UploadStatus } }, now = Date.now()): boolean {
  if (row.payload.status !== 'writing') return false
  const at = Date.parse(row.createdAt)
  return !Number.isFinite(at) || now - at < STALE_WRITING_MS
}

/** What the retry job needs to know about one order. A read failure counts as busy. */
export async function videoUploadState(sb: Sb, workOrderId: string): Promise<UploadState> {
  const { data, error } = await sb.from('flywheel_actions')
    .select('created_at, payload')
    .eq('action_type', VIDEO_UPLOAD_ACTION)
    .eq('payload->>workOrderId', workOrderId)
    .in('payload->>status', ['holding', 'writing', 'failed'])
  if (error) return 'busy'
  const rows = ((data ?? []) as Array<{ created_at?: string; payload: VideoUploadAttempt }>)
  if (rows.some((row) => fresh({ createdAt: row.created_at ?? '', payload: row.payload }))) return 'busy'
  // `failed` with an id = sent but not yet on the order; a later run only reads it back.
  const waiting = rows.some(({ payload }) => payload.status === 'holding' || (payload.status === 'failed' && payload.wrote && Boolean(payload.videoId)))
  return waiting ? 'waiting' : 'none'
}

/**
 * Acceptance refuses to upload by itself; after the three checks pass, `upload` sends the file.
 */
export async function admitThenUpload(input: {
  admit: () => Promise<AdmitOutcome>
  upload: () => Promise<UploadOutcome>
}): Promise<{ ok: true; videoId: string | null; accountId: string | null } | { ok: false; error: string }> {
  const admitted = await input.admit()
  if (!admitted.ok && admitted.error === ASSET_UPLOAD_REFUSED) return input.upload()
  if (!admitted.ok) return { ok: false, error: admitted.error }
  if (admitted.action !== 'uploaded') return { ok: true, videoId: null, accountId: null }
  return { ok: true, videoId: admitted.videoId, accountId: admitted.accountId }
}

function refused(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

function blockedBy(rows: readonly AttemptRow[], fileUrl: string): string | null {
  if (rows.some((row) => fresh(row))) return IN_PROGRESS
  const same = rows.filter((row) => row.payload.fileUrl === fileUrl)
  // An interrupted attempt may have reached Meta, so the same file is not sent again.
  if (same.some((row) => row.payload.wrote || row.payload.status === 'writing')) return '这条成片可能已经传过一次，没有再传。'
  if (same.some((row) => row.payload.status === 'declined')) return '这条成片有人点过不上传，没有上传。'
  return null
}

async function guard(exec: VideoUploadExec, request: UploadRequest): Promise<string | null> {
  if (await exec.currentFileUrl(request.workOrderId) !== request.fileUrl) return '成片已经换过了，没有上传。'
  if (!await exec.accountRegistered(request.accountId)) return '广告账户已经不是这个客户登记的账户，没有上传。'
  return null
}

async function perform(attempt: VideoUploadAttempt, exec: VideoUploadExec) {
  const token = await exec.token()
  if (!token) return fail('没有这个客户的广告授权，没有上传。', false, null)
  const uploaded = await exec.upload(attempt.accountId, attempt.fileUrl, token).catch(() => null)
  if (uploaded && !uploaded.ok && uploaded.rejected) return fail('广告账户拒收了视频，没有传上去。', false, null)
  if (!uploaded || !uploaded.ok) return fail('上传结果不明，没有再传。', true, null)
  const accepted = acceptUploadedVideoId({
    uploadedToAccountId: attempt.accountId,
    registeredAccountIds: [attempt.accountId],
    returnedVideoId: uploaded.videoId,
  })
  if (!accepted.ok) return fail(accepted.error, true, null)
  return confirmAndRemember(attempt, accepted.videoId, token, exec)
}

async function confirmAndRemember(attempt: VideoUploadAttempt, videoId: string, token: string, exec: VideoUploadExec) {
  const seen = await exec.readBack(attempt.accountId, videoId, token).catch(() => null)
  if (!seen || !seen.ok || seen.videoId !== videoId) return fail('回读还没在广告账户里看到这条视频，下次只回读。', true, videoId)
  const remembered = await exec.remember(attempt.workOrderId, videoId, attempt.accountId)
  if (!remembered.ok) return fail('视频传上去了，但工单没有记下编号。', true, videoId)
  return { ok: true, wrote: true, reason: '已传到广告账户，回读到同一条视频。', videoId: videoId as string | null }
}

function fail(reason: string, wrote: boolean, videoId: string | null) {
  return { ok: false, wrote, reason, videoId }
}

async function claim(sb: Sb, request: UploadRequest): Promise<AttemptRow | null> {
  const payload: VideoUploadAttempt = {
    status: 'writing', attemptId: randomUUID(), workOrderId: request.workOrderId,
    accountId: request.accountId, fileUrl: request.fileUrl, videoId: null, wrote: false,
  }
  const { data, error } = await sb.from('flywheel_actions').insert({
    client_id: request.clientId,
    flywheel: 'ads',
    action_type: VIDEO_UPLOAD_ACTION,
    execution_mode: 'third_party',
    vendor: 'meta',
    payload,
    expected_metric: null,
  }).select('id, created_at').single()
  const row = data as { id?: unknown; created_at?: unknown } | null
  if (error || typeof row?.id !== 'string') return null
  return { id: row.id, createdAt: typeof row.created_at === 'string' ? row.created_at : '', payload }
}

/** Cards left from before: they can no longer be confirmed, so close them. */
async function retireHeld(sb: Sb, clientId: string, rows: readonly AttemptRow[]): Promise<void> {
  for (const row of rows) {
    if (row.payload.status !== 'holding') continue
    await save(sb, clientId, row, { ...row.payload, status: 'failed', wrote: false, resultLine: '已改为自动上传，这张旧卡作废。' })
  }
}

async function save(sb: Sb, clientId: string, row: AttemptRow, payload: VideoUploadAttempt): Promise<boolean> {
  const patch: Record<string, unknown> = { payload }
  if (payload.status === 'executed') patch.executed_at = new Date().toISOString()
  const { error } = await sb.from('flywheel_actions').update(patch).eq('id', row.id).eq('client_id', clientId)
  return !error
}

async function rowsFor(sb: Sb, clientId: string, workOrderId: string): Promise<AttemptRow[] | null> {
  const { data, error } = await sb.from('flywheel_actions')
    .select('id, created_at, payload')
    .eq('client_id', clientId)
    .eq('action_type', VIDEO_UPLOAD_ACTION)
    .eq('payload->>workOrderId', workOrderId)
  if (error) return null
  return ((data ?? []) as Array<{ id?: unknown; created_at?: unknown; payload?: unknown }>).flatMap((row) => {
    if (typeof row.id !== 'string' || !row.payload || typeof row.payload !== 'object') return []
    const createdAt = typeof row.created_at === 'string' ? row.created_at : ''
    return [{ id: row.id, createdAt, payload: row.payload as VideoUploadAttempt }]
  })
}

function byAge(a: AttemptRow, b: AttemptRow): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}
