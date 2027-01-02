/**
 * A refused story keeps Facebook's own error in the run record, without any token in it.
 * The publish step here is the real adapter over a scripted fetcher: nothing touches the network.
 */
import { describe, expect, it, vi } from 'vitest'

import { PagePublishError } from '@/lib/meta/page-posts'
import { publishPagePhotoStory, publishPageVideoStory } from '@/lib/meta/page-stories'
import { storySweepLogSummary } from '@/lib/inngest/functions/story-lite-publish'

import { computeItemFingerprint } from '../fingerprint'
import { InMemoryLiteStore } from '../in-memory-store'
import { providerErrorDetail } from '../provider-error'
import { DEFAULT_SWEEP_CONFIG, runStorySweep, SweepInterruptedError, type SenderDeps } from '../sender'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

const NOW = new Date('2026-12-28T07:00:00.000Z')
const PAGE = '1234567890'
const TOKEN = 'EAAGpageToken1234567890+/abcDEF'

type Reply = { status: number; body: unknown }

function scripted(replies: Reply[]): typeof fetch {
  let index = 0
  return (async () => {
    const next = replies[index++]
    if (!next) throw new Error('unexpected extra request')
    return new Response(JSON.stringify(next.body), { status: next.status })
  }) as typeof fetch
}

async function sweep(
  publish: SenderDeps['publish'],
  tweak: (store: InMemoryLiteStore) => void = () => undefined,
  ids: string[] = ['item-1'],
) {
  const store = new InMemoryLiteStore()
  store.seedClient('client-1', { facebook_page_id: PAGE, client_status: 'active' })
  await store.insertPack({ id: 'p1', client_id: 'client-1', title: 'Week', now: NOW }, ids.map((id) => (
    {
      item_id: id, channel: 'facebook_story' as const, slot_at: NOW.toISOString(), media_kind: 'image' as const,
      media_url: 'https://cdn.example.com/a.jpg', media_sha256: 'a'.repeat(64), text_line: 'Hello',
      account_id: PAGE, source_ref: 'https://example.com/source',
    }
  )))
  const items = await store.getItems('p1', 'client-1')
  await store.authorizePack({
    packId: 'p1', clientId: 'client-1', byEmail: 'admin@example.com', byUserId: 'admin-1', now: NOW,
    expiresAt: new Date(NOW.getTime() + 7 * 86_400_000), contentHash: 'c'.repeat(64),
    fingerprints: Object.fromEntries(items.map((item) => [item.item_id, computeItemFingerprint(item)])),
  })
  const deps: SenderDeps = {
    now: NOW, store, switches: { live: true, clientIds: ['client-1'] }, config: DEFAULT_SWEEP_CONFIG,
    checkFile: async () => 'OK', blockedItems: async () => new Map(), getPageToken: async () => TOKEN,
    publish, emit: vi.fn(async () => undefined),
  }
  tweak(store)
  const summary = await runStorySweep(deps)
  return { store, summary, deps }
}

const photoPublish = (fetcher: typeof fetch): SenderDeps['publish'] => ({ item, pageToken }) =>
  publishPagePhotoStory({ pageId: item.account_id, pageAccessToken: pageToken, imageUrl: item.media_url, fetcher })

/** What the run log would hold: exactly what jsonb keeps. */
const logged = (summary: Awaited<ReturnType<typeof runStorySweep>>) => JSON.stringify(storySweepLogSummary(summary))

