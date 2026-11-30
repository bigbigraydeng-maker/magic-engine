/**
 * 2026-11-30：PM 点「确认」改预算，后端 19 秒后改成了，页面没有任何反应。
 * 这里盯住四件事：点了马上有「处理中」、结果写出来、没回音不装死、刷新后说的是同一件事。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HeldCards } from '../HeldCards'

const CLIENT = 'client-1'
const RUN = '40000000-0000-4000-8000-000000001111'
const WHAT = '把广告组 测试组 的日预算从 200.00 调到 160.00（-20%）'
const DONE = { state: 'done', line: '每天从 200.00 改到 160.00，Meta 读回 160.00。' }

function card(over: Record<string, unknown> = {}) {
  return {
    runId: RUN,
    expectedDecisionId: '22222222-2222-4222-8222-222222222222',
    fingerprint: 'a'.repeat(64),
    what: WHAT,
    account: '已登记的广告账户',
    amount: '从 200.00 调到 160.00（-20%）',
    date: '确认之后才改',
    scope: '只改这一个广告组的日预算',
    expiresLabel: '请在 11月30日 23:08（新西兰时间）前点。过了要重新出一张。',
    status: 'waiting',
    statusLine: '还没人点。',
    confirmEnabled: true,
    declineEnabled: true,
    blockedReason: null,
    ...over,
  }
}

const settled = (over: Record<string, unknown> = {}) =>
  card({ status: 'confirmed', confirmEnabled: false, declineEnabled: false, statusLine: '已改。', ...over })

interface Answer { status?: number; body?: unknown; afterMs?: number; fail?: boolean }

/** A server the test can change mid-way: `list` is what a refresh would read right now. */
function server(list: unknown[], post: Answer) {
  const state = { list, listFails: false, posts: 0 }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') {
      if (state.listFails) throw new TypeError('network')
      return { ok: true, status: 200, json: async () => ({ cards: state.list }) }
    }
    state.posts += 1
    if (post.afterMs) await new Promise((r) => setTimeout(r, post.afterMs))
    if (post.fail) throw new TypeError('network')
    const status = post.status ?? 200
    return { ok: status < 400, status, json: async () => post.body }
  }))
  return state
}

