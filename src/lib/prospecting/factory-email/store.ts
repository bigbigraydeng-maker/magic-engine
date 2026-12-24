/**
 * Supabase-backed FactoryEmailStore. The only file in this package that talks to the database.
 * Every read throws on a database error so callers can treat it as "unknown".
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  BatchRecord, BatchStatus, FactoryEmailStore, NewSendRecord, SendRecord, SendStatus,
} from './types'

const BATCHES = 'factory_email_batches'
const SENDS = 'factory_email_sends'
const DNC = 'prospect_do_not_contact'
/** Statuses that mean "this factory has been, or is about to be, contacted". */
const CONTACTED: SendStatus[] = ['queued', 'sending', 'sent', 'unknown']
/** Statuses that count against the rolling daily cap: something left, or may have. */
const ATTEMPTED: SendStatus[] = ['sending', 'sent', 'unknown']
const CHUNK = 100

interface BatchRow {
  id: string; status: BatchStatus; fingerprint: string; template_version: string; item_count: number
  batch_limit: number; min_interval_seconds: number; created_by: string; created_at: string
  confirmed_by: string | null; confirmed_at: string | null; last_dispatch_at: string | null
}

interface SendRow {
  id: string; batch_id: string; row_index: number; factory_name: string; category: string; website: string | null
  email: string; email_domain: string; contact_domain: string | null; source_channel: string | null
  airtable_record_id: string | null; subject: string; body: string; body_sha256: string; status: SendStatus
  note: string | null; provider_message_id: string | null; attempted_at: string | null
}

type ContactColumn = 'email' | 'contact_domain' | 'email_domain'
type ContactRow = Pick<SendRow, ContactColumn>

function toBatch(r: BatchRow): BatchRecord {
  return {
    id: r.id, status: r.status, fingerprint: r.fingerprint, templateVersion: r.template_version, itemCount: r.item_count,
    batchLimit: r.batch_limit, minIntervalSeconds: r.min_interval_seconds, createdBy: r.created_by, createdAt: r.created_at,
    confirmedBy: r.confirmed_by, confirmedAt: r.confirmed_at, lastDispatchAt: r.last_dispatch_at,
  }
}

function toSend(r: SendRow): SendRecord {
  return {
    id: r.id, batchId: r.batch_id, rowIndex: r.row_index, factoryName: r.factory_name, category: r.category,
    website: r.website, email: r.email, emailDomain: r.email_domain, contactDomain: r.contact_domain,
    sourceChannel: r.source_channel, airtableRecordId: r.airtable_record_id, subject: r.subject, body: r.body,
    bodySha256: r.body_sha256, status: r.status, note: r.note, providerMessageId: r.provider_message_id,
    attemptedAt: r.attempted_at,
  }
}

function toSendInsert(batchId: string, r: NewSendRecord): Record<string, unknown> {
  return {
    batch_id: batchId, row_index: r.rowIndex, factory_name: r.factoryName, category: r.category, website: r.website,
    email: r.email, email_domain: r.emailDomain, contact_domain: r.contactDomain, source_channel: r.sourceChannel,
    airtable_record_id: r.airtableRecordId, subject: r.subject, body: r.body, body_sha256: r.bodySha256, status: 'previewed',
  }
}

