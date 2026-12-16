import { describe, expect, it, vi } from 'vitest'
import { runPostCallDraft, type PostCallRunDeps } from '../run'
import type { PostCallFacts } from '../facts'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const CALL = '22222222-2222-4222-8222-222222222222'
const CONTACT = '33333333-3333-4333-8333-333333333333'

function facts(patch: Partial<PostCallFacts['input']> = {}): PostCallFacts {
  return {
    call: { id: CALL, clientId: CLIENT, contactId: CONTACT, startedAt: '2026-12-08T01:00:00.000Z', direction: 'outbound' },
    config: { enabled: true, maxAgeDays: 7 },
    points: [],
    input: {
      switchOn: true, matchedToContact: true, customerSpoke: 'yes',
      analysis: { rejected: false, facts: [{ key: 'next_step', value: 'email the itinerary' }] },
      contact: { doNotContact: false, email: 'guest@example.com' },
      stage: 'open', booked: false, sameAsBooked: false, newerCall: false, contactedSinceCall: false, alreadyDrafted: false,
      ...patch,
    },
  }
}

function deps(over: Partial<PostCallRunDeps> = {}): PostCallRunDeps & { draft: ReturnType<typeof vi.fn>; store: ReturnType<typeof vi.fn> } {
  return {
    loadFacts: async () => facts(),
    draft: vi.fn(async () => ({ ok: true as const, draft: { subject: 'S', body: 'B', read: [], checks: [{ id: 'links', status: 'fail' as const, label: 'l', detail: 'd' }] } })),
    store: vi.fn(async () => 'letter-1'),
    ...over,
  } as never
}

describe('runPostCallDraft', () => {
  it('drafts in after-call mode and stores the draft with its checks', async () => {
    const d = deps()
    const r = await runPostCallDraft(d, { clientId: CLIENT, callId: CALL })
    expect(r).toEqual({ status: 'drafted', clientId: CLIENT, callId: CALL, contactId: CONTACT, letterId: 'letter-1', failedChecks: 1 })
    expect(d.draft.mock.calls[0][2].postCall).toBe(true)
    expect(d.store).toHaveBeenCalledWith(expect.objectContaining({ clientId: CLIENT, contactId: CONTACT, callId: CALL, subject: 'S', body: 'B' }))
  })

  it('writes nothing and calls no model when the rules say no', async () => {
    const d = deps({ loadFacts: async () => facts({ booked: true }) })
    expect(await runPostCallDraft(d, { clientId: CLIENT, callId: CALL })).toEqual({ status: 'skipped', clientId: CLIENT, callId: CALL, reason: 'booked' })
    expect(d.draft).not.toHaveBeenCalled()
    expect(d.store).not.toHaveBeenCalled()
  })

  it('reports an unknown call', async () => {
    const d = deps({ loadFacts: async () => null })
    expect(await runPostCallDraft(d, { clientId: CLIENT, callId: CALL })).toMatchObject({ status: 'skipped', reason: 'call_not_found' })
  })

  it('stores nothing when the writer cannot write', async () => {
    const d = deps({ draft: vi.fn(async () => ({ ok: false as const, reason: 'no_ai' as const, message: 'x' })) as never })
    expect(await runPostCallDraft(d, { clientId: CLIENT, callId: CALL })).toEqual({ status: 'draft_failed', clientId: CLIENT, callId: CALL, reason: 'no_ai' })
    expect(d.store).not.toHaveBeenCalled()
  })

  it('treats a second draft for the same call as already drafted', async () => {
    const d = deps({ store: vi.fn(async () => 'exists' as const) as never })
    expect(await runPostCallDraft(d, { clientId: CLIENT, callId: CALL })).toMatchObject({ status: 'skipped', reason: 'already_drafted' })
  })

  it('lets a read error throw: no draft on an unreadable guest', async () => {
    const d = deps({ loadFacts: async () => { throw new Error('read failed') } })
    await expect(runPostCallDraft(d, { clientId: CLIENT, callId: CALL })).rejects.toThrow('read failed')
    expect(d.draft).not.toHaveBeenCalled()
  })
})
