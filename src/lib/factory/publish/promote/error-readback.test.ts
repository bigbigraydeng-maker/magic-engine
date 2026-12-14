// What we record after Facebook answers the go-public call with an error. First part: the read-back rule on its own.
// Second part: the real Facebook port on a fake network, with the kind of answer Meta gave on 2026-12-14.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/meta/token-manager', () => ({ getStoredPageToken: async () => 'page-key' }))

import { ERROR_READBACK_DELAYS_MS, readStateAfterError } from './error-readback'
import { createPromoteMeta } from './meta-port'
import type { MetaReelView, PromoteMeta } from './types'
import type { PublishTarget } from '../../types'

const PAGE = '1111111111'
const VIDEO = '2222222222'
const target: PublishTarget = { platform: 'facebook', page_id: PAGE, expect_brand: 'Acme', client_id: 'c1' }
const view = (over: Partial<MetaReelView> = {}): MetaReelView =>
  ({ published: false, fromId: PAGE, description: 'x', updatedTime: null, permalink: '/reel/2222222222/', ...over })

/** One answer per read, in order. */
function readsOf(answers: Array<MetaReelView | Error>) {
  const readReel = vi.fn(async () => {
    const next = answers.shift()
    if (!next) throw new Error('read more often than expected')
    if (next instanceof Error) throw next
    return next
  })
  return { meta: { readReel } as unknown as PromoteMeta, readReel }
}

describe('readStateAfterError', () => {
  it('public on the first read: stops there', async () => {
    const r = readsOf([view({ published: true })])
    expect(await readStateAfterError(r, target, VIDEO)).toEqual({ state: 'public', permalink: '/reel/2222222222/' })
    expect(r.readReel).toHaveBeenCalledTimes(1)
  })

  it('public only on the last read, after a miss and a "not yet": still public', async () => {
    const r = readsOf([new Error('500'), view(), view({ published: true })])
    expect((await readStateAfterError(r, target, VIDEO)).state).toBe('public')
  })

  it('draft only when the last read says so', async () => {
    expect((await readStateAfterError(readsOf([view(), view(), view()]), target, VIDEO)).state).toBe('draft')
    expect((await readStateAfterError(readsOf([new Error('500'), new Error('500'), view()]), target, VIDEO)).state).toBe('draft')
    expect((await readStateAfterError(readsOf([view(), view(), new Error('500')]), target, VIDEO)).state).toBe('unreadable')
  })

  it('never readable, or readable without the published field: unreadable, never draft', async () => {
    expect((await readStateAfterError(readsOf([new Error('a'), new Error('b'), new Error('c')]), target, VIDEO)).state).toBe('unreadable')
    const blank = view({ publishedUnconfirmed: true })
    expect((await readStateAfterError(readsOf([blank, blank, blank]), target, VIDEO)).state).toBe('unreadable')
  })

  it('reads three times at most', () => {
    expect(ERROR_READBACK_DELAYS_MS).toHaveLength(3)
  })
})

describe('the real Facebook port when the go-public POST answers 500', () => {
  const ERROR_500 = { error: { message: 'An unexpected error has occurred. Please retry your request later.', type: 'OAuthException', is_transient: true, code: 2 } }
  let posts: string[]
  let after: { status: number; body: Record<string, unknown> }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

  beforeEach(() => {
    posts = []
    let called = false
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname
      if (init?.method === 'POST') { posts.push(path); called = true; return json(ERROR_500, 500) }
      if (path.endsWith(`/${PAGE}`)) return json({ name: 'Acme' })
      return called ? json(after.body, after.status) : json({ published: false, from: { id: PAGE } })
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  /** The call rejects (as in production); then what the read-back makes of it. */
  async function settle() {
    const meta = createPromoteMeta()
    await expect(meta.promote(target, VIDEO)).rejects.toThrow('500')
    expect(posts).toEqual([`/v25.0/${VIDEO}`])
    return readStateAfterError({ meta }, target, VIDEO)
  }

  it('the reel is public all the same', async () => {
    after = { status: 200, body: { published: true, from: { id: PAGE }, permalink_url: '/reel/2222222222/' } }
    expect(await settle()).toEqual({ state: 'public', permalink: '/reel/2222222222/' })
  })

  it('the reel really is still a draft', async () => {
    after = { status: 200, body: { published: false, from: { id: PAGE } } }
    expect(await settle()).toEqual({ state: 'draft' })
  })

  it('the read-back fails too, or leaves the published field out', async () => {
    after = { status: 500, body: ERROR_500 }
    expect(await settle()).toEqual({ state: 'unreadable' })
    posts = []
    after = { status: 200, body: { from: { id: PAGE } } }
    expect(await readStateAfterError({ meta: createPromoteMeta() }, target, VIDEO)).toEqual({ state: 'unreadable' })
  })
})
