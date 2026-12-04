/**
 * Auto-answer for Facebook Page comments: what to say, decided without touching
 * the database or the network.
 *
 * Three modes per client (social_comment_config.auto_answer_mode):
 *   off      the engine behaves as it did before this module existed
 *   dry_run  what "off" already replies to is still replied to as in "off";
 *            for the comments "off" would leave to a person, the plan is
 *            computed and stored on the row and nothing is sent
 *   live     the plan is sent: one private message first, then a public reply
 *
 * What a plan may say:
 *   - Complaint, refund and booking-change wording is never answered here, nor
 *     is anything the classifier marks as the writer's own booking problem, or
 *     is not sure about. It is left to a person exactly as before.
 *   - A price question is answered in the PRIVATE message only, and only with
 *     strings published in the client's catalog. When departures are priced
 *     differently, each price is said next to its departure dates. A public
 *     reply never mentions money, and never carries an "included / not
 *     included" line with a number in it.
 *   - A price word in a comment that asks nothing is not a price question: the
 *     comment is handled by its category. Praise that talks money gets a fixed
 *     thank-you, never the model's (which may say the money word back); any
 *     other such comment gets the generic private message and stays with a
 *     person.
 *   - Someone asking about travelling on their own is never given the tour
 *     price as the answer unless the catalog publishes a single supplement.
 *     A question of that kind with no price word, which the catalog draft
 *     cannot answer, is sent the price message (it carries the supplement) and
 *     still stays with a person: it may have asked something else as well.
 *   - Any other question is answered from the catalog draft (the model only
 *     picks which published lines apply; see comment-tour-draft.ts).
 *   - Everyone else gets the generic private message.
 *   - A reply under another comment never gets a private message; unless it is
 *     a question it gets nothing at all.
 *
 * The comment text never reaches a template. The keyword router and the
 * classifier read it to choose a rule, the fact-picking step reads it to choose
 * published lines, and that is all.
 */

import type { PublishedTourFact } from '@/lib/tour-catalog/publish-contract'
import type { CommentDecision } from './comment-classifier'
import { safePraiseReply, type ReplyContext } from './comment-guardrails'
import type { CommentIntent } from './comment-routing'
import { answerSentences, composeReply, safeFirstName, talksMoney } from './comment-tour-draft'

// ---------------------------------------------------------------------------
// Mode
// ---------------------------------------------------------------------------

export const AUTO_ANSWER_MODES = ['off', 'dry_run', 'live'] as const
export type AutoAnswerMode = (typeof AUTO_ANSWER_MODES)[number]
export type ActiveAutoAnswerMode = Exclude<AutoAnswerMode, 'off'>

export function isAutoAnswerMode(value: unknown): value is AutoAnswerMode {
  return typeof value === 'string' && (AUTO_ANSWER_MODES as readonly string[]).includes(value)
}

/** Anything that is not a known mode (a missing column included) reads as 'off'. */
export function parseAutoAnswerMode(value: unknown): AutoAnswerMode {
  return isAutoAnswerMode(value) ? value : 'off'
}

/** SOCIAL_COMMENT_AUTO_ANSWER_KILL=1 switches auto-answer off for every client. */
export function isAutoAnswerKilled(): boolean {
  return process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL === '1'
}

