/**
 * 从 CRM 里回邮件。
 *
 * 钉的是四件事：
 *   1. 隔离——conversation 必须真的属于喊它的那个客户，渠道必须真的是邮件
 *   2. 回复用的 id 必须是 createReply 给的真实 id，不能编一个，否则下次
 *      每小时同步会把这封刚发的信当成新信，插出重复的一行
 *   3. 回信对象只认客人最后一次开口那一封——回自己发的那封会把客人漏成收件人
 *   4. 令牌按对话所在的那个邮箱取，不是「客户最新连的那个」；401 会强刷重试一次
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/platform-oauth/token-manager', () => ({
  getValidTokenForConnection: vi.fn(),
}))
// The unsubscribe rule has its own tests (src/lib/crm/__tests__/reply-unsubscribe-gate.test.ts); here only its wiring.
vi.mock('@/lib/crm/reply-unsubscribe-gate', () => ({
  checkReplyUnsubscribe: vi.fn(async () => ({ blocked: false })),
}))

import { supabaseAdmin } from '@/lib/supabase'
import { getValidTokenForConnection } from '@/lib/platform-oauth/token-manager'
import { checkReplyUnsubscribe } from '@/lib/crm/reply-unsubscribe-gate'
import { isHumanFollowup } from '@/lib/crm/lead-followup-due'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { isQuoteEmailSubject } from '@/lib/crm/advance-after-quote'
import { callWithRetry, replyCommentHtml, sendMailReply, mailReplyWindow, writeTouchpoint } from '../mail-send'

const INPUT = {
  clientId: 'c1',
  conversationId: 'cv1',
  body: '好的，帮您留位',
  sentByEmail: 'amy@nal.co.nz',
  usedAiDraft: false,
}

interface DbOpts {
  conversation?: { id: string; client_id: string; channel: string; contact_id: string | null; page_id: string | null } | null
  lastInboundMessageId?: string | null
  lastInboundSentAt?: string | null
  connection?: { id: string } | null
  auditInsertError?: { message: string } | null
}

let inserted: Record<string, unknown>[]
let touchpointUpserts: Record<string, unknown>[]
let updatedConversation: Record<string, unknown> | null
let auditInserted: Record<string, unknown>[]
let auditUpdates: Record<string, unknown>[]
let connectionQueryFilters: Record<string, unknown>
let messageQueryFilters: Record<string, unknown>

function mockDb(opts: DbOpts) {
  inserted = []
  touchpointUpserts = []
  updatedConversation = null
  auditInserted = []
  auditUpdates = []
  connectionQueryFilters = {}
  messageQueryFilters = {}
  ;(supabaseAdmin.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
    if (table === 'conversations') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: opts.conversation ?? null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            updatedConversation = patch
            return { data: null, error: null }
          },
        }),
      }
    }
    if (table === 'conversation_messages') {
      return {
        select: () => ({
          eq: (col: string, val: unknown) => {
            messageQueryFilters[col] = val
            return {
              eq: (col2: string, val2: unknown) => {
                messageQueryFilters[col2] = val2
                return {
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: opts.lastInboundMessageId
                          ? { message_id: opts.lastInboundMessageId, sent_at: opts.lastInboundSentAt ?? null }
                          : null,
                      }),
                    }),
                  }),
                }
              },
            }
          },
        }),
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row)
          return { data: null, error: null }
        },
      }
    }
    if (table === 'contact_touchpoints') {
      return {
        upsert: async (row: Record<string, unknown>) => {
          touchpointUpserts.push(row)
          return { data: null, error: null }
        },
      }
    }
    if (table === 'platform_oauth_connections') {
      const chain = {
        eq: (col: string, val: unknown) => {
          connectionQueryFilters[col] = val
          return chain
        },
        maybeSingle: async () => ({ data: opts.connection ?? null }),
      }
      return { select: () => chain }
    }
    if (table === 'conversation_outbound_log') {
      return {
        insert: (row: Record<string, unknown>) => {
          auditInserted.push(row)
          return {
            select: () => ({
              single: async () => ({
                data: opts.auditInsertError ? null : { id: `audit-${auditInserted.length}` },
                error: opts.auditInsertError ?? null,
              }),
            }),
          }
        },
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            auditUpdates.push(patch)
            return { data: null, error: null }
          },
        }),
      }
    }
    throw new Error(`unexpected table ${table}`)
  })
}

function mockGraph(steps: {
  createReply?: Array<{ ok: boolean; status?: number; id?: string; subject?: string }>
  send?: Array<{ ok: boolean; status?: number }>
}) {
  const createReplySteps = [...(steps.createReply ?? [{ ok: true, id: 'draft-1' }])]
  const sendSteps = [...(steps.send ?? [{ ok: true }])]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).includes('/createReply')) {
        const s = createReplySteps.shift() ?? createReplySteps[createReplySteps.length - 1]
        return {
          ok: s.ok,
          status: s.status ?? (s.ok ? 201 : 400),
          json: async () => (s.subject === undefined ? { id: s.id } : { id: s.id, subject: s.subject }),
          text: async () => 'createReply failed',
        }
      }
      if (String(url).includes('/send')) {
        const s = sendSteps.shift() ?? sendSteps[sendSteps.length - 1]
        return {
          ok: s.ok,
          status: s.status ?? (s.ok ? 202 : 400),
          json: async () => ({}),
          text: async () => 'send failed',
        }
      }
      throw new Error(`unexpected url ${url}`)
    }),
  )
}

const CONNECTED = { id: 'cv1', client_id: 'c1', channel: 'email', contact_id: 'p1', page_id: 'info@nal.co.nz' }
const CONNECTION = { id: 'conn-1' }

beforeEach(() => {
  vi.clearAllMocks()
  ;(getValidTokenForConnection as ReturnType<typeof vi.fn>).mockResolvedValue('tok-1')
})

afterEach(() => vi.unstubAllGlobals())

describe('回复内容校验', () => {
  it('空内容直接拒绝，不发网络请求', async () => {
    mockDb({})
    const r = await sendMailReply({ ...INPUT, body: '   ' })
    expect(r).toMatchObject({ ok: false, status: 400, reason: 'empty_body' })
  })
})

describe('隔离', () => {
  it('对话不存在 → 404', async () => {
    mockDb({ conversation: null })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 404, reason: 'not_found' })
  })

  it('对话属于别的客户 → 403，绝不跨客户发信', async () => {
    mockDb({ conversation: { ...CONNECTED, client_id: 'OTHER' } })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 403, reason: 'wrong_client' })
  })

  it('不是邮件渠道 → 409，不能拿私信线程去调 Graph', async () => {
    mockDb({ conversation: { ...CONNECTED, channel: 'messenger' } })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 409, reason: 'wrong_channel' })
  })
})

describe('回信对象只认客人最后一次开口', () => {
  it('线程里一封客人来信都没有 → 409，不猜、不回给别人', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: null })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 409, reason: 'no_thread' })
  })

  it('查最新一封时只认客人发来的（direction=inbound），不含我们自己发的', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    await sendMailReply(INPUT)
    expect(messageQueryFilters.direction).toBe('inbound')
  })
})

describe('令牌按对话所在的那个邮箱取', () => {
  it('对话没有归属的邮箱 → 424，不瞎猜用哪个连接', async () => {
    mockDb({ conversation: { ...CONNECTED, page_id: null }, lastInboundMessageId: 'm-in' })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 424, reason: 'no_token' })
  })

  it('按 client_id + 邮箱地址（page_id）查连接，不是「客户最新那条」', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    await sendMailReply(INPUT)
    expect(connectionQueryFilters).toMatchObject({ client_id: 'c1', account_id: 'info@nal.co.nz' })
  })

  it('这个邮箱没有有效连接 → 424，说清楚是授权问题', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: null })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 424, reason: 'no_token' })
  })

  it('Graph 回 401（令牌被收回但缓存还没到期）→ 强刷一次再重试，重试成功就当没事发生', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: false, status: 401 }, { ok: true, id: 'g-retry' }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: true, messageId: 'g-retry' })
    expect(getValidTokenForConnection).toHaveBeenCalledWith('conn-1', { forceRefresh: true })
  })

  it('强刷之后还是 401 → 老老实实报失败，不再猜第三次', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: false, status: 401 }, { ok: false, status: 401 }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 502, reason: 'graph_failed' })
  })
})

describe('回复正文的换行', () => {
  it('纯文本换行变成 <br>，不然客人收到的是挤成一段的信', () => {
    expect(replyCommentHtml('Kia ora Andrea,\n\nHello.\n\nWarm regards,\n\nBaker Gu')).toBe(
      'Kia ora Andrea,<br><br>Hello.<br><br>Warm regards,<br><br>Baker Gu',
    )
  })
  it('Windows 换行一样处理，尖括号和 & 被转义，不会被当成网页标签', () => {
    expect(replyCommentHtml('a\r\nb <i>x</i> & c')).toBe('a<br>b &lt;i&gt;x&lt;/i&gt; &amp; c')
  })
  it('真发到 Graph 的 createReply 请求里带的是带 <br> 的正文', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g-br' }] })
    await sendMailReply({ ...INPUT, body: 'line one\n\nline two' })
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes('/createReply'))
    expect(JSON.parse((call?.[1] as { body: string }).body).comment).toBe('line one<br><br>line two')
  })
})

describe('发送', () => {
  it('成功 → 用 createReply 给的真实 id，不是编出来的', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'real-graph-id-9' }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: true, messageId: 'real-graph-id-9' })
    expect(inserted[0]).toMatchObject({ conversation_id: 'cv1', message_id: 'real-graph-id-9', direction: 'outbound' })
  })

  it('成功后立刻更新会话的最后消息时间，不等下一次同步', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g1' }] })
    await sendMailReply(INPUT)
    expect(updatedConversation).toMatchObject({ last_message_from: 'page' })
  })

  it('回信对象已经认了人 → 补一笔触点，幂等键跟同步用的一样', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g2' }] })
    await sendMailReply(INPUT)
    expect(touchpointUpserts[0]).toMatchObject({
      contact_id: 'p1',
      channel: 'email',
      direction: 'outbound',
      source: 'microsoft_mail',
      source_ref: 'g2',
    })
  })

  it('对话还没认到人 → 不写触点，也不报错', async () => {
    mockDb({ conversation: { ...CONNECTED, contact_id: null }, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g3' }] })
    const r = await sendMailReply(INPUT)
    expect(r.ok).toBe(true)
    expect(touchpointUpserts).toHaveLength(0)
  })

  it('建草稿失败 → 502，不假装发出去了', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: false, status: 400 }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 502, reason: 'graph_failed' })
    expect(inserted).toHaveLength(0)
  })

  it('草稿建好了但发送那一步失败 → 502，且不写进时间线（没真的发出去）', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g4' }], send: [{ ok: false, status: 500 }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 502, reason: 'graph_failed' })
    expect(inserted).toHaveLength(0)
  })
})

describe('发送审计（跟私信同一张表、同一个原则）', () => {
  it('调 Graph 之前先插一行 pending —— 中途崩溃也查得出谁试过发', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g5' }] })
    await sendMailReply(INPUT)
    expect(auditInserted[0]).toMatchObject({
      conversation_id: 'cv1',
      client_id: 'c1',
      sent_by_email: INPUT.sentByEmail,
      status: 'pending',
      messaging_type: 'email',
    })
  })

  it('发成功 → 审计回填成 sent，带上真实的 Graph 消息 id', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g6' }] })
    await sendMailReply(INPUT)
    expect(auditUpdates[0]).toMatchObject({ status: 'sent', meta_message_id: 'g6' })
  })

  it('建草稿失败 → 审计回填成 failed，带上原因', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: false, status: 400 }] })
    await sendMailReply(INPUT)
    expect(auditUpdates[0]).toMatchObject({ status: 'failed' })
  })

  it('发送那一步失败 → 审计也回填成 failed，不是停在 pending 里', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g7' }], send: [{ ok: false, status: 500 }] })
    await sendMailReply(INPUT)
    expect(auditUpdates[0]).toMatchObject({ status: 'failed' })
  })

  it('审计这一行插不进去 → 直接拒发，不调 Graph（宁可不发也不留断档）', async () => {
    mockDb({
      conversation: CONNECTED,
      lastInboundMessageId: 'm-in',
      connection: CONNECTION,
      auditInsertError: { message: 'db down' },
    })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 502, reason: 'audit_failed' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('usedAiDraft 如实落进审计表，不再硬编码 false（F2 AI 起草发送靠这个字段区分人工/AI）', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g8' }] })
    await sendMailReply({ ...INPUT, usedAiDraft: true })
    expect(auditInserted[0]).toMatchObject({ used_ai_draft: true })
  })
})

describe('mailReplyWindow（跟 channel-dispatch 的 CHANNEL_WINDOW 查表形状对齐，邮件没有真实窗口）', () => {
  it('客人没来过信 → closed', () => {
    expect(mailReplyWindow(null)).toEqual({ kind: 'closed', msRemaining: 0 })
  })

  it('客人来过信，不管多久之前 → open，msRemaining 是 Infinity（邮件不存在"窗口快关了"）', () => {
    expect(mailReplyWindow('2020-01-01T00:00:00Z')).toEqual({ kind: 'open', msRemaining: Number.POSITIVE_INFINITY })
    expect(mailReplyWindow(new Date().toISOString())).toEqual({ kind: 'open', msRemaining: Number.POSITIVE_INFINITY })
  })
})

describe('callWithRetry: the optional "do not mark the connection as failed" switch', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('without the switch the token is asked for exactly as before (no extra argument)', async () => {
    ;(getValidTokenForConnection as ReturnType<typeof vi.fn>).mockResolvedValue('tok-1')
    await callWithRetry('conn-1', async () => ({ ok: true as const, value: 1 }))
    expect(getValidTokenForConnection).toHaveBeenCalledTimes(1)
    expect(getValidTokenForConnection).toHaveBeenCalledWith('conn-1')
  })

  it('with markErrorOnFailure:false both token requests (also the forced refresh after a 401) carry the switch', async () => {
    ;(getValidTokenForConnection as ReturnType<typeof vi.fn>).mockResolvedValue('tok-1')
    let calls = 0
    const result = await callWithRetry(
      'conn-1',
      async () => (++calls === 1 ? { ok: false as const, status: 401, error: 'expired' } : { ok: true as const, value: 2 }),
      { markErrorOnFailure: false },
    )
    expect(result).toEqual({ ok: true, value: 2 })
    expect(getValidTokenForConnection).toHaveBeenNthCalledWith(1, 'conn-1', { markErrorOnFailure: false })
    expect(getValidTokenForConnection).toHaveBeenNthCalledWith(2, 'conn-1', { forceRefresh: true, markErrorOnFailure: false })
  })

  it('a token that cannot be had still gives the usual 424 answer', async () => {
    ;(getValidTokenForConnection as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('refresh failed'))
    const result = await callWithRetry('conn-1', async () => ({ ok: true as const, value: 3 }), { markErrorOnFailure: false })
    expect(result).toMatchObject({ ok: false, status: 424 })
  })
})

describe('退订邮件（P2-2b）：只拦「客人最后一封来信之后才退订」的回复', () => {
  it('把这条对话的客户、联系人和客人最后一封来信的时间交给退订规则', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', lastInboundSentAt: '2026-11-09T01:00:00Z', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g-unsub-1' }] })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: true, messageId: 'g-unsub-1' })
    expect(checkReplyUnsubscribe).toHaveBeenCalledTimes(1)
    expect(checkReplyUnsubscribe).toHaveBeenCalledWith({ clientId: 'c1', contactId: 'p1', lastInboundAt: '2026-11-09T01:00:00Z' })
  })

  it('没有来信时间时照样交给规则（规则按「任何退订都拦」处理）', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    await sendMailReply(INPUT)
    expect(checkReplyUnsubscribe).toHaveBeenCalledWith({ clientId: 'c1', contactId: 'p1', lastInboundAt: null })
  })

  it('规则说退订了 → 409，原因照传；不写审计、不碰 Graph', async () => {
    vi.mocked(checkReplyUnsubscribe).mockResolvedValueOnce({
      blocked: true,
      status: 409,
      reason: 'email_unsubscribed',
      error: '这位客人在他最后一封来信之后退订了邮件',
    })
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    const r = await sendMailReply(INPUT)
    expect(r).toEqual({ ok: false, status: 409, reason: 'email_unsubscribed', error: '这位客人在他最后一封来信之后退订了邮件' })
    expect(auditInserted).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('查不清 → 503，不发', async () => {
    vi.mocked(checkReplyUnsubscribe).mockResolvedValueOnce({
      blocked: true,
      status: 503,
      reason: 'unsubscribe_unverifiable',
      error: '暂时查不到他有没有退订邮件',
    })
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 503, reason: 'unsubscribe_unverifiable' })
    expect(auditInserted).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('线程里没有客人来信 → 照旧 409 no_thread，不去查退订', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: null, connection: CONNECTION })
    const r = await sendMailReply(INPUT)
    expect(r).toMatchObject({ ok: false, status: 409, reason: 'no_thread' })
    expect(checkReplyUnsubscribe).not.toHaveBeenCalled()
  })
})

/**
 * 2026-12-10: the unattended catalogue letter (`system:auto-catalogue`) wrote its touch as `automated: false`, so 60
 * guests read as "staff contacted" and 31 of them had never been contacted by a person. The reader is the real one.
 */
