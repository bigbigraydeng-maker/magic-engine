/**
 * The classifier's "is this the writer's OWN booking problem?" answer.
 *
 * Auto-answer only replies when this is an explicit "no". So what matters here
 * is the reading of the model's JSON: anything that is not a real boolean
 * (left out, a string, a number, null) must come through as "did not say",
 * which the auto-answer modes treat as "leave it to a person".
 *
 * The model itself is replaced; classifyComment and its JSON reading are real.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const create = vi.hoisted(() => vi.fn())

vi.mock('@/lib/anthropic/client', () => ({
  getAnthropicClient: () => ({ messages: { create } }),
  MODEL_HAIKU: 'test-model',
}))

import { classifyComment } from '../comment-classifier'
import { handoffReason } from '../comment-auto-answer'

const CTX = { clientName: 'Example Travel', siteUrl: 'https://example.test' }

function modelAnswers(json: string): void {
  create.mockResolvedValue({ content: [{ type: 'text', text: json }] })
}

const answer = (own: string) => `{"category":"question","confidence":0.92,"purchase_intent":false,${own}"praise_reply":null}`

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('classifyComment: own_booking_issue', () => {
  it('asks the model for it', async () => {
    modelAnswers(answer('"own_booking_issue":false,'))
    await classifyComment('How much is it?', CTX)
    const request = create.mock.calls[0][0] as { system: string }
    expect(request.system).toMatch(/THEIR OWN existing booking, payment, charge, cancellation, refund or date change/)
    // The field is in the JSON shape the model is told to answer with, not only in the prose.
    expect(request.system).toContain('"purchase_intent":true|false,"own_booking_issue":true|false,"praise_reply"')
  })

  it('true and false come through as they are', async () => {
    modelAnswers(answer('"own_booking_issue":true,'))
    expect((await classifyComment('Where is my refund?', CTX)).ownBookingIssue).toBe(true)
    modelAnswers(answer('"own_booking_issue":false,'))
    expect((await classifyComment('How much is it?', CTX)).ownBookingIssue).toBe(false)
  })

  it.each([
    ['left out', ''],
    ['null', '"own_booking_issue":null,'],
    ['the string "false"', '"own_booking_issue":"false",'],
    ['the string "no"', '"own_booking_issue":"no",'],
    ['a number', '"own_booking_issue":0,'],
    ['an object', '"own_booking_issue":{},'],
  ])('%s is "did not say", and auto-answer then leaves the comment to a person', async (_what, own) => {
    modelAnswers(answer(own))
    const decision = await classifyComment('How much is it?', CTX)
    expect(decision.category).toBe('question')
    expect(decision.ownBookingIssue).toBeNull()
    expect(handoffReason(decision.category, decision.confidence, 'price', decision.ownBookingIssue)).toBe('classifier_unsure')
  })

  it('a model that fails or answers nonsense is also "did not say"', async () => {
    create.mockRejectedValue(new Error('model down'))
    const failed = await classifyComment('How much is it?', CTX)
    expect(failed.ownBookingIssue == null).toBe(true)
    expect(handoffReason(failed.category, failed.confidence, 'price', failed.ownBookingIssue)).toBe('classifier_unsure')

    modelAnswers('sorry, I cannot help with that')
    const nonsense = await classifyComment('How much is it?', CTX)
    expect(handoffReason(nonsense.category, nonsense.confidence, 'price', nonsense.ownBookingIssue)).toBe('classifier_unsure')
  })

  it('an explicit "no" with enough confidence is the only way through', async () => {
    modelAnswers(answer('"own_booking_issue":false,'))
    const decision = await classifyComment('How much is it?', CTX)
    expect(handoffReason(decision.category, decision.confidence, 'price', decision.ownBookingIssue)).toBeNull()
  })
})
