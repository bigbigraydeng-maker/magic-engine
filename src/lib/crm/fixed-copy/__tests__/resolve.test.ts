import { describe, expect, it } from 'vitest'
import { parseFixedCopyImport } from '../parse'
import { resolveFixedCopyRows, type ContactLookup, type ContactRecord } from '../resolve'
import { fixedCopyRequestId } from '../request-id'

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const GUEST = 'a0000000-0000-4000-8000-000000000002'
const OTHER = 'a0000000-0000-4000-8000-000000000099'

const guest: ContactRecord = {
  id: GUEST, displayName: 'Guest', primaryEmail: 'guest@example.com', identityEmails: [],
}

function lookup(over: Partial<ContactLookup> = {}): ContactLookup {
  return {
    byId: async (_c, id) => (id === GUEST ? guest : null),
    byEmail: async (_c, email) => (email === 'guest@example.com' ? [guest] : []),
    ...over,
  }
}

describe('resolveFixedCopyRows', () => {
  it('matches a contact of this client and builds a stable request id', async () => {
    const parsed = parseFixedCopyImport(JSON.stringify([{ email: 'guest@example.com', subject: 'Hello', body: 'Kia ora' }]))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const rows = await resolveFixedCopyRows(lookup(), CLIENT, parsed.rows)
    expect(rows[0]).toMatchObject({ ok: true, contactId: GUEST, recipient: 'guest@example.com' })
    expect(rows[0].requestId).toBe(fixedCopyRequestId(CLIENT, GUEST, 'Hello', 'Kia ora'))
    expect(fixedCopyRequestId(CLIENT, GUEST, 'Hello', 'Kia ora')).toBe(fixedCopyRequestId(CLIENT, GUEST, 'Hello', 'Kia ora'))
    expect(fixedCopyRequestId(CLIENT, GUEST, 'Hello', 'Changed')).not.toBe(rows[0].requestId)
  })

  it('refuses a contact id that is not on this client', async () => {
    const parsed = parseFixedCopyImport(JSON.stringify([{ contactId: OTHER, subject: 'Hello', body: 'Kia ora' }]))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const rows = await resolveFixedCopyRows(lookup(), CLIENT, parsed.rows)
    expect(rows[0].ok).toBe(false)
    expect(rows[0].error).toMatch(/不属于当前客户/)
  })

  it('refuses an email that matches more than one contact', async () => {
    const parsed = parseFixedCopyImport(JSON.stringify([{ email: 'guest@example.com', subject: 'Hello', body: 'Kia ora' }]))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const rows = await resolveFixedCopyRows(lookup({
      byEmail: async () => [guest, { ...guest, id: OTHER }],
    }), CLIENT, parsed.rows)
    expect(rows[0].ok).toBe(false)
    expect(rows[0].error).toMatch(/多位/)
  })
})
