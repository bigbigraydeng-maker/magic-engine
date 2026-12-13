import { describe, expect, it, vi } from 'vitest'
import type { AdDraft } from '../../ad-draft'
import { parseFrameAnswers, reviewFrames, visionChecks, type FrameAnswer, type VisionDeps } from '../review-vision'
import type { FrameReviewProfile } from '../review-profile'

const PROFILE = {
  logoDescription: 'red badge',
  visualRules: ['the kiwi mascot never has wings'],
} as FrameReviewProfile

const DRAFT = { creatives: [{ name: 'A', headline: 'h', primaryText: 'p', videoId: 'v' }] } as AdDraft

const ok = (i: number): FrameAnswer => ({ index: i, logo_visible: 'yes', rule_breaks: [], other_brands_or_watermarks: [], unsure_about: [] })

function deps(answer: string, frames = 2): VisionDeps {
  return {
    frameUrls: vi.fn(async () => Array.from({ length: frames }, (_, i) => ({ creative: 0, label: `f${i}`, url: `https://x/${i}.jpg` }))),
    fetchImage: vi.fn(async () => ({ label: 'x', data: 'AA==', mediaType: 'image/jpeg' as const })),
    ask: vi.fn(async () => answer),
  }
}

describe('vision review', () => {
  it('passes only when every frame shows the logo, breaks no rule and shows no other brand', () => {
    const checks = visionChecks([ok(0), ok(1)], ['a', 'b'])
    expect(checks.every((c) => c.status === 'pass')).toBe(true)
  })

  it('a kiwi with wings fails; a missing logo fails; an unsure logo is unreadable', () => {
    const wings = visionChecks([ok(0), { ...ok(1), rule_breaks: ['kiwi has wings'] }], ['a', 'b'])
    expect(wings.find((c) => c.key === 'visual_rules')?.status).toBe('fail')
    expect(visionChecks([{ ...ok(0), logo_visible: 'no' }], ['a'])[0].status).toBe('fail')
    expect(visionChecks([{ ...ok(0), logo_visible: 'unsure' }], ['a'])[0].status).toBe('unreadable')
    expect(visionChecks([{ ...ok(0), other_brands_or_watermarks: ['Tsingtao beer'] }], ['a'])[2].status).toBe('fail')
  })

  it('rejects an answer with the wrong number of frames or a bad shape', () => {
    expect(parseFrameAnswers(JSON.stringify({ frames: [ok(0)] }), 2)).toBeNull()
    expect(parseFrameAnswers('not json', 1)).toBeNull()
    expect(parseFrameAnswers(JSON.stringify({ frames: [{ ...ok(0), logo_visible: 'maybe' }] }), 1)).toBeNull()
    expect(parseFrameAnswers(JSON.stringify({ frames: [ok(0), ok(1)] }), 2)).toHaveLength(2)
  })

  it('fails closed: no frames, a frame that will not download, a model error, a bad answer', async () => {
    const none = await reviewFrames(DRAFT, PROFILE, deps('{}', 0))
    expect(none.every((c) => c.status === 'unreadable')).toBe(true)
    const d = deps('{}')
    d.fetchImage = vi.fn(async () => null)
    expect((await reviewFrames(DRAFT, PROFILE, d)).every((c) => c.status === 'unreadable')).toBe(true)
    const thrown = deps('{}')
    thrown.ask = vi.fn(async () => { throw new Error('down') })
    expect((await reviewFrames(DRAFT, PROFILE, thrown)).every((c) => c.status === 'unreadable')).toBe(true)
    expect((await reviewFrames(DRAFT, PROFILE, deps('garbage'))).every((c) => c.status === 'unreadable')).toBe(true)
  })

  it('a good answer for every frame passes', async () => {
    const checks = await reviewFrames(DRAFT, PROFILE, deps(JSON.stringify({ frames: [ok(0), ok(1)] })))
    expect(checks.map((c) => c.status)).toEqual(['pass', 'pass', 'pass'])
  })
})

describe('every creative is looked at', () => {
  it('a creative with no frames, or more creatives than frames, is unreadable; frames are shared out', async () => {
    const { pickFrames } = await import('../review-vision')
    const ref = (creative: number, n: number) => ({ creative, label: `c${creative}-${n}`, url: `https://x/${creative}/${n}.jpg` })
    const many = Array.from({ length: 20 }, (_, n) => ref(0, n))
    const picked = pickFrames([...many, ref(1, 0)], 2)
    expect(Array.isArray(picked) && picked.filter((r) => r.creative === 1)).toHaveLength(1)
    expect(Array.isArray(picked) && picked.filter((r) => r.creative === 0)).toHaveLength(6)
    expect(typeof pickFrames(many, 2)).toBe('string')
    expect(typeof pickFrames([], 1)).toBe('string')
    expect(typeof pickFrames(Array.from({ length: 13 }, (_, i) => ref(i, 0)), 13)).toBe('string')
  })
})
