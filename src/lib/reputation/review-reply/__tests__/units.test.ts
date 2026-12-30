import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReplyReviewCapability } from '@/lib/capabilities/reputation/reply-review'
import { listGbpReviews, parseGbpReview, reviewBelongsToLocation } from '@/lib/gbp/reviews'
import { parseReviewReplyConfig, isReviewReplyKilled, DEFAULT_REVIEW_REPLY_CONFIG } from '../config'
import { buildSystemPrompt, draftReply, parseDraft, templateReply, type ReviewReplyLlm } from '../draft'
import { policyModesFor } from '../policy'
import { checkReplyText } from '../rules'
import { fakeGoogle, LOCATION, review } from './fake-google'

afterEach(() => vi.unstubAllGlobals())

describe('文字检查', () => {
  it.each([
    'Thank you Sam, we really appreciate your kind words.',
    'Thanks for the 5 star review! Glad the oak boards suited your 1990s home.',
    '谢谢您的好评，很高兴您喜欢这款颜色。',
  ])('正常的回复能过：%s', (text) => expect(checkReplyText(text)).toEqual([]))

  it.each([
    'See https://example.com', 'Visit acme.com.au', 'Email us at a@b.co', 'Call 0412 345 678', 'Call +61 4 1234 5678',
    'It costs $20', 'Get 10% next time', 'We will refund you', 'Here is a discount', '我们可以退款给您', 'We guarantee it',
    'Covered by warranty', 'Hi [Name], thanks', '', 'word '.repeat(101),
  ])('不该自动发的会被拦：%s', (text) => expect(checkReplyText(text)).not.toEqual([]))

  it('客户不许说的词不分大小写', () => {
    expect(checkReplyText('Glad the INSTALLATION went well', ['install'])).toHaveLength(1)
  })

  it('自带的通用回复全部过得了检查', () => {
    for (const rating of [1, 3, 4, 5]) for (const id of ['a', 'b', 'c']) {
      expect(checkReplyText(templateReply(review(id, rating, null)))).toEqual([])
    }
  })
})

describe('设置', () => {
  it('没有行、认不出的档位 = 关；自动线不会低于 4 星', () => {
    expect(parseReviewReplyConfig(null).mode).toBe('off')
    expect(parseReviewReplyConfig({ mode: 'yes' }).mode).toBe('off')
    expect(parseReviewReplyConfig({ mode: 'auto', auto_min_rating: 1 }).autoMinRating).toBe(4)
  })
  it('三档对应的放行规则', () => {
    expect(Object.values(policyModesFor('off'))).toEqual(['deny', 'deny'])
    expect(Object.values(policyModesFor('draft'))).toEqual(['require_approval', 'deny'])
    expect(Object.values(policyModesFor('auto'))).toEqual(['require_approval', 'auto_approve'])
  })
  it('总刹车', () => {
    expect(isReviewReplyKilled({ REVIEW_REPLY_KILL: '1' } as unknown as NodeJS.ProcessEnv)).toBe(true)
    expect(isReviewReplyKilled({} as NodeJS.ProcessEnv)).toBe(false)
  })
})

describe('写回复', () => {
  const llm = (text: string) => vi.fn(async () => ({ text, cost_usd: 0.001 })) as unknown as ReviewReplyLlm
  const args = (text: string | null) => ({ brandName: 'Acme', review: review('a', 5, text), config: DEFAULT_REVIEW_REPLY_CONFIG })

  it('只打星没写字：不花模型的钱，直接用通用回复', async () => {
    const fn = llm('{}')
    expect(await draftReply(args(null), fn)).toMatchObject({ personReasons: [], costUsd: 0 })
    expect(fn).not.toHaveBeenCalled()
  })
  it('两遍都带网址：换成通用回复并交给人', async () => {
    const fn = llm('{"reply":"See www.acme.com","needs_person":false}')
    const draft = await draftReply(args('Good'), fn)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(draft.personReasons).toHaveLength(1)
    expect(draft.text).not.toContain('acme.com')
  })
  it('模型出错：通用回复，交给人', async () => {
    const draft = await draftReply(args('Good'), (async () => { throw new Error('down') }) as unknown as ReviewReplyLlm)
    expect(draft.personReasons).toHaveLength(1)
  })
  it('没明说不用人看，就当要人看', () => {
    expect(parseDraft('{"reply":"Thanks"}')?.needsPerson).toBe(true)
    expect(parseDraft('not json')).toBeNull()
  })
  it('客户的注意事项和禁用词会告诉模型', () => {
    const prompt = buildSystemPrompt('Acme', { ...DEFAULT_REVIEW_REPLY_CONFIG, notes: 'We only supply', forbiddenPhrases: ['install'] })
    expect(prompt).toContain('We only supply')
    expect(prompt).toContain('install')
  })
})

