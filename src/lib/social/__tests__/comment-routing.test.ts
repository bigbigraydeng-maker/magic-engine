import { describe, it, expect } from 'vitest'
import { routeComment, intentForNeedsHumanRow } from '../comment-routing'

describe('routeComment', () => {
  it('问价（中英文）→ human + guide_to_dm', () => {
    expect(routeComment({ category: 'question', comment_text: 'How much is this tour?' })).toEqual({
      route: 'human',
      intent: 'price',
      guide_to_dm: true,
    })
    expect(routeComment({ category: 'question', comment_text: '这个团多少钱？' })).toMatchObject({
      route: 'human',
      intent: 'price',
      guide_to_dm: true,
    })
    expect(routeComment({ category: 'question', comment_text: '团费怎么收' }).intent).toBe('price')
    expect(routeComment({ category: 'question', comment_text: '价钱多少' }).intent).toBe('price')
  })

  it('review examples: overcharged / worst / 导游态度', () => {
    // A disputed charge is a complaint about the writer's own payment, not a price question.
    expect(routeComment({ category: 'question', comment_text: 'Hi there, I was overcharged' }).intent).toBe(
      'complaint',
    )
    expect(
      routeComment({ category: 'other', comment_text: 'Thanks for nothing, worst experience ever' }).intent,
    ).toBe('complaint')
    expect(routeComment({ category: 'other', comment_text: '你好，你们导游态度很差' }).intent).toBe(
      'complaint',
    )
  })

  it('退款 / 改单 / 投诉 → human', () => {
    expect(routeComment({ category: 'question', comment_text: 'I need a refund please' }).intent).toBe(
      'refund',
    )
    expect(routeComment({ category: 'other', comment_text: '想改一下出发日期' }).intent).toBe(
      'booking_change',
    )
    expect(routeComment({ category: 'complaint', comment_text: 'Terrible service' }).intent).toBe(
      'complaint',
    )
    expect(routeComment({ category: 'complaint', comment_text: '我要投诉' }).intent).toBe('complaint')
    expect(routeComment({ category: 'question', comment_text: '想退团' }).intent).toBe('refund')
    expect(routeComment({ category: 'question', comment_text: 'please cancel my booking' }).intent).toBe(
      'refund',
    )
    expect(routeComment({ category: 'other', comment_text: 'ripoff total waste of money' }).intent).toBe(
      'complaint',
    )
    expect(routeComment({ category: 'other', comment_text: 'not happy with payment process' }).intent).toBe(
      'complaint',
    )
  })

  it('词形变化：refunds / refunded / cancelled / scammed / charges', () => {
    expect(routeComment({ category: 'question', comment_text: 'I want refunds' }).intent).toBe('refund')
    expect(routeComment({ category: 'question', comment_text: 'I was refunded yesterday' }).intent).toBe(
      'refund',
    )
    expect(routeComment({ category: 'question', comment_text: 'My trip was cancelled' }).intent).toBe('refund')
    expect(routeComment({ category: 'other', comment_text: 'We got scammed' }).intent).toBe('complaint')
    expect(routeComment({ category: 'question', comment_text: 'What are the charges?' }).intent).toBe('price')
  })

  it('英文子串误伤：accurate / costume / ideal 不判成问价', () => {
    expect(routeComment({ category: 'other', comment_text: 'Your info was accurate' }).intent).not.toBe(
      'price',
    )
    expect(routeComment({ category: 'other', comment_text: 'Nice costume party photo' }).intent).not.toBe(
      'price',
    )
    expect(routeComment({ category: 'other', comment_text: 'This is ideal for us' }).intent).not.toBe('price')
  })

  it('行程 / 签证 / 怎么报名 / 问候 → auto_ok', () => {
    expect(routeComment({ category: 'question', comment_text: 'What is the itinerary for day 2?' }).route).toBe(
      'auto_ok',
    )
    expect(routeComment({ category: 'question', comment_text: '需要签证吗' }).intent).toBe('faq_visa')
    expect(routeComment({ category: 'question', comment_text: '怎么报名这个团' }).intent).toBe(
      'faq_signup',
    )
    expect(routeComment({ category: 'praise', comment_text: 'Hello, looks great!' }).intent).toBe('greeting')
    expect(routeComment({ category: 'question', comment_text: '你好' }).route).toBe('auto_ok')
  })

  it('纯夸奖 → auto_ok praise；夸奖里带问价/投诉仍 human；agenda 算问行程', () => {
    expect(routeComment({ category: 'praise', comment_text: 'This is best' })).toMatchObject({
      route: 'auto_ok',
      intent: 'praise',
    })
    expect(routeComment({ category: 'praise', comment_text: 'Love it, how much per person?' }).route).toBe('human')
    expect(routeComment({ category: 'praise', comment_text: 'Great but I want a refund' }).intent).toBe('refund')
    expect(routeComment({ category: 'praise', comment_text: '👍👍' }).route).toBe('human')
    expect(routeComment({ category: 'question', comment_text: "What's the exact agenda please" }).intent).toBe(
      'faq_itinerary',
    )
  })

  it('问 cost 算问价，交给人', () => {
    expect(routeComment({ category: 'question', comment_text: 'All inclusive cost please?' })).toMatchObject({
      route: 'human', intent: 'price', guide_to_dm: true,
    })
    expect(routeComment({ category: 'question', comment_text: 'What does it cost?' }).intent).toBe('price')
    expect(routeComment({ category: 'other', comment_text: 'We went to the Gold Coast' }).intent).toBe('unknown')
  })

  it('空文本、纯表情、判不出 → human', () => {
    expect(routeComment({ category: 'other', comment_text: '' }).route).toBe('human')
    expect(routeComment({ category: 'other', comment_text: '   ' }).intent).toBe('unknown')
    expect(routeComment({ category: 'other', comment_text: '😀👍🔥' }).route).toBe('human')
    expect(routeComment({ category: 'other', comment_text: 'random gibberish xyzzy' }).route).toBe(
      'human',
    )
  })
})

