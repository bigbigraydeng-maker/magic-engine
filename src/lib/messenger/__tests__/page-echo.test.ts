import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

import { supabaseAdmin } from '@/lib/supabase'
import { storeMessengerStaffEcho } from '../page-echo'

const mockFrom = vi.mocked(supabaseAdmin.from)

describe('storeMessengerStaffEcho', () => {
  it('stores the outbound row but never writes the human-reply touchpoint (echo cannot tell staff from AI)', async () => {
    const touchpoints: unknown[] = []
    mockFrom.mockImplementation((table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () =>
          table === 'conversations'
            ? { data: { id: 'convo-1', contact_id: 'person-1' }, error: null }
            : { data: null, error: null },
        upsert: (row: unknown, opts: unknown) => {
          if (table === 'contact_touchpoints') touchpoints.push({ row, opts })
          return chain
        },
        update: () => chain,
        lt: () => chain,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
      }
      return chain as never
    })

    const out = await storeMessengerStaffEcho('client-1', 'page-1', {
      sender: { id: 'page-1' },
      recipient: { id: 'psid-1' },
      timestamp: 1_700_000_000_000,
      message: { mid: 'm1', is_echo: true, text: 'Staff reply' },
    })
    expect(out?.messageId).toBe('m1')
    expect(out?.contactId).toBe('person-1')
    expect(touchpoints).toHaveLength(0)
  })
})