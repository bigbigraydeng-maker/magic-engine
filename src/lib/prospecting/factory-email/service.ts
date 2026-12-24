/**
 * The three steps of a factory enquiry batch: preview (draft only), the single human
 * confirmation, and the paced queue. Fail closed throughout: a list that cannot be read is
 * "unknown", and unknown never sends.
 *
 * Not an Inngest workflow yet: the only transport is the dry run, so there is no external side
 * effect to relay. The queue advances one letter per call from the open page, and every step
 * leaves a row in factory_email_sends. When a live transport is added, the tick moves to Inngest.
 */

import type { HardCheck } from '@/lib/confirmation-card/facts'
import {
  ROLLING_DAY_CAP, batchFingerprint, clampBatchLimit, clampIntervalSeconds,
} from './batch'
import { checkActor, evaluateConfirm, storedFingerprint, type GateActor, type GateResult } from './gate'
import { contactDomainsOf, isFreeMailDomain, isSharedHost, parseFactoryImport, withParentDomains } from './parse'
import { FACTORY_TEMPLATE_VERSION, bodySha256, renderFactoryLetter, unsafeLetterReason } from './template'
import type { FactoryMailTransport, TransportOutcome } from './transport'
import type { FactoryDraft, FactoryEmailStore, NewSendRecord, PreviewItem, SendRecord, SendStatus } from './types'

const DAY_MS = 24 * 3_600_000

export type PreviewResult =
  | { ok: false; error: string }
  | {
      ok: true
      batchId: string | null
      fingerprint: string | null
      batchLimit: number
      minIntervalSeconds: number
      ready: number
      blocked: number
      items: PreviewItem[]
    }

function domainsOfRecord(item: Pick<SendRecord, 'contactDomain' | 'emailDomain'>): string[] {
  const out = new Set<string>()
  if (item.contactDomain) out.add(item.contactDomain)
  if (!isFreeMailDomain(item.emailDomain)) out.add(item.emailDomain)
  return Array.from(out)
}

function blockReason(
  draft: FactoryDraft,
  refused: ReadonlySet<string>,
  contacted: { emails: ReadonlySet<string>; domains: ReadonlySet<string> },
): string | null {
  if (draft.error !== null) return draft.error
  const domains = contactDomainsOf(draft)
  if (withParentDomains(domains).some((d) => refused.has(d))) return '这家在「不再联系」名单里。'
  if (draft.email !== null && contacted.emails.has(draft.email)) return '这个邮箱之前已经联系过或正在排队。'
  if (domains.some((d) => contacted.domains.has(d))) return '这家（同域名）之前已经联系过或正在排队。'
  return null
}

function toPreviewItem(draft: FactoryDraft, error: string | null, senderName?: string): PreviewItem {
  if (error !== null || draft.factoryName === null || draft.category === null) {
    return { ...draft, ok: false, error: error ?? '这一行资料不全。', subject: null, body: null }
  }
  const letter = renderFactoryLetter({ factoryName: draft.factoryName, category: draft.category, senderName })
  const unsafe = unsafeLetterReason(letter)
  if (unsafe) return { ...draft, ok: false, error: unsafe, subject: letter.subject, body: letter.body }
  return { ...draft, ok: true, error: null, subject: letter.subject, body: letter.body }
}

function toNewRecord(item: PreviewItem): NewSendRecord {
  const emailDomain = item.emailDomain as string
  const subject = item.subject as string
  const body = item.body as string
  return {
    rowIndex: item.index,
    factoryName: item.factoryName as string,
    category: item.category as string,
    website: item.website,
    email: item.email as string,
    emailDomain,
    contactDomain: (item.websiteHost && !isSharedHost(item.websiteHost) ? item.websiteHost : null)
      ?? (isFreeMailDomain(emailDomain) ? null : emailDomain),
    sourceChannel: item.sourceChannel,
    airtableRecordId: item.airtableRecordId,
    subject,
    body,
    bodySha256: bodySha256(subject, body),
  }
}

