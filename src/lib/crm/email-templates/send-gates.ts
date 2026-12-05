/**
 * The new gates of the template send path, in the order `sendMailNew` calls them:
 *   preLock  — template/catalog freshness, picks, content checks (links, markers, phrases)
 *   inLock   — same-call / same-template duplicates, then the rolling per-guest cap
 * Everything the gates read comes in through `SendGateData`, so each failure path is testable without a database.
 * Design: docs/specs/2026-10-28-crm-post-call-email-templates-design-v0.md §8.
 */

import { createHash } from 'node:crypto'
import type { EmailUnsubscribeRead } from '@/lib/crm/email-unsubscribe'
import { isAutomatedTemplateKey } from './automated-template-key'
import type { EffectiveEmailConfig } from './effective-config'
import { getProvider } from './facts/registry'
import type { FactProvider, PickInput, PublishedTourFact, RenderFacts } from './facts/types'
import { evaluateContentGates } from './gates/content-gates'
import { evaluateFollowUp } from './gates/follow-up'
import { evaluateFrequency } from './gates/frequency'
import type { ExemptIdLoader, FrequencySources, GateViolation } from './gates/types'
import { evaluateCatalogue } from './gates/catalogue'
import { scanPlaceholders } from './placeholders'
import { catalogueRenderFields, renderTemplate } from './render'
import { checkTemplateSendable } from './template-store'
import { DEFAULT_TIME_ZONE, isValidTimeZone } from './time-zone'
import type { CallBasis, EmailTemplateVersion, StoredReceipt } from './types'

export type GateReason =
  | 'config_invalid'
  | 'recipient_not_allowed'
  | 'template_unavailable'
  | 'template_automated'
  | 'template_outdated'
  | 'catalog_outdated'
  | 'catalog_unreadable'
  | 'tour_unavailable'
  | 'invalid_pick'
  | 'placeholder_left'
  | 'link_not_https'
  | 'link_userinfo'
  | 'link_host_not_allowed'
  | 'tour_page_not_on_sale'
  | 'departure_not_on_sale'
  | 'content_blocked'
  | 'catalogue_expired'
  | 'catalogue_unavailable'
  | 'already_followed_up'
  | 'duplicate_template'
  | 'email_unsubscribed'
  | 'unsubscribe_unverifiable'
  | 'frequency_cap'
  | 'frequency_unverifiable'
  | 'booked_elsewhere'
  | 'booked_unverifiable'
  | 'internal_error'

export const GATE_MESSAGES: Record<GateReason, string> = {
  config_invalid: '发信设置无效，这封没有发出，请找 Magic Lab 团队。',
  recipient_not_allowed: '试运行期间只能发给测试地址，这封没有发出。',
  template_unavailable: '这个模板已被停用或不存在，这封没有发出。',
  template_automated: '这是系统自动发的信的模板，不能手动发。这封没有发出。',
  template_outdated: '模板刚被更新，请重新生成预览后再发。',
  catalog_outdated: '官网价格或班期刚更新，请重新生成预览后再发。',
  catalog_unreadable: '暂时读不到官网上架数据，这封没有发出，请稍后再试。',
  tour_unavailable: '所选的团或班期已不在售，请重新选择。',
  invalid_pick: '所选的团不符合模板要求，请重新选择。',
  placeholder_left: '正文里还有没填的占位符或「待确认」标记，请先改掉。',
  link_not_https: '链接必须以 https 开头。',
  link_userinfo: '链接里不能带用户名或密码。',
  link_host_not_allowed: '正文里有不在白名单里的链接，请改成官网链接。',
  tour_page_not_on_sale: '正文里有指向已下架团页的链接，请改掉。',
  departure_not_on_sale: '正文里的链接指向一个已不在售的班期，请改掉。',
  content_blocked: '正文里有不允许写的内容，请按提示改掉。',
  catalogue_expired: '手册已过期，这封没有发出。请等新版手册换上后再发。',
  catalogue_unavailable: '这个客户还没配目录，或目录已过期，这封没有发出。',
  already_followed_up: '这次通话后已经发过跟进邮件了。',
  duplicate_template: '同一个模板刚给他发过，请稍后再发。',
  email_unsubscribed: '这位客人已经退订了邮件，这封没有发出。打电话不受影响。',
  unsubscribe_unverifiable: '暂时查不到他有没有退订邮件，先别发，稍后再试。',
  frequency_cap: '他最近收到的邮件已达上限。',
  frequency_unverifiable: '暂时数不清他这周收了几封，先别发，稍后再试。',
  booked_elsewhere: '这位客人可能已经在另一条记录上订团了，这封没有发出。',
  booked_unverifiable: '暂时查不到他有没有在别的记录订团，先别发，稍后再试。',
  internal_error: '系统内部出错，这封没有发出。',
}