/** The mode a run actually uses: the client's setting, unless the kill switch is on. */
export function effectiveAutoAnswerMode(configured: unknown): AutoAnswerMode {
  return isAutoAnswerKilled() ? 'off' : parseAutoAnswerMode(configured)
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Below this classifier confidence nothing is answered by the machine, whatever the category. */
export const MIN_CONFIDENCE = 0.7

/** Private messages one client's Page may send in any rolling 24 hours. Past it, comments get the "no DM" reply. */
export const MAX_DMS_PER_24H = 40

// ---------------------------------------------------------------------------
// Row flags
// ---------------------------------------------------------------------------

/** On a row the machine answered by itself. */
export const AUTO_ANSWER_FLAG = 'auto_answer'
/** On a row that only holds what the machine WOULD have sent. */
export const AUTO_ANSWER_DRY_RUN_FLAG = 'auto_answer_dry_run'
/** On a row whose stored public text is a catalog draft a person may send. */
export const TOUR_DRAFT_FLAG = 'tour_draft'
/** Prefix of the flag naming the tour an answer was written from, so the reviewer can see it. */
export const TOUR_NAME_FLAG_PREFIX = 'tour:'
/** On a row whose private message was not sent because the client's 24-hour cap was reached. */
export const DM_CAP_FLAG = 'dm_cap_reached'
/** On a row whose private message was not sent because the 24-hour count could not be read. */
export const DM_CAP_UNKNOWN_FLAG = 'dm_cap_unknown'
/** On a row the hourly run skipped because the Page had already replied under the comment. */
export const PAGE_ALREADY_REPLIED_FLAG = 'page_already_replied'

const PLAN_FLAGS: ReadonlySet<string> = new Set([
  AUTO_ANSWER_FLAG,
  AUTO_ANSWER_DRY_RUN_FLAG,
  TOUR_DRAFT_FLAG,
  DM_CAP_FLAG,
  DM_CAP_UNKNOWN_FLAG,
])

/** The flags to store with a plan: what the row already carried, minus stale markers, plus this plan's. */
export function autoAnswerFlags(
  carried: readonly string[],
  mode: ActiveAutoAnswerMode,
  plan: Pick<AutoAnswerPlan, 'tourName' | 'publicIsCatalogDraft'>,
  extra: readonly string[] = [],
): string[] {
  const out = carried.filter((f) => !PLAN_FLAGS.has(f) && !f.startsWith(TOUR_NAME_FLAG_PREFIX))
  if (plan.tourName !== null) {
    if (mode === 'dry_run' && plan.publicIsCatalogDraft) out.push(TOUR_DRAFT_FLAG)
    out.push(`${TOUR_NAME_FLAG_PREFIX}${plan.tourName}`)
  }
  out.push(...extra)
  out.push(mode === 'live' ? AUTO_ANSWER_FLAG : AUTO_ANSWER_DRY_RUN_FLAG)
  return out
}

// ---------------------------------------------------------------------------
// Who is never answered by the machine
// ---------------------------------------------------------------------------

export type HandoffReason =
  | 'complaint'
  | 'refund'
  | 'booking_change'
  | 'spam'
  | 'own_booking_issue'
  | 'classifier_unsure'

/**
 * Why this comment stays with a person, or null when the machine may answer.
 * This check wins over every other rule. Every doubt lands on "a person":
 *   - keyword routing says complaint, refund or booking change
 *   - the classifier says complaint or spam, or names no known category
 *   - the classifier says this is the writer's OWN booking / payment problem,
 *     or did not say whether it is (an older or malformed answer)
 *   - the classifier's confidence is under MIN_CONFIDENCE
 */
export function handoffReason(
  category: string | null,
  confidence: number,
  intent: CommentIntent,
  ownBookingIssue: boolean | null | undefined,
): HandoffReason | null {
  if (intent === 'complaint' || intent === 'refund' || intent === 'booking_change') return intent
  if (category === 'complaint') return 'complaint'
  if (category === 'spam') return 'spam'
  if (category !== 'praise' && category !== 'question' && category !== 'other') return 'classifier_unsure'
  if (ownBookingIssue === true) return 'own_booking_issue'
  if (ownBookingIssue !== false) return 'classifier_unsure'
  if (!(confidence >= MIN_CONFIDENCE)) return 'classifier_unsure'
  return null
}

// ---------------------------------------------------------------------------
// Customer-facing wording
// ---------------------------------------------------------------------------

/** Messenger accepts 2000 characters; anything near that is not one of our short messages. */
const MAX_DM_CHARS = 1500

const CLOSING_LINE = 'If you have any other questions, just reply here.'

function hi(name: string | null): string {
  return name ? `Hi ${name}` : 'Hi'
}

/**
 * The private message for anyone we have no specific answer for.
 * The "which tour" wording is only used for a client with a published tour
 * catalog; every other client gets the neutral sentence.
 */
export function genericDm(name: string | null, hasTourCatalog: boolean): string {
  const invite = hasTourCatalog
    ? 'If you would like tour details, dates or prices, just reply here and tell us which tour you are interested in.'
    : 'If you would like more details or prices, just reply here and tell us what you are interested in.'
  return `${hi(name)}, thanks for your comment on our page. ${invite}`
}

/**
 * The public reply once a private message has landed. It says nothing about
 * the answer itself. "with the details" is only said when the private message
 * carries an answer (a price or catalog facts), not after the generic one.
 */
export function sentPrivateMessageLine(name: string | null, withDetails: boolean): string {
  const tail = withDetails ? ' with the details' : ''
  return `Thanks for asking${name ? `, ${name}` : ''} — we have sent you a private message${tail}.`
}

/**
 * The public reply when no private message landed. Plain on purpose: the
 * engine's older wording for this case carries an emoji and a link, and stays
 * in use only for a client whose auto-answer is off.
 */
export function pleaseMessageUsLine(name: string | null): string {
  return `Thanks for asking${name ? `, ${name}` : ''}. Please send us a message and we will be glad to help.`
}

/** A published catalog string, trimmed, without the full stop we add ourselves. */
function published(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().replace(/[.;\s]+$/, '') : ''
}

export type PriceDmComposer = (tour: PublishedTourFact, name: string | null) => string

/** True when at least one bookable departure carries a price of its own. */
function pricedByDeparture(tour: PublishedTourFact): boolean {
  return tour.departures.some((d) => published(d.priceTextOverride).length > 0)
}

interface PriceGroup {
  price: string
  dates: string[]
}

/**
 * The bookable departures, in date order, grouped by the price each one is
 * sold at: its own published price when it has one, else the tour's.
 */
function priceGroups(tour: PublishedTourFact): PriceGroup[] {
  const base = published(tour.displayPriceText)
  const groups: PriceGroup[] = []
  for (const departure of tour.departures) {
    const own = published(departure.priceTextOverride)
    const price = own.length > 0 ? own : base
    const date = departure.displayDate.trim()
    const group = groups.find((g) => g.price === price)
    if (group) group.dates.push(date)
    else groups.push({ price, dates: [date] })
  }
  return groups
}

/**
 * The price sentences. One price for the whole tour is said as "Price: …".
 * When departures are priced differently, each price is said next to the
 * departure dates it applies to, so no single figure is quoted for a date it
 * does not apply to.
 */
function priceSentences(tour: PublishedTourFact): string[] {
  if (!pricedByDeparture(tour)) return [`Price: ${published(tour.displayPriceText)}.`]
  const groups = priceGroups(tour)
  if (groups.length === 1) return [`Price: ${groups[0].price}.`]
  return [
    'The price depends on the departure date.',
    ...groups.map((g) => `Departing ${g.dates.join(', ')}: ${g.price}.`),
  ]
}

/**
 * The price message: fixed lead-ins around the tour's published name, price
 * (per departure date where the catalog prices departures differently) and
 * single supplement.
 */
export function composePriceDm(tour: PublishedTourFact, name: string | null): string {
  const parts = [`${hi(name)}, thanks for asking about ${tour.name.trim()}.`, ...priceSentences(tour)]
  const single = published(tour.singleSupplement)
  if (single.length > 0) parts.push(`Single supplement: ${single}.`)
  parts.push(CLOSING_LINE)
  return parts.join(' ')
}

/** Whole numbers as written ("2,000", "12.50"), so "2" is not excused by "2,000". Full-width digits fold to ASCII. */
function numbersIn(text: string): string[] {
  return text.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g) ?? []
}

