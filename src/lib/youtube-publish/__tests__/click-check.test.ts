/**
 * The background job re-reads the Facebook promote record before touching YouTube: only a person's claimed click
 * on this very film — same request id, person, claim time — counts. A forged or replayed event, a scheduled run
 * or an unreadable record all fail closed.
 */
import { describe, expect, it, vi } from 'vitest'
import { isRecordedClick, verifyRecordedClick } from '../click-check'
import type { PromoteClickRecord } from '../store'
import type { GoPublicEventData } from '../workflow'

const ev: GoPublicEventData = {
  clientId: 'c1',
  nonce: '11111111-1111-4111-8111-111111111111',
  workOrderId: '22222222-2222-4222-8222-222222222222',
  clickedBy: 'pm@example.com',
  clickedAt: '2026-12-06T01:00:00.000Z',
}
const auth = { status: 'consumed', request_id: ev.nonce, work_order_id: ev.workOrderId, authorized_by: ev.clickedBy, authorized_at: ev.clickedAt, claimed_at: ev.clickedAt }
const rec = (a: Record<string, unknown> | null = auth, scheduled: Record<string, unknown> | null = null): PromoteClickRecord => ({ auth: a, scheduled })

describe('isRecordedClick', () => {
  it('the click as Facebook recorded it (closed out or still claimed) counts', () => {
    expect(isRecordedClick([rec()], ev)).toBe(true)
    expect(isRecordedClick([rec({ ...auth, status: 'claimed' })], ev)).toBe(true)
  })

  it.each([
    ['another request id (a different or forged click)', { request_id: '33333333-3333-4333-8333-333333333333' }],
    ['another person', { authorized_by: 'someone@example.com' }],
    ['another claim time', { claimed_at: '2026-12-06T01:00:01.000Z' }],
    ['authorized at another moment than the claim (a week-card grant, not a click)', { authorized_at: '2026-12-05T20:00:00.000Z' }],
    ['no authorization time', { authorized_at: undefined }],
    ['another film', { work_order_id: '44444444-4444-4444-8444-444444444444' }],
    ['a claim that failed', { status: 'failed' }],
    ['Facebook published but its record is not settled', { status: 'meta_published_db_pending' }],
  ])('%s does not count', (_label, change) => {
    expect(isRecordedClick([rec({ ...auth, ...change })], ev)).toBe(false)
  })

  it('a week-card scheduled run (its claim reuses the request id as the schedule attempt) is not a click', () => {
    expect(isRecordedClick([rec(auth, { status: 'consumed', attempt_id: ev.nonce })], ev)).toBe(false)
    expect(isRecordedClick([rec(auth, { status: 'consumed', attempt_id: 'an-earlier-run' })], ev)).toBe(true)
  })

  it('no record, no claim, or more than one record for the film does not count', () => {
    expect(isRecordedClick([], ev)).toBe(false)
    expect(isRecordedClick([rec(null)], ev)).toBe(false)
    expect(isRecordedClick([rec(), rec()], ev)).toBe(false)
  })
})

describe('verifyRecordedClick', () => {
  it('reads the record of exactly this client and film', async () => {
    const read = vi.fn(async () => [rec()])
    expect(await verifyRecordedClick(ev, read)).toBe(true)
    expect(read).toHaveBeenCalledWith('c1', ev.workOrderId)
  })

  it('a failing read surfaces as an error (the job turns it into a failed receipt, never a go-ahead)', async () => {
    await expect(verifyRecordedClick(ev, async () => { throw new Error('db down') })).rejects.toThrow('db down')
  })
})
