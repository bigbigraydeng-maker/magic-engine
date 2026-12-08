/**
 * saveItinerary 撞上报价编号唯一约束（23505）时，顾问要看到中文、点名撞了哪张单、
 * 告诉他怎么改——而不是一行英文数据库报错（CTS 顾问 2026-12-08 实际碰到）。
 * 其他数据库错误照旧原样带出，不能被这条中文提示盖掉。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: { from: vi.fn() },
}))

import { supabaseAdmin } from '@/lib/supabase'
import { saveItinerary } from '../store'
import { createBlankItinerary } from '../types'

type DbError = { code: string; message: string } | null

function mockDb(updateError: DbError, conflictRows: Array<Record<string, string>>) {
  const lookupEq: Array<[string, unknown]> = []
  ;(supabaseAdmin.from as ReturnType<typeof vi.fn>).mockImplementation(() => ({
    update: () => {
      const chain = {
        eq: () => chain,
        select: () => ({ single: () => Promise.resolve({ data: null, error: updateError }) }),
      }
      return chain
    },
    select: () => {
      const chain = {
        eq: (c: string, v: unknown) => { lookupEq.push([c, v]); return chain },
        neq: (c: string, v: unknown) => { lookupEq.push([`neq:${c}`, v]); return chain },
        limit: () => Promise.resolve({ data: conflictRows, error: null }),
      }
      return chain
    },
  }))
  return lookupEq
}

const DUP = { code: '23505', message: 'duplicate key value violates unique constraint "tailor_made_itineraries_quote_ref_per_client"' }

describe('saveItinerary 报价编号撞号', () => {
  beforeEach(() => vi.clearAllMocks())

  it('点名撞的是哪张单、客人是谁，并给出改法', async () => {
    const lookup = mockDb(DUP, [{ trip_title: 'Shanghai Magic & Avatar Mountains', end_client_name: 'Mrs Ewa Bigio ' }])
    const payload = createBlankItinerary('CTS4270104')

    await expect(saveItinerary('client-cts', 'itin-new', payload)).rejects.toThrow(
      '报价编号「CTS4270104」已经被另一张行程单「Shanghai Magic & Avatar Mountains」（客人：Mrs Ewa Bigio）用了',
    )
    expect(lookup).toEqual([
      ['client_id', 'client-cts'],
      ['quote_ref', 'CTS4270104'],
      ['neq:id', 'itin-new'],
    ])
  })

  it('查不到撞的那张单时仍给中文改法，不退回英文报错', async () => {
    mockDb(DUP, [])
    const err = await saveItinerary('client-cts', 'itin-new', createBlankItinerary('CTS')).catch((e: Error) => e)
    expect((err as Error).message).toContain('没保存上：报价编号「CTS」已经被另一张行程单用了')
    expect((err as Error).message).not.toContain('duplicate key')
  })

  it('其他数据库错误照旧原样带出', async () => {
    mockDb({ code: '42501', message: 'permission denied' }, [])
    await expect(saveItinerary('client-cts', 'x', createBlankItinerary('CTS-2026-0001'))).rejects.toThrow(
      '保存行程单失败：permission denied',
    )
  })
})
