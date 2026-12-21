// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  aiHandledGuestCount,
  digestTodoCounts,
  followupsToday,
  replyFirstToday,
  type FollowupsToday,
} from '../enquiry-daily-followups'
import { buildEnquiryBody, buildEnquirySubject } from '../enquiry-daily-render'

const NOW = new Date('2026-12-10T18:00:00Z')
const person = (id: string, extra: Record<string, unknown> = {}) => ({
  id, display_name: `Guest ${id}`, primary_phone: '+6421000000', primary_email: 'g@example.com', do_not_contact: false, snooze_until: null, stage: 'contacted', ...extra,
})
const tp = (contact: string, channel: string, direction: 'inbound' | 'outbound', at: string, source: string | null, extra: { raw?: string | null; summary?: string | null; metadata?: Record<string, unknown> } = {}) =>
  ({ contact_id: contact, channel, direction, occurred_at: at, source, raw: extra.raw ?? null, summary: extra.summary ?? null, metadata: extra.metadata ?? null })
const form = (c: string, at = '2026-12-08T02:00:00Z') => tp(c, 'meta_lead_form', 'inbound', at, 'meta')
const missed = (c: string, at = '2026-12-09T03:00:00Z') => tp(c, 'phone', 'outbound', at, 'twilio', { metadata: { answered: false, outcome: 'no_answer' } })
const spoke = (c: string, at = '2026-12-01T03:00:00Z') => tp(c, 'phone', 'outbound', at, 'twilio', { metadata: { outcome: 'spoke', customer_spoke: 'yes', talk_seconds: 200 } })
const guestMail = (c: string, at: string, body = 'Any updates on the tour?') => tp(c, 'email', 'inbound', at, 'microsoft_mail', { raw: body })
const staffMail = (c: string, at: string) => tp(c, 'email', 'outbound', at, 'microsoft_mail', { metadata: { automated: false, counterparty: 'guest@example.org' } })
const messengerIn = (c: string, at: string) => tp(c, 'messenger', 'inbound', at, 'messenger')

describe('replyFirstToday', () => {
  it('lists guests whose last email / WhatsApp / SMS is from them, longest wait first', () => {
    const r = replyFirstToday(
      [person('a'), person('b')],
      [guestMail('a', '2026-12-08T02:00:00Z'), staffMail('a', '2026-12-09T03:00:00Z'), guestMail('b', '2026-12-09T22:00:00Z')],
      new Map(),
      NOW,
    )
    expect(r.map((x) => x.contactId)).toEqual(['b'])
  })

  it('does not treat a Messenger thread row as waiting for reply', () => {
    const r = replyFirstToday([person('a')], [messengerIn('a', '2026-12-09T22:00:00Z'), staffMail('a', '2026-12-01T03:00:00Z')], new Map(), NOW)
    expect(r).toEqual([])
  })

  it('still nudges staff when AI is following up but the guest wrote again', () => {
    const r = replyFirstToday([person('a', { ai_takeover_since: '2026-12-09T06:00:00Z' })], [guestMail('a', '2026-12-09T22:00:00Z')], new Map(), NOW)
    expect(r.map((x) => x.contactId)).toEqual(['a'])
  })
})

describe('followupsToday', () => {
  it('second call and first-call Facebook leads', () => {
    const r = followupsToday([person('a'), person('b')], [form('a'), missed('a'), form('b', '2026-11-28T02:00:00Z'), spoke('b')], new Map(), new Map(), NOW)
    expect(r.secondCall.map((x) => x.contactId)).toEqual(['a'])
    expect(r.firstCall.length).toBe(0)
  })

  it('skips AI-followed guests for call lists', () => {
    const r = followupsToday([person('a', { ai_takeover_since: '2026-12-09T06:00:00Z' })], [form('a'), missed('a')], new Map(), new Map(), NOW)
    expect(r.secondCall).toEqual([])
  })
})

describe('followupsToday with a tracked-link click', () => {
  it('does not crash for a guest whose only site reading is a click (this took the morning email list down 12-20)', () => {
    const r = followupsToday([person('a'), person('b')], [form('a'), missed('a'), form('b', '2026-11-28T02:00:00Z'), spoke('b')], new Map(), new Map([['a', '2026-12-09T20:00:00Z']]), NOW)
    expect(Array.isArray(r.firstCall)).toBe(true)
  })
})

