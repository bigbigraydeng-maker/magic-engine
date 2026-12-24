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
/**
 * Whole questions that only ask for information about a tour. By topic, not by sentence shape: "How do I unsubscribe?",
 * "When are you free?" and "How do we go ahead?" are questions too, and they need a person.
 */
const TOUR = '(?:the|this|that|your|each|a) (?:tour|trip|group)s?'
const INFO_QUESTIONS = [
  'what(?:\'s| is) (?:the )?(?:(?:maximum|average|usual) )?group size',
  `how (?:big|large) (?:is|are) (?:the group|the groups|${TOUR})`,
  `how many people(?: are| will be)?(?: there)? (?:in|on) ${TOUR}`,
  `how (?:long is|many days is) ${TOUR}`,
  `(?:when|where) does ${TOUR} (?:leave|start|depart|finish|end)(?: from)?`,
  'what are the (?:departure |start |tour )?dates',
  `(?:is ${TOUR} in|does the guide speak|do the guides speak|is there an) english(?:[- ]speaking guide)?`,
  '(?:are|is) (?:the |all )?(?:meals|flights|hotels|entry fees|breakfast) included',
  'what(?:\'s| is) included',
].map((x) => new RegExp(`^${x}(?: (?:in|on|for|from) ${TOUR})?(?: please)?\\?$`, 'i'))
const isInfoQuestion = (sentence: string): boolean => INFO_QUESTIONS.some((re) => re.test(sentence.replace(/’/g, "'")))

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
    if (isInfoQuestion(sentence)) { asked = true; continue }
    for (const p of pieces(sentence)) {
      // A bare name is a signature: only after something courteous ("Price, thanks" from a guest called Price is not).
      if (!isCourtesyPiece(p, known) || (!thanked && !asked && words(p).every((w) => known.has(w)))) return 'unsure'
      thanked = true
    }
  }
  return asked ? 'question' : thanked ? 'courtesy' : 'unsure'
}

/** Is this our own text above/below a quoted mail? Lines after the first ">" line that are not quoted themselves. */
export function writesBelowQuote(raw: string): boolean {
  const lines = raw.split(/\r?\n/)
  const first = lines.findIndex((l) => /^\s*>/.test(l))
  return first !== -1 && lines.slice(first).some((l) => l.trim() !== '' && !/^\s*>/.test(l))
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
/** A year in a date or next to what it dates; any other four-digit number may be money. */
const DATED_YEAR = new RegExp(`(\\b${MONTH}\\.?,? |\\b(?:in|the|our|your|early|late|mid|new) )20\\d\\d\\b(?! ?(?:each|pp|per|is due|dollars))|\\b20\\d\\d(?= (?:tours?|trips?|brochure|catalog(?:ue)?|itinerar(?:y|ies)|departures?|season|dates|${MONTH})\\b)|20\\d\\d ?年`, 'gi')

/** Staff's text may carry money: a figure of three digits or more (dates and contact details aside), a price word, a quote. */
export function mayQuote(text: string): boolean {
  const t = text
    .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, ' ')
    .replace(/\+\s?\d[\d\s()-]{6,}\d|\b0(?:\d[\s()-]?){7,10}\b/g, ' ')
    .replace(DATED_YEAR, ' ')
  return /\d[\d,.]*\d{2}|\d,\d{3}|\d(?:\.\d+)?\s?k\b|[$€£¥]/i.test(t)
    || /\b(?:nzd|aud|usd|rmb|cny|dollars?|bucks|grand|thousand|hundred|quot(?:e|es|ed|ation|ations|ing)|invoice|deposit|balance|pric\w*|cost\w*|fares?|fees?|discount\w*|proposal|tailor[- ]?made|customi[sz]ed|per (?:person|adult|head)|pp)\b/i.test(t)
    || /报价|价格|团费|费用|纽币|定金|方案|[千万]|\d\s*元/.test(t)
}

const OWN_PROMISE = /\b(?:i|we)(?:['’]ll| will| shall|['’]m going to| am going to| are going to)\b(?! (?:be )?(?:happy|glad|delighted|pleased|love))|\blet me\b(?! know\b)|\b(?:checking|check(?:ed)?|waiting|working) (?:with|on|for)\b|\b(?:get|come|got) back\b|\bleave (?:it|this|that) with (?:me|us)\b|\b(?:will|to) (?:send|call|ring|e-?mail|follow|confirm|be in touch)\b|\b(?:shortly|tomorrow|talk (?:to you )?(?:soon|on)|speak soon|as soon as|on hold|holding)\b|回复您|回复你|发给您|发给你|再联系|查一下|帮您|稍后|明天|尽快/i

/** Staff said something is still to come from us. */
export function mayPromise(text: string): boolean {
  return ourMovePromised(text) !== null || OWN_PROMISE.test(text)
}

const OFFER = /[?？]|\b(?:if you|would you|say so|reply|yours|hold|reserve\w*|seats?|spots?|places|book\w*|confirm\w*|arrange|call you|either|options?)\b|需要|是否|要不要|预留|位子|座位/i

/** Our text asked or offered something: "Great, thanks" to it is a yes, not courtesy. */
export function asksOrOffers(text: string): boolean {
  return OFFER.test(text)
}

