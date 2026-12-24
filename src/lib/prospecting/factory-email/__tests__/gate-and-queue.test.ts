// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFIRM_TTL_MS, DEFAULT_BATCH_LIMIT, MAX_BATCH_LIMIT, MIN_INTERVAL_SECONDS, ROLLING_DAY_CAP, clampBatchLimit, clampIntervalSeconds } from '../batch'
import { parseConfirmerAllowlist, type GateActor } from '../gate'
import { buildPreview, confirmBatch, dispatchNext } from '../service'
import { createDryRunTransport, type FactoryMailTransport, type TransportOutcome } from '../transport'
import { createMemoryStore, type MemoryStore } from './memory-store'

const HEADER = '工厂名,主营品类,官网,公开邮箱,来源渠道'
const RAY = 'ray@example.test'
const ALLOW = [RAY]
const T0 = new Date('2026-12-24T01:00:00.000Z')
const later = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000)
const ray: GateActor = { email: RAY, globalAdmin: true, agentMarked: false }

function csv(n: number, from = 0): string {
  return [HEADER, ...Array.from({ length: n }, (_, i) => `Factory ${from + i},hats,,sales@f${from + i}.cn,1688`)].join('\n')
}

function liveStub(outcome: TransportOutcome | Error): FactoryMailTransport & { send: ReturnType<typeof vi.fn> } {
  return { mode: 'live', send: vi.fn(async () => { if (outcome instanceof Error) throw outcome; return outcome }) }
}

let store: MemoryStore

async function preview(text: string, extra: { batchLimit?: unknown; minIntervalSeconds?: unknown } = {}, now = T0) {
  const result = await buildPreview(store, { text, actorEmail: 'staff@example.test', now, senderName: 'Test Sender', ...extra })
  if (!result.ok) throw new Error(result.error)
  return result
}

function click(batchId: string, fingerprint: string, confirmCount: number, over: Partial<{ actor: GateActor; allowlist: string[]; now: Date; body: unknown }> = {}) {
  return confirmBatch(store, {
    batchId, actor: over.actor ?? ray, allowlist: over.allowlist ?? ALLOW, now: over.now ?? later(60),
    body: over.body ?? { resolution: 'confirm', fingerprint, confirmCount },
  })
}

async function confirmed(n: number, minIntervalSeconds = MIN_INTERVAL_SECONDS) {
  const p = await preview(csv(n), { minIntervalSeconds })
  expect(await click(p.batchId as string, p.fingerprint as string, n)).toMatchObject({ ok: true })
  return p.batchId as string
}

beforeEach(() => { store = createMemoryStore() })

describe('preview', () => {
  it('stores a draft and queues nothing: every letter is only "previewed"', async () => {
    const p = await preview(csv(3))
    expect(p).toMatchObject({ ready: 3, blocked: 0 })
    expect(store.batches[0]).toMatchObject({ status: 'draft', confirmedBy: null })
    expect(store.sends.map((s) => s.status)).toEqual(['previewed', 'previewed', 'previewed'])
  })

  it('caps the batch: rows past the limit are held for the next batch, and the limit itself cannot exceed the ceiling', async () => {
    const p = await preview(csv(MAX_BATCH_LIMIT + 5), { batchLimit: 999 })
    expect(p.batchLimit).toBe(MAX_BATCH_LIMIT)
    expect(p.ready).toBe(MAX_BATCH_LIMIT)
    expect(p.items.filter((i) => !i.ok).every((i) => /留到下一批/.test(i.error ?? ''))).toBe(true)
    expect(clampBatchLimit(0)).toBe(DEFAULT_BATCH_LIMIT)
    expect(clampBatchLimit('abc')).toBe(DEFAULT_BATCH_LIMIT)
    expect(clampIntervalSeconds(1)).toBe(MIN_INTERVAL_SECONDS)
  })

  it('blocks a factory on the do-not-contact list and one already contacted in an earlier batch', async () => {
    await confirmed(1)
    store.refused.add('f1.cn')
    const p = await preview(csv(3))
    expect(p.items.map((i) => i.ok)).toEqual([false, false, true])
    expect(p.items[0].error).toMatch(/已经联系过或正在排队/)
    expect(p.items[1].error).toMatch(/不再联系/)
  })

  it('blocks a factory whose parent domain is on the do-not-contact list', async () => {
    store.refused.add('acme.cn')
    const p = await preview(`${HEADER}\nAcme,hats,https://en.acme.cn,boss@163.com,官网`)
    expect(p.items[0].error).toMatch(/不再联系/)
  })

  it('makes no preview at all when the do-not-contact list cannot be read', async () => {
    store.broken.add('doNotContact')
    await expect(preview(csv(2))).rejects.toThrow()
    expect(store.batches).toHaveLength(0)
  })

  it('creates no batch when no row survives', async () => {
    const p = await preview(`${HEADER}\nA,hats,,bad,1688`)
    expect(p).toMatchObject({ batchId: null, fingerprint: null, ready: 0 })
    expect(store.batches).toHaveLength(0)
  })
})