describe('writeTouchpoint: who sent decides whether it counts as a person following up', () => {
  const written = async (sentBy: string) => {
    mockDb({})
    await writeTouchpoint('c1', 'ct1', 'msg-1', 'Here is our catalogue', sentBy)
    const row = touchpointUpserts[0] as { channel: string; direction: 'inbound' | 'outbound'; occurred_at: string; source: string; metadata: Record<string, unknown> }
    return { row, human: isHumanFollowup({ channel: row.channel, direction: row.direction, occurredAt: row.occurred_at, source: row.source, metadata: row.metadata }) }
  }

  it('a system actor: marked automated, names the actor, not a human follow-up', async () => {
    const { row, human } = await written('system:auto-catalogue')
    expect(row.source).toBe('microsoft_mail')
    expect(row.metadata).toEqual({ automated: true, logged_by: null, logged_by_system: 'system:auto-catalogue' })
    expect(human).toBe(false)
  })

  it('an ai: actor is a machine too', async () => {
    expect((await written('ai:conversation-read')).human).toBe(false)
  })

  it('a staff login: unchanged, still a human follow-up', async () => {
    const { row, human } = await written('amy@nal.co.nz')
    expect(row.metadata).toEqual({ automated: false, logged_by: null })
    expect(human).toBe(true)
  })

  it('an unknown (empty) sender stays as before: not marked automated', async () => {
    expect((await written('  ')).row.metadata).toEqual({ automated: false, logged_by: null })
  })

  it('sendMailReply hands its sender on', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({})
    const r = await sendMailReply({ ...INPUT, sentByEmail: 'system:test-rule' })
    expect(r.ok).toBe(true)
    expect(touchpointUpserts[0]).toMatchObject({ metadata: { automated: true, logged_by_system: 'system:test-rule' } })
  })
})