const CONTENT_REASONS: ReadonlySet<string> = new Set([
  'placeholder_left',
  'link_not_https',
  'link_userinfo',
  'link_host_not_allowed',
  'tour_page_not_on_sale',
  'departure_not_on_sale',
])

export interface TemplateRequest {
  key: string
  version: number
  catalogVersion: number | null
  picks: PickInput[]
  inputs: Record<string, string>
  /** What the browser claims; the server decides what is believed (see decideCallBasis). */
  callBasis: CallBasis
}

/** Facts about one send attempt, for the receipt. Never contains an address or a body. */
export interface SendMeta {
  templateKey: string | null
  templateVersion: number | null
  catalogVersion: number | null
  callBasis: CallBasis
  editedAfterRender: boolean | null
  renderedSha256: string | null
  finalSha256: string | null
  warnings: string[]
  blockDetail: string | null
  /** The sending mailbox, once chosen (set by sendMailNew; the gates never know it). */
  mailbox: string | null
}

export function emptyMeta(): SendMeta {
  return {
    templateKey: null,
    templateVersion: null,
    catalogVersion: null,
    callBasis: 'none',
    editedAfterRender: null,
    renderedSha256: null,
    finalSha256: null,
    warnings: [],
    blockDetail: null,
    mailbox: null,
  }
}

export interface GateState {
  templateKey: string | null
  callEvidenceAt: string | null
  addresses: string[]
  /** The published facts preLock already read (link labelling inside the lock must not read the database again). */
  linkFacts?: RenderFacts | null
}

export type GateStatus = 403 | 409 | 503
export type GateFailure = { ok: false; status: GateStatus; reason: GateReason; error: string; meta: SendMeta }
export type PreLockResult = { ok: true; meta: SendMeta; state: GateState } | GateFailure
export type InLockResult = { ok: true; meta: SendMeta } | GateFailure

export interface PreLockArgs {
  clientId: string
  contactId: string
  sentByEmail: string
  config: EffectiveEmailConfig
  subject: string
  body: string
  footer: string | null
  template: TemplateRequest | null
  to: string
  now: Date
}

export interface InLockArgs {
  clientId: string
  contactId: string
  config: EffectiveEmailConfig
  state: GateState
  meta: SendMeta
  now: Date
}

export interface MailNewGates {
  preLock(args: PreLockArgs): Promise<PreLockResult>
  inLock(args: InLockArgs): Promise<InLockResult>
}

export interface ContactView {
  displayName: string | null
  /** Every email address of the guest (primary + identities). */
  addresses: string[]
  /** Most recent connected system call within the call window, or null. */
  callEvidenceAt: string | null
}

export type FactsLoad = { ok: true; version: number; tours: PublishedTourFact[] } | { ok: false; error: string }

export interface SendGateData {
  loadTemplate(clientId: string, key: string): Promise<EmailTemplateVersion | null>
  loadFacts(clientId: string, today: string): Promise<FactsLoad>
  loadContactView(clientId: string, contactId: string, callWindowHours: number, now: Date): Promise<ContactView | null>
  loadSenderName(clientId: string, email: string): Promise<string | null>
  sentTemplateReceiptsSince(clientId: string, contactId: string, sinceIso: string): Promise<StoredReceipt[]>
  /** Provider message ids of the mails these templates sent to this guest since `sinceIso`; throws when it cannot list them all. */
  exemptMessageIdsSince(clientId: string, contactId: string, templateKeys: readonly string[], sinceIso: string): Promise<string[]>
  frequencySources: FrequencySources
  /**
   * Did the guest unsubscribe from e-mail (ME's one-click link), on this contact or on any of these addresses?
   * A failed read must come back as `ok:false`.
   */
  loadEmailUnsubscribed(clientId: string, contactId: string, addresses: readonly string[]): Promise<EmailUnsubscribeRead>
  /** The client's own time zone ("today" differs between Sydney and Auckland). Absent = the default zone. */
  loadTimeZone?(clientId: string): Promise<string>
}

