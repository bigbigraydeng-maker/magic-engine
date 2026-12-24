/**
 * What the words in a guest's record let the staff → AI hand-back conclude. Pure.
 *
 * Positive evidence only: every function says "yes" to a short list of things it knows, and anything else is a no
 * (= the guest stays with staff). Do not turn these into "block" lists: a list of dangerous wordings always misses one.
 */

import { trimQuotedReply } from '@/lib/crm/email-full-body'
import { ourMovePromised } from '@/lib/crm/email-compose/staff-mail-basis'
import { isAutoReply } from '@/lib/microsoft/auto-reply'

const SENT_FROM = /\bsent from my [\w ]{2,20}|\bsent from (?:yahoo )?mail for \w+|\bget outlook for \w+/gi
const COURTESY_PHRASES = [
  /^(?:kia ora|hello|hi|hey|dear|good (?:morning|afternoon|evening)|您好|你好)$/i,
  /^(?:(?:ok|okay|great|lovely|perfect|wonderful) )?(?:many thanks|thanks|thank you|thankyou|cheers)(?: (?:so|very) much| a lot| again)?(?: for (?:the|your) (?:e-?mail|reply|help|information|info|brochure|catalogue|itinerary|prompt reply|quick reply))?$/i,
  /^(?:ok|okay|great|received|noted|much appreciated|got it|no worries|you too|(?:the )?same to you)$/i,
  /^(?:(?:merry|happy) (?:christmas|new year|holidays)|have a (?:great|good|lovely|nice) (?:day|week|weekend|evening|christmas))(?: to you(?: too)?| too)?$/i,
  /^(?:(?:kind|warm|best|kindest|warmest|many) )?(?:regards|wishes)$/i,
  /^(?:谢谢(?:您|你)?|多谢|非常感谢|感谢|收到|好的|圣诞快乐|新年快乐|辛苦了)$/,
]
/** Words an information question may not carry: they ask us to do something, or say the guest is about to decide. */
const NOT_JUST_A_QUESTION = /\b(?:book\w*|hold|reserv\w*|deposit|pay\w*|quot\w*|price\w*|cost\w*|how much|discount|deals?|refund\w*|cancel\w*|call|ring|phone|visa|insur\w*|chang\w*|instead|wrong|not|n't|complain\w*|medical|wheelchair)\b/i
const QUESTION = /^(?:and |also |just wondering |i was wondering |we were wondering |could you tell me |can you tell me )?(?:what|which|when|where|how|is|are|do|does|will there)\b[^?]{3,200}\?$/i

function words(s: string): string[] {
  return s.split(/[^\p{L}'’-]+/u).filter((w) => w !== '').map((w) => w.toLowerCase())
}

function pieces(text: string): string[] {
  return trimQuotedReply(text).replace(SENT_FROM, '\n').split(/(?<=[.!?。！？])\s*|[\r\n,，;；–—]+/u).map((p) => p.replace(/[.!。！\s]+$/u, '').trim()).filter((p) => p !== '')
}

/** A piece that is only names on record (the guest's or a colleague's), or a courtesy phrase with such a name after it. */
function isCourtesyPiece(piece: string, names: ReadonlySet<string>): boolean {
  if (COURTESY_PHRASES.some((re) => re.test(piece))) return true
  const w = words(piece)
  let end = w.length
  while (end > 0 && names.has(w[end - 1])) end--
  if (end === w.length || w.length - end > 3) return false
  return end === 0 || COURTESY_PHRASES.some((re) => re.test(w.slice(0, end).join(' ')))
}

function nameSet(names: readonly string[]): Set<string> {
  return new Set(names.flatMap(words).filter((w) => w.length >= 2))
}

export type GuestText = 'courtesy' | 'question' | 'unsure'

/** Only courtesy; or courtesy around plain questions for information; or anything else ('unsure'). */
export function classifyGuestText(text: string | null | undefined, names: readonly string[]): GuestText {
  const all = pieces(text ?? '')
  if (all.length === 0) return 'unsure'
  const known = nameSet(names)
  let thanked = false
  let asked = false
  // A question may hold commas: look at whole sentences for it, at pieces for courtesy.
  for (const sentence of trimQuotedReply(text ?? '').replace(SENT_FROM, '\n').split(/(?<=[.!?。！？])\s+|[\r\n]+/u).map((s) => s.trim()).filter((s) => s !== '')) {
    if (QUESTION.test(sentence) && !NOT_JUST_A_QUESTION.test(sentence)) { asked = true; continue }
    for (const p of pieces(sentence)) {
      if (!isCourtesyPiece(p, known)) return 'unsure'
      if (!known.has(p.toLowerCase())) thanked = true
    }
  }
  return asked ? 'question' : thanked ? 'courtesy' : 'unsure'
}

/** Staff's text mentions a figure (three digits or more, years and contact details aside), a currency or a quote. */
export function mayQuote(text: string): boolean {
  const t = text
    .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, ' ')
    .replace(/\+\s?\d[\d\s()-]{6,}\d|\b0(?:\d[\s()-]?){7,10}\b/g, ' ')
    .replace(/\b20\d\d\b/g, ' ')
  return /\d[\d,.]*\d{2}|\d,\d{3}|[$€£¥]|\b(?:nzd|aud|usd|rmb|cny)\b|\b(?:quot(?:e|es|ed|ation|ations|ing)|invoice|deposit|price\w*|cost\w*|discount\w*|per person|pp)\b|报价|价格|纽币|定金|\d\s*元/i.test(t)
}

const OWN_PROMISE = /\b(?:i|we)(?:['’]ll| will| shall|['’]m going to| am going to| are going to)\b(?! (?:be )?(?:happy|glad|delighted|pleased|love))|\blet me\b|\b(?:checking|check(?:ed)?) with\b|\b(?:get|come) back\b|回复您|回复你|再联系|查一下|帮您查|稍后/i

/** Staff said something is still to come from us. */
export function mayPromise(text: string): boolean {
  return ourMovePromised(text) !== null || OWN_PROMISE.test(text)
}

/** "This mail did not arrive", filed among what we sent. */
export function isBounce(subject: string | null, text: string): boolean {
  return isAutoReply(subject) || /\b(?:undeliver\w*|delivery (?:has )?fail\w*|returned to sender|could ?n['’]?o?t be delivered|recipient unknown)\b/i.test(`${subject ?? ''} ${text.slice(0, 300)}`)
}

export type NoteKind = 'plain' | 'asks_mail' | 'unsure'

const NOTE_ASKS = /^(?:(?:please|i will|will|can you please)\s+)?follow(?:ing)?[\s-]?up(?: with)?(?: the| our)?(?: 20\d\d)? (?:brochure|catalog(?:ue)?|catalgoue|itinerary|[\p{L}&' ]{3,60})(?:\s+\d{1,2}\s+\p{L}{3,9})?(?: 20\d\d)?(?: departure| tour| itinerary)?[.\s]*$/iu
const NOTE_PLAIN = /\b(?:check (?:our|the|her|his) e-?mail|check the details in the e-?mail|(?:will|can|she can|he can) have a look|just (?:looking|browsing)|no questions so far|will consider|will check|prefers e-?mail)\b/i
/** A plain note may not also carry one of these. */
const NOTE_MORE = /\b(?:hang|hung|angry|upset|wrong|no need|don'?t|doesn'?t|won'?t|not interested|not aware|complain\w*|consent|call(?:ing)? (?:us )?back|ask\w*|want\w*|months?|years?|next|after|later|book\w*|price\w*|cost\w*|quot\w*)\b/i

/** What a staff note says. `year` = the current year: a travel year two or more ahead is "later", a person's call. */
export function classifyNote(text: string, year: number): NoteKind {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t === '' || (t.match(/\b20\d\d\b/g) ?? []).some((y) => Number(y) >= year + 2) || mayQuote(t)) return 'unsure'
  if (NOTE_ASKS.test(t) && !NOTE_MORE.test(t)) return 'asks_mail'
  return NOTE_PLAIN.test(t) && !NOTE_MORE.test(t) ? 'plain' : 'unsure'
}

const CALL_PLAIN = /会(?:先)?(?:看|查看)|只是在?看看|未出现客人|没有客人|无人接听|自动应答|语音(?:信箱|提示)|没有可用的对话|没有可提取|未与客人本人交谈|同意并致谢|正在考虑相关|仅(?:听到|有)[^。]{0,8}(?:问候|确认身份)|仅互相确认身份/
const CALL_MORE = /价格|报价|费用|多少钱|订|回电给|会回电|员工[^。]{0,8}(?:打|回电)|约定|WhatsApp|Messenger|微信|不需要|不去|选择不|没兴趣|不感兴趣|不考虑|投诉|不满|生气|客人不在|孙女|女儿|儿子|丈夫|妻子|明年|以后|再说|wants?|price|cost|book|call back/i

/** The summary of a call shows nothing but "will read the mail" or that nobody really talked. */
export function isPlainCall(summary: string): boolean {
  return CALL_PLAIN.test(summary) && !CALL_MORE.test(summary)
}
