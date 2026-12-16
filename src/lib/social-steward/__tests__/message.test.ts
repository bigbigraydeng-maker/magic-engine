/**
 * 社媒总管每天早上那一条：只写必须 PM 本人做的事，没有就一句「今天不用你动手」；归 AI 办的进回执、不进消息；读不到照实说。
 */
import { describe, expect, it } from 'vitest'
import { STEWARD_MESSAGE_MAX, buildAgentItems, buildStewardMessage, capMessage } from '../message'
import type { StewardClientFacts, StewardFilm, StewardYouTube } from '../types'

const APP = 'https://app.magicengine.com.au'
/** 新西兰 12-07 周一 07:25 */
const MON = new Date('2026-12-06T18:25:00Z')
/** 新西兰 12-11 周五 09:00 */
const FRI = new Date('2026-12-10T20:00:00Z')
/** 新西兰 12-12 周六 09:00 */
const SAT = new Date('2026-12-11T20:00:00Z')
const CARD_HREF = `${APP}/dashboard/clients/client-a/daily-plan?tab=overview#approve-week`
const CONNECT_HREF = `${APP}/dashboard/clients/client-a/settings?tab=connect&section=social-connections`
const REVIEW_HREF = `${APP}/dashboard/factory?client=client-a`
const IMG = `${APP}/dashboard/clients/client-a/daily-plan`
const CARD = { week_start: '2026-12-14', week_end: '2026-12-20', approve_on: '2026-12-11', approve_weekday: 5, href: CARD_HREF }

function film(over: Partial<StewardFilm>): StewardFilm {
  return { work_order_id: 'wo', title: 'Film', scheduled_on: null, state: 'not_uploaded', text: '', since: null, studio_href: null, ...over }
}

function yt(over: Partial<Extract<StewardYouTube, { state: 'on' }>> = {}): StewardYouTube {
  return { state: 'on', connected: true, card_mode: 'now', films: [], truncated: false, hour_runs: [], ...over }
}

function facts(over: Partial<StewardClientFacts> = {}): StewardClientFacts {
  return {
    client_id: 'client-a',
    client_name: 'Demo Client',
    review: { pending: 0, capped: false, href: REVIEW_HREF, by: 'pm' },
    week_card: { state: 'open', ...CARD },
    youtube: yt(),
    platform_asks: [],
    broken_station: null,
    ...over,
  }
}

const review = (pending: number, by: 'agent' | 'pm', capped = false) => ({ pending, capped, href: REVIEW_HREF, by })
const issue = (over: Record<string, unknown> = {}) => ({ plan_id: 'p1', dates: ['2026-12-24'], what: '这份方案还没开始审', how: '把帖子审完', ...over })
const images = (issues: ReturnType<typeof issue>[], practice = false) => ({ state: 'on' as const, practice, issues, href: IMG })
const lines = (text: string) => text.split('\n')
const NOTHING = '社媒总管｜12-07 周一：今天不用你动手'

describe('🔴 没有必须他本人做的事 → 整条就一句「今天不用你动手」', () => {
  it('什么事都没有', () => {
    expect(buildStewardMessage([facts()], MON, 'unused')).toBe(NOTHING)
  })

  it.each<[string, Partial<StewardClientFacts>]>([
    ['客户开着 AI 审片，片再多也是 AI 审', { review: review(50, 'agent', true) }],
    ['图文还没审、被拦下、只演练', { image_posts: images([issue(), issue({ plan_id: 'p2', what: '离另一条太近' })], true) }],
    ['图文那一块读不到（AI 去查）', { image_posts: 'unread' }],
    ['YouTube 片名对不上纪录片，设计上就不发', { youtube: yt({ films: [film({ state: 'stopped', text: '对不上纪录片' })] }) }],
    ['昨天到点的片 YouTube 没跟上', { youtube: yt({ hour_runs: [{ work_order_id: 'a', title: 'A', followed: false, text: '没跟', at: '2026-12-06T05:00:00Z' }] }) }],
    ['片还没传、刚传好、在传', { youtube: yt({ films: [film({}), film({ state: 'uploading' }), film({ state: 'needs_link', since: new Date(MON.getTime() - 2 * 3_600_000).toISOString() })] }) }],
    ['平台状态要核（未知、快到期）', { platform_asks: [{ label: 'Facebook', word: '未知', ask: 'agent_check' }] }],
    ['社媒线自测断了', { broken_station: '第 2 站「出片」' }],
    ['周卡已点同意', { week_card: { state: 'agreed', ...CARD } }],
    ['没绑 YouTube、周卡总闸关着', { youtube: { state: 'no_channel' }, week_card: { state: 'off' } }],
  ])('%s', (_name, over) => {
    expect(buildStewardMessage([facts(over)], MON, 'unused')).toBe(NOTHING)
  })
})

