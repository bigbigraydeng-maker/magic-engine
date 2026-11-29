/**
 * Keyword routing for one Facebook page comment. Pure: no DB and no Meta writes.
 *
 * The auto-reply engine calls `routeComment` before any public reply or private
 * reply, and only continues when the result is a greeting or FAQ. Spam hiding
 * stays on the classifier and does not use this function.
 * PM todo copy uses the same function. Rows with `needs_human=true` that look
 * "auto_ok" here are upgraded to `unknown` in comment-human-items.ts.
 */
import { foldText } from '@/lib/messenger/smart-ack/normalize'

export type CommentRoute = 'auto_ok' | 'human'

export type CommentIntent =
  | 'greeting'
  | 'faq_itinerary'
  | 'faq_visa'
  | 'faq_signup'
  | 'praise'
  | 'price'
  | 'complaint'
  | 'refund'
  | 'booking_change'
  | 'unknown'

export interface CommentRoutingInput {
  category: string | null
  comment_text: string | null
  needs_human?: boolean | null
}

export interface CommentRoutingResult {
  route: CommentRoute
  intent: CommentIntent
  guide_to_dm: boolean
}

const REFUND_ASCII = [
  'refund',
  'refunds',
  'refunded',
  'reimburse',
  'reimbursed',
  'reimbursement',
  'cancel',
  'cancelled',
  'canceled',
  'cancelling',
  'canceling',
  'chargeback',
  'money back',
  'get my money back',
  'want to cancel',
  'need to cancel',
  'like to cancel',
  'cancel my',
  'cancel the',
  'cancel this',
  'cancel our',
  'cancellation',
]
const REFUND_CJK = ['退款', '退钱', '还钱', '退团', '退订', '取消']
/**
 * Any 退 that is not 退休 (retired): 能退吗 / 退吗 / 退不退 / 退票 / 退费 all ask
 * for money back without saying 退款. A stray hit only sends the comment to a
 * person, which is the safe side.
 */
const REFUND_CJK_PATTERN = /退(?!休)/

const BOOKING_CHANGE_ASCII = [
  'change booking',
  'change my booking',
  'change date',
  'change dates',
  'change the date',
  'change my date',
  'reschedule',
  'rebook',
  'postpone',
  'postponed',
  'postponing',
  'move my trip',
  'move my booking',
  'change tour',
  'swap tour',
]
const BOOKING_CHANGE_CJK = [
  '改期', '改单', '改团', '换团', '改人数', '改行程', '改出发', '出发日期', '改一下',
  '改日期', '改时间', '延期', '换日期',
]

const COMPLAINT_ASCII = [
  'complain',
  'complaint',
  'lawyer',
  'legal action',
  'scam',
  'fraud',
  'unacceptable',
  'terrible',
  'disgusting',
  'angry',
  'furious',
  'no reply',
  'no response',
  'rip off',
  'ripoff',
  'waste of money',
  'not happy',
  'disappointed',
  'worst',
  'scammed',
  // A charge someone disputes is a complaint about their own payment, not a price question.
  'overcharged',
  'charged twice',
  'charged me twice',
  'double charged',
  'compensation',
  'compensate',
]
const COMPLAINT_CJK = [
  '投诉',
  '太差',
  '很差',
  '态度差',
  '愤怒',
  '骗子',
  '律师',
  '差评',
  '失望',
  '不满意',
  '赔偿',
  '垃圾',
]

const PRICE_ASCII = [
  'price',
  'pricing',
  'priced',
  'how much',
  'cost',
  'costs',
  'quotation',
  'quote',
  'fee',
  'per person',
  'pp',
  'discount',
  'deposit',
  'charge',
  'charged',
  'charges',
  'cheap',
  'expensive',
  'payment',
]
const PRICE_CJK = ['报价', '多少钱', '价格', '价钱', '费用', '收费', '团费', '怎么收', '折扣', '优惠', '订金', '定金', '押金', '人均']

/**
 * The writer is talking about a booking they already have. Next to price
 * wording ("my deposit", "我的定金") this is a money question about their own
 * booking, which only a person may answer, and not a price enquiry.
 */
const OWN_BOOKING_ASCII = [
  'my deposit',
  'my payment',
  'my booking',
  'our deposit',
  'our booking',
  'come back',
  'still waiting',
  'heard nothing',
]
const OWN_BOOKING_CJK = ['我的', '交了']
/** "We paid" / "付了" already says money has changed hands, so it needs no price word next to it. */
const ALREADY_PAID_ASCII = ['we paid', 'i paid', 'paid in full']
const ALREADY_PAID_CJK = ['已经付', '付了']

const FAQ_ITINERARY_ASCII = ['itinerary', 'schedule', 'agenda', 'day trip', 'days tour', 'what included']
const FAQ_ITINERARY_CJK = ['行程', '几晚', '几天', '包含什么', '包括什么', '路线']

const FAQ_VISA_ASCII = ['visa', 'immigration', 'entry requirement']
const FAQ_VISA_CJK = ['签证', '入境', '海关']

const FAQ_SIGNUP_ASCII = [
  'how to book',
  'how do i book',
  'how to sign up',
  'how to register',
  'where to book',
  'booking process',
]
const FAQ_SIGNUP_CJK = ['怎么订', '怎么报名', '如何预订', '如何报名', '怎么下单', '在哪订']