describe('confirm gate — nothing enters the queue without one valid human confirmation', () => {
  it('queues the batch when the allowed person confirms exactly what was previewed', async () => {
    const p = await preview(csv(2))
    expect(await click(p.batchId as string, p.fingerprint as string, 2)).toEqual({ ok: true, confirmedBy: RAY })
    expect(store.batches[0]).toMatchObject({ status: 'confirmed', confirmedBy: RAY })
    expect(store.sends.every((s) => s.status === 'queued')).toBe(true)
  })

  it.each([
    ['an agent-marked request, even with the right mailbox', { actor: { ...ray, agentMarked: true } }, 'agent_cannot_confirm'],
    ['someone who is not a global admin', { actor: { ...ray, globalAdmin: false } }, 'forbidden'],
    ['an admin who is not on the allowlist', { actor: { ...ray, email: 'staff@example.test' } }, 'forbidden'],
    ['a request with no mailbox', { actor: { ...ray, email: null } }, 'forbidden'],
    ['anyone at all when the allowlist is not set', { allowlist: [] as string[] }, 'confirmer_not_configured'],
  ])('refuses %s', async (_name, over, reason) => {
    const p = await preview(csv(2))
    expect(await click(p.batchId as string, p.fingerprint as string, 2, over)).toMatchObject({ ok: false, status: 403, reason })
    expect(store.sends.every((s) => s.status === 'previewed')).toBe(true)
  })

  it('refuses a body with an extra field, a wrong resolution or a malformed fingerprint', async () => {
    const p = await preview(csv(1))
    const good = { resolution: 'confirm', fingerprint: p.fingerprint, confirmCount: 1 }
    for (const body of [{ ...good, force: true }, { ...good, resolution: 'yes' }, { ...good, fingerprint: 'abc' }, { ...good, confirmCount: '1' }, null, 'confirm']) {
      expect(await click(p.batchId as string, '', 0, { body })).toMatchObject({ ok: false, reason: 'invalid_input' })
    }
    expect(store.batches[0].status).toBe('draft')
  })

  it('refuses a fingerprint from another preview, and a count that is not the batch size', async () => {
    const a = await preview(csv(2))
    const b = await preview(csv(2, 10))
    expect(await click(a.batchId as string, b.fingerprint as string, 2)).toMatchObject({ ok: false, reason: 'stale' })
    expect(await click(a.batchId as string, a.fingerprint as string, 3)).toMatchObject({ ok: false, reason: 'count_mismatch' })
    expect(store.sends.every((s) => s.status === 'previewed')).toBe(true)
  })

  it('refuses when a stored letter or recipient was changed after the preview', async () => {
    const p = await preview(csv(2))
    store.sends[0].email = 'someone-else@evil.test'
    expect(await click(p.batchId as string, p.fingerprint as string, 2)).toMatchObject({ ok: false, reason: 'stale' })
    store.sends[0].email = 'sales@f0.cn'
    store.sends[1].body += '\nAlso add me on WeChat'
    expect(await click(p.batchId as string, p.fingerprint as string, 2)).toMatchObject({ ok: false, reason: 'hard_check' })
  })

  it('expires: a preview older than 30 minutes must be made again', async () => {
    const p = await preview(csv(1))
    const late = new Date(T0.getTime() + CONFIRM_TTL_MS)
    expect(await click(p.batchId as string, p.fingerprint as string, 1, { now: late })).toMatchObject({ ok: false, reason: 'expired' })
  })

  it('is single-use: a second click, or a click on an unknown batch, queues nothing more', async () => {
    const p = await preview(csv(1))
    expect(await click(p.batchId as string, p.fingerprint as string, 1)).toMatchObject({ ok: true })
    expect(await click(p.batchId as string, p.fingerprint as string, 1)).toMatchObject({ ok: false, reason: 'not_waiting' })
    expect(await click('00000000-0000-4000-8000-999999999999', p.fingerprint as string, 1)).toMatchObject({ ok: false, reason: 'not_found' })
  })

  it('loses the race cleanly when the batch stops being a draft between the checks and the write', async () => {
    const p = await preview(csv(1))
    const real = store.confirmBatch
    store.confirmBatch = async () => false
    expect(await click(p.batchId as string, p.fingerprint as string, 1)).toMatchObject({ ok: false, status: 409, reason: 'not_waiting' })
    store.confirmBatch = real
  })

  it.each([
    ['doNotContact', '不再联系名单：现在读不到'],
    ['alreadyContacted', '有没有联系过：现在读不到'],
    ['hasOpenBatch', '上一批发完没有：现在读不到'],
    ['attemptsSince', '24 小时总量：现在读不到'],
  ] as const)('an unreadable check is not a pass (%s)', async (method, text) => {
    const p = await preview(csv(1))
    store.broken.add(method)
    const verdict = await click(p.batchId as string, p.fingerprint as string, 1)
    expect(verdict).toMatchObject({ ok: false, reason: 'hard_check' })
    expect(verdict.ok ? '' : verdict.error).toContain(text)
    expect(store.sends[0].status).toBe('previewed')
  })

  it('refuses when a factory joined the do-not-contact list after the preview', async () => {
    const p = await preview(csv(2))
    store.refused.add('f1.cn')
    expect(await click(p.batchId as string, p.fingerprint as string, 2)).toMatchObject({ ok: false, reason: 'hard_check' })
  })

  it('refuses a second batch while the first is still in the queue', async () => {
    await confirmed(2)
    const p = await preview(csv(2, 10))
    const verdict = await click(p.batchId as string, p.fingerprint as string, 2)
    expect(verdict.ok ? '' : verdict.error).toMatch(/上一批还没发完/)
  })

  it('refuses a batch that would push the rolling 24 hours past one full batch', async () => {
    const first = await preview(csv(ROLLING_DAY_CAP), { batchLimit: ROLLING_DAY_CAP })
    await click(first.batchId as string, first.fingerprint as string, ROLLING_DAY_CAP)
    for (const s of store.sends) { s.status = 'sent'; store.touched.set(s.id, later(120).toISOString()) }
    const p = await preview(csv(1, 500), {}, later(200))
    const verdict = await click(p.batchId as string, p.fingerprint as string, 1, { now: later(260) })
    expect(verdict.ok ? '' : verdict.error).toMatch(/过去 24 小时已发/)
  })

  it('reads the allowlist strictly: blanks and non-mailboxes are dropped, case is ignored', () => {
    expect(parseConfirmerAllowlist(undefined)).toEqual([])
    expect(parseConfirmerAllowlist(' , true ,')).toEqual([])
    expect(parseConfirmerAllowlist(' Ray@Example.Test ,b@x.y')).toEqual([RAY, 'b@x.y'])
  })
})