async function tick(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

async function open(props: Partial<Parameters<typeof HeldCards>[0]> = {}) {
  const view = render(<HeldCards clientId={CLIENT} {...props} />)
  await tick()
  return view
}

const confirmButton = () => screen.getByRole('button', { name: '确认' })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('点「确认」之后页面要有反应', () => {
  it('慢请求 20 秒：马上变「处理中」、两个按钮都点不了、连点只发一次，回来后写出读回的新数', async () => {
    const s = server([card()], { afterMs: 20_000, body: { ...settled(), wroteMeta: true } })
    await open()
    const button = confirmButton()
    fireEvent.click(button)
    fireEvent.click(button)
    await tick()
    expect(screen.getByRole('button', { name: '处理中…' })).toBeDisabled()
    // 第一个「不做」是分类按钮，最后一个才是卡上的
    expect(screen.getAllByRole('button', { name: '不做' }).at(-1)).toBeDisabled()
    expect(screen.getByText(/正在处理，一般要 20 秒左右/)).toBeInTheDocument()

    await tick(19_000)
    expect(screen.getByRole('button', { name: '处理中…' })).toBeDisabled()
    expect(screen.getByText('已等 19 秒')).toBeInTheDocument()
    expect(screen.queryByText('已改好')).not.toBeInTheDocument()

    s.list = [settled({ budgetOutcome: DONE, statusLine: DONE.line })]
    await tick(1_500)
    expect(screen.getByText('已改好')).toBeInTheDocument()
    expect(screen.getAllByText(DONE.line).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^(确认|处理中…)$/ })).not.toBeInTheDocument()
    expect(s.posts).toBe(1)
  })

  it('同一帧里连点两次也只发一次请求', async () => {
    const s = server([card()], { afterMs: 5_000, body: settled() })
    await open()
    const button = confirmButton()
    act(() => { button.click(); button.click() })
    await tick(100)
    expect(s.posts).toBe(1)
  })

  it('处理中切到别的分类再切回来，还是「处理中」，不能再点', async () => {
    const s = server([card()], { afterMs: 20_000, body: settled() })
    await open()
    fireEvent.click(confirmButton())
    await tick(1_000)
    fireEvent.click(screen.getByRole('button', { name: /^已过期/ }))
    fireEvent.click(screen.getByRole('button', { name: /^待确认/ }))
    expect(screen.getByRole('button', { name: '处理中…' })).toBeDisabled()
    expect(s.posts).toBe(1)
  })

  it('处理中页面别处触发重读，卡不会从眼前消失', async () => {
    const s = server([card()], { afterMs: 20_000, body: settled() })
    const view = await open()
    fireEvent.click(confirmButton())
    s.list = [settled({ budgetOutcome: { state: 'working', line: '正在改' } })]
    view.rerender(<HeldCards clientId={CLIENT} refreshKey={1} />)
    await tick(1_000)
    expect(screen.getByText(/正在处理，一般要 20 秒左右/)).toBeInTheDocument()
  })

  it('服务端没写成：写出没改成和原因，不显示已改好', async () => {
    const s = server([card()], { body: { ...settled({ statusLine: '这次没有改。' }), wroteMeta: false } })
    await open()
    s.list = [settled({ budgetOutcome: { state: 'failed', line: '原因：这次没有改。' } })]
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByRole('alert')).toHaveTextContent('没有确认改成原因：这次没有改。')
    expect(screen.queryByText('已改好')).not.toBeInTheDocument()
  })

  it('结果回来了、但重读列表失败：照样写出结果', async () => {
    const s = server([card()], { body: { ...settled(), wroteMeta: true } })
    await open()
    s.listFails = true
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByText('已改好')).toBeInTheDocument()
  })

  it('没写成、重读列表也失败：写没改成，绝不写已改好', async () => {
    const s = server([card()], { body: { ...settled({ statusLine: '这次没有改。' }), wroteMeta: false } })
    await open()
    s.listFails = true
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByRole('alert')).toHaveTextContent('没有确认改成原因：这次没有改。')
    expect(screen.queryByText('已改好')).not.toBeInTheDocument()
  })

  it('先报「写到一半」、后来查到改好了：红字不留在绿色结果下面', async () => {
    const s = server([card()], { status: 409, body: { error: '上次写到一半，没有再写一次。' } })
    await open()
    s.list = [settled({ budgetOutcome: { state: 'working', line: '正在改' } })]
    fireEvent.click(confirmButton())
    await tick()
    s.list = [settled({ budgetOutcome: DONE })]
    await tick(3_000)
    expect(screen.getByText('已改好')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('上次写到一半')
  })

  it('重新点一次：上一次的红字先清掉，处理中不同时摆两个结论', async () => {
    const s = server([card()], { status: 409, body: { error: '预算快照过期，没有改。' }, afterMs: 1_000 })
    await open()
    fireEvent.click(confirmButton())
    await tick(1_000)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(s.posts).toBe(2)
  })

  it('被拒绝（409）：写出原因，按钮恢复可点', async () => {
    server([card()], { status: 409, body: { error: '预算快照过期，没有改。' } })
    await open()
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByRole('alert')).toHaveTextContent('预算快照过期，没有改。')
    expect(confirmButton()).toBeEnabled()
  })

  it('200 里带的是拒绝原因：也要写出来，不能没反应', async () => {
    server([card()], { status: 200, body: { error: '这张卡已经有结果了，没有再改日预算。', status: 'done' } })
    await open()
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByRole('alert')).toHaveTextContent('这张卡已经有结果了')
  })
})

