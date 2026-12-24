/**
 * Factory public-email outreach — shared types.
 *
 * Magic Engine's own buyer-side enquiry to factories whose trade mailbox is publicly listed.
 * Not a client capability: no client_id anywhere. One batch = one imported list a person has
 * looked at and confirmed once. Nothing in this package can place a real outbound send — the
 * only transport that exists is the dry run (see transport.ts).
 */

export type BatchStatus = 'draft' | 'confirmed' | 'cancelled'

/**
 * previewed → queued (only by the confirm gate) → sending → sent | dry_run | failed | unknown.
 * `unknown` means the outcome could not be read back: it is never retried automatically and
 * still counts as "contacted" for dedupe and caps.
 */
export type SendStatus = 'previewed' | 'queued' | 'sending' | 'sent' | 'dry_run' | 'failed' | 'unknown' | 'skipped'

export interface FactoryDraft {
  /** Zero-based position in the imported list. */
  index: number
  factoryName: string | null
  category: string | null
  website: string | null
  websiteHost: string | null
  email: string | null
  emailDomain: string | null
  sourceChannel: string | null
  airtableRecordId: string | null
  error: string | null
  warnings: string[]
}

export interface PreviewItem extends FactoryDraft {
  ok: boolean
  subject: string | null
  body: string | null
}

export interface BatchRecord {
  id: string
  status: BatchStatus
  fingerprint: string
  templateVersion: string
  itemCount: number
  batchLimit: number
  minIntervalSeconds: number
  createdBy: string
  createdAt: string
  confirmedBy: string | null
  confirmedAt: string | null
  lastDispatchAt: string | null
}

export interface SendRecord {
  id: string
  batchId: string
  rowIndex: number
  factoryName: string
  category: string
  website: string | null
  email: string
  emailDomain: string
  /** Website host, or the mailbox domain when it is the company's own domain. Null for free mailboxes with no website. */
  contactDomain: string | null
  sourceChannel: string | null
  airtableRecordId: string | null
  subject: string
  body: string
  bodySha256: string
  status: SendStatus
  note: string | null
  providerMessageId: string | null
  attemptedAt: string | null
}

export type NewSendRecord = Omit<SendRecord, 'id' | 'batchId' | 'status' | 'note' | 'providerMessageId' | 'attemptedAt'>

export interface NewBatch {
  fingerprint: string
  templateVersion: string
  batchLimit: number
  minIntervalSeconds: number
  createdBy: string
  createdAt: string
}

export interface SendPatch {
  status: SendStatus
  note: string | null
  providerMessageId: string | null
  attemptedAt: string | null
}

/**
 * Every read throws when the database cannot answer. Callers treat a throw as "unknown",
 * never as "not on the list" or "not contacted".
 */
export interface FactoryEmailStore {
  /** Which of these domains are on the append-only do-not-contact list. */
  doNotContact(domains: readonly string[]): Promise<Set<string>>
  /** Mailboxes and domains already queued, sending, sent or outcome-unknown in any batch. */
  alreadyContacted(emails: readonly string[], domains: readonly string[]): Promise<{ emails: Set<string>; domains: Set<string> }>
  /** Another confirmed batch that still has letters waiting or in flight. */
  hasOpenBatch(exceptBatchId: string): Promise<boolean>
  /** Letters attempted (sent or unknown) since the given time, across all batches. */
  attemptsSince(sinceIso: string): Promise<number>
  createBatch(batch: NewBatch, items: readonly NewSendRecord[]): Promise<string>
  loadBatch(batchId: string): Promise<{ batch: BatchRecord; items: SendRecord[] } | null>
  /** draft → confirmed and previewed → queued. False when the batch was not a draft any more. */
  confirmBatch(batchId: string, confirmedBy: string, confirmedAt: string): Promise<boolean>
  /**
   * Atomically take the batch's send slot: succeeds only when the batch is confirmed and its
   * last dispatch is null or not after `notAfterIso`. Two callers cannot both win.
   */
  takeDispatchSlot(batchId: string, nowIso: string, notAfterIso: string): Promise<boolean>
  /** queued → sending for the lowest row still queued. Null when nothing is queued. */
  claimNext(batchId: string, nowIso: string): Promise<SendRecord | null>
  finishSend(sendId: string, patch: SendPatch): Promise<void>
}