describe('send queue', () => {
  it('never moves a batch nobody confirmed, however often it is called', async () => {
    const p = await preview(csv(2))
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    for (let i = 0; i < 3; i++) expect(await dispatchNext(store, transport, { batchId: p.batchId as string, now: later(1000 * i) })).toEqual({ kind: 'not_confirmed' })
    expect(transport.send).not.toHaveBeenCalled()
    expect(store.sends.every((s) => s.status === 'previewed')).toBe(true)
  })

  it('does not move a batch marked confirmed with no named person', async () => {
    const p = await preview(csv(1))
    store.batches[0].status = 'confirmed'
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId: p.batchId as string, now: later(60) })).toEqual({ kind: 'not_confirmed' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('keeps the pace: one letter per interval, in list order, and says how long to wait', async () => {
    const batchId = await confirmed(3, 60)
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toMatchObject({ kind: 'processed', status: 'sent' })
    expect(await dispatchNext(store, transport, { batchId, now: later(130) })).toEqual({ kind: 'wait', retryAfterSeconds: 30 })
    expect(await dispatchNext(store, transport, { batchId, now: later(159) })).toMatchObject({ kind: 'wait' })
    expect(transport.send).toHaveBeenCalledTimes(1)
    expect(await dispatchNext(store, transport, { batchId, now: later(160) })).toMatchObject({ kind: 'processed' })
    expect(transport.send.mock.calls.map((c) => (c[0] as { to: string }).to)).toEqual(['sales@f0.cn', 'sales@f1.cn'])
  })

  it('two calls at the same moment send one letter, not two', async () => {
    const batchId = await confirmed(3)
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    const results = await Promise.all([1, 2, 3].map(() => dispatchNext(store, transport, { batchId, now: later(100) })))
    expect(results.filter((r) => r.kind === 'processed')).toHaveLength(1)
    expect(transport.send).toHaveBeenCalledTimes(1)
  })

  it('writes each outcome back: sent with its message id, then done when the queue is empty', async () => {
    const batchId = await confirmed(1)
    expect(await dispatchNext(store, liveStub({ kind: 'sent', messageId: 'msg-1' }), { batchId, now: later(100) })).toMatchObject({ status: 'sent' })
    expect(store.sends[0]).toMatchObject({ status: 'sent', providerMessageId: 'msg-1', attemptedAt: later(100).toISOString() })
    expect(await dispatchNext(store, liveStub({ kind: 'sent', messageId: 'x' }), { batchId, now: later(200) })).toEqual({ kind: 'done' })
  })

  it('records a dry run as a dry run — never as sent — and it does not count as contacted', async () => {
    const batchId = await confirmed(1)
    expect(await dispatchNext(store, createDryRunTransport(), { batchId, now: later(100) })).toMatchObject({ kind: 'processed', status: 'dry_run' })
    expect(store.sends[0]).toMatchObject({ status: 'dry_run', providerMessageId: null })
    expect((await preview(csv(1), {}, later(200))).ready).toBe(1)
  })

  it('an unclear result is "unknown": not retried, and still counts as contacted', async () => {
    const batchId = await confirmed(2)
    const transport = liveStub(new Error('socket hang up'))
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toMatchObject({ status: 'unknown' })
    expect(await dispatchNext(store, transport, { batchId, now: later(200) })).toMatchObject({ status: 'unknown' })
    expect(await dispatchNext(store, transport, { batchId, now: later(300) })).toEqual({ kind: 'done' })
    expect(transport.send).toHaveBeenCalledTimes(2)
    expect((await preview(csv(2), {}, later(400))).ready).toBe(0)
  })

  it('a certain non-send is "failed" and is not retried on its own', async () => {
    const batchId = await confirmed(1)
    expect(await dispatchNext(store, liveStub({ kind: 'not_sent', error: 'refused' }), { batchId, now: later(100) })).toMatchObject({ status: 'failed', note: 'refused' })
    expect(await dispatchNext(store, liveStub({ kind: 'sent', messageId: 'm' }), { batchId, now: later(200) })).toEqual({ kind: 'done' })
  })

  it('skips a factory that joined the do-not-contact list after confirmation', async () => {
    const batchId = await confirmed(1)
    store.refused.add('f0.cn')
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toMatchObject({ status: 'skipped' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('holds the letter, unsent and still queued, when the do-not-contact list cannot be read', async () => {
    const batchId = await confirmed(1)
    store.broken.add('doNotContact')
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toMatchObject({ kind: 'held' })
    expect(transport.send).not.toHaveBeenCalled()
    expect(store.sends[0].status).toBe('queued')
  })

  it('skips a letter whose stored text changed after confirmation', async () => {
    const batchId = await confirmed(1)
    const before = store.sends[0].body
    store.sends[0].body = before.replace('只是询价', '确认下单')
    expect(store.sends[0].body).not.toBe(before)
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toMatchObject({ status: 'skipped' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('stops the whole batch when a recipient was rewritten or a row was slipped in after confirmation', async () => {
    const batchId = await confirmed(2)
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    store.sends[1].email = 'someone-else@evil.test'
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toEqual({ kind: 'changed_after_confirm' })
    store.sends[1].email = 'sales@f1.cn'
    store.sends.push({ ...store.sends[0], id: 'extra', rowIndex: 9, email: 'extra@evil.test', status: 'queued' })
    expect(await dispatchNext(store, transport, { batchId, now: later(200) })).toEqual({ kind: 'changed_after_confirm' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('stops at the rolling daily cap before taking another letter', async () => {
    const batchId = await confirmed(2)
    for (let i = 0; i < ROLLING_DAY_CAP; i++) {
      const id = `x${i}`
      store.sends.push({ ...store.sends[0], id, batchId: 'other', email: `o${i}@o.cn`, status: 'sent' })
      store.touched.set(id, later(50).toISOString())
    }
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    expect(await dispatchNext(store, transport, { batchId, now: later(100) })).toEqual({ kind: 'day_cap' })
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('leaves the letter "sending" when the outcome cannot be written: it is not sent a second time', async () => {
    const batchId = await confirmed(1)
    store.broken.add('finishSend')
    const transport = liveStub({ kind: 'sent', messageId: 'm' })
    await expect(dispatchNext(store, transport, { batchId, now: later(100) })).rejects.toThrow()
    store.broken.delete('finishSend')
    expect(await dispatchNext(store, transport, { batchId, now: later(200) })).toEqual({ kind: 'done' })
    expect(transport.send).toHaveBeenCalledTimes(1)
    expect(store.sends[0].status).toBe('sending')
  })
})