describe('请求没回音', () => {
  it('断线但后端其实改成了：去查，查到写出新数', async () => {
    const s = server([card()], { fail: true })
    await open()
    fireEvent.click(confirmButton())
    await tick()
    expect(screen.getByText(/没收到回音，正在查有没有改成/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '确认' })).not.toBeInTheDocument()
    s.list = [settled({ budgetOutcome: { state: 'working', line: '正在改' } })]
    await tick(3_000)
    expect(screen.getByText(/没收到回音，正在查有没有改成/)).toBeInTheDocument()
    s.list = [settled({ budgetOutcome: DONE })]
    await tick(3_000)
    expect(screen.getByText('已改好')).toBeInTheDocument()
    expect(screen.getByText(DONE.line)).toBeInTheDocument()
  })

  it.each([
    ['断线', { fail: true }],
    ['500', { status: 500, body: { error: '确认卡暂时处理不了。' } }],
    ['502 网页', { status: 502, body: '<html>' }],
    ['回来的内容读不懂', { status: 200, body: { hello: 1 } }],
  ] as Array<[string, Answer]>)('%s：查了 45 秒卡还在等 → 说清楚，按钮恢复', async (_name, answer) => {
    server([card()], answer)
    await open()
    fireEvent.click(confirmButton())
    await tick(46_000)
    expect(screen.getByRole('alert')).toHaveTextContent('没收到结果，这张卡还在等你点')
    expect(confirmButton()).toBeEnabled()
  })

  it('连列表也查不到：说查不到，不说成功也不说失败', async () => {
    const s = server([card()], { fail: true })
    await open()
    s.listFails = true
    fireEvent.click(confirmButton())
    await tick(46_000)
    expect(screen.getByText(/暂时查不到有没有改成/)).toBeInTheDocument()
    expect(screen.queryByText('已改好')).not.toBeInTheDocument()
  })
})

describe('刷新页面后说的是同一件事', () => {
  it('已改好的卡：不再写「还没开始做」，待确认数是 0', async () => {
    server([settled({ budgetOutcome: DONE, statusLine: DONE.line })], {})
    const onWaitingCount = vi.fn()
    await open({ onWaitingCount })
    expect(screen.getByText('已改好')).toBeInTheDocument()
    expect(screen.getByText(DONE.line)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('还没开始做')
    expect(onWaitingCount).toHaveBeenLastCalledWith(0)
  })

  it('改到一半刷新：写「正在改」，并自己查到结果', async () => {
    const s = server([settled({ budgetOutcome: { state: 'working', line: '正在改，还没拿到 Meta 的结果。' } })], {})
    await open()
    expect(screen.getByText('正在改')).toBeInTheDocument()
    s.list = [settled({ budgetOutcome: DONE })]
    await tick(3_000)
    expect(screen.getByText('已改好')).toBeInTheDocument()
  })

  it('列表第一次就读不到：说读不到，不会一直「正在读取」', async () => {
    const s = server([], {})
    s.listFails = true
    await open()
    expect(screen.getByText('确认卡读不出来。请刷新页面。')).toBeInTheDocument()
  })
})

describe('出卡后带人去那张卡', () => {
  it('滚到那张卡，写「还没改，点确认才会改」，每次请求只滚一次', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    server([card()], {})
    const view = await open({ focus: { runId: RUN, nonce: 1 } })
    await tick()
    expect(screen.getByText(/还没改。点下面的「确认」才会改/)).toBeInTheDocument()
    expect(scroll).toHaveBeenCalledTimes(1)
    expect((scroll.mock.instances[0] as unknown as HTMLElement).id).toBe(`confirmation-card-${RUN}`)
    fireEvent.click(screen.getByRole('button', { name: /^已过期/ }))
    fireEvent.click(screen.getByRole('button', { name: /^待确认/ }))
    expect(scroll).toHaveBeenCalledTimes(1)
    view.rerender(<HeldCards clientId={CLIENT} focus={{ runId: RUN, nonce: 2 }} />)
    await tick()
    expect(scroll).toHaveBeenCalledTimes(2)
  })

  it('新卡还没进列表：等重读出来再滚过去', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const s = server([], {})
    const view = await open()
    s.list = [card()]
    view.rerender(<HeldCards clientId={CLIENT} refreshKey={1} focus={{ runId: RUN, nonce: 1 }} />)
    await tick()
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(confirmButton()).toBeEnabled()
  })
})