/** "This mail did not arrive", filed among what we sent. */
export function isBounce(subject: string | null, text: string): boolean {
  return isAutoReply(subject) || /\b(?:undeliver\w*|delivery (?:has )?fail\w*|returned to sender|could ?n['’]?o?t be delivered|recipient unknown)\b/i.test(`${subject ?? ''} ${text.slice(0, 300)}`)
}

export type NoteKind = 'plain' | 'asks_mail' | 'unsure'

const NOTE_PLAIN = /^(?:(?:she|he|they|client|the client)(?: has)? )?(?:answered|polite|just (?:looking|browsing)|no questions so far|prefers? e-?mail|left (?:a |the )?(?:voice )?message|text message|received (?:our|the) e-?mail(?: and said)?(?: will consider)?|(?:will|can) (?:have a look|consider)|(?:will )?check (?:the details in )?(?:our|the|her|his) e-?mails?(?: that we (?:had |have )?sent through)?(?: for (?:our |the )?tours?(?: options?)?)?|reminded (?:her|him) to check (?:the details in )?(?:our|the|her|his) e-?mails?(?: that we (?:had |have )?sent through)?(?: for (?:our |the )?tours?(?: options?)?)?|introduced our tours)$/i
const NOTE_ASKS = /^(?:(?:please|can you please|i will|will|i) )*follow(?:ing)?[ -]?up (.+)$/i
const NOTE_FILLER = new RegExp(`\\b(?:with|the|our|a|and|of|tours?|itinerar(?:y|ies)|departures?|departing|days?|${MONTH}|20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)\\b|[&/]|\\d{1,2} ?days?`, 'gi')
const NOTE_PAPERS = ['brochure', 'brochures', 'catalog', 'catalogs', 'catalogue', 'catalogues']

/**
 * What a staff note says; every clause must be known, or it is a person's. `offers`: the names of what this client
 * sells (config), so "follow up <name> 13 May" reads as "send it". A year two or more ahead is "later": a person's.
 */
export function classifyNote(text: string, year: number, offers: readonly string[] = []): NoteKind {
  const clauses = text.replace(/\s+/g, ' ').split(/[.,;。，；]|\bbut\b|\band (?=(?:i|she|he|they|will|please|can|follow|reminded|left)\b)/i).map((c) => c.trim()).filter((c) => c !== '')
  if (clauses.length === 0 || (text.match(/\b20\d\d\b/g) ?? []).some((y) => Number(y) >= year + 2)) return 'unsure'
  const names = [...offers, ...NOTE_PAPERS].map((n) => n.toLowerCase()).sort((a, b) => b.length - a.length)
  let asks = false
  for (const c of clauses) {
    if (NOTE_PLAIN.test(c)) continue
    const what = NOTE_ASKS.exec(c)?.[1].toLowerCase()
    if (what === undefined) return 'unsure'
    let rest = ` ${what} `
    let named = false
    for (const n of names) if (n !== '' && rest.includes(` ${n} `)) { rest = rest.split(` ${n} `).join('  '); named = true }
    if (!named || rest.replace(NOTE_FILLER, ' ').trim() !== '') return 'unsure'
    asks = true
  }
  return asks ? 'asks_mail' : 'plain'
}

export type CallKind = 'plain' | 'nobody' | 'unsure'

const CALL_NOBODY = /^(?:无人接听(?:而留言)?|(?:已)?进入语音信箱|(?:对方)?为?自动应答|未与客人本人交谈|(?:录音中)?未出现客人(?:本人)?(?:的)?(?:发言|提问)?|没有可用的对话(?:内容)?|没有客人(?:本人)?(?:的)?发言|(?:并)?留下(?:了)?联系电话|(?:希望|请)客人回电(?:并留下联系电话)?)$/
const CALL_NOBODY_PROOF = /无人接听|语音信箱|自动应答|未与客人本人交谈|未出现客人|没有可用的对话|没有客人/
const CALL_PLAIN = /^(?:(?:旅行社|员工|旅行社员工)?(?:回电)?告知客人已发送邮件|(?:客人)?(?:表示)?(?:会|将)?(?:先)?(?:看|查看)(?:一下)?(?:邮件|目录|宣传册)?|(?:客人)?(?:表示)?会照做(?:（看邮件）)?|(?:客人)?(?:表示)?只是在?看看|(?:客人)?(?:表示)?已收到(?:旅行社)?(?:的)?邮件|正在考虑相关事宜|未提出任何(?:团期)?问题|如有需要(?:会)?再联系)$/

/** Every clause of a call summary must be known: 'nobody' = nobody really talked, 'plain' = "will read the mail". */
export function classifyCall(summary: string): CallKind {
  const clauses = summary.split(/[。；，、;,\n]/).map((c) => c.trim()).filter((c) => c !== '')
  if (clauses.length === 0) return 'unsure'
  if (clauses.every((c) => CALL_NOBODY.test(c))) return CALL_NOBODY_PROOF.test(summary) ? 'nobody' : 'unsure'
  return clauses.every((c) => CALL_PLAIN.test(c)) ? 'plain' : 'unsure'
}
