/** 假的 Google 商家页：评价和回复都在内存里，走的是跟真接口一样的函数形状。 */

import type { GbpReview } from '@/lib/gbp/reviews'
import type { ReplyReviewDeps } from '@/lib/capabilities/reputation/reply-review'

export const LOCATION = 'accounts/1/locations/2'

export function review(id: string, rating: number, text: string | null, over: Partial<GbpReview> = {}): GbpReview {
  return {
    name: `${LOCATION}/reviews/${id}`, author: 'Sam', rating, text,
    createTime: '2026-12-28T00:00:00Z', updateTime: '2026-12-28T00:00:00Z', reply: null, ...over,
  }
}

export function fakeGoogle(initial: GbpReview[], location = LOCATION) {
  const store = new Map(initial.map((r) => [r.name, r]))
  const writes: Array<{ op: 'put' | 'delete'; name: string; text?: string }> = []
  const patch = (name: string, over: Partial<GbpReview>) => {
    const current = store.get(name)
    if (!current) throw new Error(`no review ${name}`)
    store.set(name, { ...current, ...over })
  }
  const deps: ReplyReviewDeps = {
    getToken: async () => ({
      ok: true, accessToken: 'test-token',
      connection: { id: 'conn', account_id: 'accounts/1', location_name: location, display_name: null },
    }),
    getReview: async (name) => {
      const found = store.get(name)
      return found ? { ok: true, value: found } : { ok: false, reason: 'not_found', detail: 'Google 回了 404' }
    },
    putReply: async (name, text) => {
      writes.push({ op: 'put', name, text })
      patch(name, { reply: { comment: text, updateTime: null } })
      return { ok: true, value: null }
    },
    deleteReply: async (name) => {
      writes.push({ op: 'delete', name })
      patch(name, { reply: null })
      return { ok: true, value: null }
    },
    isKilled: () => false,
  }
  return { deps, writes, patch, all: () => Array.from(store.values()) }
}
