/**
 * 付款邮件「阶段通道」的测试（草稿，稍后改名）。
 *
 * 覆盖两件事：
 *   · 端到端：runPaymentEmailDetection 在「公司邮件确认收到定金、但信里没写金额」时，
 *     按客户开关把联系人阶段推进到 deposit_paid，绝不写 me_sale_outcomes、绝不发送；
 *   · 纯函数：readStageLaneEnabled / pickBatch / isRetryableFetch / decideStageLane。
 *
 * 假库按「表」建模（不按调用次序），风格照抄 __tests__/payment-email-detect-run.test.ts。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/conversions/writeback-service', () => ({
  sendApprovedOutcome: vi.fn(async () => ({ status: 'confirmed', message: 'ok', writebackId: 'wb' })),
}))

vi.mock('@/lib/crm/advance-contact-stage', () => ({
  advanceContactStage: vi.fn(async () => ({ ok: true, stage: 'deposit_paid', changed: true })),
}))

import { sendApprovedOutcome } from '@/lib/conversions/writeback-service'
import { advanceContactStage } from '@/lib/crm/advance-contact-stage'
import {
  runPaymentEmailDetection,
  type PaymentDetectDeps,
} from '@/lib/conversions/payment-email-detect-run'

type Row = Record<string, unknown>
const CLIENT = '11111111-1111-4111-8111-111111111111'
const OTHER_CLIENT = '99999999-9999-4999-8999-999999999999'
const NOW = new Date('2026-10-04T00:00:00.000Z')
const SENT = '2026-10-03T00:00:00.000Z'
/** 联系人 id 必须是 uuid（intake 会校验）。 */
const cid = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`

let db: Record<string, Row[]>
let uid = 0

function table(name: string) {
  const filters: Array<(r: Row) => boolean> = []
  let patch: Row | null = null
  let head = false
  let limitN: number | null = null
  let affected = false

  const rows = () => (db[name] ?? []).filter((r) => filters.every((f) => f(r)))
  const b: Record<string, unknown> = {
    select: (_c?: string, opts?: { head?: boolean }) => {
      if (opts?.head) head = true
      if (patch) affected = true
      return b
    },
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (v === null ? r[c] == null : r[c] === v)), b),
    not: (c: string, _op: string, v: unknown) => (filters.push((r) => (v === null ? r[c] != null : r[c] !== v)), b),
    gte: (c: string, v: unknown) => (filters.push((r) => String(r[c]) >= String(v)), b),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
    order: () => b,
    limit: (n: number) => ((limitN = n), b),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    single: async () => {
      const r = rows()[0]
      return r ? { data: r, error: null } : { data: null, error: { message: 'not found' } }
    },
    update: (p: Row) => ((patch = p), b),
    insert: (row: Row) => {
      const doInsert = () => {
        if (name === 'me_sale_outcomes') {
          const clash = (db[name] ?? []).some(
            (r) => r.client_id === row.client_id && r.source_kind === row.source_kind && r.source_ref === row.source_ref,
          )
          if (clash) return { data: null, error: { code: '23505', message: 'dup' } }
        }
        const stored = { id: `id-${++uid}`, review_status: 'pending_review', redacted_at: null, ...row }
        ;(db[name] ??= []).push(stored)
        return { data: stored, error: null }
      }
      const res = doInsert()
      return {
        select: () => ({ single: async () => res }),
        then: (ok: (v: unknown) => unknown) => ok(res),
      }
    },
    then: (ok: (v: unknown) => unknown) => {
      if (patch) {
        const hit = rows()
        hit.forEach((r) => Object.assign(r, patch))
        return ok({ data: affected ? hit.map((r) => ({ id: r.id })) : null, error: null })
      }
      const list = limitN != null ? rows().slice(0, limitN) : rows()
      return ok(head ? { data: null, count: list.length, error: null } : { data: list, error: null })
    },
  }
  return b
}

function seed(
  opts: {
    stage?: string | null
    laneOn?: boolean
    trade?: string[]
    stageEvents?: Row[]
    cancelThread?: boolean
    dnc?: boolean
    rejected?: boolean
    signals?: unknown
    channel?: string
  } = {},
) {
  const messages: Row[] = [
    { id: 'm-row-1', conversation_id: 'conv-1', message_id: 'msg-1', direction: 'outbound', sent_at: SENT, body: 'preview' },
  ]
  if (opts.cancelThread) {
    messages.push({
      id: 'm-row-2',
      conversation_id: 'conv-1',
      message_id: 'msg-0',
      direction: 'inbound',
      sent_at: '2026-10-02T00:00:00.000Z',
      body: 'we want a refund',
    })
  }

  const leadsConfig: Record<string, unknown> = {
    payment_email_detect: {
      enabled: true,
      default_currency: 'NZD',
      advance_stage_without_amount: opts.laneOn ?? false,
    },
    trade_domains: opts.trade ?? [],
  }
  if (opts.signals !== undefined) leadsConfig.crm_stage_signals = opts.signals

  db = {
    clients: [
      {
        id: CLIENT,
        domain: 'shop.example',
        leads_config: leadsConfig,
      },
    ],
    conversations: [
      {
        id: 'conv-1',
        client_id: CLIENT,
        channel: opts.channel ?? 'email',
        contact_id: cid(1),
        last_message_at: SENT,
      },
    ],
    conversation_messages: messages,
    contacts: [
      {
        id: cid(1),
        client_id: CLIENT,
        display_name: 'Sam Customer',
        do_not_contact: opts.dnc ?? false,
        stage: opts.stage ?? 'contacted',
      },
    ],
    contact_identities: [
      { contact_id: cid(1), client_id: CLIENT, kind: 'email', value: 'sam@customer.test' },
      { contact_id: cid(1), client_id: CLIENT, kind: 'phone', value: '+64211234567' },
    ],
    contact_touchpoints: [
      { contact_id: cid(1), client_id: CLIENT, source: 'meta_lead_form', source_ref: '123456789012345', occurred_at: SENT },
    ],
    contact_stage_events: opts.stageEvents ?? [],
    me_sale_outcomes: opts.rejected
      ? [
          {
            id: 'r1',
            client_id: CLIENT,
            contact_id: cid(1),
            outcome_kind: 'purchase',
            review_status: 'rejected',
            source_kind: 'x',
            source_ref: 'x',
            created_at: '2026-10-03T00:00:00.000Z',
            redacted_at: null,
          },
        ]
      : [],
    me_conversion_audit: [],
  }
}

// 假库只实现被测代码真调用的那几个方法；形状已跑实测覆盖（被测代码若调用了
// 假库没有的方法，用例会直接抛 TypeError，不会静默通过）。
const supabase = { from: (t: string) => table(t) } as unknown as PaymentDetectDeps['supabase']

function mail(body: string, opts: { to?: string; subject?: string; recipientCount?: number } = {}) {
  return {
    ok: true as const,
    message: {
      subject: opts.subject ?? 'Your booking',
      body,
      firstRecipient: { address: opts.to ?? 'sam@customer.test', name: null },
      recipientCount: opts.recipientCount ?? 1,
    },
  }
}

const DEPOSIT = 'Hi Sam, your deposit of $500.00 has been received. Invoice INV-20481. Thanks!'
const FULL = 'Hi Sam, your full payment of $500.00 has been received. Invoice INV-20481. Thanks!'

const NO_AMOUNT =
  'Hi Sam,\n\nYour deposit received with thanks. Looking forward to seeing you tomorrow.\n\nBaker'
const PAYMENT_ONLY = 'Thank you Sam and your payment is received well. I will keep you posted.'
const REPLY =
  NO_AMOUNT +
  '\n________________________________\nFrom: Sam <sam@customer.test>\nSent: Wednesday\n\nI will pay tomorrow'

function deps(over: Partial<PaymentDetectDeps> = {}): PaymentDetectDeps {
  return {
    supabase,
    fetchText: vi.fn(async (_id: string) => mail(DEPOSIT)),
    sendDeps: {} as PaymentDetectDeps['sendDeps'],
    mailboxAddress: 'info@shop.example',
    now: NOW,
    ...over,
  }
}

beforeEach(() => {
  seed()
  uid = 0
  vi.mocked(sendApprovedOutcome).mockClear()
  vi.mocked(advanceContactStage).mockReset()
  vi.mocked(advanceContactStage).mockResolvedValue({ ok: true, stage: 'deposit_paid', changed: true })
})

describe('阶段通道：端到端（runPaymentEmailDetection）', () => {
  it('开关关 + 无金额确认信 → 只列 would_advance，不推进、不写成交、不发送', async () => {
    seed({ laneOn: false })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({
      messageId: 'msg-1',
      contactId: cid(1),
      outcome: 'would_advance',
    })
    expect(db.me_sale_outcomes).toHaveLength(0)
    expect(sendApprovedOutcome).not.toHaveBeenCalled()
  })

  it('开关开 + 无金额确认信 → 推进到 deposit_paid，不写成交、不发送', async () => {
    seed({ laneOn: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
    expect(advanceContactStage).toHaveBeenCalledWith(
      supabase,
      CLIENT,
      cid(1),
      'deposit_paid',
      expect.any(String),
      'auto:payment-detect',
      'contacted',
    )
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(db.me_sale_outcomes).toHaveLength(0)
    expect(sendApprovedOutcome).not.toHaveBeenCalled()
  })

  it('开关开 + 带引用链的回复 → 仍然推进', async () => {
    seed({ laneOn: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(REPLY)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
  })

  it('开关开 + 只有付款字样、没有定金语义 → 转人工 unknown_kind', async () => {
    seed({ laneOn: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(PAYMENT_ONLY)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'unknown_kind' })
  })

  it('开关开 + 联系人已是 paid_full → 不推进，stageItems 为空', async () => {
    seed({ laneOn: true, stage: 'paid_full' })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(0)
  })

  it('开关开 + 联系人阶段 deferred → 转人工 stage_not_advanceable', async () => {
    seed({ laneOn: true, stage: 'deferred' })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'stage_not_advanceable' })
  })

  it('开关开 + 邮件之后阶段被改过 → 转人工 stage_changed_after_mail', async () => {
    seed({
      laneOn: true,
      stageEvents: [
        {
          id: 'e1',
          client_id: CLIENT,
          contact_id: cid(1),
          created_at: '2026-10-03T05:00:00.000Z',
          changed_by: 'staff@x',
        },
      ],
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'stage_changed_after_mail' })
  })

  it('开关开 + 阶段变更发生在邮件之前 → 照常推进', async () => {
    seed({
      laneOn: true,
      stageEvents: [
        {
          id: 'e1',
          client_id: CLIENT,
          contact_id: cid(1),
          created_at: '2026-10-02T00:00:00.000Z',
          changed_by: 'staff@x',
        },
      ],
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
  })

  it('开关开 + 收件人不是客人地址 → 转人工 recipient_mismatch', async () => {
    seed({ laneOn: true })
    const d = deps({
      fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT, { to: 'other@else.test' })),
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'recipient_mismatch' })
  })

  it('开关开 + 客人域名被标为同行 → 转人工 not_a_guest', async () => {
    seed({ laneOn: true, trade: ['customer.test'] })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'not_a_guest' })
  })

  it('开关开 + 信里提到退款 → 转人工 cancel_words', async () => {
    seed({ laneOn: true })
    const body = NO_AMOUNT + ' If you need a refund let us know.'
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(body)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'cancel_words' })
  })

  it('开关开 + 主题是转发 → 转人工 forwarded', async () => {
    seed({ laneOn: true })
    const d = deps({
      fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT, { subject: 'Fw: Your booking' })),
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'forwarded' })
  })

  it('开关开 + dryRun → 只列 would_advance，不推进', async () => {
    seed({ laneOn: true })
    const d = deps({
      fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)),
      dryRun: true,
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('would_advance')
  })

  it('开关开 + 推进返回 409 → 记 failed / write_failed，批处理照常完成', async () => {
    seed({ laneOn: true })
    vi.mocked(advanceContactStage).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'x',
      actualStage: 'quoted',
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'failed', reason: 'write_failed' })
  })

  it('取信 429 后重试成功 → 读到 1 封、无错误、sleep 一次', async () => {
    seed({ laneOn: true })
    const fetchText = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 429, error: 'x' })
      .mockResolvedValueOnce(mail(NO_AMOUNT))
    const sleep = vi.fn(async () => undefined)
    const d = deps({ fetchText, sleep })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.fetched).toBe(1)
    expect(s.fetchErrors).toBe(0)
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('取信 404 → 不重试、记一次错误', async () => {
    seed({ laneOn: true })
    const fetchText = vi.fn(async (_id: string) => ({ ok: false as const, status: 404, error: 'x' }))
    const sleep = vi.fn(async () => undefined)
    const d = deps({ fetchText, sleep })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(sleep).not.toHaveBeenCalled()
    expect(s.fetchErrors).toBe(1)
    expect(s.fetchErrorStatuses).toEqual({ '404': 1 })
  })

  it('开关开 + 会话里提到退款 → 转人工 cancel_words，不推进', async () => {
    seed({ laneOn: true, cancelThread: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'cancel_words' })
  })

  it('开关开 + 最近有被拒成交 → 转人工 previously_rejected，不推进', async () => {
    seed({ laneOn: true, rejected: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'previously_rejected' })
  })

  it('开关开 + 客人标记勿扰 → 转人工 do_not_contact，不推进', async () => {
    seed({ laneOn: true, dnc: true })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'do_not_contact' })
  })

  it('开关开 + 这条通道以前改过这位客人 → 转人工 already_advanced_once，不推进', async () => {
    seed({
      laneOn: true,
      stageEvents: [
        {
          id: 'e1',
          client_id: CLIENT,
          contact_id: cid(1),
          created_at: '2026-10-01T00:00:00.000Z',
          changed_by: 'auto:payment-detect',
        },
      ],
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'already_advanced_once' })
  })

  it('开关开 + 别的租户有 auto:payment-detect 事件 → 照常推进（租户过滤）', async () => {
    seed({
      laneOn: true,
      stageEvents: [
        {
          id: 'e1',
          client_id: OTHER_CLIENT,
          contact_id: cid(1),
          created_at: '2026-10-01T00:00:00.000Z',
          changed_by: 'auto:payment-detect',
        },
      ],
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
  })

  it('开关开 + 别的租户在邮件之后改过阶段 → 照常推进（租户过滤）', async () => {
    seed({
      laneOn: true,
      stageEvents: [
        {
          id: 'e1',
          client_id: OTHER_CLIENT,
          contact_id: cid(1),
          created_at: '2026-10-03T05:00:00.000Z',
          changed_by: 'staff@x',
        },
      ],
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
  })

  it('开关开 + 阶段回传会报 deposit_paid 给广告平台 → 转人工 would_report_to_ads，不推进', async () => {
    seed({
      laneOn: true,
      signals: {
        enabled: true,
        mode: 'live',
        dataset_id: '1441880990459874',
        stages: [{ event_name: 'Deposit', stage_keys: ['deposit_paid'] }],
      },
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'would_report_to_ads' })
  })

  it('开关开 + 阶段回传按 booking_milestone 触发（不按 stage_keys）→ 照常推进', async () => {
    seed({
      laneOn: true,
      signals: {
        enabled: true,
        mode: 'live',
        dataset_id: '1441880990459874',
        stages: [{ event_name: 'Deposit Paid', booking_milestone: 'deposit' }],
      },
    })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0].outcome).toBe('advanced')
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
  })

  it('开关开 + 带金额、两个收件人 → 转人工 has_amount，不推进', async () => {
    seed({ laneOn: true })
    const d = deps({
      fetchText: vi.fn(async (_id: string) =>
        mail('Hi Sam, your deposit of $500.00 has been received.', { recipientCount: 2 }),
      ),
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'review', reason: 'has_amount' })
  })

  it('开关开 + 带金额、一个收件人 → 购买通道自动成交，阶段通道不再列', async () => {
    seed({ laneOn: true })
    vi.mocked(advanceContactStage).mockImplementation(async () => {
      db.contacts[0].stage = 'deposit_paid'
      return { ok: true, stage: 'deposit_paid', changed: true }
    })
    const d = deps({
      fetchText: vi.fn(async (_id: string) =>
        mail('Hi Sam, your deposit of $500.00 has been received. Invoice INV-20481. Thanks!'),
      ),
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.autoApproved).toBe(1)
    expect(s.stageItems).toHaveLength(0)
  })

  it('开关开 + 已是 deposit_paid、收到全款确认 → 推进到 paid_full', async () => {
    seed({ laneOn: true, stage: 'deposit_paid' })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(FULL)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).toHaveBeenCalledTimes(1)
    expect(advanceContactStage).toHaveBeenCalledWith(
      supabase,
      CLIENT,
      cid(1),
      'paid_full',
      expect.any(String),
      'auto:payment-detect',
      'deposit_paid',
    )
    expect(s.stageItems).toHaveLength(0)
  })

  it('开关关 + 已是 deposit_paid、收到全款确认 → 不推进', async () => {
    seed({ laneOn: false, stage: 'deposit_paid' })
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(FULL)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
  })

  it('开关开 + 会话是 messenger → 阶段通道不处理，stageItems 为空', async () => {
    seed({ laneOn: true, channel: 'messenger' })
    db.conversations[0].participant_psid = 'psid-1'
    db.conversation_messages[0].body = NO_AMOUNT
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(advanceContactStage).not.toHaveBeenCalled()
    expect(s.byChannel.messenger.confirmed).toBe(1)
    expect(s.stageItems).toHaveLength(0)
  })

  it('开关开 + 读阶段变更抛错 → 记 failed / write_failed，批处理照常完成', async () => {
    seed({ laneOn: true })
    const broken = {
      from: (t: string) => {
        if (t === 'contact_stage_events') throw new Error('db down')
        return table(t)
      },
    } as unknown as PaymentDetectDeps['supabase']
    const d = deps({
      supabase: broken,
      fetchText: vi.fn(async (_id: string) => mail(NO_AMOUNT)),
    })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(1)
    expect(s.stageItems[0]).toMatchObject({ outcome: 'failed', reason: 'write_failed' })
  })

  it('开关开 + 65 封只有付款字样 → 阶段通道最多列 60 条，丢 5 条', async () => {
    seed({ laneOn: true })
    db.conversation_messages = Array.from({ length: 65 }, (_v: unknown, i: number) => ({
      id: `m-row-${i + 1}`,
      conversation_id: 'conv-1',
      message_id: `msg-${i + 1}`,
      direction: 'outbound',
      sent_at: SENT,
      body: 'preview',
    }))
    const d = deps({ fetchText: vi.fn(async (_id: string) => mail(PAYMENT_ONLY)) })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(s.stageItems).toHaveLength(60)
    expect(s.stageItemsDropped).toBe(5)
  })

  it('开关开 + 120 封、最老那封摘要带付款字样 → 先读它，截断到 100', async () => {
    seed({ laneOn: true })
    db.conversation_messages = Array.from({ length: 120 }, (_v: unknown, i: number) => {
      const n = i + 1
      return {
        id: `m-row-${n}`,
        conversation_id: 'conv-1',
        message_id: `msg-${n}`,
        direction: 'outbound',
        // 编号越大越旧
        sent_at: new Date(Date.parse(SENT) - n * 60_000).toISOString(),
        body: n === 120 ? 'deposit received' : 'preview',
      }
    })
    const fetchText = vi.fn(async (id: string) => mail(id === 'msg-120' ? NO_AMOUNT : 'hello'))
    const d = deps({ fetchText })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(fetchText).toHaveBeenCalledWith('msg-120')
    expect(s.fetched).toBe(100)
    expect(s.truncated).toBe(true)
  })

  it('开关开 + 30 封全部 429 → 每封重试到上限，sleep 20 次、错误 30 次', async () => {
    seed({ laneOn: true })
    db.conversation_messages = Array.from({ length: 30 }, (_v: unknown, i: number) => ({
      id: `m-row-${i + 1}`,
      conversation_id: 'conv-1',
      message_id: `msg-${i + 1}`,
      direction: 'outbound',
      sent_at: SENT,
      body: 'preview',
    }))
    const fetchText = vi.fn(async (_id: string) => ({ ok: false as const, status: 429, error: 'x' }))
    const sleep = vi.fn(async () => undefined)
    const d = deps({ fetchText, sleep })
    const s = await runPaymentEmailDetection(CLIENT, d)
    expect(sleep).toHaveBeenCalledTimes(20)
    expect(s.fetchErrors).toBe(30)
  })
})