/** Parse, vet against the do-not-contact list and earlier batches, and store a draft. Sends nothing. */
export async function buildPreview(store: FactoryEmailStore, input: {
  text: unknown
  batchLimit?: unknown
  minIntervalSeconds?: unknown
  actorEmail: string
  now: Date
  senderName?: string
}): Promise<PreviewResult> {
  const parsed = parseFactoryImport(input.text)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const batchLimit = clampBatchLimit(input.batchLimit)
  const minIntervalSeconds = clampIntervalSeconds(input.minIntervalSeconds)
  const clean = parsed.rows.filter((r) => r.error === null && r.email !== null)
  const domains = Array.from(new Set(clean.flatMap(contactDomainsOf)))
  const emails = clean.map((r) => r.email as string)
  const refused = await store.doNotContact(withParentDomains(domains))
  const contacted = await store.alreadyContacted(emails, domains)
  let taken = 0
  const items = parsed.rows.map((draft) => {
    const item = toPreviewItem(draft, blockReason(draft, refused, contacted), input.senderName)
    if (!item.ok) return item
    if (taken >= batchLimit) return { ...item, ok: false, error: `超出这一批 ${batchLimit} 封的上限，留到下一批。` }
    taken++
    return item
  })
  const records = items.filter((i) => i.ok).map(toNewRecord)
  const base = { batchLimit, minIntervalSeconds, ready: records.length, blocked: items.length - records.length, items }
  if (records.length === 0) return { ok: true, batchId: null, fingerprint: null, ...base }
  const fingerprint = batchFingerprint({
    templateVersion: FACTORY_TEMPLATE_VERSION, batchLimit, minIntervalSeconds,
    items: records.map((r) => ({ email: r.email, bodySha256: r.bodySha256 })),
  })
  const batchId = await store.createBatch({
    fingerprint, templateVersion: FACTORY_TEMPLATE_VERSION, batchLimit, minIntervalSeconds,
    createdBy: input.actorEmail, createdAt: input.now.toISOString(),
  }, records)
  return { ok: true, batchId, fingerprint, ...base }
}

async function readCheck(label: string, read: () => Promise<string | null>): Promise<HardCheck> {
  try {
    const problem = await read()
    return problem === null ? { label, state: 'green', reason: '' } : { label, state: 'red', reason: problem }
  } catch {
    return { label, state: 'unread', reason: '' }
  }
}

/** Fresh reads at the moment of confirming. A read that fails comes back "unread", which blocks. */
export async function confirmHardChecks(
  store: FactoryEmailStore,
  batchId: string,
  items: readonly SendRecord[],
  now: Date,
): Promise<HardCheck[]> {
  const domains = Array.from(new Set(items.flatMap(domainsOfRecord)))
  const emails = items.map((i) => i.email)
  return Promise.all([
    readCheck('不再联系名单', async () => {
      const hit = await store.doNotContact(withParentDomains(domains))
      return hit.size > 0 ? `有 ${hit.size} 家已经在「不再联系」名单里，请重新预览。` : null
    }),
    readCheck('有没有联系过', async () => {
      const hit = await store.alreadyContacted(emails, domains)
      const n = hit.emails.size + hit.domains.size
      return n > 0 ? '名单里有已经联系过或正在排队的工厂，请重新预览。' : null
    }),
    readCheck('上一批发完没有', async () => (await store.hasOpenBatch(batchId)) ? '上一批还没发完，等它发完再放行下一批。' : null),
    readCheck('24 小时总量', async () => {
      const used = await store.attemptsSince(new Date(now.getTime() - DAY_MS).toISOString())
      return used + items.length > ROLLING_DAY_CAP
        ? `过去 24 小时已发 ${used} 封，加上这一批会超过 ${ROLLING_DAY_CAP} 封。`
        : null
    }),
  ])
}

export async function confirmBatch(store: FactoryEmailStore, input: {
  batchId: string
  actor: GateActor
  allowlist: readonly string[]
  body: unknown
  now: Date
}): Promise<GateResult> {
  const denied = checkActor(input.actor, input.allowlist)
  if (denied) return denied
  const loaded = await store.loadBatch(input.batchId)
  const items = loaded?.items ?? []
  const hardChecks = loaded ? await confirmHardChecks(store, input.batchId, items, input.now) : []
  const verdict = evaluateConfirm({
    actor: input.actor, allowlist: input.allowlist, body: input.body,
    batch: loaded?.batch ?? null, items, hardChecks, now: input.now,
  })
  if (!verdict.ok) return verdict
  const moved = await store.confirmBatch(input.batchId, verdict.confirmedBy, input.now.toISOString())
  if (!moved) return { ok: false, status: 409, reason: 'not_waiting', error: '这一批刚刚已经被处理过了，没有重复放行。' }
  return verdict
}

