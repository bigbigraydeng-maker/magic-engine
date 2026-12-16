// @vitest-environment node
/** One client's auto-draft run: the switch, what gets written, what gets stored, and what never does. */
import { describe, expect, it } from 'vitest'
import { AUTODRAFT_DEFAULTS, autodraftConfig, dateLabel, draftChangeNote, draftName, draftOne, planAutodraft, type AutodraftDeps, type AutodraftMode, type SaveInput } from '../run'
import { REFERENCE_BODY, TOUR_A, TOUR_B, keyOf, planned, registered } from './fixtures'

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const TARGET = planned(TOUR_B, 'Line — River Towns', '2027-01-06', '2027-03-25', 2)
const SIBLING = registered(TOUR_A, '2027-01-06', '2027-03-11', 2)
const GOOD = { subject: SIBLING.subject, body: REFERENCE_BODY.replace('Harbour Lights', 'River Towns') }

interface Calls {
  loads: string[]
  writes: string[]
  saves: SaveInput[]
}

function deps(mode: AutodraftMode | 'missing', calls: Calls, over: Partial<AutodraftDeps> = {}): AutodraftDeps {
  return {
    loadConfig: async () => autodraftConfig(mode === 'missing' ? {} : { letter_autodraft: { mode } }),
    loadPlanned: async () => { calls.loads.push('planned'); return [TARGET] },
    loadRegistered: async () => { calls.loads.push('registered'); return [SIBLING] },
    loadRecentlyTried: async (_id, mode) => { calls.loads.push(`recent:${mode}`); return new Set<string>() },
    write: async (target) => { calls.writes.push(target.tourName); return { draft: GOOD, model: 'fake:model' } },
    save: async (input) => { calls.saves.push(input); return { ok: true } },
    today: () => '2026-12-15',
    ...over,
  }
}

function fresh(): Calls {
  return { loads: [], writes: [], saves: [] }
}

async function runAll(d: AutodraftDeps) {
  const plan = await planAutodraft(CLIENT, d)
  const letters = [...plan.receipt.letters]
  for (const item of plan.toWrite) letters.push(await draftOne(CLIENT, plan.receipt.mode, item, d))
  return { plan, letters }
}

describe('autodraftConfig', () => {
  it('is off unless the mode is spelt dry_run or live (any capitalisation)', () => {
    expect(autodraftConfig(null).mode).toBe('off')
    expect(autodraftConfig({ letter_autodraft: { mode: 'on' } }).mode).toBe('off')
    expect(autodraftConfig({ letter_autodraft: { mode: true } }).mode).toBe('off')
    expect(autodraftConfig({ letter_autodraft: { mode: ' LIVE ' } }).mode).toBe('live')
    expect(autodraftConfig({ letter_autodraft: { mode: 'Dry_Run' } }).mode).toBe('dry_run')
  })
  it('keeps the limits inside their bounds', () => {
    expect(autodraftConfig({ letter_autodraft: { mode: 'live', max_per_run: 500, horizon_days: -1 } })).toEqual({ mode: 'live', ...AUTODRAFT_DEFAULTS })
    expect(autodraftConfig({ letter_autodraft: { mode: 'live', max_per_run: 2, horizon_days: 14 } })).toEqual({ mode: 'live', maxPerRun: 2, horizonDays: 14 })
  })
})