describe('aiHandledGuestCount', () => {
  it('counts distinct guests with a system send or a sent AI letter yesterday', () => {
    const letters = new Set(['req-ai'])
    expect(aiHandledGuestCount([
      { contact_id: 'a', request_id: 'req-ai', actor_email: 'lisa@x.co' },
      { contact_id: 'a', request_id: 'req-x', actor_email: 'system:auto-catalogue' },
      { contact_id: 'b', request_id: null, actor_email: 'system:auto-catalogue' },
      { contact_id: 'c', request_id: 'manual', actor_email: 'lisa@x.co' },
    ], letters)).toBe(2)
  })
})

const emptyFollowups: FollowupsToday = {
  replyFirst: [], firstCall: [], secondCall: [], linkClickers: [], aiHandledYesterday: 0,
}

describe('slim daily digest email', () => {
  const base = {
    clientId: 'c1', clientName: 'CTS Tours NZ', day: 'Thu 10 Dec', timeZone: 'Pacific/Auckland', today: 'Fri 11 Dec', callbacks: [] as [],
    digest: { enquiries: [], chats: [], orphans: 0, testExcluded: 0 } as Parameters<typeof buildEnquiryBody>[0]['digest'],
  }

  const sample: FollowupsToday = {
    replyFirst: [{ contactId: 'r1', name: 'Rae', channel: 'email', sinceMs: Date.parse('2026-12-09T02:00:00Z'), summary: 'Price for two?' }],
    firstCall: [{ contactId: 'n1', name: 'Ned', sinceMs: Date.parse('2026-12-09T22:00:00Z'), returning: false }],
    secondCall: [{ contactId: 'a', name: 'Ann', sinceMs: Date.parse('2026-12-09T03:00:00Z'), calls: 1 }],
    linkClickers: [{ contactId: 'l1', name: 'Lin', sinceMs: Date.parse('2026-12-08T03:00:00Z') }],
    aiHandledYesterday: 12,
  }

  it('subject and top line use the same reply + call counts', () => {
    const { replies, calls } = digestTodoCounts(sample, [])
    const subject = buildEnquirySubject('CTS Tours NZ', base.day, base.digest, sample, [])
    expect(subject).toContain('1 reply + 3 calls')
    const html = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: sample })
    expect(html).toContain(`Today: <b>${replies} ${replies === 1 ? 'reply' : 'replies'}</b> · <b>${calls} calls</b>`)
    expect(subject).toContain('CTS today')
  })

  it('renders REPLY FIRST and folds extra rows', () => {
    const many = { ...sample, replyFirst: Array.from({ length: 6 }, (_, i) => ({ contactId: `r${i}`, name: `R${i}`, channel: 'email', sinceMs: i, summary: '' })) }
    const html = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: many })
    expect(html).toContain('1) REPLY FIRST')
    expect(html).toContain('+ 1 more: see CRM')
    expect(html).not.toContain('@example.com')
  })

  it('hides booked calls when none; shows AI footer from send count', () => {
    const html = buildEnquiryBody({ ...base, nowMs: NOW.getTime(), followups: sample, callbacks: [] })
    expect(html).not.toContain('No calls are booked')
    expect(html).toContain('AI handled yesterday: 12 guests on automatic follow-up')
    expect(html).not.toContain('new enquiries')
    expect(html).not.toContain('Follow up today')
    expect(html).not.toContain('Our email, no reply')
  })

  it('shows booked calls only when count > 0', () => {
    const cb = [{ contactId: 'a', name: 'Ann', atMs: Date.parse('2026-12-10T20:00:00Z'), bookedAtMs: Date.parse('2026-12-09T03:00:00Z'), emailOnly: false, note: null }]
    expect(buildEnquiryBody({ ...base, callbacks: cb, followups: emptyFollowups })).toContain('Calls booked for today')
    expect(buildEnquiryBody({ ...base, callbacks: [], followups: emptyFollowups })).not.toContain('Calls booked for today')
    expect(buildEnquiryBody({ ...base, callbacks: null, followups: emptyFollowups })).toContain('Could not be loaded')
  })
})