function chunks<T>(list: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

export function createFactoryEmailStore(db: SupabaseClient): FactoryEmailStore {
  async function contactedBy(column: ContactColumn, values: readonly string[]): Promise<string[]> {
    const hits: string[] = []
    for (const part of chunks(values)) {
      const { data, error } = await db.from(SENDS).select('email, contact_domain, email_domain').in(column, part).in('status', CONTACTED)
      if (error) throw new Error(`${SENDS} read failed: ${error.message}`)
      for (const row of (data ?? []) as ContactRow[]) {
        const v = row[column]
        if (v) hits.push(v)
      }
    }
    return hits
  }

  return {
    async doNotContact(domains) {
      const hit = new Set<string>()
      for (const part of chunks(domains)) {
        const { data, error } = await db.from(DNC).select('domain').in('domain', part)
        if (error) throw new Error(`${DNC} read failed: ${error.message}`)
        for (const row of (data ?? []) as Array<{ domain: string }>) hit.add(row.domain)
      }
      return hit
    },

    async alreadyContacted(emails, domains) {
      const byEmail = await contactedBy('email', emails)
      const byContact = await contactedBy('contact_domain', domains)
      const byMailDomain = await contactedBy('email_domain', domains)
      return { emails: new Set(byEmail), domains: new Set([...byContact, ...byMailDomain]) }
    },

    async hasOpenBatch(exceptBatchId) {
      const { data, error } = await db.from(SENDS).select('batch_id').in('status', ['queued', 'sending']).neq('batch_id', exceptBatchId).limit(1)
      if (error) throw new Error(`${SENDS} read failed: ${error.message}`)
      return (data ?? []).length > 0
    },

    async attemptsSince(sinceIso) {
      const { count, error } = await db.from(SENDS).select('id', { count: 'exact', head: true }).in('status', ATTEMPTED).gte('updated_at', sinceIso)
      if (error || count === null) throw new Error(`${SENDS} count failed: ${error?.message ?? 'no count'}`)
      return count
    },

    async createBatch(batch, items) {
      const { data, error } = await db.from(BATCHES).insert({
        status: 'draft', fingerprint: batch.fingerprint, template_version: batch.templateVersion, item_count: items.length,
        batch_limit: batch.batchLimit, min_interval_seconds: batch.minIntervalSeconds, created_by: batch.createdBy,
        created_at: batch.createdAt,
      }).select('id').single()
      if (error || !data) throw new Error(`${BATCHES} insert failed: ${error?.message ?? 'no row'}`)
      const batchId = (data as { id: string }).id
      const { error: itemsError } = await db.from(SENDS).insert(items.map((i) => toSendInsert(batchId, i)))
      if (itemsError) {
        await db.from(BATCHES).update({ status: 'cancelled' }).eq('id', batchId).eq('status', 'draft')
        throw new Error(`${SENDS} insert failed: ${itemsError.message}`)
      }
      return batchId
    },

    async loadBatch(batchId) {
      const { data, error } = await db.from(BATCHES).select('*').eq('id', batchId).maybeSingle()
      if (error) throw new Error(`${BATCHES} read failed: ${error.message}`)
      if (!data) return null
      const { data: rows, error: rowsError } = await db.from(SENDS).select('*').eq('batch_id', batchId).order('row_index', { ascending: true }).limit(1000)
      if (rowsError) throw new Error(`${SENDS} read failed: ${rowsError.message}`)
      return { batch: toBatch(data as BatchRow), items: ((rows ?? []) as SendRow[]).map(toSend) }
    },

    async confirmBatch(batchId, confirmedBy, confirmedAt) {
      const { data, error } = await db.from(BATCHES)
        .update({ status: 'confirmed', confirmed_by: confirmedBy, confirmed_at: confirmedAt })
        .eq('id', batchId).eq('status', 'draft').select('id')
      if (error) throw new Error(`${BATCHES} confirm failed: ${error.message}`)
      if ((data ?? []).length === 0) return false
      // If this second write fails (for example the database refuses a second live letter to one mailbox or
      // one company), nothing is queued and the batch is cancelled: it must be previewed again.
      const { error: queueError } = await db.from(SENDS).update({ status: 'queued', updated_at: confirmedAt }).eq('batch_id', batchId).eq('status', 'previewed')
      if (queueError) {
        await db.from(BATCHES).update({ status: 'cancelled' }).eq('id', batchId).eq('status', 'confirmed')
        throw new Error(`${SENDS} queue failed: ${queueError.message}`)
      }
      return true
    },

    async takeDispatchSlot(batchId, nowIso, notAfterIso) {
      const { data, error } = await db.from(BATCHES)
        .update({ last_dispatch_at: nowIso })
        .eq('id', batchId).eq('status', 'confirmed')
        .or(`last_dispatch_at.is.null,last_dispatch_at.lte.${notAfterIso}`)
        .select('id')
      if (error) throw new Error(`${BATCHES} slot failed: ${error.message}`)
      return (data ?? []).length > 0
    },

    async claimNext(batchId, nowIso) {
      const { data, error } = await db.from(SENDS).select('id').eq('batch_id', batchId).eq('status', 'queued').order('row_index', { ascending: true }).limit(1)
      if (error) throw new Error(`${SENDS} read failed: ${error.message}`)
      const next = ((data ?? []) as Array<{ id: string }>)[0]
      if (!next) return null
      const { data: claimed, error: claimError } = await db.from(SENDS)
        .update({ status: 'sending', updated_at: nowIso }).eq('id', next.id).eq('status', 'queued').select('*')
      if (claimError) throw new Error(`${SENDS} claim failed: ${claimError.message}`)
      const row = ((claimed ?? []) as SendRow[])[0]
      return row ? toSend(row) : null
    },

    async finishSend(sendId, patch) {
      const { error } = await db.from(SENDS).update({
        status: patch.status, note: patch.note, provider_message_id: patch.providerMessageId,
        attempted_at: patch.attemptedAt, updated_at: new Date().toISOString(),
      }).eq('id', sendId).eq('status', 'sending')
      if (error) throw new Error(`${SENDS} finish failed: ${error.message}`)
    },
  }
}
