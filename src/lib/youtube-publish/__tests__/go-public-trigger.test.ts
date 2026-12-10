import { describe, expect, it, vi } from 'vitest'
import { createPromoteYouTube, QUEUE_SEND_TIMEOUT_MS, recordScheduledNoClick, requestYouTubeGoPublic, type GoPublicTriggerDeps } from '../go-public-trigger'
import { YOUTUBE_NOTIFY_TIMEOUT_MS } from '@/lib/factory/publish/promote/action'
import { readYouTubeOutlet } from '../outlet'
import { receiptText } from '../receipt-text'
import type { ReceiptRow } from '../store'

const CH = 'UCxxxxxxxxxxxxxxxxxxxxxx'
const click = {
  clientId: 'c1',
  nonce: '11111111-1111-4111-8111-111111111111',
  workOrderId: '22222222-2222-4222-8222-222222222222',
  clickedBy: 'pm@example.com',
  clickedAt: '2026-12-06T01:00:00.000Z',
}

function harness(outlet: { connected: boolean; channelId: string | null } | Error, opts: { sendFails?: boolean; receiptFails?: boolean } = {}) {
  const receipts: ReceiptRow[] = []
  const logs: string[] = []
  const send = vi.fn(async () => {
    if (opts.sendFails) throw new Error('INNGEST_EVENT_SEND_FAILED:500')
    return { event_ids: ['e1'] }
  })
  const deps: GoPublicTriggerDeps = {
    outlet: async () => { if (outlet instanceof Error) throw outlet; return outlet },
    send,
    saveReceipt: async (r) => { if (opts.receiptFails) throw new Error('db down'); receipts.push(r) },
    log: (m) => { logs.push(m) },
  }
  return { deps, send, receipts, logs }
}

describe('requestYouTubeGoPublic (person confirmed, authorization claimed)', () => {
  it('connected outlet: queues one event whose id is the click id, carrying who clicked and when; no extra receipt', async () => {
    const h = harness({ connected: true, channelId: CH })
    expect(await requestYouTubeGoPublic(click, h.deps)).toBe('queued')
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.send).toHaveBeenCalledWith({ id: `youtube-go-public:${click.nonce}`, name: 'youtube.go_public.requested', data: click })
    expect(h.receipts).toEqual([])
  })

  it('a client with no YouTube channel bound is a silent no-op (other clients stay exactly as they were)', async () => {
    const h = harness({ connected: false, channelId: null })
    expect(await requestYouTubeGoPublic(click, h.deps)).toBe('no_channel')
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([])
  })

  it('channel bound but no live authorization for it: not queued, a receipt says so', async () => {
    const h = harness({ connected: false, channelId: CH })
    expect(await requestYouTubeGoPublic(click, h.deps)).toBe('not_connected')
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([expect.objectContaining({
      clientId: 'c1', channelId: CH, stage: 'public_step', status: 'blocked', reason: 'outlet_not_connected', noPublish: true,
      workOrderId: click.workOrderId, authorizationNonce: click.nonce, authorizedBy: click.clickedBy,
    })])
  })

  it('queue failure: never throws, written into a YouTube receipt', async () => {
    const h = harness({ connected: true, channelId: CH }, { sendFails: true })
    expect(await requestYouTubeGoPublic(click, h.deps)).toBe('queue_failed')
    expect(h.receipts).toEqual([expect.objectContaining({ status: 'failed', reason: 'queue_failed', channelId: CH, noPublish: true, workOrderId: click.workOrderId })])
    expect(h.receipts[0].detail).toMatchObject({ step: 'queue', error: expect.stringContaining('INNGEST_EVENT_SEND_FAILED') })
  })

  it('configuration unreadable: never throws, not queued, receipt with an unknown channel', async () => {
    const h = harness(new Error('db'))
    expect(await requestYouTubeGoPublic(click, h.deps)).toBe('queue_failed')
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([expect.objectContaining({ status: 'failed', reason: 'queue_failed', channelId: 'unknown' })])
  })

  it('even the receipt write failing resolves quietly (only a log line)', async () => {
    const h = harness({ connected: true, channelId: CH }, { sendFails: true, receiptFails: true })
    await expect(requestYouTubeGoPublic(click, h.deps)).resolves.toBe('queue_failed')
    expect(h.logs.join('\n')).toContain('receipt not written')
  })

  it.each([
    { nonce: 'not-a-uuid' },
    { workOrderId: 'x' },
    { clickedBy: '' },
    { clickedAt: 'yesterday' },
  ])('refuses a malformed click %j without sending', async (bad) => {
    const h = harness({ connected: true, channelId: CH })
    expect(await requestYouTubeGoPublic({ ...click, ...bad }, h.deps)).toBe('invalid')
    expect(h.send).not.toHaveBeenCalled()
  })
})

