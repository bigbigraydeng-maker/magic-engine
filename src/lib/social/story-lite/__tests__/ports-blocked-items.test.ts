/**
 * Which Story items use a picture on the client's blocked-asset list (ports.ts `blockedStoryItems`). The database is
 * a fake keyed by table; the list itself is covered in social/__tests__/publish-blocklist.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { blockedStoryItems } from '../ports'
import { ASSET_BLOCKED_PROBLEM } from '../auto-authorize-rules'
import type { LiteItem } from '../types'

const mockFrom = vi.mocked(supabaseAdmin.from)
const BLOCKED = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

function item(id: string, url: string): LiteItem {
  return { item_id: id, media_url: url } as LiteItem
}

function assetsTable(result: { data: unknown[] | null; error: { message: string } | null }) {
  const calls: Record<string, unknown[]> = {}
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) {
    query[method] = vi.fn((...args: unknown[]) => {
      calls[method] = args
      return query
    })
  }
  query.in = vi.fn(async (...args: unknown[]) => {
    calls.in = args
    return result
  })
  mockFrom.mockImplementation(((table: string) => {
    if (table !== 'client_assets') throw new Error(`unexpected table ${table}`)
    return query
  }) as never)
  return calls
}

beforeEach(() => vi.clearAllMocks())

describe('blockedStoryItems', () => {
  it('🔴 marks only the items whose file is a blocked library asset of this client', async () => {
    const calls = assetsTable({ data: [{ id: BLOCKED, storage_url: 'https://cdn/a.jpg' }, { id: OTHER, storage_url: 'https://cdn/b.jpg' }], error: null })
    const out = await blockedStoryItems('client-1', { publish_blocked_asset_ids: [BLOCKED] }, [
      item('i1', 'https://cdn/a.jpg'), item('i2', 'https://cdn/b.jpg'), item('i3', 'https://elsewhere/c.jpg'),
    ])
    expect(out).toEqual(new Map([['i1', [ASSET_BLOCKED_PROBLEM]]]))
    expect(calls.eq).toEqual(['client_id', 'client-1'])
  })

  it('🔴 marks an item whose picture was made from a blocked photo (poster lineage)', async () => {
    const poster = {
      recipe_id: 'r', recipe_version: 1, source_asset_id: BLOCKED, has_price: false, text_lines: [],
      cost_usd: null, provider_request_id: null, created_at: '2026-12-01T00:00:00Z',
    }
    assetsTable({ data: [{ id: OTHER, storage_url: 'https://cdn/b.jpg', vision_metadata: { poster } }], error: null })
    const out = await blockedStoryItems('client-1', { publish_blocked_asset_ids: [BLOCKED] }, [item('i2', 'https://cdn/b.jpg')])
    expect(out).toEqual(new Map([['i2', [ASSET_BLOCKED_PROBLEM]]]))
  })

  it('no list: no lookup at all', async () => {
    const out = await blockedStoryItems('client-1', {}, [item('i1', 'https://cdn/a.jpg')])
    expect(out).toEqual(new Map())
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('🔴 a list written wrong, or a library that cannot be read, is "unreadable"', async () => {
    expect(await blockedStoryItems('client-1', { publish_blocked_asset_ids: 'x' }, [item('i1', 'u')])).toBe('unreadable')
    assetsTable({ data: null, error: { message: 'db down' } })
    expect(await blockedStoryItems('client-1', { publish_blocked_asset_ids: [BLOCKED] }, [item('i1', 'u')])).toBe('unreadable')
  })
})