/**
 * Numbers in `text` that the tour's published name, price and single supplement
 * do not contain. For a tour priced by departure, the published departure dates
 * and departure prices count as well, since the message then lists them.
 */
export function ungroundedDigits(text: string, tour: PublishedTourFact): string[] {
  const perDeparture = pricedByDeparture(tour)
    ? tour.departures.flatMap((d) => [d.displayDate, d.priceTextOverride ?? ''])
    : []
  const source = [tour.name, tour.title ?? '', tour.displayPriceText ?? '', tour.singleSupplement ?? '', ...perDeparture].join('\n')
  const known = new Set(numbersIn(source))
  return numbersIn(text).filter((n) => !known.has(n))
}

/**
 * Things a published price string must not carry into a private message: a
 * line break of any kind (more than a price was typed in), an @, a link or bare
 * domain, or a run that reads as a phone number. Such a field is not a plain
 * price.
 */
const NOT_A_PLAIN_PRICE =
  /[\r\n\u2028\u2029@]|https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|co\.nz|com\.au|nz|au|org|net)\b|\+?\d[\d\s().-]{6,}\d/i

/** A departure date as the catalog displays it: "11 March 2027". Anything else is not listed. */
const PLAIN_DISPLAY_DATE = /^\d{1,2} [A-Z][a-z]+ \d{4}$/

