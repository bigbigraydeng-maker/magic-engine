// @vitest-environment jsdom
// The confirm button names YouTube Shorts only when this client's YouTube outlet is really connected, a Short can
// pass every gate (the long-video link has a record source), the click itself publishes (now mode) and at least one
// previewed video would really turn public on that click — on YouTube only a video whose private copy already has its
// documentary linked in Studio, so the button counts those. Scheduled mode (PM 2026-12-07 「跟」): the click also nods
// YouTube for the ticked videos; the button counts the ones that follow at the hour as things stand, and each ticked
// video says whether it follows and, if not, which step is missing.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WeekPackApproval } from '../WeekPackApproval'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const REEL = '33333333-3333-4333-8333-333333333333'
const BOTH = '同意这一周（视频发 Facebook，其中 1 条同时发 YouTube Shorts）'
const READY = { connected: true, long_video_record_ready: true }
const PENDING_LINE = 'YouTube Shorts：挂没挂纪录片的记录现在读不到，这次点「同意这一周」只发 Facebook，YouTube 一条都不会公开。'
const STUDIO = 'https://studio.youtube.com/video/abcdefghijk/edit'
const LINKED = { status: 200, body: { tasks: [{ workOrderId: REEL, title: '一条视频', state: 'linked', what: '已挂好', how: null, href: STUDIO }] } }
const NEEDS_LINK = { status: 200, body: { tasks: [{ workOrderId: REEL, title: '一条视频', state: 'needs_link', what: '「一条视频」要挂纪录片 harbour-after-dark', how: '在工作室把相关视频设成这一集', href: STUDIO }] } }
const UPLOADED = { status: 200, body: { results: { [REEL]: { text: '已私享上传，等在 YouTube 工作室挂纪录片', at: null, title: '一条视频' } } } }

const FOLLOWS_RULE = '点同意＝勾上的视频到点 Facebook 真发出去之后，YouTube Shorts 跟着发；发前再核一遍检查，没过的、纪录片没挂好的照样不发。你撤掉哪条 Facebook，那条 YouTube 也不发。'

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

type StatusReply = { status: number; body: unknown }

