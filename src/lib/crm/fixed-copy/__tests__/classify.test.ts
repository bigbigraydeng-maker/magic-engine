import { describe, expect, it } from 'vitest'
import { classifyRelease, isRetryableKind } from '../classify'
import { clampBatchSize, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE, nextBatch } from '../batch'

describe('classifyRelease', () => {
  it('labels a successful send and a duplicate replay', () => {
    expect(classifyRelease({ ok: true, status: 200 }).label).toBe('已发出')
    expect(classifyRelease({ ok: true, status: 200, duplicate: true }).label).toMatch(/没有再发第二遍/)
  })

  it('keeps a 429 retryable and does not treat it as a hard stop', () => {
    const view = classifyRelease({ ok: false, status: 429, reason: 'quota' })
    expect(view.kind).toBe('rate_limited')
    expect(view.label).toMatch(/429/)
    expect(view.retryable).toBe(true)
  })

  it('shows a frequency or guardrail refusal with a retry path', () => {
    const view = classifyRelease({ ok: false, status: 409, reason: 'frequency_cap' })
    expect(view.kind).toBe('blocked')
    expect(view.label).toMatch(/拦截/)
    expect(isRetryableKind(view.kind)).toBe(true)
    expect(isRetryableKind('sent')).toBe(false)
    expect(isRetryableKind('unknown')).toBe(false)
  })
})

describe('batch size', () => {
  it('defaults to 25 and never exceeds the hourly quota', () => {
    expect(clampBatchSize(undefined)).toBe(DEFAULT_BATCH_SIZE)
    expect(clampBatchSize(99)).toBe(MAX_BATCH_SIZE)
    expect(nextBatch([1, 2, 3, 4], 2)).toEqual([1, 2])
  })
})
