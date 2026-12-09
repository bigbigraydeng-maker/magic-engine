import { describe, expect, it } from 'vitest'
import { parseVisualRedlines } from '@/lib/maliang/visual-redlines'
import { buildNineGridPrompt, type NineGridInput } from '@/lib/maliang/render-check'
import { buildReviewPromptV2 } from '@/lib/maliang/render-check-v2'
import { remotionNineGridInput } from '@/lib/maliang/remotion-review-input'

const base: NineGridInput = {
  title: 't',
  brandName: 'Brand',
  expectedCaptions: [],
  visualNotes: [],
  logoExpected: true,
}

describe('parseVisualRedlines', () => {
  it('reads trimmed, de-duplicated strings from client config', () => {
    expect(
      parseVisualRedlines({ review_visual_redlines: ['  Rule A ', 'Rule A', 3, '', 'Rule B'] }),
    ).toEqual(['Rule A', 'Rule B'])
  })

  it('returns [] for missing or malformed config', () => {
    expect(parseVisualRedlines(null)).toEqual([])
    expect(parseVisualRedlines([])).toEqual([])
    expect(parseVisualRedlines({})).toEqual([])
    expect(parseVisualRedlines({ review_visual_redlines: 'Rule A' })).toEqual([])
  })

  it('caps the number of rules', () => {
    const many = Array.from({ length: 30 }, (_, i) => `rule ${i}`)
    expect(parseVisualRedlines({ review_visual_redlines: many })).toHaveLength(10)
  })
})

describe('red lines in the review prompt', () => {
  it('leaves the prompt unchanged when the client has no red lines', () => {
    expect(buildNineGridPrompt({ ...base, visualRedlines: [] })).toBe(buildNineGridPrompt(base))
  })

  it('tells the model a broken red line fails the frame', () => {
    const prompt = buildNineGridPrompt({ ...base, visualRedlines: ['No visible wings on the bird'] })
    expect(prompt).toContain('CLIENT VISUAL RED LINES')
    expect(prompt).toContain('1. No visible wings on the bird')
    expect(prompt).toContain('image_ok MUST be false')
  })

  it('keeps the red lines in the v2 prompt', () => {
    const prompt = buildReviewPromptV2({ ...base, visualRedlines: ['No visible wings on the bird'] })
    expect(prompt).toContain('No visible wings on the bird')
    expect(prompt).toContain('ADDITIONAL TASKS (v2)')
  })

  it('passes red lines through the template-render input', () => {
    const input = remotionNineGridInput({
      title: 't',
      brandName: 'b',
      brief: {},
      caption: '',
      visualRedlines: ['Rule A'],
    })
    expect(input.visualRedlines).toEqual(['Rule A'])
  })
})