describe('recordScheduledNoClick (a scheduled go-public ran, nobody clicked)', () => {
  const run = { clientId: 'c1', workOrderId: click.workOrderId, requestId: 'fb-req-1', by: 'pm@example.com', at: '2026-12-06T05:00:00.000Z' }

  it('never queues YouTube; leaves one "scheduled, nobody clicked" receipt', async () => {
    const h = harness({ connected: true, channelId: CH })
    expect(await recordScheduledNoClick(run, h.deps)).toBe('recorded')
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([expect.objectContaining({ status: 'blocked', reason: 'scheduled_no_click', channelId: CH, noPublish: true, workOrderId: run.workOrderId })])
    expect(h.receipts[0].authorizedBy).toBeUndefined() // no YouTube authorization exists for this
    expect(h.receipts[0].detail).toEqual({ facebookRequestId: 'fb-req-1', weekCardGrantedBy: 'pm@example.com', ranAt: run.at })
  })

  it('clients without a channel get nothing written', async () => {
    const h = harness({ connected: false, channelId: null })
    expect(await recordScheduledNoClick(run, h.deps)).toBe('no_channel')
    expect(h.receipts).toEqual([])
  })
})

describe('createPromoteYouTube (the port the promote action calls)', () => {
  it('personConfirmed queues with the Facebook claim id as the click id', async () => {
    const h = harness({ connected: true, channelId: CH })
    await createPromoteYouTube(h.deps).personConfirmed({ clientId: 'c1', workOrderId: click.workOrderId, requestId: click.nonce, by: click.clickedBy, at: click.clickedAt })
    expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ id: `youtube-go-public:${click.nonce}`, data: click }))
  })

  it('scheduledRan without the week card\'s nod never queues (only the "did not follow" receipt)', async () => {
    const h = harness({ connected: true, channelId: CH })
    await createPromoteYouTube(h.deps).scheduledRan({ clientId: 'c1', workOrderId: click.workOrderId, requestId: 'r', by: 'a@b.c', at: click.clickedAt, weekCard: null })
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([expect.objectContaining({ reason: 'scheduled_no_click' })])
  })

  it('neither method rejects, whatever breaks underneath', async () => {
    const h = harness(new Error('db'), { receiptFails: true })
    const port = createPromoteYouTube(h.deps)
    await expect(port.personConfirmed({ clientId: 'c1', workOrderId: click.workOrderId, requestId: click.nonce, by: 'a', at: click.clickedAt })).resolves.toBeUndefined()
    await expect(port.scheduledRan({ clientId: 'c1', workOrderId: click.workOrderId, requestId: 'r', by: 'a', at: click.clickedAt, weekCard: null })).resolves.toBeUndefined()
    await expect(port.scheduledRan({ clientId: 'c1', workOrderId: click.workOrderId, requestId: click.nonce, by: 'a', at: click.clickedAt, weekCard: nod })).resolves.toBeUndefined()
  })
})

const nod = { weekCardRunId: 'week-card-run-1', approvedBy: 'pm@example.com', approvedAt: '2026-12-04T03:00:00.000Z' }

