import { describe, expect, it, vi } from 'vitest'
import { ASSET_UPLOAD_REFUSED } from '../admit-finished-asset'
import { admitThenUpload, uploadFinishedVideo, videoUploadState, type VideoUploadExec } from '../video-upload'

const FILE = 'https://files.example.test/bucket/renders/c/wo-1/final.mp4'
const REQUEST = { clientId: 'client-a', workOrderId: 'wo-1', accountId: 'act_1234567890', fileUrl: FILE }

interface Row { id: string; client_id: string; action_type: string; created_at: string; payload: Record<string, unknown>; executed_at?: string }

/** Just enough of the ledger table for select / insert / update. */
function ledger(rows: Row[] = [], fail: { read?: boolean; insert?: boolean } = {}) {
  const value = (row: Row, column: string) =>
    column.startsWith('payload->>') ? row.payload[column.slice(10)] : (row as unknown as Record<string, unknown>)[column]
  const from = () => {
    const filters: Array<(row: Row) => boolean> = []
    let patch: Record<string, unknown> | null = null
    let inserted: Row | null = null
    const query = {
      select: () => query,
      eq: (column: string, expected: unknown) => { filters.push((r) => value(r, column) === expected); return query },
      in: (column: string, list: unknown[]) => { filters.push((r) => list.includes(value(r, column))); return query },
      update: (next: Record<string, unknown>) => { patch = next; return query },
      insert: (next: Record<string, unknown>) => {
        if (!fail.insert) {
          inserted = { ...(next as unknown as Row), id: `row-${rows.length + 1}`, created_at: new Date().toISOString() }
          rows.push(inserted)
        }
        return query
      },
      single: async () => (inserted ? { data: inserted, error: null } : { data: null, error: { message: 'no' } }),
      then: (done: (result: unknown) => unknown) => {
        if (patch) {
          for (const row of rows.filter((r) => filters.every((f) => f(r)))) Object.assign(row, patch)
          return done({ error: null })
        }
        if (fail.read) return done({ data: null, error: { message: 'down' } })
        return done({ data: rows.filter((r) => filters.every((f) => f(r))), error: null })
      },
    }
    return query
  }
  return { rows, sb: { from } as never }
}

function held(status: string, extra: Record<string, unknown> = {}): Row {
  return {
    id: `old-${status}`, client_id: 'client-a', action_type: 'ads.video_upload_hold',
    created_at: status === 'writing' ? new Date().toISOString() : '2026-12-17T00:00:00Z',
    payload: { status, workOrderId: 'wo-1', accountId: REQUEST.accountId, fileUrl: FILE, wrote: false, ...extra },
  }
}

function exec(over: Partial<VideoUploadExec> = {}) {
  const upload = vi.fn<VideoUploadExec['upload']>(async () => ({ ok: true, videoId: '555' }))
  const remember = vi.fn<VideoUploadExec['remember']>(async () => ({ ok: true }))
  const value: VideoUploadExec = {
    currentFileUrl: async () => FILE, accountRegistered: async () => true, token: async () => 'tok',
    upload, readBack: async () => ({ ok: true, videoId: '555' }), remember, ...over,
  }
  return { value, upload, remember }
}

