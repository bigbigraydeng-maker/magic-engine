import { describe, expect, it, vi } from 'vitest'
import { requestYouTubeGoPublic } from '../go-public-trigger'
import { receiptText } from '../receipt-text'

const click = {
  clientId: 'c1',
  nonce: '11111111-1111-4111-8111-111111111111',
  workOrderId: '22222222-2222-4222-8222-222222222222',
  clickedBy: 'pm@example.com',
  clickedAt: '2026-12-06T01:00:00.000Z',
}

describe('requestYouTubeGoPublic', () => {
  it('queues one event whose id is the click id, carrying who clicked and when', async () => {
    const send = vi.fn(async () => ({ event_ids: ['e1'] }))
    expect(await requestYouTubeGoPublic(click, { getChannelId: async () => 'UC_x', send })).toBe('queued')
    expect(send).toHaveBeenCalledWith({ id: `youtube-go-public:${click.nonce}`, name: 'youtube.go_public.requested', data: click })
  })

  it('a client without a bound YouTube channel is a silent no-op', async () => {
    const send = vi.fn()
    expect(await requestYouTubeGoPublic(click, { getChannelId: async () => null, send })).toBe('no_channel')
    expect(send).not.toHaveBeenCalled()
  })

  it('never throws: a queue or lookup failure is reported, the caller (Facebook) is untouched', async () => {
    const boom = vi.fn(async () => { throw new Error('inngest down') })
    expect(await requestYouTubeGoPublic(click, { getChannelId: async () => 'UC_x', send: boom })).toBe('queue_failed')
    expect(await requestYouTubeGoPublic(click, { getChannelId: async () => { throw new Error('db') }, send: vi.fn() })).toBe('queue_failed')
  })

  it.each([
    { nonce: 'not-a-uuid' },
    { workOrderId: 'x' },
    { clickedBy: '' },
    { clickedAt: 'yesterday' },
  ])('refuses a malformed click %j without sending', async (bad) => {
    const send = vi.fn()
    expect(await requestYouTubeGoPublic({ ...click, ...bad }, { getChannelId: async () => 'UC_x', send })).toBe('invalid')
    expect(send).not.toHaveBeenCalled()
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
      .toBe('七项检查没全过：画面上没有价格、已挂关联长视频，没发')
  })

  it('explains a failed private upload with its own reason', () => {
    expect(r({ reason: 'staging_not_ready', detail: { stagingReason: 'channel_mismatch' } })).toContain('要频道主人重新授权')
  })

  it('an unknown reason is still shown, never hidden', () => {
    expect(r({ reason: 'brand_new_reason' })).toBe('没发（brand_new_reason）')
  })
})
