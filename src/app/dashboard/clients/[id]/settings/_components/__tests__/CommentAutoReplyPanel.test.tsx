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

import { MAX_DMS_PER_24H } from '@/lib/social/comment-auto-answer'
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

const REPLAY_URL = `/api/clients/${CLIENT_ID}/comment-autoreply-replay`

/**
 * GET returns `config` and whether the client has a published catalog; PATCH
 * echoes what was sent, like the real route. The replay route answers with
 * `replay` (200 unless a status is given).
 */
function mockApi(
  config: Record<string, unknown>,
  replay?: { status?: number; body: unknown },
  catalogPublished: boolean | null = true,
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url) === REPLAY_URL) {
      const status = replay?.status ?? 200
      return { ok: status >= 200 && status < 300, status, json: async () => replay?.body ?? {} }
    }
    if (init?.method === 'PATCH') {
      return { ok: true, status: 200, json: async () => ({ config: JSON.parse(String(init.body)) as Record<string, unknown> }) }
    }
    return { ok: true, status: 200, json: async () => ({ config, tour_catalog_published: catalogPublished }) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const patchCalls = (fetchMock: ReturnType<typeof mockApi>) => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
const saveButton = () => screen.getByRole('button', { name: '保存' })
const LIVE_SAVE_CONFIRM =
  '打开后，除投诉、退款、改订单外的每条留言都会被自动回复，并收到一条私信（每天最多 40 条私信）。发出去的撤不回。确定打开吗？'

const replayCalls = (fetchMock: ReturnType<typeof mockApi>) => fetchMock.mock.calls.filter(([url]) => String(url) === REPLAY_URL)
const replayButton = () => screen.queryByRole('button', { name: '重算最近 30 天留给人的留言' })
const row = (action: string, reason: string) => ({ action, reason })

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
    expect(screen.getByText('原来会自己回的照旧；新增的部分只算出来记下，不发出去')).toBeInTheDocument()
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
    vi.spyOn(window, 'confirm').mockReturnValue(true)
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

describe('CommentAutoReplyPanel「重算最近 30 天留给人的留言」', () => {
  it('三档下面写明：开档也不碰投诉、退款、改订单', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(screen.getByText('开档下，投诉、退款、改订单的留言仍然只留给人。')).toBeInTheDocument()
  })

  it('已保存的是「关」时没有这个按钮 —— 页面上选了「开」但还没保存也不出现', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(replayButton()).not.toBeInTheDocument()

    await userEvent.click(option('开'))
    expect(option('开')).toBeChecked()
    expect(replayButton()).not.toBeInTheDocument()
  })

  it('没存过这一档的老客户也没有这个按钮', async () => {
    mockApi(STORED)
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(replayButton()).not.toBeInTheDocument()
  })

  it('演练：不用确认，点了就算；说明写的是只算不发；结果用大白话报数', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'dry_run' }, {
      body: {
        ok: true, mode: 'dry_run', scanned: 5,
        rows: [
          row('planned', 'price_from_catalog'), row('planned', 'dm_only'),
          row('skipped', 'handoff:refund'), row('skipped', 'handoff:own_booking_issue'), row('skipped', 'handoff:refund'),
        ],
      },
    })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    expect(replayButton()).toBeInTheDocument()
    expect(screen.getByText('只算不发，结果记在下面的留言记录里')).toBeInTheDocument()
    expect(screen.queryByText(/会真的发出去/)).not.toBeInTheDocument()

    await userEvent.click(replayButton()!)

    await waitFor(() => expect(document.body.textContent).toContain('处理了 5 条 · 打算发 2 条 · 跳过 3 条'))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(replayCalls(fetchMock)).toHaveLength(1)
    const [, init] = replayCalls(fetchMock)[0]
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ days: 30 })
    expect(document.body.textContent).toContain('跳过的原因：退款，只留给人 2 条、说的是自己的订单或付款，只留给人 1 条')
    expect(document.body.textContent).not.toMatch(/已发 \d+ 条/)
  })

  it('开：说明写的是会真的发出去；点了先问，取消就什么都不发', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'live' }, { body: { ok: true, mode: 'live', scanned: 0, rows: [] } })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    expect(screen.getByText('会真的发出去：只补 7 天内、主页还没回过的留言')).toBeInTheDocument()
    expect(screen.queryByText('只算不发，结果记在下面的留言记录里')).not.toBeInTheDocument()

    await userEvent.click(replayButton()!)

    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/会真的发出去/)
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/撤不回/)
    expect(replayCalls(fetchMock)).toHaveLength(0)
    expect(document.body.textContent).not.toContain('处理了')
  })

  it('开：确认之后才发；报已发、没发成、跳过几条，跳过原因都是中文', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'live' }, {
      body: {
        ok: true, mode: 'live', scanned: 10,
        rows: [
          row('sent', 'price_from_catalog'), row('sent', 'dm_only'), row('failed', 'dm_only'),
          row('skipped', 'too_old'), row('skipped', 'too_old'), row('skipped', 'page_already_replied'),
          row('skipped', 'reply_check_failed'), row('skipped', 'handoff:complaint'), row('skipped', 'plan_changed'),
          row('skipped', 'some_new_reason'),
        ],
      },
    })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    await userEvent.click(replayButton()!)

    await waitFor(() => expect(document.body.textContent).toContain('处理了 10 条 · 已发 2 条 · 没发成 1 条 · 跳过 7 条'))
    expect(replayCalls(fetchMock)).toHaveLength(1)
    expect(document.body.textContent).toContain(
      '跳过的原因：超过 7 天 2 条、主页已回过 1 条、没法确认主页回没回过 1 条、投诉，只留给人 1 条、和演练时算的不一样，已跳过 1 条、其他原因 1 条',
    )
    // 接口里的英文原因代号一个都不该漏到页面上。
    expect(document.body.textContent).not.toMatch(/too_old|page_already_replied|reply_check_failed|handoff|plan_changed|some_new_reason/)
  })

  it('开：还没演练过的留言被跳过时，用中文说要先在演练档重算一次', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockApi({ ...STORED, auto_answer_mode: 'live' }, {
      body: {
        ok: true, mode: 'live', scanned: 3,
        rows: [row('skipped', 'no_dry_run_plan'), row('skipped', 'no_dry_run_plan'), row('sent', 'dm_only')],
      },
    })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    await userEvent.click(replayButton()!)

    await waitFor(() => expect(document.body.textContent).toContain('跳过的原因：还没演练过，先在演练档重算一次 2 条'))
    expect(document.body.textContent).not.toMatch(/no_dry_run_plan|其他原因/)
  })

  it('接口拒绝（比如急停开着）时把原因显示出来，不显示成成功', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockApi({ ...STORED, auto_answer_mode: 'live' }, { status: 409, body: { error: 'Auto-answer is off for this client.' } })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    await userEvent.click(replayButton()!)

    expect(await screen.findByText(/重算失败：Auto-answer is off for this client\./)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('处理了')
  })
})

