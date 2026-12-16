/**
 * Every work order (factory template renders as well as external uploads) gets the v2 check
 * when it is wired, so the YouTube gates find shots and a transcript. Without v2 it falls back to v1.
 */
import { describe, it, expect, vi } from 'vitest'
import { workOrderCheck, type MaliangDeps } from '../maliang-render-check'
import type { MaliangCheck } from '@/lib/maliang/render-check'
import type { WorkOrderReviewContext } from '@/lib/maliang/work-order-review'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class {} }))
vi.mock('@google/generative-ai/server', () => ({ GoogleAIFileManager: class {} }))

const RESULT = { status: 'pass' } as unknown as MaliangCheck
const URL = 'https://example.supabase.co/storage/v1/object/public/content-factory/renders/c1/wo1/final.mp4'

function ctx(external: boolean): WorkOrderReviewContext {
  return {
    input: { logoExpected: true } as unknown as WorkOrderReviewContext['input'],
    output: {},
    status: 'producing',
    assetOnly: false,
    external,
  }
}

function deps(withV2: boolean) {
  const check = vi.fn(async () => RESULT)
  const checkV2 = vi.fn(async () => RESULT)
  const wired = { check, checkV2: withV2 ? checkV2 : undefined, apiKey: () => 'k' } as unknown as MaliangDeps
  return { wired, check, checkV2 }
}

describe('workOrderCheck routing', () => {
  it('a factory template render gets the v2 check', async () => {
    const d = deps(true)
    await workOrderCheck(d.wired, ctx(false), URL)
    expect(d.checkV2).toHaveBeenCalledTimes(1)
    expect(d.check).not.toHaveBeenCalled()
  })

  it('an external upload gets the v2 check', async () => {
    const d = deps(true)
    await workOrderCheck(d.wired, ctx(true), URL)
    expect(d.checkV2).toHaveBeenCalledTimes(1)
    expect(d.check).not.toHaveBeenCalled()
  })

  it('falls back to v1 when v2 is not wired', async () => {
    const d = deps(false)
    await workOrderCheck(d.wired, ctx(false), URL)
    expect(d.check).toHaveBeenCalledTimes(1)
  })
})