describe('必须他本人做的四种', () => {
  it('审片：只有客户没开 AI 审片时才算他的，带直达链接', () => {
    const text = buildStewardMessage([facts({ review: review(3, 'pm') })], MON, 'unused')
    expect(lines(text)).toEqual(['社媒总管｜12-07 周一：今天要你做 1 件事', `1. 审片：3 条等你审 → ${REVIEW_HREF}`])
    expect(buildStewardMessage([facts({ review: review(50, 'pm', true) })], MON, 'unused')).toContain('50 条以上等你审')
  })

  it('点周卡：批卡日当天才提；过了还没点写明哪天就该点；点过、选了先不发不提', () => {
    expect(lines(buildStewardMessage([facts()], FRI, 'unused'))).toEqual([
      '社媒总管｜12-11 周五：今天要你做 1 件事',
      `1. 点周卡：下一周（12-14～12-20）的周卡今天该点了 → ${CARD_HREF}`,
    ])
    expect(buildStewardMessage([facts()], SAT, 'unused')).toContain('的周卡周五 12-11 就该点了，还没点')
    // 那一周已经开始：点了也来不及，不再催
    expect(buildStewardMessage([facts()], new Date('2026-12-13T20:00:00Z'), 'unused')).toContain('今天不用你动手')
    for (const state of ['agreed', 'declined'] as const) {
      expect(buildStewardMessage([facts({ week_card: { state, ...CARD } })], FRI, 'unused')).toContain('今天不用你动手')
    }
  })

  it('YouTube 跟着周卡走的客户：写明不点会怎样；不跟的不写', () => {
    expect(buildStewardMessage([facts({ youtube: yt({ card_mode: 'scheduled' }) })], FRI, 'unused')).toContain('今天该点了；不点，那一周的片 YouTube 不会跟着发 →')
    expect(buildStewardMessage([facts({ youtube: { state: 'no_channel' } })], FRI, 'unused')).not.toContain('YouTube')
  })

  it('平台授权真断了 → 请他重新连，带设置页链接', () => {
    const text = buildStewardMessage([facts({ platform_asks: [{ label: 'Facebook', word: '要处理', ask: 'pm_reconnect' }] })], MON, 'unused')
    expect(lines(text)).toEqual([
      '社媒总管｜12-07 周一：今天要你做 1 件事',
      `1. 重新连一次 Facebook：授权断了或权限不全，要用能管理这个账号的人登录，AI 代替不了 → ${CONNECT_HREF}`,
    ])
  })

  it('私享版传好超过 14 小时还没挂纪录片 → 开着电脑和 Chrome', () => {
    const old = film({ state: 'needs_link', since: new Date(MON.getTime() - 15 * 3_600_000).toISOString() })
    const text = buildStewardMessage([facts({ youtube: yt({ films: [old] }) })], MON, 'unused')
    expect(text).toContain('1. 开着电脑和 Chrome：1 条片私享版传好超过 14 小时还没挂上纪录片')
  })

  it('多个客户：每件事带客户名；AI 的事照样不进来', () => {
    const b = facts({ client_id: 'client-b', client_name: 'Second', review: review(1, 'pm') })
    const text = buildStewardMessage([facts({ review: review(9, 'agent') }), b], MON, 'unused')
    expect(lines(text)).toHaveLength(2)
    expect(text).toContain('1. 审片（Second）：1 条等你审')
  })
})

