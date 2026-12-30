import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  since: '' as string,
  updates: [] as Array<{ id: string; patch: Record<string, unknown> }>,
  updateError: null as { message: string } | null,
  resolve: vi.fn(),
}))

vi.mock('@/lib/supabase', () => {
  const read = {
    eq: () => read,
    gte: (_c: string, v: string) => { h.since = v; return read },
    order: () => read,
    limit: async () => ({ data: h.rows, error: null }),
  }
  return {
    supabaseAdmin: {
      from: () => ({
        select: () => read,
        update: (patch: Record<string, unknown>) => ({
          eq: async (_c: string, id: string) => { h.updates.push({ id, patch }); return { error: h.updateError } },
        }),
      }),
    },
  }
})
vi.mock('@/lib/dataforseo/goto-urls', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/dataforseo/goto-urls')>(),
  resolveGotoUrls: h.resolve,
}))

import { citationStatus, repairAiOverviewCitations } from '../ai-overview-citations'

const CLIENT = { id: 'c1', domain: 'www.ctstours.co.nz' }
const goto = (id: string) => `https://google.co.nz/goto?url=CAES${id}`
const row = (id: string, sources: string[], cited = false) => ({
  id, snapshot_date: '2026-12-28', keyword: id, has_ai_overview: true, client_cited: cited, cited_sources: sources,
})
const now = new Date('2026-12-31T00:00:00Z')

beforeEach(() => {
  h.rows = []
  h.updates = []
  h.updateError = null
  h.resolve.mockReset()
  h.resolve.mockResolvedValue({ resolved: new Map(), tasksSent: 0, errors: [] })
})

describe('citationStatus', () => {
  it('never reports an unreadable or missing source as "not cited"', () => {
    expect(citationStatus(row('a', [goto('1'), 'https://b.com']))).toBe('unknown')
    expect(citationStatus(row('a', []))).toBe('unknown')
    expect(citationStatus(row('a', ['https://b.com']))).toBe('not_cited')
    expect(citationStatus(row('a', [goto('1'), 'https://ctstours.co.nz'], true))).toBe('cited')
    expect(citationStatus({ ...row('a', []), has_ai_overview: false })).toBe('no_overview')
  })
})

describe('repairAiOverviewCitations', () => {
  it('turns a false zero into a citation once the link is resolved', async () => {
    h.rows = [row('mine', [goto('1'), goto('2')]), row('other', [goto('3')]), row('stuck', [goto('4')])]
    h.resolve.mockResolvedValue({
      resolved: new Map([
        [goto('1'), 'https://www.ctstours.co.nz/china-visa'],
        [goto('2'), 'https://b.com/x'],
        [goto('3'), 'https://b.com/x'],
      ]),
      tasksSent: 1,
      errors: [],
    })

    const out = await repairAiOverviewCitations(CLIENT, { now })

    expect(h.since).toBe('2026-11-26')
    expect(h.updates).toEqual([
      { id: 'mine', patch: { cited_sources: ['https://www.ctstours.co.nz/china-visa', 'https://b.com/x'], client_cited: true } },
      { id: 'other', patch: { cited_sources: ['https://b.com/x'], client_cited: false } },
    ])
    expect(out).toMatchObject({ hidden_links: 4, resolved_links: 3, rows_updated: 2 })
    expect(out.by_date[0]).toMatchObject({ with_overview: 3, cited: 1, not_cited: 1, unknown: 1 })
  })

  it('dry run neither pays nor writes', async () => {
    h.rows = [row('a', [goto('1')])]
    const out = await repairAiOverviewCitations(CLIENT, { now, dryRun: true })
    expect(h.resolve).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    expect(out).toMatchObject({ dry_run: true, hidden_links: 1, est_cost_usd: 0.001 })
    expect(out.by_date[0].unknown).toBe(1)
  })

  it('keeps rows unknown and surfaces the error when the vendor fails', async () => {
    h.rows = [row('a', [goto('1')])]
    h.resolve.mockResolvedValue({ resolved: new Map(), tasksSent: 1, errors: ['boom'] })
    const out = await repairAiOverviewCitations(CLIENT, { now })
    expect(h.updates).toEqual([])
    expect(out.errors).toEqual(['boom'])
    expect(out.by_date[0].unknown).toBe(1)
  })

  it('throws when the write fails', async () => {
    h.rows = [row('a', [goto('1')])]
    h.updateError = { message: 'denied' }
    h.resolve.mockResolvedValue({ resolved: new Map([[goto('1'), 'https://b.com']]), tasksSent: 1, errors: [] })
    await expect(repairAiOverviewCitations(CLIENT, { now })).rejects.toThrow(/citation update failed/)
  })
})