describe('CommentAutoReplyPanel 打开「开」之前先确认', () => {
  it('确认框里的每天上限和后台真正的上限是同一个数', () => {
    expect(LIVE_SAVE_CONFIRM).toContain(`每天最多 ${MAX_DMS_PER_24H} 条私信`)
  })

  it('选「开」点保存：先弹确认，原话一字不差；取消就什么都不存', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    await userEvent.click(option('开'))
    await userEvent.click(saveButton())

    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(confirmSpy).toHaveBeenCalledWith(LIVE_SAVE_CONFIRM)
    expect(patchCalls(fetchMock)).toHaveLength(0)
    // 选择还在，没有被悄悄存掉，也没有被悄悄改回去。
    expect(option('开')).toBeChecked()
    expect(saveButton()).toBeEnabled()
  })

  it('确认之后才存', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'dry_run' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    await userEvent.click(option('开'))
    await userEvent.click(saveButton())

    await waitFor(() => expect(patchCalls(fetchMock)).toHaveLength(1))
    expect(JSON.parse(String(patchCalls(fetchMock)[0][1]?.body))).toMatchObject({ auto_answer_mode: 'live' })
  })

  it.each([
    ['演练', 'off'],
    ['关', 'live'],
    ['演练', 'live'],
  ])('存成「%s」不用确认（原来是 %s）', async (label, was) => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: was })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    await userEvent.click(option(label))
    await userEvent.click(saveButton())

    await waitFor(() => expect(patchCalls(fetchMock)).toHaveLength(1))
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('已经是「开」的客户改别的设置再保存，不再问一遍', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'live' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    await userEvent.click(screen.getByRole('switch', { name: /自动隐藏垃圾评论/ }))
    await userEvent.click(saveButton())

    await waitFor(() => expect(patchCalls(fetchMock)).toHaveLength(1))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(JSON.parse(String(patchCalls(fetchMock)[0][1]?.body))).toMatchObject({ auto_answer_mode: 'live', auto_hide_spam: true })
  })

  it('档位已经是「开」、总开关是关着的：这次把总开关打开也要先确认', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = mockApi({ ...STORED, enabled: false, auto_answer_mode: 'live' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })

    // 总开关是页面上第一个开关。
    await userEvent.click(screen.getAllByRole('switch')[0])
    await userEvent.click(saveButton())

    expect(confirmSpy).toHaveBeenCalledWith(LIVE_SAVE_CONFIRM)
    expect(patchCalls(fetchMock)).toHaveLength(0)
  })
})

