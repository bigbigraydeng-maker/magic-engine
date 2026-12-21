import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readPublishLive } from './read-live'

const CLIENT = '11111111-1111-4111-8111-111111111111'

function clientDb(row: { publishing_calendar_config?: unknown } | null, error: { message: string } | null = null) {
  const supabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: error ? null : row, error }),
        }),
      }),
    }),
  }
  return supabase as unknown as SupabaseClient
}

describe('readPublishLive', () => {
  it('is off for a missing row, a null column, and a missing key', async () => {
    expect(await readPublishLive(clientDb(null), CLIENT, 'story_register')).toBe(false)
    expect(await readPublishLive(clientDb({ publishing_calendar_config: null }), CLIENT, 'story_register')).toBe(false)
    expect(await readPublishLive(clientDb({}), CLIENT, 'image_post')).toBe(false)
    expect(await readPublishLive(clientDb({ publishing_calendar_config: { publish_live: {} } }), CLIENT, 'story_register')).toBe(false)
    expect(await readPublishLive(clientDb({ publishing_calendar_config: [] }), CLIENT, 'reel_public')).toBe(false)
    await expect(readPublishLive(clientDb(null, { message: 'db down' }), CLIENT, 'story_register')).rejects.toThrow('db down')
  })

  it('is on only when that kind is boolean true', async () => {
    const config = { publish_live: { story_register: true, image_post: false, reel_public: 'true' } }
    const db = clientDb({ publishing_calendar_config: config })
    expect(await readPublishLive(db, CLIENT, 'story_register')).toBe(true)
    expect(await readPublishLive(db, CLIENT, 'image_post')).toBe(false)
    expect(await readPublishLive(db, CLIENT, 'reel_public')).toBe(false)
  })
})
