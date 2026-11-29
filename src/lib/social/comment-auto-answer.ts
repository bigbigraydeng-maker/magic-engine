/**
 * Auto-answer for Facebook Page comments: what to say, decided without touching
 * the database or the network.
 *
 * Three modes per client (social_comment_config.auto_answer_mode):
 *   off      the engine behaves as it did before this module existed
 *   dry_run  the plan is computed and stored on the row; nothing is sent
 *   live     the plan is sent: one private message first, then a public reply
 *
 * What a plan may say:
 *   - Complaint, refund and booking-change wording is never answered here. It
 *     is left to a person exactly as before, whatever the mode.
 *   - A price question is answered in the PRIVATE message only, and only with
 *     strings published in the client's catalog. A public reply never mentions
 *     money.
 *   - Any other question is answered from the catalog draft (the model only
 *     picks which published lines apply; see comment-tour-draft.ts).
 *   - Everyone else gets the generic private message.
 *
 * The comment text never reaches a template. The keyword router and the
 * classifier read it to choose a rule, the fact-picking step reads it to choose
 * published lines, and that is all.
 */

import type { PublishedTourFact } from '@/lib/tour-catalog/publish-contract'
import type { CommentDecision } from './comment-classifier'
import type { ReplyContext } from './comment-guardrails'
import type { CommentIntent } from './comment-routing'
import { answerSentences, safeFirstName, talksMoney } from './comment-tour-draft'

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

/** The flags to store with a plan: what the row already carried, minus stale markers, plus this plan's. */
export function autoAnswerFlags(
  carried: readonly string[],
  mode: ActiveAutoAnswerMode,
  plan: Pick<AutoAnswerPlan, 'tourName' | 'publicIsCatalogDraft'>,
): string[] {
  const out = carried.filter(
    (f) =>
      f !== AUTO_ANSWER_FLAG &&
      f !== AUTO_ANSWER_DRY_RUN_FLAG &&
      f !== TOUR_DRAFT_FLAG &&
      !f.startsWith(TOUR_NAME_FLAG_PREFIX),
  )
  if (plan.tourName !== null) {
    if (mode === 'dry_run' && plan.publicIsCatalogDraft) out.push(TOUR_DRAFT_FLAG)
    out.push(`${TOUR_NAME_FLAG_PREFIX}${plan.tourName}`)
  }
  out.push(mode === 'live' ? AUTO_ANSWER_FLAG : AUTO_ANSWER_DRY_RUN_FLAG)
  return out
}

// ---------------------------------------------------------------------------
// Who is never answered by the machine
// ---------------------------------------------------------------------------

export type HandoffReason = 'complaint' | 'refund' | 'booking_change' | 'spam' | 'classifier_unsure'

/**
 * Why this comment stays with a person, or null when the machine may answer.
 * This check wins over every other rule and does not depend on the mode.
 */
export function handoffReason(
  category: string | null,
  confidence: number,
  intent: CommentIntent,
): HandoffReason | null {
  if (intent === 'complaint' || intent === 'refund' || intent === 'booking_change') return intent
  if (category === 'complaint') return 'complaint'
  if (category === 'spam') return 'spam'
  // Never classified, or a category this module does not know.
  if (category !== 'praise' && category !== 'question' && category !== 'other') return 'classifier_unsure'
  // The classifier failed or would not say what this is. Without it a complaint
  // that uses none of the keywords looks like small talk, so nobody is messaged.
  if (category === 'other' && !(confidence > 0)) return 'classifier_unsure'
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

/** The price message: fixed lead-ins around the tour's published name, price and single supplement. */
export function composePriceDm(tour: PublishedTourFact, name: string | null): string {
  const parts = [`${hi(name)}, thanks for asking about ${tour.name.trim()}.`, `Price: ${published(tour.displayPriceText)}.`]
  const single = published(tour.singleSupplement)
  if (single.length > 0) parts.push(`Single supplement: ${single}.`)
  parts.push(CLOSING_LINE)
  return parts.join(' ')
}

/** Whole numbers as written ("2,000", "12.50"), so "2" is not excused by "2,000". Full-width digits fold to ASCII. */
function numbersIn(text: string): string[] {
  return text.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g) ?? []
}

