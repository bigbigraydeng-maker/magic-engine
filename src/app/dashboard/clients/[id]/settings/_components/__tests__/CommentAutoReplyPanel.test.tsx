/**
 * 设置页「机器自己回留言」三档开关。
 *
 * 这一档决定机器会不会真的给客人发消息，所以要守住三件事：三档的说明原文在页面上
 * （运营不懂技术，只看这几句话决定选哪档）；页面显示的是库里存的那一档；
 * 选了哪一档，保存时发给后端的就是哪一档。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { CommentAutoReplyPanel } from '../CommentAutoReplyPanel'

const CLIENT_ID = 'c0000000-0000-0000-0000-00000000test'

const STORED = {
  enabled: true,
  fb_page_id: '123',
  auto_reply_praise: true,
  auto_reply_question: true,
  auto_reply_complaint: true,
  auto_hide_spam: false,
  private_reply_enabled: true,
  lookback_days: 7,
  max_replies_per_run: 20,
  pinned_post_ids: [],
}

/** GET returns `config`; PATCH echoes what was sent, like the real route. */
function mockApi(config: Record<string, unknown>) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const saved = init?.method === 'PATCH' ? (JSON.parse(String(init.body)) as Record<string, unknown>) : config
    return { ok: true, status: 200, json: async () => ({ config: saved }) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const option = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('CommentAutoReplyPanel「机器自己回留言」', () => {
  it('三档都在，说明是给运营看的那三句原话', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)

    expect(await screen.findByRole('radiogroup', { name: '机器自己回留言' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.getByText('只自己回问候、夸奖和固定问答，其余留给人')).toBeInTheDocument()
    expect(screen.getByText('算出会怎么回并记下来，不发出去')).toBeInTheDocument()
    expect(screen.getByText('自己回留言并给留言的人发一条私信；投诉、退款、改订单仍留给人')).toBeInTheDocument()
  })

  it('没存过这一档的老客户显示成「关」', async () => {
    mockApi(STORED)
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(option('关')).toBeChecked()
    expect(option('演练')).not.toBeChecked()
    expect(option('开')).not.toBeChecked()
  })

  it('库里存的是哪一档就显示哪一档', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'dry_run' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(option('演练')).toBeChecked()
    expect(option('关')).not.toBeChecked()
  })

  it.each([
    ['开', 'live'],
    ['演练', 'dry_run'],
  ])('选「%s」再保存，发给后端的是 %s', async (label, mode) => {
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    // 没改动之前不能保存，选了才行 —— 只是看一眼页面不会改到这一档。
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    await userEvent.click(option(label))
    expect(option(label)).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(String(patch?.[0])).toBe(`/api/clients/${CLIENT_ID}/comment-autoreply-config`)
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ auto_answer_mode: mode, enabled: true, fb_page_id: '123' })
  })

  it('从「开」改回「关」也会发出去（不能只会开不会关）', async () => {
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'live' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(option('开')).toBeChecked()

    await userEvent.click(option('关'))
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ auto_answer_mode: 'off' })
  })
})