describe('scheduledRan under the week card\'s nod (PM 2026-12-07 「跟」)', () => {
  const run = { clientId: 'c1', workOrderId: click.workOrderId, requestId: click.nonce, by: 'pm@example.com', at: '2026-12-14T05:00:00.000Z', weekCard: nod }

  it('queues ONE go-public whose id is the run id, from the week card clicker, dated at the run, labelled week card', async () => {
    const h = harness({ connected: true, channelId: CH })
    await createPromoteYouTube(h.deps).scheduledRan(run)
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(h.send).toHaveBeenCalledWith({
      id: `youtube-go-public:${click.nonce}`,
      name: 'youtube.go_public.requested',
      data: {
        clientId: 'c1', nonce: click.nonce, workOrderId: click.workOrderId, clickedBy: 'pm@example.com', clickedAt: run.at,
        weekCard: { cardRunId: 'week-card-run-1', approvedAt: nod.approvedAt },
      },
    })
    expect(h.receipts).toEqual([])
  })

  it('YouTube disconnected at the hour: not queued; the receipt is labelled as the week card run', async () => {
    const h = harness({ connected: false, channelId: CH })
    await createPromoteYouTube(h.deps).scheduledRan(run)
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([expect.objectContaining({ reason: 'outlet_not_connected', authorizedBy: 'pm@example.com' })])
    expect(h.receipts[0].detail).toEqual({ authorizationBasis: 'week_card', weekCardRunId: 'week-card-run-1' })
  })

  it('a queue failure keeps the week card label in its receipt', async () => {
    const h = harness({ connected: true, channelId: CH }, { sendFails: true })
    await createPromoteYouTube(h.deps).scheduledRan(run)
    expect(h.receipts[0].detail).toMatchObject({ authorizationBasis: 'week_card', step: 'queue' })
    expect(receiptText({ stage: 'public_step', status: 'failed', reason: 'queue_failed', detail: h.receipts[0].detail ?? null })).toContain('到点 YouTube 没排上')
  })

  it('a client with no channel bound: nothing queued, nothing written', async () => {
    const h = harness({ connected: false, channelId: null })
    await createPromoteYouTube(h.deps).scheduledRan(run)
    expect(h.send).not.toHaveBeenCalled()
    expect(h.receipts).toEqual([])
  })
})

describe('readYouTubeOutlet (truly connected = channel bound + live authorization for exactly that channel)', () => {
  it.each([
    { channel: null, active: [{ id: 'k1', account_id: CH }], want: { connected: false, channelId: null } },
    { channel: CH, active: [], want: { connected: false, channelId: CH } },
    { channel: CH, active: [{ id: 'k1', account_id: 'UCotherotherotherother12' }], want: { connected: false, channelId: CH } },
    { channel: CH, active: [{ id: 'k0', account_id: 'UCotherotherotherother12' }, { id: 'k1', account_id: CH }], want: { connected: true, channelId: CH } },
  ])('%j', async ({ channel, active, want }) => {
    const listActive = vi.fn(async () => active)
    expect(await readYouTubeOutlet('c1', { getChannelId: async () => channel, listActive })).toEqual(want)
    if (!channel) expect(listActive).not.toHaveBeenCalled()
  })
})