function stub(page: Record<string, unknown>, outlet: Outlet, status: StatusReply | ((n: number) => Promise<StatusReply>) = UPLOADED, preview = PREVIEW, links: StatusReply = LINKED) {
  const urls: string[] = []
  let statusCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
    urls.push(url)
    if (url.includes('/youtube/status')) {
      const reply = typeof status === 'function' ? await status(++statusCalls) : status
      return { ok: reply.status < 300, status: reply.status, json: async () => reply.body }
    }
    if (url.endsWith('/youtube/long-video-link')) return { ok: links.status < 300, status: links.status, json: async () => links.body }
    if (url.endsWith('/youtube/stage')) {
      urls.push(`POST stage ${String((init as { body?: string } | undefined)?.body)}`)
      return { ok: true, status: 202, json: async () => ({ queued: true }) }
    }
    if (url.endsWith('/youtube/outlet')) {
      if (outlet === 'network-error') throw new Error('offline')
      return { ok: outlet.status < 300, status: outlet.status, json: async () => outlet.body }
    }
    if (url.includes('/daily-list')) return { ok: false, status: 403, json: async () => ({}) }
    if (url.includes('/promote')) return { ok: true, status: 200, json: async () => preview }
    if (init?.method === 'POST') urls.push('POST week-pack')
    return { ok: true, status: 200, json: async () => page }
  }))
  return urls
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WeekPackApproval · YouTube wording', () => {
  it('connected outlet + long video recorded + click-publishes mode + a video previewed: the button names both platforms', async () => {
    const urls = stub(PAGE, { status: 200, body: READY })
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByRole('button', { name: BOTH })).toBeTruthy()
    expect(urls).toContain(`/api/clients/${CLIENT}/youtube/outlet`)
    expect(document.body.textContent).not.toContain(PENDING_LINE)
  })

  it('connected but nothing records the long video yet: no YouTube promise on the button, one line says why', async () => {
    stub(PAGE, { status: 200, body: { connected: true, long_video_record_ready: false } })
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByText(PENDING_LINE)).toBeTruthy()
    expect(screen.getByRole('button', { name: '同意这一周' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it('a preview of a video already public on Facebook (only synced, never sent to YouTube) does not name YouTube', async () => {
    stub(PAGE, { status: 200, body: READY }, undefined, { ...PREVIEW, mode: 'sync_only' })
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it('connected but no video previewed yet: nothing would go public on the click, so no YouTube promise', async () => {
    stub(PAGE, { status: 200, body: READY })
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
    stub({ ...PAGE, reels: [] }, { status: 200, body: READY })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: BOTH })).toBeNull()
  })

  it('scheduled mode + connected: the card states the follow rule (FB really out first, checks again, revoked FB = no YouTube)', async () => {
    stub({ ...PAGE, reel_scheduled: true }, { status: 200, body: { connected: true } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText(FOLLOWS_RULE)).toBeTruthy()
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
    expect(urls).toContain(`/api/clients/${CLIENT}/youtube/status?recent=1&workOrderIds=${REEL}`)
    expect(screen.getByRole('button', { name: '刷新 YouTube 结果' })).toBeTruthy()
  })

  it('a video that already left the week list (went public, page reloaded) still shows its YouTube result with its title and time', async () => {
    const OLD = '44444444-4444-4444-8444-444444444444'
    const urls = stub({ ...PAGE, reels: [] }, { status: 200, body: { connected: true } }, {
      status: 200, body: { results: { [OLD]: { status: 'blocked', text: '上传前检查没过：已挂关联长视频，没传也没发', title: 'Harbour At Dusk', at: '2026-12-05T21:00:00.000Z' } } },
    })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText('最近 7 天 YouTube 那边：')).toBeTruthy()
    expect(document.body.textContent).toMatch(/Harbour At Dusk：上传前检查没过：已挂关联长视频，没传也没发（\d{2}-\d{2} \d{2}:\d{2}）/)
    expect(urls).toContain(`/api/clients/${CLIENT}/youtube/status?recent=1`)
  })

  it('a slow earlier read never overwrites a newer one', async () => {
    let releaseFirst: () => void = () => undefined
    const first = new Promise<void>((resolve) => { releaseFirst = resolve })
    stub(PAGE, { status: 200, body: { connected: true } }, async (n) => {
      if (n === 1) {
        await first
        return { status: 200, body: { results: { [REEL]: { status: 'staged', text: '旧的结果' } } } }
      }
      return { status: 200, body: { results: { [REEL]: { status: 'blocked', text: '新的结果' } } } }
    })
    render(<WeekPackApproval clientId={CLIENT} />)
    fireEvent.click(await screen.findByRole('button', { name: '刷新 YouTube 结果' }))
    expect(await screen.findByText('YouTube：新的结果')).toBeTruthy()
    releaseFirst()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText('YouTube：旧的结果')).toBeNull()
    expect(screen.getByText('YouTube：新的结果')).toBeTruthy()
  })

  it('after the confirm click the card says YouTube is still working on it, instead of showing a stale line as the answer', async () => {
    stub(PAGE, { status: 200, body: READY })
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    fireEvent.click(await screen.findByRole('button', { name: BOTH }))
    expect(await screen.findByText('已交给 YouTube 后台。结果要等它跑完，过一会儿点「刷新 YouTube 结果」看。')).toBeTruthy()
  })

  it('the YouTube result cannot be read (e.g. not a global admin): no YouTube line, the card is unchanged', async () => {
    stub(PAGE, { status: 200, body: { connected: true } }, { status: 403, body: { error: 'Forbidden' } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.body.textContent).not.toContain('YouTube：')
    expect(screen.queryByRole('button', { name: /先传私享版/ })).toBeNull()
  })

  it('a previewed video whose private copy still waits for its documentary: no YouTube promise, the card lists it with a Studio link', async () => {
    stub(PAGE, { status: 200, body: READY }, UPLOADED, PREVIEW, NEEDS_LINK)
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByText('YouTube 要先挂纪录片（1 条，挂好之前这几条点了也不会发 YouTube）：')).toBeTruthy()
    const link = screen.getByRole('link', { name: '打开 YouTube 工作室' })
    expect(link.getAttribute('href')).toBe(STUDIO)
    expect(document.body.textContent).toContain('在工作室把相关视频设成这一集')
    expect(screen.getByRole('button', { name: '同意这一周' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /YouTube Shorts）$/ })).toBeNull()
  })

  it.each([
    ['the link list cannot be read', { status: 403, body: { error: 'Forbidden' } }],
    ['the link list is malformed', { status: 200, body: { tasks: 'x' } }],
    ['the link points outside YouTube Studio', { status: 200, body: { tasks: [{ workOrderId: REEL, state: 'linked', href: 'https://example.com/x' }] } }],
  ])('%s: no film counts as linked, so the button does not name YouTube', async (_name, links) => {
    stub(PAGE, { status: 200, body: READY }, UPLOADED, PREVIEW, links)
    render(<WeekPackApproval clientId={CLIENT} />)
    await previewTheReel()
    expect(await screen.findByRole('button', { name: '同意这一周' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: /YouTube Shorts）$/ })).toBeNull()
    expect(screen.queryByRole('link', { name: '打开 YouTube 工作室' })).toBeNull()
  })

  it('a week video with no YouTube result yet can be sent for a private upload; the card says only we can see it', async () => {
    const urls = stub(PAGE, { status: 200, body: READY }, { status: 200, body: { results: {} } }, PREVIEW, { status: 200, body: { tasks: [] } })
    render(<WeekPackApproval clientId={CLIENT} />)
    fireEvent.click(await screen.findByRole('button', { name: '这周还有 1 条没传 YouTube：先传私享版（只有自己看得见）' }))
    expect(await screen.findByText('已交给 YouTube 后台私享上传（只有自己看得见）。传好后这里会列出要挂哪一集纪录片。')).toBeTruthy()
    expect(urls).toContain(`POST stage ${JSON.stringify({ workOrderId: REEL })}`)
    expect(urls.some((u) => u.startsWith('POST week-pack'))).toBe(false)
  })

  it('a week video that already has a YouTube result is not offered for another upload', async () => {
    stub(PAGE, { status: 200, body: READY })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText('YouTube：已私享上传，等在 YouTube 工作室挂纪录片')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /先传私享版/ })).toBeNull()
  })

  it.each([
    ['not connected', PAGE, { connected: false }],
    // The week video list is refused here (403), so there is no video to ask YouTube about yet.
    ['scheduled mode before its video list is read', { ...PAGE, reel_scheduled: true }, { connected: true }],
  ] as const)('%s: the YouTube result is never read', async (_name, page, outlet) => {
    const urls = stub(page, { status: 200, body: outlet })
    render(<WeekPackApproval clientId={CLIENT} />)
    await screen.findByText('下一周可以批了')
    await new Promise((r) => setTimeout(r, 0))
    expect(urls.some((u) => u.includes('/youtube/status'))).toBe(false)
  })
})

