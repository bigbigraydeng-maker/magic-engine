import { describe, expect, it } from 'vitest'
import { parseFixedCopyImport } from '../parse'

const ID = 'a0000000-0000-4000-8000-000000000002'

describe('parseFixedCopyImport', () => {
  it('reads a JSON list by email or contact id', () => {
    const out = parseFixedCopyImport(JSON.stringify([
      { email: 'Guest@Example.com', subject: 'Hello', body: 'Kia ora' },
      { contactId: ID, subject: 'Hi', body: 'Second' },
    ]))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.rows[0]).toMatchObject({ email: 'guest@example.com', subject: 'Hello', body: 'Kia ora', error: null })
    expect(out.rows[1]).toMatchObject({ contactId: ID, error: null })
  })

  it('reads a CSV table with Chinese headers', () => {
    const out = parseFixedCopyImport('邮箱,标题,正文\nguest@example.com,Hello,Kia ora')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0].email).toBe('guest@example.com')
  })

  it('marks a bad email and an empty body without dropping the row', () => {
    const out = parseFixedCopyImport(JSON.stringify([
      { email: 'not-an-email', subject: 'Hello', body: 'Kia ora' },
      { email: 'guest@example.com', subject: 'Hello', body: '   ' },
    ]))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.rows[0].error).toMatch(/邮箱/)
    expect(out.rows[1].error).toMatch(/正文/)
  })

  it('refuses empty paste and broken JSON', () => {
    expect(parseFixedCopyImport('').ok).toBe(false)
    expect(parseFixedCopyImport('{nope').ok).toBe(false)
  })
})
