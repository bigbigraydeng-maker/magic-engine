import { describe, expect, it } from 'vitest'
import { responseRowFor, type TouchRow } from '../contact-response-row'
import { buildContactModel } from '../contact-model'
import { segmentContact } from '../segments'

const person = {
  id: 'c1', display_name: 'Bev', primary_phone: '+6421000000', primary_email: 'b@example.com', do_not_contact: false,
  snooze_until: null, stage: 'contacted', first_seen_at: '2026-09-25T00:00:00Z', pinned_at: null, important_note: null,
  important_due_at: null, assigned_to: null,
}
const touch = (channel: string, at: string): TouchRow => ({
  id: `${channel}-${at}`, summary: null,
  contact_id: 'c1', channel, direction: 'inbound' as const, occurred_at: at, source: channel, raw: null, metadata: null,
})
const brief = { intent: null, nextAction: '聊旧团', summary: '旧摘要' }

function row(touches: TouchRow[]) {
  const model = buildContactModel(person, touches, new Map())
  return responseRowFor(person, touches, new Map(), model, segmentContact(model, new Date('2026-11-30T00:00:00Z')), brief).row
}

describe('旧对话摘要', () => {
  it('对话之后客人又填了新表单：不显示旧建议', () => {
    const r = row([touch('messenger', '2026-09-25T00:00:00Z'), touch('meta_lead_form', '2026-11-26T00:00:00Z')])
    expect(r.aiSummary).toBeNull()
    expect((r.nextAction as { aiSuggestion: string | null }).aiSuggestion).toBeNull()
  })

  it('表单之后才聊的：照旧显示', () => {
    const r = row([touch('meta_lead_form', '2026-09-25T00:00:00Z'), touch('messenger', '2026-11-26T00:00:00Z')])
    expect(r.aiSummary).toBe('旧摘要')
  })
})
