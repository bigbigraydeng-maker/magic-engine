/** 阶段通道的纯判定与取信排序（端到端在 payment-stage-lane.test.ts）。 */
import { describe, expect, it } from 'vitest'
import {
  decideStageLane,
  isRetryableFetch,
  pickBatch,
  readStageLaneEnabled,
  RESERVED_FOR_NEWEST,
  type StageLaneFacts,
} from '@/lib/conversions/payment-stage-lane'
import type { Candidate } from '@/lib/conversions/payment-email-detect-reads'

const cid = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
const SENT = '2026-10-03T00:00:00.000Z'

describe('阶段通道：纯函数', () => {
  it('readStageLaneEnabled 只认布尔 true', () => {
    expect(readStageLaneEnabled(null)).toBe(false)
    expect(readStageLaneEnabled('x')).toBe(false)
    expect(readStageLaneEnabled({})).toBe(false)
    expect(readStageLaneEnabled({ payment_email_detect: { advance_stage_without_amount: 'true' } })).toBe(false)
    expect(readStageLaneEnabled({ payment_email_detect: { advance_stage_without_amount: true } })).toBe(true)
  })

  it('pickBatch 把带付款字样的信排前面，其余保持原序', () => {
    const mk = (messageId: string, body: string | null): Candidate => ({
      messageId,
      sentAt: SENT,
      conversationId: 'conv-1',
      contactId: cid(1),
      channel: 'email',
      body,
      participantPsid: null,
    })
    const a = mk('a', 'hello there')
    const b = mk('b', 'just checking in')
    const c = mk('c', 'deposit received')
    const out = pickBatch([a, b, c], 10)
    expect(out.map((x: Candidate) => x.messageId)).toEqual(['c', 'a', 'b'])
  })

  it('isRetryableFetch 只对限流/服务端/无状态码返回 true', () => {
    expect(isRetryableFetch(undefined)).toBe(true)
    expect(isRetryableFetch(429)).toBe(true)
    expect(isRetryableFetch(500)).toBe(true)
    expect(isRetryableFetch(503)).toBe(true)
    expect(isRetryableFetch(404)).toBe(false)
    expect(isRetryableFetch(401)).toBe(false)
  })

  describe('pickBatch', () => {
    const mk = (messageId: string, body: string): Candidate => ({
      messageId,
      sentAt: SENT,
      conversationId: 'conv-1',
      contactId: cid(1),
      channel: 'email',
      body,
      participantPsid: null,
    })
    const hinted = (n: number): Candidate[] =>
      Array.from({ length: n }, (_v: unknown, i: number) => mk(`h-${i}`, 'deposit received'))
    const others = (n: number): Candidate[] =>
      Array.from({ length: n }, (_v: unknown, i: number) => mk(`o-${i}`, 'hello there'))

    it('200 封带付款字样 + 5 封其余，limit 100 → 100 条，5 封其余都在', () => {
      const out = pickBatch([...hinted(200), ...others(5)], 100)
      expect(out).toHaveLength(100)
      const ids = out.map((c: Candidate) => c.messageId)
      for (let i = 0; i < 5; i++) expect(ids).toContain(`o-${i}`)
    })

    it('200 封带付款字样 + 200 封其余 → 恰好留 RESERVED_FOR_NEWEST 封其余', () => {
      const out = pickBatch([...hinted(200), ...others(200)], 100)
      const otherCount = out.filter((c: Candidate) => c.messageId.startsWith('o-')).length
      expect(otherCount).toBe(RESERVED_FOR_NEWEST)
    })

    it('3 封带付款字样 + 200 封其余，limit 100 → 100 条', () => {
      const out = pickBatch([...hinted(3), ...others(200)], 100)
      expect(out).toHaveLength(100)
    })
  })

  describe('decideStageLane', () => {
    const base = (over: Partial<StageLaneFacts> = {}): StageLaneFacts => ({
      extraction: {
        status: 'confirmed',
        kind: 'deposit',
        amount: null,
        amountIssue: 'missing',
        invoiceNo: null,
        invoiceAmbiguous: false,
        evidence: 'x',
        flags: [],
      },
      recipient: 'sam@customer.test',
      contactEmails: ['sam@customer.test'],
      leadsConfig: {},
      ownDomains: ['shop.example'],
      cancelWords: false,
      previouslyRejected: false,
      doNotContact: false,
      stage: 'contacted',
      stageChangedAfterMail: false,
      alreadyAdvancedOnce: false,
      ...over,
    })

    it('kind balance → ignore', () => {
      const f = base()
      const v = decideStageLane({ ...f, extraction: { ...f.extraction, kind: 'balance' } })
      expect(v).toEqual({ act: 'ignore' })
    })

    it('kind full → review full_without_stage_rule', () => {
      const f = base()
      const v = decideStageLane({ ...f, extraction: { ...f.extraction, kind: 'full' } })
      expect(v).toEqual({ act: 'review', reason: 'full_without_stage_rule' })
    })

    it('doNotContact → review do_not_contact', () => {
      expect(decideStageLane(base({ doNotContact: true }))).toEqual({
        act: 'review',
        reason: 'do_not_contact',
      })
    })

    it('previouslyRejected → review previously_rejected', () => {
      expect(decideStageLane(base({ previouslyRejected: true }))).toEqual({
        act: 'review',
        reason: 'previously_rejected',
      })
    })

    it.each(['embedded_forward', 'mixed_with_chasing', 'evidence_not_verbatim'] as const)(
      'flag %s → review forwarded',
      (flag) => {
        const f = base()
        const v = decideStageLane({ ...f, extraction: { ...f.extraction, flags: [flag] } })
        expect(v).toEqual({ act: 'review', reason: 'forwarded' })
      },
    )

    it('收件人是自家域名 → review recipient_mismatch', () => {
      expect(
        decideStageLane(
          base({ recipient: 'boss@shop.example', contactEmails: ['boss@shop.example'] }),
        ),
      ).toEqual({ act: 'review', reason: 'recipient_mismatch' })
    })

    it('alreadyAdvancedOnce → review already_advanced_once', () => {
      expect(decideStageLane(base({ alreadyAdvancedOnce: true }))).toEqual({
        act: 'review',
        reason: 'already_advanced_once',
      })
    })

    it('amountIssue null 且带金额 → review has_amount', () => {
      const f = base()
      const v = decideStageLane({
        ...f,
        extraction: {
          ...f.extraction,
          amountIssue: null,
          amount: { value: '500.00', currency: 'NZD' },
        },
      })
      expect(v).toEqual({ act: 'review', reason: 'has_amount' })
    })
  })
})