/**
 * The catalog price message for this tour, or null when the catalog cannot back
 * one: no published price, a price field (the tour's or a departure's) that is
 * not a plain price, a departure "price" with no figure in it ("Sold out"), a
 * departure without a plain display date, a number the catalog does not
 * contain, or a message too long to be ours.
 *
 * A departure priced differently from the tour is not a reason to stay silent:
 * the message then says each price next to its departure dates.
 */
export function priceDmFor(
  tour: PublishedTourFact | null,
  name: string | null,
  compose: PriceDmComposer = composePriceDm,
): string | null {
  if (tour === null || published(tour.displayPriceText).length === 0) return null
  const fields = [
    published(tour.displayPriceText),
    published(tour.singleSupplement),
    ...tour.departures.map((d) => published(d.priceTextOverride)),
  ]
  if (fields.some((f) => NOT_A_PLAIN_PRICE.test(f))) return null
  if (pricedByDeparture(tour)) {
    if (tour.departures.some((d) => !PLAIN_DISPLAY_DATE.test(d.displayDate.trim()))) return null
    // A departure field never reached a customer before; one that holds a note instead of a price is not listed.
    if (priceGroups(tour).some((g) => !/\d/.test(g.price.normalize('NFKC')))) return null
  }
  const dm = compose(tour, name)
  if (dm.length > MAX_DM_CHARS || /https?:\/\/|www\./i.test(dm)) return null
  return ungroundedDigits(dm, tour).length === 0 ? dm : null
}

/** A catalog-grounded answer the draft step already validated. */
export interface CatalogDraft {
  /** The public reply text. */
  reply: string
  tourName: string
  /** The published fact lines the reply was built from. */
  evidence: readonly string[]
}

/** The private version of a catalog answer: the same sentences, with the tour named and the closing line. */
export function answerDm(draft: CatalogDraft, name: string | null): string | null {
  const sentences = answerSentences(draft.evidence)
  if (sentences.length === 0) return null
  const dm = `${hi(name)}, thanks for asking about ${draft.tourName.trim()}. ${sentences.join(' ')} ${CLOSING_LINE}`
  return dm.length > MAX_DM_CHARS ? null : dm
}

/**
 * An "Included" / "Not included" / "Highlight" line with a number in it may be
 * a charge in disguise ("Single room 950", "Gratuities approx 15 a day",
 * "Only 2,999 twin share this spring"). Such a line is said in the private
 * message only, never in public. "Duration" and "Departure date" lines are
 * numbers by nature and stay public.
 */