/**
 * 2026-12-17: staff mail sent from inside the CRM stored no subject. This row wins the idempotency key over the later
 * mailbox sync, so the subject never arrived and the quote rule (`advance-after-quote.ts`, reads `metadata.subject`
 * only) never fired for CRM-sent mail.
 */
describe('writeTouchpoint: the subject actually sent is stored', () => {
  const QUOTE_SUBJECT = 'My recommendation for your travel to China - Best of China departing on 11 March 2027'
  type Row = { source: string; metadata: Record<string, unknown> }
  /** The same two checks `quoteMailsSent` applies to each stored touch. */
  const quoteRuleSees = (row: Row) => {
    const subject = typeof row.metadata.subject === 'string' ? row.metadata.subject.trim() : ''
    return !isAutomatedTouch(row.source, row.metadata) && isQuoteEmailSubject(subject)
  }

  it('a reply stores the subject Graph gave the draft, and the quote rule picks it up', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g-quote', subject: QUOTE_SUBJECT }] })
    const r = await sendMailReply(INPUT)
    expect(r.ok).toBe(true)
    const row = touchpointUpserts[0] as Row & { source_ref: string }
    expect(row.source_ref).toBe('g-quote')
    expect(row.metadata).toEqual({ automated: false, logged_by: null, subject: QUOTE_SUBJECT })
    expect(quoteRuleSees(row)).toBe(true)
  })

  it('a reply whose draft came back without a subject stores no subject key (no guessing)', async () => {
    mockDb({ conversation: CONNECTED, lastInboundMessageId: 'm-in', connection: CONNECTION })
    mockGraph({ createReply: [{ ok: true, id: 'g-nosub' }] })
    const r = await sendMailReply(INPUT)
    expect(r.ok).toBe(true)
    const row = touchpointUpserts[0] as Row
    expect(row.metadata).toEqual({ automated: false, logged_by: null })
    expect('subject' in row.metadata).toBe(false)
    expect(quoteRuleSees(row)).toBe(false)
  })

  it('a new CRM email with a recommendation and a departure date in its subject is picked up via the stored row', async () => {
    mockDb({})
    await writeTouchpoint('c1', 'ct1', 'msg-new', 'Hi Andrea, here is my recommendation', 'amy@cts.co.nz', QUOTE_SUBJECT)
    const row = touchpointUpserts[0] as Row
    expect(row.source).toBe('microsoft_mail')
    expect(row.metadata).toEqual({ automated: false, logged_by: null, subject: QUOTE_SUBJECT })
    expect(quoteRuleSees(row)).toBe(true)
  })

  it('a system sender keeps its automated marks next to the subject, and stays out of the quote rule', async () => {
    mockDb({})
    await writeTouchpoint('c1', 'ct1', 'msg-sys', 'Catalogue', 'system:auto-catalogue', QUOTE_SUBJECT)
    const row = touchpointUpserts[0] as Row
    expect(row.metadata).toEqual({ automated: true, logged_by: null, logged_by_system: 'system:auto-catalogue', subject: QUOTE_SUBJECT })
    expect(quoteRuleSees(row)).toBe(false)
  })

  it.each([undefined, null, '', '   '])('no known subject (%j) → no subject key', async (subject) => {
    mockDb({})
    await writeTouchpoint('c1', 'ct1', 'msg-x', 'Hello', 'amy@cts.co.nz', subject)
    expect((touchpointUpserts[0] as Row).metadata).toEqual({ automated: false, logged_by: null })
  })
})
