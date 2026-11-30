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
  | 'stage_changed_after_mail' | 'write_failed' | 'text_unreadable'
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

export function decideStageLane(f: StageLaneFacts): StageLaneVerdict {
  if (f.extraction.kind === 'balance') return { act: 'ignore' }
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

  if (f.cancelWords) return { act: 'review', reason: 'cancel_words' }
  if (f.previouslyRejected) return { act: 'review', reason: 'previously_rejected' }
  if (f.doNotContact) return { act: 'review', reason: 'do_not_contact' }

  if (f.extraction.kind === 'unknown') return { act: 'review', reason: 'unknown_kind' }
  if (f.extraction.kind === 'full') return { act: 'review', reason: 'full_without_stage_rule' }

  if (f.stage !== null && !STAGE_ADVANCE_FROM.has(f.stage)) {
    return { act: 'review', reason: 'stage_not_advanceable' }
  }
  if (f.stageChangedAfterMail) return { act: 'review', reason: 'stage_changed_after_mail' }

  return { act: 'advance' }
}

interface StageState {
  stage: string | null
  stageChangedAfterMail: boolean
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
    .select('id')
    .eq('client_id', clientId)
    .eq('contact_id', contactId)
    .gte('created_at', sentAt)
    .limit(1)
  if (eErr) throw new Error(`读取阶段变更失败：${eErr.message}`)

  return {
    stage: (contact as { stage: string | null } | null)?.stage ?? null,
    stageChangedAfterMail: (events ?? []).length > 0,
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

/** 摘要里带付款字样的信排前面（再按新到旧）：一天读不完 100 封时，丢下的也是最不可能是收款的。 */
const PAYMENT_HINT = /\b(deposit|payment|paid|received|receipt)\b|定金|订金|付款|收到|到账|全款/i

export function paymentLikeFirst(list: readonly Candidate[]): Candidate[] {
  const hit = (c: Candidate) => PAYMENT_HINT.test(c.body ?? '')
  return [...list.filter(hit), ...list.filter((c) => !hit(c))]
}

/** 微软限流（429）、服务端出错（5xx）或没连上（无状态码）才值得再读一次；404 之类再读也没用。 */
export function isRetryableFetch(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}