export function privateOnlyLine(line: string): boolean {
  return /^(?:Included|Not included|Highlight): /.test(line) && /\d/.test(line.normalize('NFKC'))
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export type AutoAnswerRule =
  | 'handoff'
  | 'price_from_catalog'
  | 'price_generic'
  | 'answer_from_catalog'
  | 'question_generic'
  | 'keep_public'
  | 'dm_only'
  | 'no_action'

export interface AutoAnswerPlan {
  rule: AutoAnswerRule
  /** Set only for rule 'handoff'. */
  handoff: HandoffReason | null
  /** Private message to try first, or null. */
  dm: string | null
  /** Public reply when the private message landed. */
  publicAfterDm: string | null
  /** Public reply when no private message landed (refused, failed, capped or switched off). */
  publicNoDm: string | null
  needsHumanAfterDm: boolean
  needsHumanNoDm: boolean
  /** Tour the answer was written from. */
  tourName: string | null
  /** True when the public reply is the catalog draft itself. */
  publicIsCatalogDraft: boolean
}

export interface PlanInput {
  decision: Pick<CommentDecision, 'category' | 'confidence' | 'publicReply' | 'needsHuman' | 'ownBookingIssue'>
  intent: CommentIntent
  /**
   * The comment's own wording asks something (a question mark, "how much",
   * "price please"; see asksInWords in comment-routing.ts). Read only for a
   * comment the classifier did not call a question: a price word in a remark
   * that asks nothing ("it cost me 900 last time") is not a price question.
   */
  asksInWords: boolean
  /** The comment is about travelling on one's own (asksAboutSingleTravel in comment-routing.ts). */
  asksSingle: boolean
  ctx: ReplyContext
  /** The comment is a reply under another comment, not a top-level comment on the post. */
  isReply: boolean
  /** The client has a published tour catalog. */
  hasTourCatalog: boolean
  /**
   * The one sellable tour the post names, when there is exactly one. Passed
   * for a price question, and for a single-travel question whose tour
   * publishes a single supplement.
   */
  tour: PublishedTourFact | null
  /** The catalog draft for a question, or null. */
  draft: CatalogDraft | null
  allowDm: boolean
  allowPublicPraise: boolean
  allowPublicQuestion: boolean
  /** Swappable so the grounding backstop can be exercised; production uses composePriceDm. */
  composePrice?: PriceDmComposer
}

type PublicPair = Pick<AutoAnswerPlan, 'publicAfterDm' | 'publicNoDm'>

function moneyFree(text: string): string | null {
  return talksMoney(text) ? null : text
}

/** The "no private message landed" public line. A first name that reads as money talk is dropped. */
function noDmLine(name: string | null): string | null {
  return moneyFree(pleaseMessageUsLine(name)) ?? moneyFree(pleaseMessageUsLine(null))
}

/**
 * The two public replies that point to a private message instead of answering
 * here: one for when it landed, one for when it did not.
 */
function publicPair(name: string | null, dmHasDetails: boolean): PublicPair {
  return {
    publicAfterDm:
      moneyFree(sentPrivateMessageLine(name, dmHasDetails)) ?? moneyFree(sentPrivateMessageLine(null, dmHasDetails)),
    publicNoDm: noDmLine(name),
  }
}

const NOTHING: Omit<AutoAnswerPlan, 'rule'> = {
  handoff: null,
  dm: null,
  publicAfterDm: null,
  publicNoDm: null,
  needsHumanAfterDm: true,
  needsHumanNoDm: true,
  tourName: null,
  publicIsCatalogDraft: false,
}

/** True when the catalog publishes a single supplement for this tour. */
export function publishesSingleSupplement(tour: PublishedTourFact | null): boolean {
  return tour !== null && published(tour.singleSupplement).length > 0
}

function pricePlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  // The tour price alone does not answer someone travelling on their own:
  // without a published single supplement the comment stays with a person.
  const answerable = !input.asksSingle || publishesSingleSupplement(input.tour)
  const priceDm = answerable ? priceDmFor(input.tour, name, input.composePrice) : null
  if (priceDm !== null && input.tour !== null) {
    // Answered only if the private message lands: the public reply carries no price.
    return {
      ...NOTHING,
      rule: 'price_from_catalog',
      dm: priceDm,
      ...publicPair(name, true),
      needsHumanAfterDm: false,
      tourName: input.tour.name,
    }
  }
  return { ...NOTHING, rule: 'price_generic', dm: genericDm(name, input.hasTourCatalog), ...publicPair(name, false) }
}