export { DEFAULT_TIME_ZONE }

/**
 * The client's own time zone when the data layer can tell (`loadTimeZone`), else the fallback. A zone that cannot be
 * read must not stop a send, but it also must not pretend: the fallback is the default market's zone.
 */
export async function resolveTimeZone(data: Pick<SendGateData, 'loadTimeZone'>, clientId: string, fallback: string): Promise<string> {
  if (data.loadTimeZone === undefined) return fallback
  try {
    const zone = await data.loadTimeZone(clientId)
    return isValidTimeZone(zone) ? zone : fallback
  } catch (err) {
    console.error('[send-gates] time zone unreadable, using the default:', errorText(err))
    return fallback
  }
}

export function todayInZone(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function formatInZone(iso: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function decideCallBasis(claimed: CallBasis, evidenceAt: string | null): CallBasis {
  if (evidenceAt !== null) return 'system_call'
  return claimed === 'staff_attested' ? 'staff_attested' : 'none'
}

export function computeCallWhen(
  basis: CallBasis,
  evidenceAt: string | null,
  now: Date,
  timeZone: string,
): 'today' | 'yesterday' | 'recently' | null {
  if (basis === 'none') return null
  if (basis === 'staff_attested' || evidenceAt === null) return 'today'
  const callDay = todayInZone(new Date(evidenceAt), timeZone)
  if (callDay === todayInZone(now, timeZone)) return 'today'
  if (callDay === todayInZone(new Date(now.getTime() - 86_400_000), timeZone)) return 'yesterday'
  return 'recently'
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function fail(status: GateStatus, reason: GateReason, meta: SendMeta, extra?: string): GateFailure {
  const base = GATE_MESSAGES[reason]
  return { ok: false, status, reason, error: extra ? `${base}（${extra}）` : base, meta }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// What goes into the receipt: the rule ids / codes only. A violation's detail can be a piece of the mail itself (a
// leftover "[Name]", a whole URL), and receipts never hold message text. The staff member still sees the detail in the
// refusal message that comes back to them.
function summarise(blocks: readonly GateViolation[]): string {
  const text = blocks.map((b) => b.ruleId ?? b.code).join(' | ')
  return text.length > 300 ? text.slice(0, 300) : text
}

function reasonOf(violation: GateViolation): GateReason {
  return CONTENT_REASONS.has(violation.code) ? (violation.code as GateReason) : 'content_blocked'
}

interface TemplateStage {
  ok: true
  tpl: EmailTemplateVersion
  provider: FactProvider | null
  facts: RenderFacts | null
}

async function templateStage(
  args: PreLockArgs,
  template: TemplateRequest,
  data: SendGateData,
  tz: string,
  meta: SendMeta,
): Promise<TemplateStage | GateFailure> {
  // The key comes from the browser: an automated letter's template is refused here, not only hidden from the picker.
  if (isAutomatedTemplateKey(template.key)) return fail(409, 'template_automated', meta)
  const tpl = await data.loadTemplate(args.clientId, template.key)
  const sendable = checkTemplateSendable(tpl, template.version)
  if (!sendable.ok || tpl === null) return fail(409, sendable.ok ? 'template_unavailable' : sendable.reason, meta)
  meta.templateKey = tpl.templateKey
  meta.templateVersion = tpl.version
  if (tpl.factSource === 'none') return { ok: true, tpl, provider: null, facts: null }

  const provider = getProvider(tpl.factSource)
  if (provider === null) return fail(503, 'internal_error', meta, `fact source ${tpl.factSource}`)
  const loaded = await data.loadFacts(args.clientId, todayInZone(args.now, tz))
  if (!loaded.ok) return fail(503, 'catalog_unreadable', meta)
  meta.catalogVersion = loaded.version
  if (template.catalogVersion !== loaded.version) return fail(409, 'catalog_outdated', meta)

  const resolved = provider.resolvePicks(loaded.tours, template.picks, tpl.pickFilter, tpl.pickMode)
  if (!resolved.ok) return fail(409, resolved.reason, meta, resolved.detail)
  const sellable = provider.sellable(resolved.picks)
  if (!sellable.ok) return fail(409, 'tour_unavailable', meta, sellable.detail)
  const facts: RenderFacts = {
    tours: loaded.tours,
    picks: resolved.picks,
    settings: args.config.providers.publishedTours ?? null,
    linkHosts: args.config.guardrails.allowedLinkHosts,
  }
  return { ok: true, tpl, provider, facts }
}

// Free-compose sends still get their links checked against the published catalog when the client has a tour site.
async function linkFactsStage(
  args: PreLockArgs,
  data: SendGateData,
  tz: string,
  meta: SendMeta,
): Promise<{ ok: true; provider: FactProvider | null; facts: RenderFacts | null } | GateFailure> {
  const settings = args.config.providers.publishedTours
  if (settings === undefined) return { ok: true, provider: null, facts: null }
  const provider = getProvider('published_tours')
  if (provider === null) return { ok: true, provider: null, facts: null }
  const loaded = await data.loadFacts(args.clientId, todayInZone(args.now, tz))
  if (!loaded.ok) return fail(503, 'catalog_unreadable', meta)
  meta.catalogVersion = loaded.version
  return { ok: true, provider, facts: { tours: loaded.tours, picks: [], settings, linkHosts: args.config.guardrails.allowedLinkHosts } }
}

async function attachRenderHash(
  args: PreLockArgs,
  template: TemplateRequest,
  stage: TemplateStage,
  view: ContactView,
  data: SendGateData,
  tz: string,
  meta: SendMeta,
): Promise<void> {
  const senderName = await data.loadSenderName(args.clientId, args.sentByEmail).catch(() => null)
  const rendered = renderTemplate(stage.tpl, {
    contactName: view.displayName,
    senderDisplayName: senderName,
    callWhen: computeCallWhen(meta.callBasis, view.callEvidenceAt, args.now, tz),
    inputs: template.inputs,
    facts: stage.facts,
    provider: stage.provider,
    ...catalogueRenderFields(args.config.providers.catalogue, todayInZone(args.now, tz)),
  })
  // A render with gaps cannot be compared with what was sent: leave the edit flag unknown.
  if (rendered.missing.length > 0 || rendered.problems.length > 0) return
  meta.renderedSha256 = sha256(`${rendered.subject}\n${rendered.body}`)
  const changed = meta.renderedSha256 !== meta.finalSha256
  // Values the staff member typed into input boxes are part of the render, so "unchanged" is then no claim that the text is the template's own:
  // the flag stays unknown (null). A changed text is recorded as changed either way.
  const usesTypedInputs = rendered.usedVariables.some((name) => name.startsWith('input.'))
  meta.editedAfterRender = changed ? true : usesTypedInputs ? null : false
}

function contentFailure(blocks: readonly GateViolation[], meta: SendMeta): GateFailure {
  meta.blockDetail = summarise(blocks)
  return fail(409, reasonOf(blocks[0]), meta, blocks[0].detail)
}

function usesCatalogue(tpl: Pick<EmailTemplateVersion, 'subject' | 'body'>): boolean {
  return [...scanPlaceholders(tpl.subject), ...scanPlaceholders(tpl.body)].some((ref) => ref.name === 'catalogue_url')
}

/** §3.3: no mail carries the link of an expired catalogue; a catalogue template is refused when there is none to send. */
function catalogueStage(args: PreLockArgs, templateUsesCatalogue: boolean, tz: string, meta: SendMeta): GateFailure | null {
  const verdict = evaluateCatalogue({
    texts: args.footer ? [args.subject, args.body, args.footer] : [args.subject, args.body],
    catalogue: args.config.providers.catalogue,
    today: todayInZone(args.now, tz),
    templateUsesCatalogue,
  })
  if (verdict.ok) return null
  meta.blockDetail = verdict.reason
  if (verdict.reason === 'catalogue_expired') return fail(409, 'catalogue_expired', meta, `有效期到 ${verdict.validUntil}`)
  return fail(409, 'catalogue_unavailable', meta)
}

async function runPreLock(args: PreLockArgs, data: SendGateData, tz: string): Promise<PreLockResult> {
  const meta = emptyMeta()
  meta.finalSha256 = sha256(`${args.subject}\n${args.body}`)
  const view = await data.loadContactView(args.clientId, args.contactId, args.config.callPromptHours, args.now)
  if (view === null) return fail(503, 'internal_error', meta, 'contact view')
  meta.callBasis = decideCallBasis(args.template?.callBasis ?? 'none', view.callEvidenceAt)
  const state: GateState = {
    templateKey: args.template?.key ?? null,
    callEvidenceAt: view.callEvidenceAt,
    addresses: Array.from(new Set([args.to, ...view.addresses].map((a) => a.toLowerCase()))),
  }

  let provider: FactProvider | null = null
  let facts: RenderFacts | null = null
  let templateUsesCatalogue = false
  if (args.template !== null) {
    const stage = await templateStage(args, args.template, data, tz, meta)
    if (!('tpl' in stage)) return stage
    templateUsesCatalogue = usesCatalogue(stage.tpl)
    provider = stage.provider
    facts = stage.facts
    if (provider === null) {
      // A template without a content source still must not carry a link to a taken-down tour page.
      const links = await linkFactsStage(args, data, tz, meta)
      if (!links.ok) return links
      provider = links.provider
      facts = links.facts
    }
    await attachRenderHash(args, args.template, stage, view, data, tz, meta)
  } else {
    const stage = await linkFactsStage(args, data, tz, meta)
    if (!stage.ok) return stage
    provider = stage.provider
    facts = stage.facts
  }

  // Before the other content checks, so an expired catalogue is named as such rather than as a leftover placeholder.
  const catalogue = catalogueStage(args, templateUsesCatalogue, tz, meta)
  if (catalogue !== null) return catalogue

  const result = evaluateContentGates({
    subject: args.subject,
    body: args.body,
    footer: args.footer,
    settings: { guardrails: args.config.guardrails },
    provider,
    facts,
  })
  meta.warnings = result.warnings.map((w) => (w.ruleId ? `${w.code}:${w.ruleId}` : w.code))
  if (result.blocks.length > 0) return contentFailure(result.blocks, meta)
  state.linkFacts = facts
  return { ok: true, meta, state }
}

async function followUpStage(args: InLockArgs, data: SendGateData): Promise<GateFailure | null> {
  const { state, config, now } = args
  if (state.templateKey === null) return null
  const candidates: number[] = []
  const callMs = state.callEvidenceAt === null ? NaN : Date.parse(state.callEvidenceAt)
  if (!Number.isNaN(callMs)) candidates.push(callMs)
  if (config.sameTemplateCooldownHours > 0) candidates.push(now.getTime() - config.sameTemplateCooldownHours * 3_600_000)
  if (candidates.length === 0) return null
  const since = new Date(Math.min(...candidates)).toISOString()
  const receipts = await data.sentTemplateReceiptsSince(args.clientId, args.contactId, since)
  const violation = evaluateFollowUp({
    templateKey: state.templateKey,
    callEvidenceAt: state.callEvidenceAt,
    cooldownHours: config.sameTemplateCooldownHours,
    now,
    sentTemplateReceipts: receipts,
  })
  if (violation === null) return null
  const meta = { ...args.meta, blockDetail: violation.code }
  return fail(409, violation.code === 'already_followed_up' ? 'already_followed_up' : 'duplicate_template', meta)
}

/** A reply to a guest's own enquiry, sent as the template wrote it: the weekly cap neither blocks it nor counts it. */
export function isCapExempt(
  config: Pick<EffectiveEmailConfig, 'capExemptTemplateKeys'>,
  templateKey: string | null,
  unedited: boolean,
): boolean {
  return unedited && templateKey !== null && config.capExemptTemplateKeys.includes(templateKey)
}

/** Reads which earlier mails the cap leaves out; undefined when no template is exempt (then nothing extra is read). */
export function exemptIdLoaderFor(
  config: Pick<EffectiveEmailConfig, 'capExemptTemplateKeys'>,
  data: Pick<SendGateData, 'exemptMessageIdsSince'>,
  clientId: string,
  contactId: string,
): ExemptIdLoader | undefined {
  const keys = config.capExemptTemplateKeys
  if (keys.length === 0) return undefined
  return (sinceIso) => data.exemptMessageIdsSince(clientId, contactId, keys, sinceIso)
}

async function frequencyStage(args: InLockArgs, data: SendGateData, tz: string): Promise<GateFailure | null> {
  const cap = args.config.frequencyCap
  if (cap === null) return null
  if (isCapExempt(args.config, args.state.templateKey, args.meta.editedAfterRender === false)) return null
  const verdict = await evaluateFrequency({
    cap,
    now: args.now,
    addresses: args.state.addresses,
    contactId: args.contactId,
    sources: data.frequencySources,
    loadExemptIds: exemptIdLoaderFor(args.config, data, args.clientId, args.contactId),
  })
  if (verdict.ok) return null
  if (verdict.reason === 'frequency_unverifiable') {
    return fail(503, 'frequency_unverifiable', { ...args.meta, blockDetail: `unverifiable:${verdict.error}`.slice(0, 300) })
  }
  const detail = `count=${verdict.count};next=${verdict.nextAllowedAt}`
  const text = `他最近 ${cap.windowDays} 天已收到 ${verdict.count} 封（上限 ${cap.max}），最早 ${formatInZone(verdict.nextAllowedAt, tz)} 可再发`
  return { ...fail(409, 'frequency_cap', { ...args.meta, blockDetail: detail }), error: `${GATE_MESSAGES.frequency_cap}${text}。` }
}

// Checked inside the lock, first: an unsubscribe that arrived while the earlier checks ran still stops this mail.
// Its own check, deliberately not part of the do-not-contact check: unsubscribing stops e-mail only, not calls.
// Asked by address too: the same address can sit on another contact record, where the guest may have unsubscribed.
async function unsubscribedStage(args: InLockArgs, data: SendGateData): Promise<GateFailure | null> {
  const read = await data.loadEmailUnsubscribed(args.clientId, args.contactId, args.state.addresses)
  if (!read.ok) {
    return fail(503, 'unsubscribe_unverifiable', { ...args.meta, blockDetail: `unverifiable:${read.error}`.slice(0, 300) })
  }
  if (read.unsubscribed) return fail(409, 'email_unsubscribed', { ...args.meta, blockDetail: 'email_unsubscribed' })
  return null
}

async function runInLock(args: InLockArgs, data: SendGateData, tz: string): Promise<InLockResult> {
  const unsubscribed = await unsubscribedStage(args, data)
  if (unsubscribed !== null) return unsubscribed
  const followUp = await followUpStage(args, data)
  if (followUp !== null) return followUp
  const frequency = await frequencyStage(args, data, tz)
  if (frequency !== null) return frequency
  return { ok: true, meta: args.meta }
}

export function createSendGates(data: SendGateData, opts: { timeZone?: string } = {}): MailNewGates {
  const fallback = opts.timeZone ?? DEFAULT_TIME_ZONE
  return {
    async preLock(args) {
      try {
        return await runPreLock(args, data, await resolveTimeZone(data, args.clientId, fallback))
      } catch (err) {
        console.error('[send-gates] preLock failed:', errorText(err))
        return fail(503, 'internal_error', emptyMeta())
      }
    },
    async inLock(args) {
      try {
        return await runInLock(args, data, await resolveTimeZone(data, args.clientId, fallback))
      } catch (err) {
        console.error('[send-gates] inLock failed:', errorText(err))
        return fail(503, 'internal_error', args.meta)
      }
    },
  }
}