const GREETING_ASCII = ['hello', 'hi there', 'good morning', 'good afternoon', 'thanks', 'thank you']
const GREETING_CJK = ['你好', '您好', '谢谢', '感谢', '早上好', '在吗']

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function wordBoundary(term: string): RegExp {
  return new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i')
}

function hasLetter(text: string): boolean {
  return /\p{L}/u.test(text)
}

/** English keyword hits use whole-word / phrase boundaries only (no squashed substring). */
function includesAsciiPhrase(folded: string, phrases: readonly string[]): boolean {
  for (const phrase of phrases) {
    if (wordBoundary(phrase).test(folded)) return true
  }
  return false
}

function includesCjkPhrase(folded: string, phrases: readonly string[]): boolean {
  for (const phrase of phrases) {
    if (folded.includes(phrase)) return true
  }
  return false
}

function isMostlyEmojiOrEmpty(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return true
  return !hasLetter(trimmed)
}

type HumanOnlyIntent = 'refund' | 'booking_change' | 'complaint'

function asksPrice(folded: string): boolean {
  return includesAsciiPhrase(folded, PRICE_ASCII) || includesCjkPhrase(folded, PRICE_CJK)
}

/**
 * Money on the writer's OWN booking: "Still waiting for my deposit to come
 * back", "We paid in full and heard nothing", "付了钱没人理". Not a price
 * enquiry ("How much is the deposit?" has no such marker and stays one).
 */
function ownBookingMoney(folded: string): boolean {
  if (includesAsciiPhrase(folded, ALREADY_PAID_ASCII) || includesCjkPhrase(folded, ALREADY_PAID_CJK)) return true
  const ownBooking = includesAsciiPhrase(folded, OWN_BOOKING_ASCII) || includesCjkPhrase(folded, OWN_BOOKING_CJK)
  return ownBooking && asksPrice(folded)
}

/**
 * Refund, booking change or complaint wording, in that order, or null.
 * Decided BEFORE price on purpose: "why was I charged twice for my deposit?"
 * is a complaint that happens to use price words, and must never be answered
 * as a price question. Money on the writer's own booking is handed off the
 * same way, under the complaint label.
 */
function humanOnlyIntent(folded: string, category: string | null): HumanOnlyIntent | null {
  if (
    includesAsciiPhrase(folded, REFUND_ASCII) ||
    includesCjkPhrase(folded, REFUND_CJK) ||
    REFUND_CJK_PATTERN.test(folded)
  ) {
    return 'refund'
  }
  if (includesAsciiPhrase(folded, BOOKING_CHANGE_ASCII) || includesCjkPhrase(folded, BOOKING_CHANGE_CJK)) {
    return 'booking_change'
  }
  if (
    includesAsciiPhrase(folded, COMPLAINT_ASCII) ||
    includesCjkPhrase(folded, COMPLAINT_CJK) ||
    category === 'complaint' ||
    ownBookingMoney(folded)
  ) {
    return 'complaint'
  }
  return null
}

type AutoOkIntent = 'faq_itinerary' | 'faq_visa' | 'faq_signup' | 'greeting' | 'praise'

/** FAQ, greeting or genuine praise wording, or null. Only reached when nothing above matched. */
function autoOkIntent(folded: string, category: string | null): AutoOkIntent | null {
  if (includesAsciiPhrase(folded, FAQ_ITINERARY_ASCII) || includesCjkPhrase(folded, FAQ_ITINERARY_CJK)) {
    return 'faq_itinerary'
  }
  if (includesAsciiPhrase(folded, FAQ_VISA_ASCII) || includesCjkPhrase(folded, FAQ_VISA_CJK)) return 'faq_visa'
  if (includesAsciiPhrase(folded, FAQ_SIGNUP_ASCII) || includesCjkPhrase(folded, FAQ_SIGNUP_CJK)) return 'faq_signup'
  if (includesAsciiPhrase(folded, GREETING_ASCII) || includesCjkPhrase(folded, GREETING_CJK)) return 'greeting'
  // Genuine praise (classifier category) with none of the human-only keywords
  // above. The reply text is the guardrailed praise template/draft (no number,
  // link or claim), so it is safe to send without a person.
  return category === 'praise' ? 'praise' : null
}

/** Keyword routing for one comment row (pure, no DB writes). */
export function routeComment(input: CommentRoutingInput): CommentRoutingResult {
  const raw = input.comment_text ?? ''
  if (isMostlyEmojiOrEmpty(raw)) {
    return { route: 'human', intent: 'unknown', guide_to_dm: false }
  }

  const folded = foldText(raw)

  const humanOnly = humanOnlyIntent(folded, input.category)
  if (humanOnly !== null) return { route: 'human', intent: humanOnly, guide_to_dm: false }

  if (asksPrice(folded)) {
    return { route: 'human', intent: 'price', guide_to_dm: true }
  }

  const autoOk = autoOkIntent(folded, input.category)
  if (autoOk !== null) return { route: 'auto_ok', intent: autoOk, guide_to_dm: false }

  return { route: 'human', intent: 'unknown', guide_to_dm: false }
}

/** Intent bucket for PM todo when the row is already flagged needs_human in DB. */
export function intentForNeedsHumanRow(
  row: Pick<CommentRoutingInput, 'category' | 'comment_text' | 'needs_human'>,
): CommentIntent {
  const routing = routeComment(row)
  if (row.needs_human === true && routing.route === 'auto_ok') return 'unknown'
  if (routing.route === 'human') return routing.intent
  return 'unknown'
}