/**
 * The public side of a catalog answer: the draft as it is, or, when some lines
 * are private-message only, the draft rebuilt without them. Null when nothing
 * is left to say in public. `withheld` = the public text is not the whole answer.
 */
function publicAnswer(draft: CatalogDraft, ctx: ReplyContext): { text: string | null; withheld: boolean } {
  const open = draft.evidence.filter((line) => !privateOnlyLine(line))
  if (open.length === draft.evidence.length) return { text: moneyFree(draft.reply), withheld: false }
  const rebuilt = composeReply(open, ctx.authorFirstName)
  return { text: rebuilt.length > 0 ? moneyFree(rebuilt) : null, withheld: true }
}

/**
 * A question about travelling on one's own that carries no price word and that
 * the catalog draft could not answer: the price message, which carries the
 * published single supplement. Null when this is not such a question, when
 * keyword routing saw another topic in it (visa, itinerary, how to book), or
 * when the catalog cannot back the message.
 *
 * The comment stays with a person either way, and the public line promises no
 * "details": the machine cannot tell whether travelling alone was the whole
 * question ("can I travel alone at 85 with a walker?").
 */
function singleTravelPlan(input: PlanInput, name: string | null): AutoAnswerPlan | null {
  if (!input.asksSingle || input.intent !== 'unknown' || !publishesSingleSupplement(input.tour)) return null
  const dm = priceDmFor(input.tour, name, input.composePrice)
  if (dm === null || input.tour === null) return null
  return { ...NOTHING, rule: 'price_from_catalog', dm, ...publicPair(name, false), tourName: input.tour.name }
}

function questionPlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const dm = input.draft ? answerDm(input.draft, name) : null
  if (!input.draft || dm === null) {
    return (
      singleTravelPlan(input, name) ??
      { ...NOTHING, rule: 'question_generic', dm: genericDm(name, input.hasTourCatalog), ...publicPair(name, false) }
    )
  }
  const answer = publicAnswer(input.draft, input.ctx)
  const base = { ...NOTHING, rule: 'answer_from_catalog' as const, dm, needsHumanAfterDm: false, tourName: input.draft.tourName }
  // Nothing may be said in public: point to the private message, which carries the answer.
  if (answer.text === null) return { ...base, ...publicPair(name, true) }
  return {
    ...base,
    publicAfterDm: answer.text,
    publicNoDm: answer.text,
    // With lines held back for the private message, the public reply alone is not the whole answer.
    needsHumanNoDm: answer.withheld,
    publicIsCatalogDraft: true,
  }
}

/** The fixed thank-you, with the first name only when it does not read as money talk. */
function fixedThanks(ctx: ReplyContext, name: string | null): string | null {
  return (
    moneyFree(safePraiseReply({ ...ctx, authorFirstName: name ?? undefined })) ??
    moneyFree(safePraiseReply({ ...ctx, authorFirstName: undefined }))
  )
}

/**
 * Praise keeps the thank-you it always got; the private message is the generic
 * one. Praise that talks money ("so cheap and wonderful") gets the fixed
 * thank-you instead of the model's: a model draft may say the money word back
 * in public ("glad you found it cheap").
 */
function praisePlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const { needsHuman } = input.decision
  const publicReply = input.intent === 'price' ? fixedThanks(input.ctx, name) : input.decision.publicReply
  return {
    ...NOTHING,
    rule: 'keep_public',
    dm: genericDm(name, input.hasTourCatalog),
    publicAfterDm: publicReply,
    publicNoDm: publicReply,
    needsHumanAfterDm: needsHuman,
    needsHumanNoDm: needsHuman,
  }
}