describe('routeComment: complaint, refund and booking change are decided before price', () => {
  // Each of these uses price words, or none of the older keywords, and each must reach a person.
  const HUMAN_ONLY: Array<[string, 'complaint' | 'refund' | 'booking_change']> = [
    ['Why was I charged twice for my deposit?', 'complaint'],
    ['I was overcharged, please explain', 'complaint'],
    ['You charged me twice', 'complaint'],
    ['I got double charged for the single supplement', 'complaint'],
    ['I expect compensation for this', 'complaint'],
    ['Can I cancel?', 'refund'],
    ['My tour got canceled', 'refund'],
    ['We are cancelling', 'refund'],
    ['Thinking of canceling, what is the fee?', 'refund'],
    ['Will you reimburse the deposit?', 'refund'],
    ['Can I change the date of my booking?', 'booking_change'],
    ['Need to change my date', 'booking_change'],
    ['postpone', 'booking_change'],
    ['Can we postpone? How much does that cost?', 'booking_change'],
    ['Please move my booking to May', 'booking_change'],
    ['能退吗', 'refund'],
    ['退吗', 'refund'],
    ['到底退不退', 'refund'],
    ['订金可以退吗多少钱', 'refund'],
    ['可以改日期吗', 'booking_change'],
    ['想改时间', 'booking_change'],
    ['我想延期', 'booking_change'],
    ['能换日期吗，费用多少', 'booking_change'],
  ]

  it.each(HUMAN_ONLY)('%j is %s, whatever the classifier called it', (text, intent) => {
    for (const category of ['question', 'praise', 'other', 'complaint', null]) {
      const routed = routeComment({ category, comment_text: text })
      expect(routed).toMatchObject({ route: 'human', guide_to_dm: false })
      // A complaint category is itself a complaint; otherwise the wording decides.
      expect(routed.intent).toBe(category === 'complaint' && intent === 'complaint' ? 'complaint' : intent)
    }
  })

  it('retired (退休) is not a refund, and plain price questions are still price questions', () => {
    expect(routeComment({ category: 'praise', comment_text: '退休后第一次出国，太开心了' }).intent).toBe('praise')
    expect(routeComment({ category: 'question', comment_text: 'What are the charges?' }).intent).toBe('price')
    expect(routeComment({ category: 'question', comment_text: 'Is there a deposit?' }).intent).toBe('price')
    expect(routeComment({ category: 'question', comment_text: '团费多少' }).intent).toBe('price')
  })
})

describe('intentForNeedsHumanRow', () => {
  it('needs_human=true 且关键词 auto_ok → unknown', () => {
    expect(
      intentForNeedsHumanRow({
        category: 'question',
        comment_text: '你好，这个行程包含什么？',
        needs_human: true,
      }),
    ).toBe('unknown')
  })
})
