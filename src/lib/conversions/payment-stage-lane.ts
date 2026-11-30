/**
 * 付款邮件的「阶段通道」：公司自己的邮件确认收到定金、但信里没写金额时，购买通道会把它丢掉。
 * 这里只把客人的 CRM 阶段推进到 deposit_paid（按客户开关），或者把邮件列出来给人看。
 * 绝不写 me_sale_outcomes，也绝不向任何广告平台发送任何东西。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { advanceContactStage } from '@/lib/crm/advance-contact-stage'
import { contactKindOf, readDomainRules } from '@/lib/crm/contact-kind'
import { looksLikeCustomerAddress } from '@/lib/mailchimp/paid-signal'
import type { PaymentExtraction } from './payment-email-extract'
import { parseCrmStageSignalsConfig } from './crm-stage-signals'
import { hasRecentRejection, type Candidate, type ContactFacts } from './payment-email-detect-reads'

export const STAGE_LANE_ACTOR = 'auto:payment-detect'

export const STAGE_ADVANCE_FROM: ReadonlySet<string> = new Set(['new', 'contacted', 'quoted'])

const PAID_OR_LATER = new Set(['deposit_paid', 'paid_full', 'traveling_soon', 'trip_completed'])

export const MAX_STAGE_ITEMS = 60

type Confirmed = Extract<PaymentExtraction, { status: 'confirmed' }>

export type StageLaneOutcome = 'advanced' | 'would_advance' | 'review' | 'failed'
export type StageLaneReason =
  | 'unknown_kind' | 'full_without_stage_rule' | 'forwarded' | 'recipient_mismatch' | 'not_a_guest'
  | 'cancel_words' | 'previously_rejected' | 'do_not_contact' | 'stage_not_advanceable'
  | 'stage_changed_after_mail' | 'write_failed'
  | 'has_amount' | 'would_report_to_ads' | 'already_advanced_once'
export interface StageLaneItem {
  messageId: string
  contactId: string
  sentAt: string
  outcome: StageLaneOutcome
  reason: StageLaneReason | null
}

export function readStageLaneEnabled(leadsConfig: unknown): boolean {
  if (typeof leadsConfig !== 'object' || leadsConfig === null) return false
  const detect = (leadsConfig as Record<string, unknown>).payment_email_detect
  if (typeof detect !== 'object' || detect === null) return false
  return (detect as Record<string, unknown>).advance_stage_without_amount === true
}

export interface StageLaneFacts {
  extraction: Confirmed
  recipient: string | null
  contactEmails: readonly string[]
  leadsConfig: unknown
  ownDomains: readonly string[]
  cancelWords: boolean
  previouslyRejected: boolean
  doNotContact: boolean
  stage: string | null
  stageChangedAfterMail: boolean
  /** 这条通道以前改过这位客人：员工可能改回去了，再来一封也只列给人看。 */
  alreadyAdvancedOnce: boolean
}
export type StageLaneVerdict = { act: 'advance' } | { act: 'review'; reason: StageLaneReason } | { act: 'ignore' }

const BLOCKING_FLAGS: ReadonlySet<string> = new Set([
  'forwarded',
  'embedded_forward',
  'mixed_with_chasing',
  'evidence_not_verbatim',
])

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

/** 这个客户的「改到 deposit_paid」会不会被线索阶段回传报给广告平台；会就不自动改（这条通道承诺不外发）。 */
function depositStageReportsToAds(leadsConfig: unknown): boolean {
  const cfg = parseCrmStageSignalsConfig(leadsConfig)
  return cfg !== null && cfg.enabled && cfg.stages.some((s) => s.stageKeys.includes('deposit_paid'))
}

/** 身份类检查（b–e）：已付/非客人/转发/收件人不符。命中即返回，未命中返回 null。 */
function checkIdentity(f: StageLaneFacts): StageLaneVerdict | null {
  if (f.stage !== null && PAID_OR_LATER.has(f.stage)) return { act: 'ignore' }

  const kindInput = [...f.contactEmails, ...(f.recipient ? [f.recipient] : [])]
  if (contactKindOf(kindInput, readDomainRules(f.leadsConfig)) !== 'retail') {
    return { act: 'review', reason: 'not_a_guest' }
  }

  if (f.extraction.flags.some((flag) => BLOCKING_FLAGS.has(flag))) {
    return { act: 'review', reason: 'forwarded' }
  }

  if (f.recipient === null || !looksLikeCustomerAddress(f.recipient, f.ownDomains)) {
    return { act: 'review', reason: 'recipient_mismatch' }
  }
  const recipient = normalizeEmail(f.recipient)
  if (!f.contactEmails.some((e) => normalizeEmail(e) === recipient)) {
    return { act: 'review', reason: 'recipient_mismatch' }
  }

  return null
}