describe('🔴 读不到照实说，不说成「今天不用你动手」', () => {
  it('可能藏着他的事的三块读不到 → 第一行说没读到几项，下面逐项列，带能点的链接', () => {
    const text = buildStewardMessage([facts({ review: 'unread', week_card: 'unread', youtube: 'unread' })], MON, 'unused')
    expect(lines(text)).toEqual([
      '社媒总管｜12-07 周一：读到的部分没有要你动手的，有 3 项今天没读到',
      '',
      '今天没读到（不代表没有）：',
      `· 有没有片要你审 → ${REVIEW_HREF}`,
      `· 周卡该不该点 → ${CARD_HREF}`,
      '· 纪录片挂没挂好',
    ])
  })

  it('有事要做、又有读不到的 → 两样都写', () => {
    const text = buildStewardMessage([facts({ review: review(2, 'pm'), week_card: 'unread' })], MON, 'unused')
    expect(lines(text)[0]).toContain('今天要你做 1 件事')
    expect(text).toContain('· 周卡该不该点')
  })
})

describe('归 AI 办的事：一件不丢，写进回执', () => {
  const items = (over: Partial<StewardClientFacts>) => buildAgentItems([facts(over)])

  it('没事就是空；归 PM 的不重复算给 AI', () => {
    expect(items({})).toEqual([])
    expect(items({ review: review(3, 'pm'), platform_asks: [{ label: 'Facebook', word: '要处理', ask: 'pm_reconnect' }] })).toEqual([])
  })

  it('AI 审的片、图文逐件带最早的日子、要核的平台、断的站', () => {
    const got = items({
      review: review(17, 'agent'),
      image_posts: images([issue({ dates: ['2026-12-24', '2026-12-26'] }), issue({ plan_id: '*', dates: [], what: '系统出错了' })]),
      platform_asks: [{ label: 'Facebook', word: '未知', ask: 'agent_check' }],
      broken_station: '第 2 站「出片」',
    })
    expect(got.map((i) => [i.kind, i.what, i.due])).toEqual([
      ['film_review', '17 条片等 AI 审', null],
      ['image_post', '图文 12-24、12-26：这份方案还没开始审', '2026-12-24'],
      ['image_post', '图文：系统出错了', null],
      ['platform_check', 'Facebook：未知', null],
      ['station_broken', '社媒线自测断在第 2 站「出片」', null],
    ])
    expect(got.every((i) => i.client_id === 'client-a' && i.client_name === 'Demo Client' && i.how !== '')).toBe(true)
  })

  it('YouTube 被拦下的、昨天没跟上的逐条带原因；跟上了的不算', () => {
    const got = items({ youtube: yt({
      films: [film({ title: 'Blocked', state: 'stopped', text: '对不上纪录片', scheduled_on: '2026-12-16' }), film({ state: 'ready' })],
      hour_runs: [
        { work_order_id: 'a', title: 'Ok', followed: true, text: '', at: '2026-12-06T05:00:00Z' },
        { work_order_id: 'b', title: 'Missed', followed: false, text: '七项检查有 1 项没过', at: '2026-12-06T05:00:00Z' },
      ],
    }) })
    expect(got.map((i) => [i.kind, i.what, i.due])).toEqual([
      ['youtube', '下周的片「Blocked」YouTube 被拦下：对不上纪录片', '2026-12-16'],
      ['youtube', '昨天到点的片「Missed」YouTube 没跟上：七项检查有 1 项没过', null],
    ])
  })

  it('读不到的、只演练的也要有人查', () => {
    const got = items({ review: 'unread', week_card: 'unread', youtube: yt({ hour_runs: 'unread' }), image_posts: 'unread' })
    expect(got.map((i) => i.kind)).toEqual(['image_post', 'youtube', 'unread', 'unread'])
    expect(items({ image_posts: images([], true) }).map((i) => i.what)).toEqual(['图文常设授权开着，但真发总开关没开，到点只演练、不会发'])
  })
})

describe('格式', () => {
  it('没有客户开着每周社媒循环 → 就推自测那一行', () => {
    expect(buildStewardMessage([], MON, '社媒自测：没有客户开着每周社媒循环')).toBe('社媒自测：没有客户开着每周社媒循环')
  })

  it('太长就截断，不超过 Telegram 一条的上限', () => {
    const out = capMessage('字'.repeat(5000))
    expect(out.length).toBeLessThanOrEqual(STEWARD_MESSAGE_MAX)
    expect(out.endsWith('（太长，后面省略；全文在运行记录里）')).toBe(true)
  })
})