describe('读 Google', () => {
  it('评价必须属于这家门店', () => {
    expect(reviewBelongsToLocation(`${LOCATION}/reviews/a`, LOCATION)).toBe(true)
    expect(reviewBelongsToLocation('accounts/1/locations/22/reviews/a', LOCATION)).toBe(false)
    expect(reviewBelongsToLocation(`${LOCATION}/reviews/../../3/reviews/a`, LOCATION)).toBe(false)
  })
  it('星级和回复读得对；匿名不留名字', () => {
    expect(parseGbpReview({
      name: `${LOCATION}/reviews/a`, starRating: 'FOUR', createTime: 't', reviewer: { displayName: 'A Google user', isAnonymous: true },
      reviewReply: { comment: 'Thanks' },
    })).toMatchObject({ rating: 4, author: null, reply: { comment: 'Thanks' } })
  })
  it('翻页；读到窗口外就停', async () => {
    const row = (id: string, updateTime: string) => ({ name: `${LOCATION}/reviews/${id}`, starRating: 'FIVE', createTime: updateTime, updateTime })
    const pages = [
      { reviews: [row('a', '2026-12-29T00:00:00Z')], nextPageToken: 'p2' },
      { reviews: [row('b', '2026-12-20T00:00:00Z'), row('c', '2026-01-01T00:00:00Z')], nextPageToken: 'p3' },
    ]
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pages.shift())))
    vi.stubGlobal('fetch', fetchMock)
    const out = await listGbpReviews(LOCATION, 't', { since: new Date('2026-12-01T00:00:00Z') })
    expect(out.ok && out.value.reviews.map((r) => r.name.slice(-1))).toEqual(['a', 'b'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
  it('没批准（403）不当成没有评价', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })))
    expect(await listGbpReviews(LOCATION, 't', { since: new Date(0) })).toMatchObject({ ok: false, reason: 'not_allowed' })
  })
})

describe('撤回', () => {
  const input = { review_name: `${LOCATION}/reviews/a`, review_update_time: '2026-12-28T00:00:00Z', reply_text: 'Thanks' }
  const step = { ctx: { clientId: 'c' }, runInput: input } as never
  async function undo(online: string | null, prior: Record<string, Record<string, unknown>>) {
    const google = fakeGoogle([review('a', 5, 'Good', { reply: online ? { comment: online, updateTime: null } : null })])
    const cap = createReplyReviewCapability('reputation.reply_review', google.deps)
    return { result: await cap.rollback!(step, prior), writes: google.writes }
  }
  it('是我们发的那段：删掉', async () => {
    const { result, writes } = await undo('Thanks', { publish: { already_present: false } })
    expect(result.ok).toBe(true)
    expect(writes).toHaveLength(1)
  })
  it.each([
    ['线上已换成别人写的', 'Owner reply', { publish: { already_present: false } }],
    ['本来就在，不是我们发的', 'Thanks', { publish: { already_present: true } }],
    ['没发出过', 'Thanks', {}],
  ])('%s：不动', async (_n, online, prior) => {
    const { result, writes } = await undo(online, prior as Record<string, Record<string, unknown>>)
    expect(result).toMatchObject({ ok: true, rollbackKind: 'noop' })
    expect(writes).toEqual([])
  })
})