describe('planAutodraft + draftOne', () => {
  it('switched off or not configured: reads nothing further, writes nothing, stores nothing', async () => {
    for (const mode of ['off', 'missing'] as const) {
      const calls = fresh()
      const { plan, letters } = await runAll(deps(mode, calls))
      expect(plan.receipt.mode).toBe('off')
      expect(letters).toEqual([])
      expect(calls).toEqual(fresh())
    }
  })

  it('live: the draft is stored once, as the letter of that tour group', async () => {
    const calls = fresh()
    const { letters } = await runAll(deps('live', calls))
    expect(letters.map((l) => l.outcome)).toEqual(['drafted'])
    expect(letters[0].references).toEqual([`${SIBLING.templateKey}@1`])
    expect(calls.saves).toHaveLength(1)
    expect(calls.saves[0].templateKey).toBe(keyOf(TOUR_B, '2027-01-06', '2027-03-25', 2))
    expect(calls.saves[0].name).toContain('AI 起草待审，停用')
    expect(calls.saves[0].changeNote).toContain(SIBLING.templateKey)
    expect(calls.saves[0].body).toContain('River Towns')
  })

  it('dry run: written and checked, never stored', async () => {
    const calls = fresh()
    const { letters } = await runAll(deps('dry_run', calls))
    expect(letters.map((l) => l.outcome)).toEqual(['would_draft'])
    expect(calls.writes).toEqual(['River Towns'])
    expect(calls.saves).toEqual([])
  })

  it('no letter of that send day registered yet: nothing is written, the receipt says a person has to', async () => {
    const calls = fresh()
    const earlier = registered(TOUR_A, '2026-12-02', '2027-03-11', 2)
    const { letters } = await runAll(deps('live', calls, { loadRegistered: async () => [earlier] }))
    expect(letters.map((l) => l.outcome)).toEqual(['no_reference'])
    expect(calls.writes).toEqual([])
    expect(calls.saves).toEqual([])
  })

  it('a machine draft is not a reference, and a letter that already has one is not drafted again', async () => {
    const calls = fresh()
    const machine = { ...SIBLING, machineDraft: true }
    const own = registered(TOUR_B, '2027-01-06', '2027-03-25', 2, { machineDraft: true })
    expect((await runAll(deps('live', calls, { loadRegistered: async () => [machine] }))).letters.map((l) => l.outcome)).toEqual(['no_reference'])
    expect((await runAll(deps('live', calls, { loadRegistered: async () => [SIBLING, own] }))).letters).toEqual([])
    expect(calls.writes).toEqual([])
  })

  it('a draft that breaks a check is not stored', async () => {
    const calls = fresh()
    const bad = { draft: { subject: GOOD.subject, body: `${GOOD.body}\nBook now: https://other.example.com/deal` }, model: 'fake:model' }
    const { letters } = await runAll(deps('live', calls, { write: async () => bad }))
    expect(letters[0].outcome).toBe('check_failed')
    expect(letters[0].detail).toBe('link_not_in_references')
    expect(calls.saves).toEqual([])
  })

  it('a model failure, a refused save and a letter registered meanwhile are told apart', async () => {
    const boom = await runAll(deps('live', fresh(), { write: async () => { throw new Error('no provider') } }))
    expect(boom.letters[0]).toMatchObject({ outcome: 'model_failed', detail: 'model call failed', bodyLength: null })
    const refused = await runAll(deps('live', fresh(), { save: async () => ({ ok: false, reason: 'refused', detail: 'banned wording' }) }))
    expect(refused.letters[0]).toMatchObject({ outcome: 'save_refused', detail: 'banned wording' })
    const exists = await runAll(deps('live', fresh(), { save: async () => ({ ok: false, reason: 'exists', detail: 'x' }) }))
    expect(exists.letters[0].outcome).toBe('already_registered')
    const thrown = await runAll(deps('live', fresh(), { save: async () => { throw new Error('db down') } }))
    expect(thrown.letters[0]).toMatchObject({ outcome: 'save_refused', detail: 'store call failed' })
  })

  it('writes at most max_per_run letters a run; the rest are listed as not tried', async () => {
    const calls = fresh()
    const many = ['2027-03-25', '2027-03-26', '2027-03-27'].map((d) => planned(TOUR_B, 'Line — River Towns', '2027-01-06', d, 2))
    const d = deps('live', calls, { loadConfig: async () => autodraftConfig({ letter_autodraft: { mode: 'live', max_per_run: 2 } }), loadPlanned: async () => many })
    const { plan, letters } = await runAll(d)
    expect(plan.receipt.needing).toBe(3)
    expect(letters.map((l) => l.outcome).sort()).toEqual(['drafted', 'drafted', 'not_tried'])
    expect(calls.writes).toHaveLength(2)
  })

  it('a read error ends that client with the error, writing nothing', async () => {
    const calls = fresh()
    const { plan, letters } = await runAll(deps('live', calls, { loadRegistered: async () => { throw new Error('crm_email_templates: timeout') } }))
    expect(plan.receipt.error).toBe('crm_email_templates: timeout')
    expect(letters).toEqual([])
    expect(calls.writes).toEqual([])
  })

  it('a letter written in the last days without being stored is not written again yet', async () => {
    const calls = fresh()
    const key = keyOf(TOUR_B, '2027-01-06', '2027-03-25', 2)
    const { letters } = await runAll(deps('live', calls, { loadRecentlyTried: async () => new Set([key]) }))
    expect(letters.map((l) => l.outcome)).toEqual(['recently_tried'])
    expect(calls.writes).toEqual([])
  })

  it('two planned letters with the same template key are written once', async () => {
    const calls = fresh()
    const { plan } = await runAll(deps('live', calls, { loadPlanned: async () => [TARGET, { ...TARGET }] }))
    expect(plan.receipt.needing).toBe(1)
    expect(calls.writes).toHaveLength(1)
  })

  it('the plan and the receipts carry keys, codes and lengths: no letter text, no guest, no provider error text', async () => {
    const guest = { contactId: 'contact-1', displayName: 'Pat Example', seats: 2 }
    const withGuest = { ...TARGET, recipients: [guest] }
    const secret = 'SECRET-WORDING'
    const bad = { draft: { subject: GOOD.subject, body: `${GOOD.body}\n<${secret}> pat@example.com https://x.example/${secret}` }, model: 'fake:model' }
    for (const over of [{}, { write: async () => bad }, { write: async () => { throw new Error(secret) } }, { save: async () => { throw new Error(secret) } }] as Partial<AutodraftDeps>[]) {
      const { plan, letters } = await runAll(deps('live', fresh(), { loadPlanned: async () => [withGuest], ...over }))
      const planText = JSON.stringify({ receipt: plan.receipt, targets: plan.toWrite.map((w) => w.target), facts: plan.toWrite.map((w) => w.facts) })
      for (const text of [planText, JSON.stringify(letters)]) {
        expect(text).not.toContain('Pat Example')
        expect(text).not.toContain('contact-1')
        expect(text).not.toContain(secret)
        expect(text).not.toContain('Kia ora')
        expect(text).not.toContain('pat@example.com')
      }
    }
  })
})

describe('labels', () => {
  it('names the draft and its note in a way a reviewer cannot miss', () => {
    expect(dateLabel('2027-03-05')).toBe('5 March 2027')
    expect(draftName(TARGET)).toBe('倒计时信 · 1/6 · 3 月 25 日团 River Towns · 离出发 2 个月（AI 起草待审，停用）')
    expect(draftChangeNote([{ role: 'same_batch', letter: SIBLING }], 'fake:model').length).toBeLessThanOrEqual(300)
  })
})
