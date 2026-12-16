// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { followupsToday } from '../enquiry-daily-followups'
import { buildEnquiryBody } from '../enquiry-daily-render'

const NOW = new Date('2026-12-10T18:00:00Z') // 07:00 Fri 11 Dec, Auckland
const person = (id: string, extra: Record<string, unknown> = {}) => ({
  id, display_name: `Guest ${id}`, primary_phone: '+6421000000', primary_email: 'g@example.com', do_not_contact: false, snooze_until: null, stage: 'contacted', ...extra,
})
const tp = (contact: string, channel: string, direction: 'inbound' | 'outbound', at: string, source: string | null, metadata: Record<string, unknown> = {}) =>
  ({ contact_id: contact, channel, direction, occurred_at: at, source, raw: null, metadata })
const form = (c: string, at = '2026-12-08T02:00:00Z') => tp(c, 'meta_lead_form', 'inbound', at, 'meta')
const missed = (c: string, at = '2026-12-09T03:00:00Z') => tp(c, 'phone', 'outbound', at, 'twilio', { answered: false, outcome: 'no_answer' })
const spoke = (c: string, at = '2026-12-01T03:00:00Z') => tp(c, 'phone', 'outbound', at, 'twilio', { outcome: 'spoke', customer_spoke: 'yes', talk_seconds: 200 })
const mail = (c: string, at = '2026-12-05T03:00:00Z') => tp(c, 'email', 'outbound', at, 'microsoft_mail', { automated: false, counterparty: 'guest@example.org' })

describe('followupsToday（PM 2026-12-11：早报里提示今天要跟的人）', () => {
  it('打了一通没接 → 「该打第二通」；报价邮件发了 5 天没回 → 「邮件没回音」', () => {
    const r = followupsToday([person('a'), person('b')], [form('a'), missed('a'), form('b', '2026-11-28T02:00:00Z'), spoke('b'), mail('b')], new Map(), NOW)
    expect(r.secondCall.map((x) => [x.contactId, x.calls])).toEqual([['a', 1]])
    expect(r.emailNoReply.map((x) => x.contactId)).toEqual(['b'])
  })

  it('CRM 里用模板 / AI 草稿发的信不算（只算员工在 info@ 自己写的）', () => {
    const crmLetter = tp('b', 'email', 'outbound', '2026-12-05T03:00:00Z', 'microsoft_mail', { automated: false, logged_by: null })
    const r = followupsToday([person('b')], [form('b', '2026-11-28T02:00:00Z'), spoke('b'), crmLetter], new Map(), NOW)
    expect(r.emailNoReply).toEqual([])
  })

  it('邮件发了两周以上的不进早报（名单上照旧有）', () => {
    const r = followupsToday([person('b')], [form('b', '2026-10-01T02:00:00Z'), spoke('b', '2026-10-02T03:00:00Z'), mail('b', '2026-11-20T03:00:00Z')], new Map(), NOW)
    expect(r.emailNoReply).toEqual([])
    // …but they are counted, so the email can say how many more there are (PM 2026-12-15).
    expect(r.emailNoReplyOlder).toBe(1)
    const fresh = followupsToday([person('b')], [form('b', '2026-11-28T02:00:00Z'), spoke('b'), mail('b')], new Map(), NOW)
    expect(fresh.emailNoReplyOlder).toBe(0)
  })

  it('AI 已经在跟的、客人回了信的，不列', () => {
    const replied = tp('b', 'email', 'inbound', '2026-12-07T03:00:00Z', 'microsoft_mail')
    const r = followupsToday([person('a', { ai_takeover_since: '2026-12-09T06:00:00Z' }), person('b')], [form('a'), missed('a'), spoke('b'), mail('b'), replied], new Map(), NOW)
    expect(r.secondCall).toEqual([])
    expect(r.emailNoReply).toEqual([])
  })
})

