import { describe, it, expect } from 'vitest'
import { asksAboutSingleTravel, asksInWords, routeComment, intentForNeedsHumanRow } from '../comment-routing'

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
    // No "my deposit" next to it: the "charged twice" wording alone decides.
    ['They charged twice for the same seat', 'complaint'],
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

describe('routeComment: money on the writer\'s own booking is not a price enquiry', () => {
  const handedOff = (text: string) => {
    for (const category of ['question', 'praise', 'other', null]) {
      expect(routeComment({ category, comment_text: text })).toEqual({ route: 'human', intent: 'complaint', guide_to_dm: false })
    }
  }

  // The four comments the reviewer got a price answer for.
  it.each([
    'Still waiting for my deposit to come back',
    'We paid in full and heard nothing',
    '我已经付了定金，能换到四月那团吗',
    '付了钱没人理',
  ])('%j is handed to a person', (text) => {
    handedOff(text)
  })

  // Each marker, next to price wording.
  it.each([
    ['my deposit', 'Any news on my deposit?'],
    ['my payment', 'Did you get my payment?'],
    ['my booking', 'Is there a fee on my booking?'],
    ['our deposit', 'When is our deposit due?'],
    ['our booking', 'How much is left on our booking?'],
    ['come back', 'When does the deposit come back?'],
    ['still waiting', 'Still waiting on the quote you promised'],
    ['heard nothing', 'Asked about the price twice and heard nothing'],
    ['我的', '我的团费交到哪里'],
    ['交了', '团费交了，然后呢'],
  ])('"%s" next to price wording: %j is handed to a person', (_marker, text) => {
    handedOff(text)
  })

  // "I have paid" already says money changed hands; it needs no price word next to it.
  it.each([
    ['we paid', 'We paid last week'],
    ['I paid', 'I paid on Monday'],
    ['paid in full', 'Paid in full back in May'],
    ['已经付', '已经付过了'],
    ['付了', '上周付了'],
  ])('"%s" on its own: %j is handed to a person', (_marker, text) => {
    handedOff(text)
  })

  it('a price question with no such marker is still a plain price question', () => {
    for (const text of ['How much is the deposit?', 'What is the deposit per person?', 'How much do we pay up front?', '定金多少', '订金怎么收']) {
      expect(routeComment({ category: 'question', comment_text: text })).toEqual({ route: 'human', intent: 'price', guide_to_dm: true })
    }
  })

  it('定金 is price wording, like 订金', () => {
    expect(routeComment({ category: 'question', comment_text: '需要交定金吗' }).intent).toBe('price')
    expect(routeComment({ category: 'question', comment_text: '需要交订金吗' }).intent).toBe('price')
  })

  it('the softer markers, with no price wording next to them, change nothing', () => {
    expect(routeComment({ category: 'praise', comment_text: 'We will come back next year, thank you!' }).intent).toBe('greeting')
    expect(routeComment({ category: 'praise', comment_text: 'We will definitely come back' }).intent).toBe('praise')
    expect(routeComment({ category: 'question', comment_text: 'Still waiting for spring to arrive' }).intent).toBe('unknown')
    expect(routeComment({ category: 'other', comment_text: 'My booking is confirmed, so excited' }).intent).toBe('unknown')
    expect(routeComment({ category: 'other', comment_text: '我的妈妈也想去' }).intent).toBe('unknown')
    expect(routeComment({ category: 'praise', comment_text: '交了很多朋友，谢谢' }).intent).toBe('greeting')
  })

  it('saying you have paid goes to a person even inside a thank-you (routing is shared, so this holds with auto-answer off too)', () => {
    expect(routeComment({ category: 'praise', comment_text: 'Thanks, we paid yesterday' })).toEqual({
      route: 'human', intent: 'complaint', guide_to_dm: false,
    })
  })

  it('a refund or a booking change keeps its own label when it also has a marker', () => {
    expect(routeComment({ category: 'question', comment_text: 'I paid my deposit, can I get a refund?' }).intent).toBe('refund')
    expect(routeComment({ category: 'question', comment_text: '我已经付了定金，想改期' }).intent).toBe('booking_change')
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

describe('asksInWords: does the wording ask, or only tell?', () => {
  it.each([
    'How much is it',
    'Single how much please',
    'All inclusive cost please',
    'Cost please',
    'Price pls',
    'Please send the price',
    'Hi, can you please send me the cost',
    'Price?',
    'Price？',
    'What about single travellers',
    "What's the cost",
    'What’s the exact agenda',
    'Can you send me the price',
    '多少钱',
    '含机票吗',
  ])('%j asks', (text) => {
    expect(asksInWords(text)).toBe(true)
    expect(asksInWords(text, 'praise')).toBe(true)
  })

  it.each([
    'The last time I went it cost me a fortune for the flight but everything else was paid for',
    'Great value, not expensive at all',
    'Cheap as chips',
    'This is best',
    'Please keep posting these, the price is so fair',
    'Fantastic tour, worth the price. Please thank Lily our guide!',
    'Great price, more tours like this please',
    'Keep the price info coming please',
    'Not worth the cost',
    'Too expensive',
    'Great price',
    '价格很实惠',
    '',
  ])('%j does not, whatever the classifier called it', (text) => {
    for (const category of [null, 'other', 'praise']) expect(asksInWords(text, category)).toBe(false)
  })

  it.each(['Price', 'Cost pp', 'Cost per person', 'price for 2 adults', 'Interested, price', '价格', '价格呢'])(
    'a comment that is nothing but a price noun (%j) asks only when the classifier filed it under "other"',
    (text) => {
      expect(asksInWords(text, 'other')).toBe(true)
      expect(asksInWords(text, 'praise')).toBe(false)
      expect(asksInWords(text)).toBe(false)
    },
  )

  it('a missing comment text does not ask', () => {
    expect(asksInWords(null)).toBe(false)
    expect(asksInWords(null, 'other')).toBe(false)
  })
})

describe('asksAboutSingleTravel', () => {
  it.each([
    'Is it possible to travel alone?',
    'What about single travelers',
    'Can a solo traveller join',
    'Any single rooms?',
    'Single supplement',
    'How much for someone travelling alone?',
    'Price for solo?',
    'How much if I go on my own?',
    'Travelling alone, will someone meet my mum at the airport?',
    '有单间吗',
  ])('%j is about travelling on one\'s own', (text) => {
    expect(asksAboutSingleTravel(text)).toBe(true)
  })

  it.each(['Loved every single day of it', 'China alone is worth the trip', 'Single how much please', '每一个人都要签证吗', '一个人多少钱', '', null])(
    '%j is not',
    (text) => {
      expect(asksAboutSingleTravel(text)).toBe(false)
    },
  )

  it('is not a routing intent: a client whose auto-answer is off sees no change', () => {
    expect(routeComment({ category: 'question', comment_text: 'Is it possible to travel alone?' })).toEqual({ route: 'human', intent: 'unknown', guide_to_dm: false })
    expect(routeComment({ category: 'praise', comment_text: 'As a solo traveller I felt so welcome' })).toEqual({ route: 'auto_ok', intent: 'praise', guide_to_dm: false })
    expect(routeComment({ category: 'question', comment_text: 'Single room for my booking?' }).intent).not.toBe('complaint')
  })
})