/**
 * Tagging a friend, an emoji, a sticker: a private message and no public reply.
 * A comment with a price word that was not read as a question gets the same,
 * but stays with a person: it may be a price enquiry in words we do not know.
 */
function dmOnlyPlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const unreadPriceWord = input.intent === 'price'
  return {
    ...NOTHING,
    rule: 'dm_only',
    dm: genericDm(name, input.hasTourCatalog),
    needsHumanAfterDm: unreadPriceWord,
    needsHumanNoDm: unreadPriceWord,
  }
}

/**
 * A reply under another comment never gets a private message. A question may
 * get a public answer (the catalog answer, else "please send us a message");
 * anything else gets nothing at all, so a thank-you under our own reply is
 * never thanked again.
 */
function forNestedReply(plan: AutoAnswerPlan, name: string | null): AutoAnswerPlan {
  const isPrice = plan.rule === 'price_from_catalog' || plan.rule === 'price_generic'
  const isQuestion = plan.rule === 'answer_from_catalog' || plan.rule === 'question_generic'
  if (!isPrice && !isQuestion) {
    // Nothing is sent. A price word that was not read as a question keeps its place with a person here too.
    const stays = plan.rule === 'dm_only' && plan.needsHumanNoDm
    return { ...NOTHING, rule: 'no_action', needsHumanAfterDm: stays, needsHumanNoDm: stays }
  }

  if (plan.publicIsCatalogDraft) {
    return { ...plan, dm: null, publicAfterDm: plan.publicNoDm, needsHumanAfterDm: plan.needsHumanNoDm }
  }
  const line = noDmLine(name)
  return { ...NOTHING, rule: isPrice ? 'price_generic' : 'question_generic', publicAfterDm: line, publicNoDm: line }
}

/** The client's own switches: no private messages, or no public replies of this kind. */
function applySwitches(plan: AutoAnswerPlan, input: PlanInput): AutoAnswerPlan {
  const publicAllowed = plan.rule === 'keep_public' ? input.allowPublicPraise : input.allowPublicQuestion
  const publicNoDm = publicAllowed ? plan.publicNoDm : null
  return {
    ...plan,
    dm: input.allowDm ? plan.dm : null,
    publicAfterDm: publicAllowed ? plan.publicAfterDm : null,
    publicNoDm,
    // A catalog answer that reached the person by neither route is not answered.
    needsHumanNoDm: plan.rule === 'answer_from_catalog' && publicNoDm === null ? true : plan.needsHumanNoDm,
  }
}

/** Decide what to say to one comment. Pure: the same input always gives the same plan. */
export function planAutoAnswer(input: PlanInput): AutoAnswerPlan {
  const { decision, intent } = input
  const handoff = handoffReason(decision.category, decision.confidence, intent, decision.ownBookingIssue)
  if (handoff !== null) return { ...NOTHING, rule: 'handoff', handoff }

  const name = safeFirstName(input.ctx.authorFirstName)
  // "Thanks for asking" and a price are only for someone who asked. A remark
  // that merely mentions a cost is handled by its category like any other.
  const asksPrice = intent === 'price' && (decision.category === 'question' || input.asksInWords)
  const plan = asksPrice ? pricePlan(input, name)
    : decision.category === 'question' ? questionPlan(input, name)
    : decision.category === 'praise' ? praisePlan(input, name)
    : dmOnlyPlan(input, name)
  return applySwitches(input.isReply ? forNestedReply(plan, name) : plan, input)
}

/** The public text a plan intends when its private message lands (what a dry run stores). */
export function intendedPublicText(plan: AutoAnswerPlan): string | null {
  return plan.dm !== null ? plan.publicAfterDm : plan.publicNoDm
}

/** True when a plan has nothing to send at all. */
export function isEmptyPlan(plan: AutoAnswerPlan): boolean {
  return plan.dm === null && plan.publicAfterDm === null && plan.publicNoDm === null
}
