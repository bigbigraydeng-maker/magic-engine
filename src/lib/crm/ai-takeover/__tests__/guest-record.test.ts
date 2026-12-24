// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { loadGuestRecord } from '../guest-record'
import { CLIENT, OTHER, db, type Row } from './pickup-db'

const mail = (id: string, who: string, direction: string, raw: string, client = CLIENT): Row => ({ id, client_id: client, contact_id: who, channel: 'email', direction, source: 'microsoft_mail', source_ref: `m-${id}`, occurred_at: `2026-12-0${id}T00:00:00Z`, summary: null, raw, metadata: { counterparty: 'g@x.co', subject: 'Trip' } })

describe('loadGuestRecord', () => {
  it('one guest of one client: whole mails, the call, the chat; nothing of anybody else', async () => {
    const tables: Record<string, Row[]> = {
      contact_touchpoints: [mail('1', 'a', 'inbound', 'An easy pace please'), mail('2', 'a', 'outbound', 'x'.repeat(255)), mail('3', 'b', 'inbound', 'SECRET-B'), mail('4', 'a', 'inbound', 'SECRET-OTHER', OTHER),
        { id: '5', client_id: CLIENT, contact_id: 'a', channel: 'phone', direction: 'outbound', source: 'twilio', source_ref: null, occurred_at: '2026-12-05T00:00:00Z', summary: null, raw: null, metadata: { customer_spoke: 'yes', call_analysis_id: 'an' } }],
      telephony_call_analyses: [{ id: 'an', client_id: CLIENT, summary: '客人会看邮件。', facts: [], review_status: 'pending_review' }],
      conversations: [{ id: 'cv', client_id: CLIENT, contact_id: 'a', channel: 'messenger' }, { id: 'cx', client_id: CLIENT, contact_id: 'b', channel: 'messenger' }],
      conversation_messages: [{ id: 'm', conversation_id: 'cv', direction: 'inbound', body: 'Hello from chat', sent_at: '2026-12-06T00:00:00Z', created_at: '2026-12-06T00:00:00Z' }, { id: 'n', conversation_id: 'cx', direction: 'inbound', body: 'SECRET-B', sent_at: '2026-12-06T00:00:00Z', created_at: '2026-12-06T00:00:00Z' }],
      conversation_outbound_log: [],
    }
    const read = vi.fn(async () => 'The whole text')
    const r = await loadGuestRecord(db(tables, []), CLIENT, 'a', read)
    for (const x of ['An easy pace please', 'The whole text', '客人会看邮件。', 'Hello from chat']) expect(r).toContain(x)
    expect(r).not.toContain('SECRET'); expect(read).toHaveBeenCalledTimes(1)
    // Nobody checked that call yet; and mail to somebody else is not for the letter writer.
    expect(r).toContain('UNCONFIRMED')
    tables.telephony_call_analyses[0].review_status = 'confirmed'
    tables.contact_touchpoints.push({ ...mail('7', 'a', 'outbound', 'She is difficult'), direction: 'outbound', metadata: { counterparty: 'other@x.co', subject: 'FW: Trip' } })
    const again = await loadGuestRecord(db(tables, []), CLIENT, 'a', read)
    expect(again).not.toContain('UNCONFIRMED'); expect(again).not.toContain('She is difficult')
    expect(await loadGuestRecord(db(tables, []), CLIENT, 'a', async () => { throw new Error('down') })).toContain('[only the start was kept]')
  })
})