describe('uploading a film that passed the three checks', () => {
  it('uploads once, records it, and closes the old card rows', async () => {
    const book = ledger([held('holding')])
    const meta = exec()
    await expect(uploadFinishedVideo(book.sb, REQUEST, meta.value)).resolves.toEqual({ ok: true, videoId: '555', accountId: REQUEST.accountId })
    expect(meta.upload).toHaveBeenCalledTimes(1)
    expect(book.rows.map((r) => r.payload.status)).toEqual(['failed', 'executed'])
    expect(await videoUploadState(book.sb, 'wo-1')).toBe('none')
    // A second run only reads the same video back; it never sends the file again.
    await expect(uploadFinishedVideo(book.sb, REQUEST, meta.value)).resolves.toMatchObject({ ok: true, videoId: '555' })
    expect(meta.upload).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['another upload is in progress', [held('writing')], {}],
    ['a person had declined this file', [held('declined')], {}],
    ['the file was already sent', [held('failed', { wrote: true })], {}],
    ['the ledger cannot be read', [], { read: true }],
    ['the attempt cannot be recorded', [], { insert: true }],
  ])('does not upload when %s', async (_name, rows, fail) => {
    const book = ledger(rows as Row[], fail)
    const meta = exec()
    expect((await uploadFinishedVideo(book.sb, REQUEST, meta.value)).ok).toBe(false)
    expect(meta.upload).not.toHaveBeenCalled()
  })

  it.each([
    ['the film changed', { currentFileUrl: async () => `${FILE}?v=2` }],
    ['the account is not registered to the client', { accountRegistered: async () => false }],
    ['there is no ad authorisation', { token: async () => null }],
  ])('does not upload when %s', async (_name, over) => {
    const meta = exec(over)
    expect((await uploadFinishedVideo(ledger().sb, REQUEST, meta.value)).ok).toBe(false)
    expect(meta.upload).not.toHaveBeenCalled()
  })

  it('reads back again, without re-sending, when the account did not show the video yet', async () => {
    const book = ledger()
    let seen = false
    const meta = exec({ readBack: async () => (seen ? { ok: true, videoId: '555' } : { ok: false, error: 'x' }) })
    expect((await uploadFinishedVideo(book.sb, REQUEST, meta.value)).ok).toBe(false)
    expect(meta.remember).not.toHaveBeenCalled()
    seen = true
    await expect(uploadFinishedVideo(book.sb, REQUEST, meta.value)).resolves.toMatchObject({ ok: true, videoId: '555' })
    expect(meta.upload).toHaveBeenCalledTimes(1)
    expect(meta.remember).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the outcome is unknown', false, 1],
    ['Meta refused the file', true, 2],
  ])('sends again only when the file surely did not arrive: %s', async (_name, rejected, sends) => {
    const book = ledger()
    const upload = vi.fn<VideoUploadExec['upload']>(async () => ({ ok: false, error: 'x', rejected }))
    const meta = exec({ upload })
    await uploadFinishedVideo(book.sb, REQUEST, meta.value)
    await uploadFinishedVideo(book.sb, REQUEST, meta.value)
    expect(upload).toHaveBeenCalledTimes(sends)
  })

  it('does not stay stuck behind an interrupted attempt, and does not re-send that file', async () => {
    const stale = () => ledger([{ ...held('writing'), created_at: '2026-01-01T00:00:00Z' }])
    const meta = exec()
    expect((await uploadFinishedVideo(stale().sb, REQUEST, meta.value)).ok).toBe(false)
    expect(meta.upload).not.toHaveBeenCalled()
    expect(await videoUploadState(stale().sb, 'wo-1')).toBe('none')
    const newer = { ...REQUEST, fileUrl: `${FILE}?v=2` }
    expect((await uploadFinishedVideo(stale().sb, newer, exec({ currentFileUrl: async () => newer.fileUrl }).value)).ok).toBe(true)
  })

  it('counts a read failure as busy for the retry job', async () => {
    expect(await videoUploadState(ledger([], { read: true }).sb, 'wo-1')).toBe('busy')
    expect(await videoUploadState(ledger([held('holding')]).sb, 'wo-1')).toBe('waiting')
    expect(await videoUploadState(ledger([held('failed', { wrote: true, videoId: '555' })]).sb, 'wo-1')).toBe('waiting')
    expect(await videoUploadState(ledger([held('failed')]).sb, 'wo-1')).toBe('none')
  })

  it('uploads only when acceptance says the file has not been sent yet', async () => {
    const upload = vi.fn(async () => ({ ok: true as const, videoId: '9', accountId: 'act_1' }))
    await admitThenUpload({ admit: async () => ({ ok: false, status: 409, error: ASSET_UPLOAD_REFUSED }), upload })
    expect(upload).toHaveBeenCalledTimes(1)
    await admitThenUpload({ admit: async () => ({ ok: true, action: 'upload_disabled' }), upload })
    await admitThenUpload({ admit: async () => ({ ok: false, status: 424, error: 'no account' }), upload })
    expect(upload).toHaveBeenCalledTimes(1)
  })
})
