import type { BatchRecord, FactoryEmailStore, SendRecord, SendStatus } from '../types'

const CONTACTED: SendStatus[] = ['queued', 'sending', 'sent', 'unknown']
const ATTEMPTED: SendStatus[] = ['sending', 'sent', 'unknown']

export interface MemoryStore extends FactoryEmailStore {
  batches: BatchRecord[]
  sends: SendRecord[]
  refused: Set<string>
  /** Names of methods that should throw, to act out an unreadable database. */
  broken: Set<keyof FactoryEmailStore>
  touched: Map<string, string>
}

/** In-memory stand-in with the same rules the database enforces (status guards on every move). */
export function createMemoryStore(): MemoryStore {
  let seq = 0
  const id = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
  const store: MemoryStore = {
    batches: [], sends: [], refused: new Set(), broken: new Set(), touched: new Map(),
    async doNotContact(domains) {
      if (store.broken.has('doNotContact')) throw new Error('down')
      return new Set(domains.filter((d) => store.refused.has(d)))
    },
    async alreadyContacted(emails, domains) {
      if (store.broken.has('alreadyContacted')) throw new Error('down')
      const live = store.sends.filter((s) => CONTACTED.includes(s.status))
      return {
        emails: new Set(emails.filter((e) => live.some((s) => s.email === e))),
        domains: new Set(domains.filter((d) => live.some((s) => s.contactDomain === d || s.emailDomain === d))),
      }
    },
    async hasOpenBatch(except) {
      if (store.broken.has('hasOpenBatch')) throw new Error('down')
      return store.sends.some((s) => s.batchId !== except && (s.status === 'queued' || s.status === 'sending'))
    },
    async attemptsSince(sinceIso) {
      if (store.broken.has('attemptsSince')) throw new Error('down')
      return store.sends.filter((s) => ATTEMPTED.includes(s.status) && (store.touched.get(s.id) ?? '') >= sinceIso).length
    },
    async createBatch(batch, items) {
      if (store.broken.has('createBatch')) throw new Error('down')
      const batchId = id()
      store.batches.push({
        id: batchId, status: 'draft', fingerprint: batch.fingerprint, templateVersion: batch.templateVersion,
        itemCount: items.length, batchLimit: batch.batchLimit, minIntervalSeconds: batch.minIntervalSeconds,
        createdBy: batch.createdBy, createdAt: batch.createdAt, confirmedBy: null, confirmedAt: null, lastDispatchAt: null,
      })
      for (const item of items) {
        store.sends.push({ ...item, id: id(), batchId, status: 'previewed', note: null, providerMessageId: null, attemptedAt: null })
      }
      return batchId
    },
    async loadBatch(batchId) {
      if (store.broken.has('loadBatch')) throw new Error('down')
      const batch = store.batches.find((b) => b.id === batchId)
      if (!batch) return null
      return { batch: { ...batch }, items: store.sends.filter((s) => s.batchId === batchId).map((s) => ({ ...s })) }
    },
    async confirmBatch(batchId, confirmedBy, confirmedAt) {
      if (store.broken.has('confirmBatch')) throw new Error('down')
      const batch = store.batches.find((b) => b.id === batchId && b.status === 'draft')
      if (!batch) return false
      Object.assign(batch, { status: 'confirmed', confirmedBy, confirmedAt })
      for (const s of store.sends) if (s.batchId === batchId && s.status === 'previewed') s.status = 'queued'
      return true
    },
    async takeDispatchSlot(batchId, nowIso, notAfterIso) {
      const batch = store.batches.find((b) => b.id === batchId && b.status === 'confirmed')
      if (!batch || (batch.lastDispatchAt !== null && batch.lastDispatchAt > notAfterIso)) return false
      batch.lastDispatchAt = nowIso
      return true
    },
    async claimNext(batchId, nowIso) {
      const next = store.sends.filter((s) => s.batchId === batchId && s.status === 'queued').sort((a, b) => a.rowIndex - b.rowIndex)[0]
      if (!next) return null
      next.status = 'sending'
      store.touched.set(next.id, nowIso)
      return { ...next }
    },
    async finishSend(sendId, patch) {
      if (store.broken.has('finishSend')) throw new Error('down')
      const row = store.sends.find((s) => s.id === sendId && s.status === 'sending')
      if (row) Object.assign(row, patch)
    },
  }
  return store
}
