import { describe, expect, it } from 'vitest'
import { judgePostCallDraft, type PostCallInput } from '../eligibility'
import { readPostCallDraftConfig } from '../config'

const base: PostCallInput = {
  mode: 'draft',
  switchOn: true,
  matchedToContact: true,
  customerSpoke: 'yes',
  analysis: { rejected: false, facts: [{ key: 'next_step', value: 'email the itinerary and price' }] },
  contact: { doNotContact: false, email: 'guest@example.com' },
  stage: 'open',
  booked: false,
  sameAsBooked: false,
  newerCall: false,
  contactedSinceCall: false,
  alreadyDrafted: false,
}
const with_ = (patch: Partial<PostCallInput>): PostCallInput => ({ ...base, ...patch })
const reason = (i: PostCallInput) => { const v = judgePostCallDraft(i); return v.draft ? 'draft' : v.reason }

describe('judgePostCallDraft', () => {
  it('drafts for an answered call with an agreed next step', () => {
    expect(judgePostCallDraft(base)).toEqual({ draft: true })
  })

  it('needs a verified "customer spoke": unclear, no and missing all mean no letter', () => {
    expect(reason(with_({ customerSpoke: 'unclear' }))).toBe('customer_did_not_speak')
    expect(reason(with_({ customerSpoke: 'no' }))).toBe('customer_did_not_speak')
    expect(reason(with_({ customerSpoke: null }))).toBe('customer_did_not_speak')
  })

  it('needs an analysis that staff did not reject, with a next step', () => {
    expect(reason(with_({ analysis: null }))).toBe('analysis_missing')
    expect(reason(with_({ analysis: { rejected: true, facts: base.analysis!.facts } }))).toBe('analysis_rejected')
    expect(reason(with_({ analysis: { rejected: false, facts: [{ key: 'destination_or_tour', value: 'Best of China' }] } }))).toBe('no_next_step')
    expect(reason(with_({ analysis: { rejected: false, facts: [{ key: 'next_step', value: '  ' }] } }))).toBe('no_next_step')
  })

  it('never drafts when the guest said no on the call', () => {
    const facts = [...base.analysis!.facts]
    expect(reason(with_({ analysis: { rejected: false, facts: [...facts, { key: 'do_not_contact', value: 'do not call again' }] } }))).toBe('asked_no_contact')
    expect(reason(with_({ analysis: { rejected: false, facts: [...facts, { key: 'not_interested', value: 'not for us' }] } }))).toBe('not_interested')
  })

  it('still drafts when the guest is not ready yet', () => {
    const facts = [...base.analysis!.facts, { key: 'not_ready_now', value: 'maybe next year' }]
    expect(judgePostCallDraft(with_({ analysis: { rejected: false, facts } }))).toEqual({ draft: true })
  })

  it('refuses guests who must not or cannot be mailed', () => {
    expect(reason(with_({ contact: { doNotContact: true, email: 'guest@example.com' } }))).toBe('do_not_contact')
    expect(reason(with_({ contact: { doNotContact: false, email: ' ' } }))).toBe('no_email')
    expect(reason(with_({ stage: 'closed' }))).toBe('stage_closed')
    expect(reason(with_({ stage: 'snoozed' }))).toBe('snoozed')
  })

  it('does not mail the old address when the guest gave another one on the call', () => {
    const facts = [...base.analysis!.facts, { key: 'contact_email', value: 'Other@Example.com' }]
    expect(reason(with_({ analysis: { rejected: false, facts } }))).toBe('email_differs_from_call')
    const same = [...base.analysis!.facts, { key: 'contact_email', value: ' GUEST@example.com ' }]
    expect(judgePostCallDraft(with_({ analysis: { rejected: false, facts: same } }))).toEqual({ draft: true })
  })

  it('keeps booked guests and their duplicates out', () => {
    expect(reason(with_({ booked: true }))).toBe('booked')
    expect(reason(with_({ sameAsBooked: true }))).toBe('same_as_booked')
  })

  it('steps aside when something happened after the call', () => {
    expect(reason(with_({ newerCall: true }))).toBe('newer_call')
    expect(reason(with_({ contactedSinceCall: true }))).toBe('contacted_since_call')
  })

  it('drafts once per call, and an existing draft does not block its own release', () => {
    expect(reason(with_({ alreadyDrafted: true }))).toBe('already_drafted')
    expect(judgePostCallDraft(with_({ alreadyDrafted: true, mode: 'release' }))).toEqual({ draft: true })
  })

  it('is off unless the client switched it on', () => {
    expect(reason(with_({ switchOn: false }))).toBe('switch_off')
    expect(reason(with_({ matchedToContact: false }))).toBe('call_not_matched')
  })
})

describe('readPostCallDraftConfig', () => {
  it('is off for anything but an explicit true', () => {
    for (const v of [null, undefined, 'x', [], {}, { post_call_draft: null }, { post_call_draft: { enabled: 'true' } }]) {
      expect(readPostCallDraftConfig(v).enabled).toBe(false)
    }
  })
  it('reads the switch and keeps the age within bounds', () => {
    expect(readPostCallDraftConfig({ post_call_draft: { enabled: true } })).toEqual({ enabled: true, maxAgeDays: 7 })
    expect(readPostCallDraftConfig({ post_call_draft: { enabled: true, max_age_days: 3 } }).maxAgeDays).toBe(3)
    expect(readPostCallDraftConfig({ post_call_draft: { enabled: true, max_age_days: 400 } }).maxAgeDays).toBe(7)
  })
})