/** Numbers in `text` that the tour's published name, price and single supplement do not contain. */
export function ungroundedDigits(text: string, tour: PublishedTourFact): string[] {
  const source = [tour.name, tour.title ?? '', tour.displayPriceText ?? '', tour.singleSupplement ?? ''].join('\n')
  const known = new Set(numbersIn(source))
  return numbersIn(text).filter((n) => !known.has(n))
}

/**
 * The catalog price message for this tour, or null when the catalog cannot back
 * one: no published price, a departure priced differently from the tour (there
 * is then no single price to quote), a number the catalog does not contain, a
 * link, or a message too long to be ours.
 */
export function priceDmFor(
  tour: PublishedTourFact | null,
  name: string | null,
  compose: PriceDmComposer = composePriceDm,
): string | null {
  if (tour === null || published(tour.displayPriceText).length === 0) return null
  if (tour.departures.some((d) => published(d.priceTextOverride).length > 0)) return null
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

export interface AutoAnswerPlan {
  rule: AutoAnswerRule
  /** Set only for rule 'handoff'. */
  handoff: HandoffReason | null
  /** Private message to try first, or null. */
  dm: string | null
  /** Public reply when the private message landed. */
  publicAfterDm: string | null
  /** Public reply when no private message landed (refused, failed or switched off). */
  publicNoDm: string | null
  needsHumanAfterDm: boolean
  needsHumanNoDm: boolean
  /** Tour the answer was written from. */
  tourName: string | null
  /** True when the public reply is the catalog draft itself. */
  publicIsCatalogDraft: boolean
}

export interface PlanInput {
  decision: Pick<CommentDecision, 'category' | 'confidence' | 'publicReply' | 'needsHuman'>
  intent: CommentIntent
  ctx: ReplyContext
  /** The client has a published tour catalog. */
  hasTourCatalog: boolean
  /** The one sellable tour the post names, when there is exactly one. */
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

/**
 * The two public replies that point to a private message instead of answering
 * here: one for when it landed, one for when it did not. A first name that
 * reads as money talk is dropped rather than sent.
 */
function publicPair(name: string | null, dmHasDetails: boolean): PublicPair {
  return {
    publicAfterDm:
      moneyFree(sentPrivateMessageLine(name, dmHasDetails)) ?? moneyFree(sentPrivateMessageLine(null, dmHasDetails)),
    publicNoDm: moneyFree(pleaseMessageUsLine(name)) ?? moneyFree(pleaseMessageUsLine(null)),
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

function pricePlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const priceDm = priceDmFor(input.tour, name, input.composePrice)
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

function questionPlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const dm = input.draft ? answerDm(input.draft, name) : null
  if (input.draft && dm !== null) {
    const reply = input.draft.reply
    return {
      ...NOTHING,
      rule: 'answer_from_catalog',
      dm,
      publicAfterDm: reply,
      publicNoDm: reply,
      needsHumanAfterDm: false,
      needsHumanNoDm: false,
      tourName: input.draft.tourName,
      publicIsCatalogDraft: true,
    }
  }
  return { ...NOTHING, rule: 'question_generic', dm: genericDm(name, input.hasTourCatalog), ...publicPair(name, false) }
}

/** Praise keeps the thank-you it always got; the private message is the generic one. */
function praisePlan(input: PlanInput, name: string | null): AutoAnswerPlan {
  const { publicReply, needsHuman } = input.decision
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
  const handoff = handoffReason(decision.category, decision.confidence, intent)
  if (handoff !== null) return { ...NOTHING, rule: 'handoff', handoff }

  const name = safeFirstName(input.ctx.authorFirstName)
  if (intent === 'price') return applySwitches(pricePlan(input, name), input)
  if (decision.category === 'question') return applySwitches(questionPlan(input, name), input)
  if (decision.category === 'praise') return applySwitches(praisePlan(input, name), input)
  // Tagging a friend, an emoji, a sticker: a private message and no public reply.
  const dmOnly: AutoAnswerPlan = {
    ...NOTHING,
    rule: 'dm_only',
    dm: genericDm(name, input.hasTourCatalog),
    needsHumanAfterDm: false,
    needsHumanNoDm: false,
  }
  return applySwitches(dmOnly, input)
}

/** The public text a plan intends when its private message lands (what a dry run stores). */
export function intendedPublicText(plan: AutoAnswerPlan): string | null {
  return plan.dm !== null ? plan.publicAfterDm : plan.publicNoDm
}