describe('WeekPackApproval · scheduled mode: which ticked videos YouTube follows at the hour (PM 2026-12-07 「跟」)', () => {
  const OTHER = '44444444-4444-4444-8444-444444444444'
  const BLOCKED = '55555555-5555-4555-8555-555555555555'
  const item = (id: string, title: string, over: Record<string, unknown> = {}) => ({
    work_order_id: id, title, publish_on: '2026-12-14', caption: 'c', first_comment: 'f', fact_summary: null,
    fingerprint: `fp-${id}`, selectable: true, blocked_reason: null, default_checked: true, note: null, video_path: null, ...over,
  })
  const LIST = { switch_on: true, publish_hour: 18, items: [item(REEL, 'Train film'), item(OTHER, 'Floor film'), item(BLOCKED, 'Blocked film', { selectable: false, fingerprint: null, blocked_reason: '核对没过', default_checked: false })] }

  function stubScheduled(status: StatusReply, links: StatusReply, outlet = { connected: true }) {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      if (url.includes('/youtube/status')) return { ok: status.status < 300, status: status.status, json: async () => status.body }
      if (url.endsWith('/youtube/long-video-link')) return { ok: links.status < 300, status: links.status, json: async () => links.body }
      if (url.endsWith('/youtube/outlet')) return { ok: true, status: 200, json: async () => outlet }
      if (url.includes('/daily-list')) return { ok: true, status: 200, json: async () => LIST }
      return { ok: true, status: 200, json: async () => ({ ...PAGE, reel_scheduled: true }) }
    }))
    return urls
  }
  const task = (id: string, state: string) => ({ workOrderId: id, title: 't', state, what: state === 'needs_link' ? '要挂' : null, how: null, href: STUDIO })

  it('a linked video follows, an unlinked one says what is missing, the button counts only the followers', async () => {
    const urls = stubScheduled(
      { status: 200, body: { results: { [REEL]: { status: 'staged', text: '已私享上传' }, [OTHER]: { status: 'staged', text: '已私享上传' } } } },
      { status: 200, body: { tasks: [task(REEL, 'linked'), task(OTHER, 'needs_link')] } },
    )
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周（视频 2 条，其中 1 条到点同时发 YouTube）' })).toBeTruthy()
    expect(screen.getByText('YouTube 到点跟着发（发前再核一遍检查）')).toBeTruthy()
    expect(screen.getByText('YouTube 现在不跟：纪录片还没挂好，到点前挂好才跟着发')).toBeTruthy()
    // Only this week's videos are asked about.
    expect(urls.some((u) => u.includes('/youtube/status') && u.includes(REEL) && u.includes(OTHER))).toBe(true)
  })

  it('a video not ticked, or blocked from approval, gets no YouTube line and is not counted', async () => {
    stubScheduled(
      { status: 200, body: { results: { [REEL]: { status: 'staged', text: 'x' }, [OTHER]: { status: 'staged', text: 'x' }, [BLOCKED]: { status: 'staged', text: 'x' } } } },
      { status: 200, body: { tasks: [task(REEL, 'linked'), task(OTHER, 'linked'), task(BLOCKED, 'linked')] } },
    )
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周（视频 2 条，其中 2 条到点同时发 YouTube）' })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('checkbox')[1])
    expect(await screen.findByRole('button', { name: '同意这一周（视频 1 条，其中 1 条到点同时发 YouTube）' })).toBeTruthy()
    expect(screen.getAllByText('YouTube 到点跟着发（发前再核一遍检查）')).toHaveLength(1)
  })

  it('no private copy yet / stopped at staging / already public: each says why it does not follow, count 0', async () => {
    stubScheduled(
      { status: 200, body: { results: { [OTHER]: { status: 'blocked', text: '上传前检查有 1 项没过：「标题对得上画面」，YouTube 没传也没发；Facebook 照常' } } } },
      { status: 200, body: { tasks: [] } },
    )
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周（视频 2 条，其中 0 条到点同时发 YouTube）' })).toBeTruthy()
    expect(screen.getByText('YouTube 现在不跟：还没传私享版（每天早上自动补传），传好、挂好纪录片才跟')).toBeTruthy()
    expect(screen.getByText('YouTube 现在不跟：上传前检查有 1 项没过：「标题对得上画面」，YouTube 没传也没发；Facebook 照常')).toBeTruthy()
  })

  it('YouTube results cannot be read: no count on the button and no per-video guess; one line says so', async () => {
    stubScheduled({ status: 403, body: {} }, { status: 200, body: { tasks: [] } })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByText('每条视频 YouTube 那边走到哪了现在读不到，所以这里不说哪几条会跟；到点照样再核一遍，过了才发。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '同意这一周（视频 2 条）' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('YouTube 现在不跟')
  })

  it('YouTube not connected: nothing about YouTube, the button is as before', async () => {
    const urls = stubScheduled({ status: 200, body: { results: {} } }, { status: 200, body: { tasks: [] } }, { connected: false } as { connected: boolean })
    render(<WeekPackApproval clientId={CLIENT} />)
    expect(await screen.findByRole('button', { name: '同意这一周（视频 2 条）' })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.body.textContent).not.toContain('YouTube')
    expect(urls.some((u) => u.includes('/youtube/status'))).toBe(false)
  })
})
