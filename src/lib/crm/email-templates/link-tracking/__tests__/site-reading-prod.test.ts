/**
 * The CRM lists wait on loadSiteReading, so its two independent reads (the clicks and the page-naming facts) are
 * requested together, and a failure in either still leaves the list usable.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../page-label-facts-prod', () => ({ loadPageLabelFacts: vi.fn() }))

import { loadPageLabelFacts } from '../page-label-facts-prod'
import { loadSiteReading } from '../site-reading-prod'

const NOW = new Date('2026-12-04T03:00:00.000Z')
const CLICK = { contact_id: 'c1', token: 'BBBBBBBBBBBB', path: null, occurred_at: '2026-12-04T01:00:00.000Z' }
const TOKEN = { token: 'BBBBBBBBBBBB', request_id: 'r1', url: 'https://example.com/brochure', kind: 'other', tour: null }
const NO_FACTS = { urlPattern: null, hosts: [], facts: null }

type Result = { data: unknown; error: { message: string } | null }

function fakeDb(results: Record<string, Promise<Result> | Result>): SupabaseClient {
  const from = (table: string) => {
    const builder: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'gte', 'in', 'order', 'limit']) builder[method] = () => builder
    builder.then = (resolve: (v: Result) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve, reject)
    return builder
  }
  return { from } as unknown as SupabaseClient
}

describe('loadSiteReading', () => {
  beforeEach(() => {
    vi.mocked(loadPageLabelFacts).mockReset().mockResolvedValue(NO_FACTS)
  })

  it('asks for the page-naming facts before the clicks have come back', async () => {
    let release!: (v: Result) => void
    const clicks = new Promise<Result>((resolve) => { release = resolve })
    const reading = loadSiteReading(fakeDb({ crm_email_link_clicks: clicks }), 'client-a', NOW)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(loadPageLabelFacts).toHaveBeenCalledWith(expect.anything(), 'client-a', NOW)
    release({ data: [], error: null })
    expect((await reading).size).toBe(0)
  })

  it('still reports who is reading when the page-naming facts cannot be read', async () => {
    vi.mocked(loadPageLabelFacts).mockRejectedValue(new Error('catalog down'))
    const out = await loadSiteReading(
      fakeDb({ crm_email_link_clicks: { data: [CLICK], error: null }, crm_email_link_tokens: { data: [TOKEN], error: null } }),
      'client-a',
      NOW,
    )
    expect(out.get('c1')?.lastClickAt).toBe(CLICK.occurred_at)
  })

  it('returns an empty map when the clicks cannot be read, even if the page-naming facts also fail', async () => {
    vi.mocked(loadPageLabelFacts).mockRejectedValue(new Error('catalog down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const out = await loadSiteReading(fakeDb({ crm_email_link_clicks: { data: null, error: { message: 'boom' } } }), 'client-a', NOW)
      expect(out.size).toBe(0)
      expect(logged).toHaveBeenCalledOnce()
    } finally {
      logged.mockRestore()
    }
  })
})
