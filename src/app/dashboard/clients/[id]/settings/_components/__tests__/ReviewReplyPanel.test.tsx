import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReviewReplyPanel } from '../ReviewReplyPanel'

const CONFIG = { mode: 'off', auto_min_rating: 4, notes: '', forbidden_phrases: [], max_replies_per_run: 10, lookback_days: 30 }
const PENDING = { runId: 'r1', expectedDecisionId: 'd1', rating: 2, author: 'Sam', reviewText: 'Late', replyText: 'Sorry Sam', reasons: ['星级没到自动回的线'] }

function mockApi(loaded: Record<string, unknown> = {}, items: unknown[] = []) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
    if (url.endsWith('/config') && init?.method === 'PATCH') return json({ ok: true, config: JSON.parse(String(init.body)) })
    if (url.endsWith('/config')) return json({ config: CONFIG, connected: true, store_picked: true, killed: false, can_edit: true, ...loaded })
    if (url.endsWith('/pending')) return json({ items })
    return json({ ok: true, sent: true })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}
const sent = (fn: ReturnType<typeof mockApi>, method: string) => fn.mock.calls.filter(([, i]) => i?.method === method)

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('谷歌评价自动回复 · 设置页', () => {
  it('打开「好评自动回」先问一句；取消就什么都不存', async () => {
    const api = mockApi()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ReviewReplyPanel clientId="c" />)
    await userEvent.click(await screen.findByRole('radio', { name: /好评自动回/ }))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(sent(api, 'PATCH')).toHaveLength(0)
    confirm.mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByText('已保存')
    expect(JSON.parse(String(sent(api, 'PATCH')[0][1]?.body))).toMatchObject({ mode: 'auto', auto_min_rating: 4 })
  })

  it('没连 Google：说清楚，「先看看」点不了', async () => {
    mockApi({ connected: false })
    render(<ReviewReplyPanel clientId="c" />)
    expect(await screen.findByText(/还没连接/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '先看看会怎么回' })).toBeDisabled()
  })

  it('不是内部人员：只能选「关」', async () => {
    mockApi({ can_edit: false, config: { ...CONFIG, mode: 'auto' } })
    render(<ReviewReplyPanel clientId="c" />)
    expect(await screen.findByRole('radio', { name: /每天把回复写好/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /不读评价/ })).toBeEnabled()
  })

  it('改了字点「发出」：发的是改后的字和看到的那一份', async () => {
    const api = mockApi({ config: { ...CONFIG, mode: 'draft' } }, [PENDING])
    render(<ReviewReplyPanel clientId="c" />)
    const box = await screen.findByLabelText('回复（可以改）')
    await userEvent.clear(box)
    await userEvent.type(box, 'New text')
    await userEvent.click(screen.getByRole('button', { name: '发出' }))
    await waitFor(() => expect(sent(api, 'POST')).toHaveLength(1))
    expect(JSON.parse(String(sent(api, 'POST')[0][1]?.body))).toEqual({ resolution: 'approve', expectedDecisionId: 'd1', replyText: 'New text' })
    expect(await screen.findByText('已经发到 Google 上了')).toBeInTheDocument()
  })

  it('功能关着：待点的发不出去', async () => {
    mockApi({}, [PENDING])
    render(<ReviewReplyPanel clientId="c" />)
    expect(await screen.findByRole('button', { name: '发出' })).toBeDisabled()
  })
})