describe('receiptText', () => {
  const r = (over: Partial<Parameters<typeof receiptText>[0]>) => receiptText({ stage: 'public_step', status: 'blocked', reason: null, detail: null, ...over })

  it('published only says public when the receipt is published', () => {
    expect(r({ status: 'published' })).toBe('已公开，YouTube 读回确认是公开')
    expect(r({ status: 'failed', reason: 'status_unknown' })).toContain('读回不是公开')
  })

  it('names every blocking gate in plain words', () => {
    expect(r({ reason: 'gates_not_passed', detail: { blockingGates: [{ id: 'no_price_on_screen' }, { id: 'linked_long_video_saved' }] } }))
      .toBe('七项检查有 2 项没过：「画面上没有价格」「已挂关联长视频」，没发')
  })

  it('explains a failed private upload with its own reason', () => {
    expect(r({ reason: 'staging_not_ready', detail: { stagingReason: 'channel_mismatch' } })).toContain('要频道主人重新授权')
  })

  it('the three "not sent" reasons of the click hook read in plain words', () => {
    expect(r({ status: 'failed', reason: 'queue_failed' })).toContain('YouTube 这一下没排上')
    expect(r({ reason: 'outlet_not_connected' })).toContain('YouTube 授权断了')
    expect(r({ reason: 'scheduled_no_click' })).toContain('到点自动公开')
  })

  it('a gate check made before any upload says nothing was uploaded and Facebook is unaffected', () => {
    expect(r({ stage: 'staging', reason: 'gates_not_passed', detail: { preflight: true, blockingGates: [{ id: 'no_price_on_screen' }] } }))
      .toBe('上传前检查有 1 项没过：「画面上没有价格」，YouTube 没传也没发；Facebook 照常')
  })

  it('a film matching no documentary says why and which places have one', () => {
    const text = r({ stage: 'staging', reason: 'no_matching_documentary', detail: { preflight: true, documentary: { kind: 'none', reason: 'no_place_in_title', places: ['harbour', 'lake'] } } })
    expect(text).toBe('对不上纪录片：片名里没有有纪录片的城市（有纪录片的：harbour、lake），YouTube 不传也不发；Facebook 照常')
    expect(r({ stage: 'staging', reason: 'no_matching_documentary', detail: { documentary: { kind: 'none', reason: 'ambiguous_place', places: [] } } })).toContain('不替人挑')
  })

  it('a private copy says whether its documentary is linked yet', () => {
    expect(r({ stage: 'staging', status: 'staged', detail: { documentary: { key: 'harbour-after-dark' } } }))
      .toBe('已私享上传，等在 YouTube 工作室挂纪录片 harbour-after-dark；挂好前不能公开')
    expect(r({ stage: 'staging', status: 'staged', detail: { documentary: { key: 'harbour-after-dark' }, long_video_link: { url: 'x' } } }))
      .toBe('已私享上传，纪录片已挂好，等点公开')
    expect(r({ stage: 'staging', status: 'staged', detail: {} })).toBe('已私享上传，还没公开')
  })

  it('a click on a film with no private copy says nothing was uploaded and what comes first', () => {
    expect(r({ reason: 'not_staged' })).toContain('还没私享上传')
    expect(r({ reason: 'not_staged' })).toContain('挂好纪录片')
    expect(r({ stage: 'staging', reason: 'outlet_not_connected' })).toContain('YouTube 授权断了')
  })

  it('a click on a film whose upload was stopped or is still running names that, not "upload first"', () => {
    const staging = (status: string, reason: string | null, detail: Record<string, unknown> | null = null) => ({ staging: { status, reason, detail } })
    expect(r({ reason: 'not_staged', detail: staging('blocked', 'no_matching_documentary', { documentary: { kind: 'none', reason: 'no_place_in_title', places: ['harbour'] } }) }))
      .toBe('对不上纪录片：片名里没有有纪录片的城市（有纪录片的：harbour），YouTube 不传也不发；Facebook 照常')
    expect(r({ reason: 'not_staged', detail: staging('pending', null) })).toBe('私享上传还没传完，这次点公开 YouTube 没发；Facebook 照常')
    expect(r({ reason: 'not_staged', detail: staging('blocked', 'work_order_not_approved') })).toBe('这条片不在可发状态，或找不到成片文件；Facebook 照常')
    expect(r({ reason: 'not_staged', detail: staging('staged', null) })).toContain('还没私享上传')
    expect(r({ reason: 'not_staged', detail: { staging: 'junk' } })).toContain('还没私享上传')
  })

  it('a pre-upload gate failure on a film that also matches no documentary says both', () => {
    expect(r({ stage: 'staging', reason: 'gates_not_passed', detail: { preflight: true, blockingGates: [{ id: 'no_price_on_screen' }], documentary: { kind: 'none', reason: 'no_place_in_title' } } }))
      .toBe('上传前检查有 1 项没过：「画面上没有价格」（也对不上纪录片），YouTube 没传也没发；Facebook 照常')
  })

  it('a click the background job could not find in the Facebook record says so, nothing uploaded', () => {
    expect(r({ reason: 'click_not_found' })).toContain('核对不到这次点击')
  })

  it('never promises a retry button that does not exist (each film has one YouTube chance per click)', () => {
    for (const reason of ['thumbnail_missing', 'queue_failed', 'click_not_found', 'gates_not_passed', 'authorization_invalid']) {
      expect(r({ reason })).not.toMatch(/再点一次|过几分钟再点/)
    }
  })

  it('an unknown reason is still shown, never hidden', () => {
    expect(r({ reason: 'brand_new_reason' })).toBe('没发（brand_new_reason）')
  })
})

describe('time limits', () => {
  it('the queue call gives up before the promote action stops waiting, so a slow queue ends as a receipt', () => {
    expect(QUEUE_SEND_TIMEOUT_MS).toBeLessThan(YOUTUBE_NOTIFY_TIMEOUT_MS)
  })
})