export function decideStageLane(f: StageLaneFacts): StageLaneVerdict {
  if (f.extraction.kind === 'balance') return { act: 'ignore' }
  const identity = checkIdentity(f)
  if (identity !== null) return identity

  if (f.cancelWords) return { act: 'review', reason: 'cancel_words' }
  if (f.previouslyRejected) return { act: 'review', reason: 'previously_rejected' }
  if (f.doNotContact) return { act: 'review', reason: 'do_not_contact' }

  if (f.extraction.kind === 'unknown') return { act: 'review', reason: 'unknown_kind' }
  if (f.extraction.kind === 'full') return { act: 'review', reason: 'full_without_stage_rule' }
  if (f.extraction.amountIssue !== 'missing') return { act: 'review', reason: 'has_amount' }

  if (f.stage !== null && !STAGE_ADVANCE_FROM.has(f.stage)) {
    return { act: 'review', reason: 'stage_not_advanceable' }
  }
  if (f.stageChangedAfterMail) return { act: 'review', reason: 'stage_changed_after_mail' }

  if (f.alreadyAdvancedOnce) return { act: 'review', reason: 'already_advanced_once' }
  if (depositStageReportsToAds(f.leadsConfig)) return { act: 'review', reason: 'would_report_to_ads' }

  return { act: 'advance' }
}

interface StageState {
  stage: string | null
  stageChangedAfterMail: boolean
  alreadyAdvancedOnce: boolean
}

async function readStageState(
  supabase: SupabaseClient,
  clientId: string,
  contactId: string,
  sentAt: string,
): Promise<StageState> {
  const { data: contact, error: cErr } = await supabase
    .from('contacts')
    .select('stage')
    .eq('id', contactId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (cErr) throw new Error(`读取客人阶段失败：${cErr.message}`)

  const { data: events, error: eErr } = await supabase
    .from('contact_stage_events')
    .select('created_at, changed_by')
    .eq('client_id', clientId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (eErr) throw new Error(`读取阶段变更失败：${eErr.message}`)

  const rows = (events ?? []) as Array<{ created_at: string; changed_by: string | null }>
  return {
    stage: (contact as { stage: string | null } | null)?.stage ?? null,
    stageChangedAfterMail: rows.some((r) => Date.parse(r.created_at) >= Date.parse(sentAt)),
    alreadyAdvancedOnce: rows.some((r) => r.changed_by === STAGE_LANE_ACTOR),
  }
}

export interface RunStageLaneInput {
  supabase: SupabaseClient
  clientId: string
  leadsConfig: unknown
  ownDomains: readonly string[]
  enabled: boolean
  dryRun: boolean
  now: Date
  cand: Candidate
  extraction: Confirmed
  facts: ContactFacts
  recipient: string | null
  cancelWords: boolean
}

function makeItem(
  cand: Candidate,
  outcome: StageLaneOutcome,
  reason: StageLaneReason | null,
): StageLaneItem {
  return { messageId: cand.messageId, contactId: cand.contactId, sentAt: cand.sentAt, outcome, reason }
}

export async function runStageLane(input: RunStageLaneInput): Promise<StageLaneItem | null> {
  const { supabase, clientId, cand, extraction } = input
  if (extraction.kind === 'balance') return null

  const state = await readStageState(supabase, clientId, cand.contactId, cand.sentAt)
  const previouslyRejected = await hasRecentRejection(supabase, clientId, cand.contactId, input.now)

  const verdict = decideStageLane({
    extraction,
    recipient: input.recipient,
    contactEmails: input.facts.emails,
    leadsConfig: input.leadsConfig,
    ownDomains: input.ownDomains,
    cancelWords: input.cancelWords,
    previouslyRejected,
    doNotContact: input.facts.doNotContact,
    stage: state.stage,
    stageChangedAfterMail: state.stageChangedAfterMail,
    alreadyAdvancedOnce: state.alreadyAdvancedOnce,
  })

  if (verdict.act === 'ignore') return null
  if (verdict.act === 'review') return makeItem(cand, 'review', verdict.reason)
  if (!input.enabled || input.dryRun) return makeItem(cand, 'would_advance', null)

  try {
    const res = await advanceContactStage(
      supabase,
      clientId,
      cand.contactId,
      'deposit_paid',
      '公司邮件确认收到定金（自动）',
      STAGE_LANE_ACTOR,
      state.stage,
    )
    if (res.ok && res.changed) return makeItem(cand, 'advanced', null)
    if (res.ok && !res.changed) return null
    console.error('[runStageLane] 推进阶段失败:', cand.contactId, res.ok ? 'not_changed' : 'error')
    return makeItem(cand, 'failed', 'write_failed')
  } catch (err) {
    console.error('[runStageLane] 推进阶段异常:', cand.contactId, err instanceof Error ? err.name : 'unknown')
    return makeItem(cand, 'failed', 'write_failed')
  }
}

/** 摘要里带付款字样的信先读（组内仍是新到旧）。 */
const PAYMENT_HINT = /\b(deposit|payment|paid|received|receipt)\b|定金|订金|付款|收到|到账|全款/i

/** 每次至少留给「不像收款」的新信这么多名额：确认句可能在 255 字摘要之后，摘要里看不出来。 */
export const RESERVED_FOR_NEWEST = 30

export function pickBatch(list: readonly Candidate[], limit: number): Candidate[] {
  const hit = (c: Candidate) => PAYMENT_HINT.test(c.body ?? '')
  const hinted = list.filter(hit)
  const others = list.filter((c) => !hit(c))
  const firstHinted = hinted.slice(0, Math.max(limit - Math.min(RESERVED_FOR_NEWEST, others.length), 0))
  const fill = others.slice(0, limit - firstHinted.length)
  return [...firstHinted, ...fill]
}

/** 微软限流（429）、服务端出错（5xx）或没连上（无状态码）才值得再读一次；404 之类再读也没用。 */
export function isRetryableFetch(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}