describe('CommentAutoReplyPanel 档位旁边的说明', () => {
  it('写明改档位最长要等一小时才生效', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(screen.getByText('改档位后最长要等一小时（下一轮）才生效。')).toBeInTheDocument()
  })

  it('私信开关的说明在三档下都是真话：关档不发任何私信', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' })
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(screen.getByText('「机器自己回留言」是「关」时，不发任何私信。「演练」「开」档下，打开它才允许给每条留言的人发一条私信（留言 7 天内）。')).toBeInTheDocument()
    expect(screen.queryByText(/对有购买意向的评论发私信引导/)).not.toBeInTheDocument()
  })

  const NO_CATALOG = '这个客户没有已发布的产品目录，机器只会发通用的客气话，答不了具体问题。'

  it('客户没有已发布的产品目录：「开」旁边写明机器答不了具体问题', async () => {
    mockApi({ ...STORED, auto_answer_mode: 'off' }, undefined, false)
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(screen.getByText(NO_CATALOG)).toBeInTheDocument()
    // 这句话挂在「开」这一档上，不在别的档上。
    expect(option('开').closest('label')?.textContent).toContain(NO_CATALOG)
    expect(option('演练').closest('label')?.textContent).not.toContain(NO_CATALOG)
    expect(option('关').closest('label')?.textContent).not.toContain(NO_CATALOG)
  })

  it.each([
    ['有目录', true],
    ['读不到有没有目录', null],
  ])('%s的时候不提这句', async (_what, published) => {
    mockApi({ ...STORED, auto_answer_mode: 'off' }, undefined, published)
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    expect(screen.queryByText(NO_CATALOG)).not.toBeInTheDocument()
  })

  it('保存之后这句还在（保存接口不带目录信息，不能因此把提示弄丢）', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const fetchMock = mockApi({ ...STORED, auto_answer_mode: 'off' }, undefined, false)
    render(<CommentAutoReplyPanel clientId={CLIENT_ID} />)
    await screen.findByRole('radiogroup', { name: '机器自己回留言' })
    await userEvent.click(option('演练'))
    await userEvent.click(saveButton())
    await waitFor(() => expect(patchCalls(fetchMock)).toHaveLength(1))
    await waitFor(() => expect(replayButton()).toBeInTheDocument())
    expect(screen.getByText(NO_CATALOG)).toBeInTheDocument()
  })
})
