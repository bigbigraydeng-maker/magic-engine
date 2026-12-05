// @vitest-environment jsdom
// The confirm button names YouTube Shorts only when this client's YouTube outlet is really connected,
// the click itself publishes (now mode) and at least one video was previewed (only previewed videos go
// public on that click). Scheduled mode never claims YouTube.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WeekPackApproval } from '../WeekPackApproval'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const REEL = '33333333-3333-4333-8333-333333333333'
const BOTH = '同意这一周（视频发 Facebook + YouTube Shorts）'

const PAGE = {
  success: true,
  enabled: true,
  reel_go_public: true,
  headline: '下一周可以批了',
  lines: ['Story「下一周」共 1 条，现在是草稿。'],
  posts_line: '图文尚未接入。',
  cadence_line: '周四出草稿，周五批，周一起按计划发。',
  message: null,
  card: {
    run_id: 'run-1', expected_decision_id: 'dec-1', fingerprint: 'f'.repeat(64),
    what: '同意按清单发布下周的 Story 和 Reel。', date: '2026-11-09 至 2026-11-15', display_scope: '下周 Story 1 条、Reel 1 条。',
    status_line: '等你点', confirm_enabled: true, decline_enabled: true, blocked_reason: null,
  },
  reels: [{ work_order_id: REEL, title: '一条视频' }],
  receipt_lines: [],
}

const PREVIEW = { mode: 'promote', preview_token: 'preview-token-123456', page_id: 'p', video_id: 'v', caption: 'c', first_comment: 'f' }

/** Preview the week's one video and mark it seen, as the person does before approving. */
async function previewTheReel() {
  fireEvent.click(await screen.findByRole('button', { name: '先预览' }))
  fireEvent.click(await screen.findByRole('button', { name: '我看过了' }))
}

type Outlet = { status: number; body: unknown } | 'network-error'

function stub(page: Record<string, unknown>, outlet: Outlet, status: { status: number; body: unknown } = { status: 200, body: { results: {} } }) {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url.includes('/youtube/status')) return { ok: status.status < 300, status: status.status, json: async () => status.body }
    if (url.endsWith('/youtube/outlet')) {
      if (outlet === 'network-error') throw new Error('offline')
      return { ok: outlet.status < 300, status: outlet.status, json: async () => outlet.body }
    }
    if (url.includes('/daily-list')) return { ok: false, status: 403, json: async () => ({}) }
    if (url.includes('/promote')) return { ok: true, status: 200, json: async () => PREVIEW }
    return { ok: true, status: 200, json: async () => page }
  }))
  return urls
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WeekPackApproval · YouTube wording', () => {
  it('connected outlet + click-publishes mode + a video previewed: the button names both platforms', async () => {
    const urls = stub(PAGE, { status: 200, body: { connected: true } })
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByRole('button', { name: BOTH })).toBeTruthy()
    expect(urls).toContain(`/api/clients/${CLIENT}/youtube/outlet`)
  })

  it('connected but no video previewed yet: nothing would go public on the click, so no YouTube promise', async () => {
    stub(PAGE, { status: 200, body: { connected: true } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it.each<[string, Outlet]>([
    ['not connected', { status: 200, body: { connected: false } }],
    ['outlet check forbidden', { status: 403, body: { error: 'Forbidden' } }],
    ['outlet check failed', { status: 502, body: { error: 'x' } }],
    ['outlet answer malformed', { status: 200, body: { connected: 'yes' } }],
    ['network error', 'network-error'],
  ])('%s: the button stays exactly 同意这一周, even after a preview', async (_name, outlet) => {
    stub(PAGE, outlet)
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
    expect(document.body.textContent).not.toContain('YouTube')
  })

  it('connected but no reels this week: no YouTube promise', async () => {
    stub({ ...PAGE, reels: [] }, { status: 200, body: { connected: true } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it('scheduled mode + connected: button never names YouTube, and the card says scheduled reels skip YouTube', async () => {
    stub({ ...PAGE, reel_scheduled: true }, { status: 200, body: { connected: true } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText('到点自动公开的视频只发 Facebook，YouTube Shorts 不跟着发（到点时没人点）。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it('scheduled mode + not connected: no YouTube line at all (other clients unchanged)', async () => {
    stub({ ...PAGE, reel_scheduled: true }, { status: 200, body: { connected: false } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText('下周的视频')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.body.textContent).not.toContain('YouTube')
  })

  it('connected + click-publishes mode: each video shows its newest YouTube result in plain words', async () => {
    const text = '上传前检查没过：画面上没有价格，没传也没发'
    const urls = stub(PAGE, { status: 200, body: { connected: true } }, { status: 200, body: { results: { [REEL]: { status: 'blocked', text } } } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText(`YouTube：${text}`)).toBeTruthy()
    expect(urls).toContain(`/api/clients/${CLIENT}/youtube/status?workOrderIds=${REEL}`)
    expect(screen.getByRole('button', { name: '刷新 YouTube 结果' })).toBeTruthy()
  })

  it('the YouTube result cannot be read (e.g. not a global admin): no YouTube line, the card is unchanged', async () => {
    stub(PAGE, { status: 200, body: { connected: true } }, { status: 403, body: { error: 'Forbidden' } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.body.textContent).not.toContain('YouTube：')
  })

  it.each([
    ['not connected', PAGE, { connected: false }],
    ['scheduled mode', { ...PAGE, reel_scheduled: true }, { connected: true }],
  ] as const)('%s: the YouTube result is never read', async (_name, page, outlet) => {
    const urls = stub(page, { status: 200, body: outlet })
    render(<WeekPackApproval clientId={CLIENT} />)
    await screen.findByText('下一周可以批了')
    await new Promise((r) => setTimeout(r, 0))
    expect(urls.some((u) => u.includes('/youtube/status'))).toBe(false)
  })
})