export type DispatchResult =
  | { kind: 'not_found' }
  | { kind: 'not_confirmed' }
  /** Stored rows no longer match what was confirmed. Nothing moves until a person looks. */
  | { kind: 'changed_after_confirm' }
  | { kind: 'day_cap' }
  | { kind: 'wait'; retryAfterSeconds: number }
  | { kind: 'done' }
  | { kind: 'held'; sendId: string; reason: string }
  | { kind: 'processed'; sendId: string; status: SendStatus; note: string | null }

function settle(outcome: TransportOutcome): { status: SendStatus; note: string | null; providerMessageId: string | null } {
  if (outcome.kind === 'sent') return { status: 'sent', note: null, providerMessageId: outcome.messageId }
  if (outcome.kind === 'dry_run') return { status: 'dry_run', note: '演练，没有真发。', providerMessageId: null }
  if (outcome.kind === 'not_sent') return { status: 'failed', note: outcome.error.slice(0, 300), providerMessageId: null }
  return { status: 'unknown', note: outcome.error.slice(0, 300), providerMessageId: null }
}

async function preSendBlock(store: FactoryEmailStore, item: SendRecord): Promise<{ skip: string } | { hold: string } | null> {
  const unsafe = unsafeLetterReason({ subject: item.subject, body: item.body })
  if (unsafe) return { skip: unsafe }
  if (bodySha256(item.subject, item.body) !== item.bodySha256) return { skip: '这封信和确认时的不一样了。' }
  try {
    const refused = await store.doNotContact(withParentDomains(domainsOfRecord(item)))
    return refused.size > 0 ? { skip: '发之前这家进了「不再联系」名单。' } : null
  } catch {
    return { hold: '「不再联系」名单现在读不到，这封先不发。' }
  }
}

/** Advance the queue by at most one letter. Only a confirmed batch moves, and never faster than its pace. */
export async function dispatchNext(
  store: FactoryEmailStore,
  transport: FactoryMailTransport,
  input: { batchId: string; now: Date },
): Promise<DispatchResult> {
  const loaded = await store.loadBatch(input.batchId)
  if (!loaded) return { kind: 'not_found' }
  const { batch } = loaded
  if (batch.status !== 'confirmed' || batch.confirmedBy === null) return { kind: 'not_confirmed' }
  if (storedFingerprint(batch, loaded.items) !== batch.fingerprint) return { kind: 'changed_after_confirm' }
  const nowMs = input.now.getTime()
  if (await store.attemptsSince(new Date(nowMs - DAY_MS).toISOString()) >= ROLLING_DAY_CAP) return { kind: 'day_cap' }
  const paceMs = batch.minIntervalSeconds * 1000
  const slot = await store.takeDispatchSlot(batch.id, input.now.toISOString(), new Date(nowMs - paceMs).toISOString())
  if (!slot) {
    const last = batch.lastDispatchAt ? Date.parse(batch.lastDispatchAt) : nowMs
    return { kind: 'wait', retryAfterSeconds: Math.max(1, Math.ceil((last + paceMs - nowMs) / 1000)) }
  }
  const item = await store.claimNext(batch.id, input.now.toISOString())
  if (!item) return { kind: 'done' }
  const block = await preSendBlock(store, item)
  if (block && 'hold' in block) {
    await store.finishSend(item.id, { status: 'queued', note: block.hold, providerMessageId: null, attemptedAt: null })
    return { kind: 'held', sendId: item.id, reason: block.hold }
  }
  if (block) {
    await store.finishSend(item.id, { status: 'skipped', note: block.skip, providerMessageId: null, attemptedAt: null })
    return { kind: 'processed', sendId: item.id, status: 'skipped', note: block.skip }
  }
  let outcome: TransportOutcome
  try {
    outcome = await transport.send({ sendId: item.id, to: item.email, subject: item.subject, body: item.body })
  } catch (err) {
    outcome = { kind: 'unknown', error: err instanceof Error ? err.message : 'transport threw' }
  }
  const settled = settle(outcome)
  await store.finishSend(item.id, { ...settled, attemptedAt: input.now.toISOString() })
  return { kind: 'processed', sendId: item.id, status: settled.status, note: settled.note }
}
