import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const access = vi.fn()
vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: (id: string) => access(id) }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
const merge = vi.fn()
vi.mock('@/lib/crm/touchpoint-metadata', () => ({ mergeTouchpointMetadata: (a: unknown) => merge(a) }))

import { supabaseAdmin } from '@/lib/supabase'
import { PATCH } from './route'

let eqs: Array<[string, unknown]> = []
function mockRows(rows: Array<{ id: string }>) {
  eqs = []
  const chain = {
    eq: (c: string, v: unknown) => {
      eqs.push([c, v])
      return eqs.length >= 2 ? Promise.resolve({ data: rows, error: null }) : chain
    },
  }
  ;(supabaseAdmin.from as ReturnType<typeof vi.fn>).mockImplementation(() => ({ select: () => chain }))
}
const call = (body: unknown) =>
  PATCH(new NextRequest('http://localhost:3001/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: { id: 'client-a', aid: 'an-1' } })

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: 'staff@example.com' } })
  merge.mockResolvedValue('written')
  mockRows([{ id: 'tp-1' }])
})

describe('PATCH handoff-feedback（员工给 AI 试判打对错）', () => {
  it('记在这通电话的触点上，按 client_id 收口，只写打分一个键', async () => {
    const res = await call({ verdict: 'to_ai', correct: false })
    expect(res.status).toBe(200)
    expect(eqs).toEqual([['client_id', 'client-a'], ['metadata->>call_analysis_id', 'an-1']])
    const { decide } = merge.mock.calls[0][0] as { decide: (m: Record<string, unknown>) => Record<string, unknown> | null }
    const patch = decide({ call_analysis_id: 'an-1' })
    expect(Object.keys(patch ?? {})).toEqual(['ai_handoff_feedback'])
    expect(patch?.ai_handoff_feedback).toMatchObject({ verdict: 'to_ai', correct: false, by: 'staff@example.com' })
    expect(decide({ call_analysis_id: 'other' })).toBeNull()
  })

  it('撤回打分写 null；参数不对 400；没这通电话 404；没权限照权限返回', async () => {
    await call({ verdict: 'stay_staff', correct: null })
    const { decide } = merge.mock.calls[0][0] as { decide: (m: Record<string, unknown>) => Record<string, unknown> | null }
    expect(decide({ call_analysis_id: 'an-1' })).toEqual({ ai_handoff_feedback: null })
    expect((await call({ verdict: 'maybe', correct: true })).status).toBe(400)
    mockRows([])
    expect((await call({ verdict: 'to_ai', correct: true })).status).toBe(404)
    access.mockResolvedValue({ ok: false, error: 'no', status: 403 })
    expect((await call({ verdict: 'to_ai', correct: true })).status).toBe(403)
  })
})
