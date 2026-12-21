import { describe, expect, it, vi } from 'vitest'
import { classifyRelease } from '../classify'

/** The page sends one letter at a time and never stops the batch on 429 or a gate refusal. */
async function releaseSequentially(
  items: Array<{ status: number; reason?: string; ok: boolean }>,
  send: (item: { status: number; reason?: string; ok: boolean }) => Promise<void>,
): Promise<void> {
  for (const item of items) await send(item)
}

describe('batch release', () => {
  it('continues after a 429 and a frequency refusal, and records each outcome', async () => {
    const seen: string[] = []
    const send = vi.fn(async (item: { status: number; reason?: string; ok: boolean }) => {
      seen.push(classifyRelease(item).kind)
    })
    await releaseSequentially([
      { ok: true, status: 200 },
      { ok: false, status: 429, reason: 'quota' },
      { ok: false, status: 409, reason: 'frequency_cap' },
      { ok: true, status: 200 },
    ], send)
    expect(send).toHaveBeenCalledTimes(4)
    expect(seen).toEqual(['sent', 'rate_limited', 'blocked', 'sent'])
  })
})
