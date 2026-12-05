/**
 * 回电约定什么时候还算欠着（CTS 2026-11-30 的几位真实客人形状）。
 */
import { describe, expect, it } from 'vitest'
import { segmentContact, type ContactLike, type TouchpointLike } from '../segments'
import { buildTouchpointLike } from '../contact-model'
import { groundCallbackAt } from '../note-callback-grounding'
import { reclassifyStoredOutcome } from '../note-parser'

const NOW = new Date('2026-11-29T23:00:00Z')
const DUE = '2026-11-28T20:00:00Z'

const contact = (touchpoints: TouchpointLike[]): ContactLike => ({ id: 'c1', displayName: 'Test', doNotContact: false, touchpoints })
const form: TouchpointLike = { channel: 'meta_lead_form', direction: 'inbound', occurredAt: '2026-11-25T00:00:00Z' }
const note = (at: string, outcome: string, extra: Partial<TouchpointLike> = {}): TouchpointLike => ({
  channel: 'phone', direction: 'outbound', occurredAt: at, outcome, source: 'me_manual', ...extra,
})
const promise = note('2026-11-27T05:00:00Z', 'callback_set', { callbackAt: DUE })
const voicemail: TouchpointLike = {
  channel: 'phone', direction: 'outbound', occurredAt: '2026-11-28T21:38:00Z', source: 'twilio', outcome: 'spoke', unansweredCall: true,
}

describe('回电约定还欠不欠', () => {
  it('到点只打到语音信箱：还欠着', () => {
    expect(segmentContact(contact([form, promise, voicemail]), NOW).segment).toBe('callback_due')
  })

  it('紧跟着语音信箱记的一笔，不算联系上了', () => {
    const r = segmentContact(contact([form, promise, voicemail, note('2026-11-28T21:40:00Z', 'spoke')]), NOW)
    expect(r.segment).toBe('callback_due')
  })

  it('到点之后员工记了结果：约定做完，不再催', () => {
    const r = segmentContact(contact([form, promise, note('2026-11-28T22:30:00Z', 'spoke')]), NOW)
    expect(r.segment).not.toBe('callback_due')
  })

  it('约好之后员工记了「这次不去」：约定作废', () => {
    const r = segmentContact(contact([form, promise, note('2026-11-27T05:04:00Z', 'not_interested_now')]), NOW)
    expect(r.segment).not.toBe('callback_due')
  })

  it('约好之前客人又来过电话：仍排「客户回话了」，但说出回电约定', () => {
    const rang: TouchpointLike = { channel: 'phone', direction: 'inbound', occurredAt: '2026-11-27T07:32:00Z', source: 'twilio' }
    const r = segmentContact(contact([form, promise, rang, voicemail]), NOW)
    expect(r).toMatchObject({ segment: 'replied', dueAt: DUE, priority: 0.5 })
    expect(r.reason).toContain('约好的回电还没打通')
  })
})

describe('原话说圣诞后再打', () => {
  const raw = 'going to hospital tomorrow and would like to call back after Christmas'
  const bad = '2026-11-23T20:00:00Z'

  it('新记的笔记不排圣诞前的回电', () => {
    expect(groundCallbackAt(raw, bad, { now: new Date('2026-11-23T01:48:00Z'), timeZone: 'Pacific/Auckland' })).toBeNull()
  })

  it('库里已经排错的，读的时候不认', () => {
    const t = buildTouchpointLike({
      contact_id: 'c1', channel: 'phone', direction: 'outbound', occurred_at: '2026-11-23T01:48:00Z', source: 'me_manual', raw,
      metadata: { outcome: 'callback_set', callback_at: bad },
    })
    expect(t.callbackAt).toBeNull()
  })

  it.each([
    'Follow up Friday, wants to travel after Christmas',
    'call her Friday re trip after Christmas',
  ])('圣诞后说的是出行，回电照旧：%s', (n) => {
    expect(groundCallbackAt(n, '2026-11-26T20:00:00Z', { now: new Date('2026-11-23T01:48:00Z'), timeZone: 'Pacific/Auckland' })).not.toBeNull()
  })

  it('一月记的「call after new year」不拿当年十二月当界线', () => {
    expect(groundCallbackAt('call after new year, ring on 22 Feb', '2027-02-21T20:00:00Z', { now: new Date('2027-01-19T20:00:00Z'), timeZone: 'Pacific/Auckland' })).not.toBeNull()
  })

  it('没提节日的回电照旧', () => {
    expect(groundCallbackAt('call her tomorrow', bad, { now: new Date('2026-11-23T01:48:00Z'), timeZone: 'Pacific/Auckland' })).not.toBeNull()
  })
})

describe('原话「她不想去」', () => {
  it('兜底值按这次不去读', () => {
    expect(reclassifyStoredOutcome('spoke', 'she does not want to go to china')).toBe('not_interested_now')
  })

  it.each([
    'She is keen to book, but her husband does not want to go.',
    "Wants Japan instead, doesn't want to go to China",
  ])('不是整句的不动：%s', (n) => {
    expect(reclassifyStoredOutcome('spoke', n)).toBe('spoke')
  })

  it('后面带条件的不动', () => {
    expect(reclassifyStoredOutcome('spoke', 'she does not want to go in March, May is fine')).toBe('spoke')
  })
})