describe('run record keeps Facebook’s own error', () => {
  it('refused at publish: FAILED with status, code, subcode, message and step; never resent', async () => {
    const publish = vi.fn(photoPublish(scripted([
      { status: 200, body: { id: 'photo-9' } },
      { status: 400, body: { error: { message: 'Invalid parameter', code: 100, error_subcode: 33 } } },
    ])))
    const { store, summary, deps } = await sweep(publish)

    expect(summary.records[0]).toMatchObject({ outcome: 'FAILED', reason_code: 'PROVIDER_REJECTED' })
    expect(summary.records[0].provider_error).toMatchObject({ step: 'publish', http_status: 400, graph_code: 100, graph_subcode: 33 })
    expect(summary.records[0].provider_error?.message).toContain('Invalid parameter')
    expect(logged(summary)).toContain('Invalid parameter')
    expect(store.allItems()[0].status).toBe('FAILED')

    await runStorySweep(deps)
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('refused at upload: the step says upload', async () => {
    const { summary } = await sweep(photoPublish(scripted([
      { status: 400, body: { error: { message: 'Bad image', code: 324 } } },
    ])))
    expect(summary.records[0].provider_error).toMatchObject({ step: 'upload', graph_code: 324, graph_subcode: null })
  })

  it('unknown outcome and rate limit keep the error too, and keep their old statuses', async () => {
    const unknown = await sweep(photoPublish(scripted([
      { status: 500, body: { error: { message: 'Something went wrong', code: 1 } } },
    ])))
    expect(unknown.summary.records[0]).toMatchObject({ outcome: 'UNKNOWN_OUTCOME', reason_code: 'OUTCOME_UNKNOWN' })
    expect(unknown.summary.records[0].provider_error).toMatchObject({ step: 'upload', http_status: 500, graph_code: 1 })

    const limited = await sweep(photoPublish(scripted([
      { status: 400, body: { error: { message: 'Too many calls', code: 32 } } },
    ])))
    expect(limited.summary.records[0]).toMatchObject({ outcome: 'RETRY_LATER', reason_code: 'RATE_LIMITED' })
    expect(limited.summary.records[0].provider_error).toMatchObject({ graph_code: 32, message: expect.stringContaining('Too many calls') })
    expect(limited.store.allItems()[0].status).toBe('PENDING')
  })

  it('keeps a long message whole, with Facebook’s readable explanation and what was left behind', async () => {
    const long = "Unsupported post request. Object with ID '123456789012345' does not exist, cannot be loaded due to missing permissions, or does not support this operation"
    const { summary } = await sweep(photoPublish(scripted([
      { status: 200, body: { id: 'photo-9' } },
      { status: 400, body: { error: { message: long, code: 100, error_user_title: "Can't Read Files", error_user_msg: 'Your photo could not be uploaded.' } } },
    ])))
    const message = summary.records[0].provider_error?.message ?? ''
    expect(message).toContain('does not support this operation')
    expect(message).toContain("Can't Read Files: Your photo could not be uploaded.")
    expect(message).toContain('unpublished photo photo-9 left behind')
  })

  it('🔴 a later item breaking the sweep still leaves the refusal in the run record', async () => {
    const run = sweep(
      photoPublish(scripted([{ status: 400, body: { error: { message: 'Bad image', code: 324 } } }])),
      (store) => {
        const claim = store.claimItem.bind(store)
        store.claimItem = async (id, now) => {
          if (id === 'item-2') throw new Error('db blip')
          return claim(id, now)
        }
      },
      ['item-1', 'item-2'],
    )
    const error = await run.then(() => null, (e: unknown) => e as SweepInterruptedError)
    expect(error).toBeInstanceOf(SweepInterruptedError)
    expect(error?.message).toBe('db blip')
    expect(error?.records[0].provider_error).toMatchObject({ graph_code: 324 })
  })

  it('a sent story carries no provider_error', async () => {
    const { summary } = await sweep(async () => ({ postId: 'story-1' }))
    expect(summary.records[0].provider_error).toBeUndefined()
  })

  it('🔴 no token reaches the run record, whatever shape the message takes', async () => {
    const other = 'EAAB' + 'z'.repeat(20)
    const message = [
      `raw ${TOKEN}`, `encoded ${encodeURIComponent(TOKEN)}`, `other ${other}`,
      `Headers.append: "OAuth abc.def-123" is invalid`, `access_token=short123`,
      `https://cdn.example.com/a.jpg?sig=s3cr3t-sig`,
      `{"access_token":"quoted-short"}`, `123456789012345|AbCdEfGhIjKlMnOpQrStUvWx`, `https://user:pw12@x.co/a`,
    ].join(' ; ')
    const { summary } = await sweep(async () => {
      throw new PagePublishError(message, { certainty: 'rejected', httpStatus: 400 })
    })
    const text = logged(summary)
    for (const leak of [TOKEN, encodeURIComponent(TOKEN), other, 'abc.def-123', 'short123', 's3cr3t-sig', 'quoted-short', 'AbCdEfGhIjKlMnOpQrStUvWx', 'pw12']) {
      expect(text).not.toContain(leak)
    }
  })

  it('🔴 a token cut by the length limit leaves no half behind', () => {
    for (let pad = 100; pad < 170; pad += 1) {
      const { message } = providerErrorDetail(new Error(`${'x '.repeat(pad / 2)}${TOKEN}`), [TOKEN])
      expect(message).not.toContain('EAAGpage')
    }
  })

  it('a thrown value that is not an Error still gives a record', () => {
    expect(providerErrorDetail(undefined, [TOKEN])).toEqual({
      step: null, http_status: null, graph_code: null, graph_subcode: null, message: 'undefined',
    })
  })

  it.each([
    ['start', [] as Reply[]],
    ['upload', [{ status: 200, body: { video_id: '1', upload_url: 'https://rupload.facebook.com/x' } }]],
    ['finish', [
      { status: 200, body: { video_id: '1', upload_url: 'https://rupload.facebook.com/x' } },
      { status: 200, body: {} },
    ]],
  ])('video story tags the %s step', async (step, before) => {
    const fetcher = scripted([...before, { status: 400, body: { error: { message: 'nope', code: 100 } } }])
    await expect(
      publishPageVideoStory({ pageId: PAGE, pageAccessToken: TOKEN, videoUrl: 'https://cdn.example.com/v.mp4', fetcher }),
    ).rejects.toMatchObject({ step, graphCode: 100, certainty: 'rejected' })
  })
})