describe('firstCall（PM 2026-12-13：48 小时内进来、还没人联系的广告客人）', () => {
  const fresh = (id: string, extra: Record<string, unknown> = {}) => person(id, { stage: 'new', ...extra })
  const ids = (r: ReturnType<typeof followupsToday>) => r.firstCall.map((x) => x.contactId)

  it('20 小时前填的 Facebook 表单、没人联系 → 列出，等得最久的在前', () => {
    const r = followupsToday([fresh('a'), fresh('b')], [form('a', '2026-12-09T22:00:00Z'), form('b', '2026-12-09T02:00:00Z')], new Map(), NOW)
    expect(ids(r)).toEqual(['b', 'a'])
    expect(r.firstCall[0]).toMatchObject({ sinceMs: Date.parse('2026-12-09T02:00:00Z'), returning: false })
  })

  it('系统自动发的欢迎信不算联系过，照样列', () => {
    const welcome = tp('a', 'email', 'outbound', '2026-12-10T08:00:00Z', 'mailchimp', { automated: true })
    expect(ids(followupsToday([fresh('a')], [form('a', '2026-12-09T22:00:00Z'), welcome], new Map(), NOW))).toEqual(['a'])
  })

  it('不该列的：超过 48 小时、打过没接（归第二通）、已经聊上、AI 在跟、官网表单、别再联系', () => {
    const r = followupsToday(
      [fresh('old'), fresh('rang'), fresh('talked'), fresh('ai', { ai_takeover_since: '2026-12-10T06:00:00Z' }), fresh('web'), fresh('dnc', { do_not_contact: true })],
      [
        form('old', '2026-12-08T10:00:00Z'),
        form('rang', '2026-12-09T22:00:00Z'), missed('rang', '2026-12-10T01:00:00Z'),
        form('talked', '2026-12-09T22:00:00Z'), spoke('talked', '2026-12-10T01:00:00Z'),
        form('ai', '2026-12-09T22:00:00Z'),
        tp('web', 'web_form', 'inbound', '2026-12-09T22:00:00Z', 'web_form'),
        form('dnc', '2026-12-09T22:00:00Z'),
      ], new Map(), NOW)
    expect(ids(r)).toEqual([])
    expect(r.secondCall.map((x) => x.contactId)).toEqual(['rang'])
  })

  it('以前聊过、现在又填了一张表的回头客 → 列出并标明', () => {
    const r = followupsToday([person('back')], [form('back', '2026-10-01T02:00:00Z'), spoke('back', '2026-10-02T03:00:00Z'), form('back', '2026-12-10T02:00:00Z')], new Map(), NOW)
    expect(r.firstCall.map((x) => [x.contactId, x.returning])).toEqual([['back', true]])
  })
})

describe('早报里的「Follow up today」一段', () => {
  const base = {
    clientId: 'c1', clientName: 'CTS', day: 'Thu 10 Dec', timeZone: 'Pacific/Auckland', today: 'Fri 11 Dec', callbacks: [],
    digest: { enquiries: [], chats: [], orphans: 0, testExcluded: 0 } as unknown as Parameters<typeof buildEnquiryBody>[0]['digest'],
  }
  it('列名字和链接，不写邮箱电话；读失败时明说', () => {
    const html = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: {
      firstCall: [{ contactId: 'n', name: 'Ned', sinceMs: Date.parse('2026-12-09T22:00:00Z'), returning: false }, { contactId: 'r', name: 'Rae', sinceMs: Date.parse('2026-12-10T02:00:00Z'), returning: true }],
      secondCall: [{ contactId: 'a', name: 'Ann', sinceMs: Date.parse('2026-12-09T03:00:00Z'), calls: 1 }],
      emailNoReply: [{ contactId: 'b', name: 'Bob', sinceMs: Date.parse('2026-12-05T03:00:00Z'), calls: 0 }],
      aiChanges: [{ contactId: 'c', name: 'Cat', toAi: true, atMs: 0 }],
    } })
    expect(html).toContain('New Facebook enquiries, first call still to make — 2')
    expect(html).toContain('Ned</b> · came in 20 hours ago · <a')
    expect(html).toContain('Rae</b> · came in 16 hours ago · enquired before, new form')
    expect(html).toContain('Second call due — 1')
    expect(html).toContain('Our email, no reply — 1')
    expect(html).toContain('Bob</b> · we emailed 5 days ago')
    expect(html).toContain('handed to the automatic follow-up')
    expect(html).not.toContain('@example.com')
    expect(buildEnquiryBody({ ...base, followups: null })).toContain('could not be loaded')
    expect(buildEnquiryBody({ ...base })).not.toContain('Follow up today')
  })
  it('超过两周没回的只合成一行人数，不列名字；一个都没有就不出这一行', () => {
    const none = { firstCall: [], secondCall: [], emailNoReply: [], aiChanges: [] }
    const html = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: { ...none, emailNoReplyOlder: 7 } })
    expect(html).toContain('7 more guests were emailed more than 14 days ago')
    expect(html).not.toContain('Nobody is waiting')
    expect(buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: { ...none, emailNoReplyOlder: 1 } })).toContain('1 more guest was emailed more than 14 days ago and has not answered')
    expect(html).toContain('and have not answered (guests with some activity in the last 30 days only)')
    const quiet = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: { ...none, emailNoReplyOlder: 0 } })
    expect(quiet).toContain('Nobody is waiting')
    expect(quiet).not.toContain('more than 14 days ago')
    expect(buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: none })).not.toContain('more than 14 days ago')
  })
})
