/**
 * 社媒总管每天早上那一条：第一行先说今天要不要你动手、几件事；要动手的每一件带直达链接；读不到照实说；自测那一行在最后。
 */
import { describe, expect, it } from 'vitest'
import { STEWARD_MESSAGE_MAX, buildStewardMessage, capMessage } from '../message'
import type { StewardClientFacts, StewardFilm, StewardYouTube } from '../types'

const APP = 'https://app.magicengine.com.au'
/** 新西兰 12-07 周一 07:25 */
const MON = new Date('2026-12-06T18:25:00Z')
/** 新西兰 12-11 周五 09:00 */
const FRI = new Date('2026-12-10T20:00:00Z')
/** 新西兰 12-12 周六 09:00 */
const SAT = new Date('2026-12-11T20:00:00Z')
const SELFTEST = '6 站通了 3 站，断在第 4 站「发布」；Facebook 通、Instagram 没连、YouTube 通、TikTok 没接'
const CARD_HREF = `${APP}/dashboard/clients/client-a/daily-plan?tab=overview#approve-week`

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
    review: { pending: 0, capped: false, href: `${APP}/dashboard/factory?client=client-a` },
    week_card: { state: 'open', week_start: '2026-12-14', week_end: '2026-12-20', approve_on: '2026-12-11', approve_weekday: 5, href: CARD_HREF },
    youtube: yt(),
    selftest_line: SELFTEST,
    ...over,
  }
}

const lines = (text: string) => text.split('\n')

describe('社媒总管消息', () => {
  it('周一没事：第一行说今天不用你动手；周卡写哪天点；自测那一行在最后', () => {
    const text = buildStewardMessage([facts()], MON, 'unused')
    expect(lines(text)[0]).toBe('社媒总管｜12-07 周一：今天不用你动手')
    expect(text).toContain('周卡：下一周（12-14～12-20）周五 12-11 点，今天不用点')
    expect(text).toContain('审片：没有片等你审')
    expect(lines(text).at(-1)).toBe(`自测：${SELFTEST}`)
  })

  it('有片等审 → 算一件事，带审核页直达链接', () => {
    const text = buildStewardMessage([facts({ review: { pending: 3, capped: false, href: `${APP}/dashboard/factory?client=client-a` } })], MON, 'unused')
    expect(lines(text)[0]).toBe('社媒总管｜12-07 周一：今天要你做 1 件事')
    expect(lines(text)[1]).toBe(`1. 审片：3 条等你审 → ${APP}/dashboard/factory?client=client-a`)
    expect(text.match(/等你审/g)).toHaveLength(1)
  })

  it('周五批卡日卡还开着 → 点周卡算一件事，带周卡直达链接', () => {
    const text = buildStewardMessage([facts()], FRI, 'unused')
    expect(lines(text)[0]).toBe('社媒总管｜12-11 周五：今天要你做 1 件事')
    expect(lines(text)[1]).toBe(`1. 点周卡：下一周（12-14～12-20）的周卡今天该点了 → ${CARD_HREF}`)
    expect(lines(text).filter((l) => l.startsWith('周卡：'))).toEqual([])
  })

  it('批卡日过了还没点 → 写明哪天就该点了', () => {
    expect(buildStewardMessage([facts()], SAT, 'unused')).toContain('点周卡：下一周（12-14～12-20）的周卡周五 12-11 就该点了，还没点')
  })

  it('点过同意 / 选了先不发 → 不算要做的事，照实写', () => {
    const card = { week_start: '2026-12-14', week_end: '2026-12-20', approve_on: '2026-12-11', approve_weekday: 5, href: CARD_HREF }
    const agreed = buildStewardMessage([facts({ week_card: { state: 'agreed', ...card } })], FRI, 'unused')
    expect(lines(agreed)[0]).toContain('今天不用你动手')
    expect(agreed).toContain('周卡：下一周（12-14～12-20）已点同意')
    expect(buildStewardMessage([facts({ week_card: { state: 'declined', ...card } })], FRI, 'unused')).toContain('选了先不发')
  })

  it('私享版传好超过 14 小时还没挂纪录片 → 算一件事：开着电脑和 Chrome；刚传好的只列出来', () => {
    const old = film({ title: 'Old one', state: 'needs_link', since: new Date(MON.getTime() - 15 * 3_600_000).toISOString() })
    const fresh = film({ title: 'Fresh one', state: 'needs_link', since: new Date(MON.getTime() - 2 * 3_600_000).toISOString() })
    const text = buildStewardMessage([facts({ youtube: yt({ films: [old, fresh] }) })], MON, 'unused')
    expect(lines(text)[0]).toContain('今天要你做 1 件事')
    expect(text).toContain('1. 开着电脑和 Chrome：1 条片私享版传好超过 14 小时还没挂上纪录片')
    expect(text).toContain('· 已传私享、等本机定时窗口挂纪录片：2 条——「Old one」「Fresh one」')
  })

  it('被拦下的片逐条写一句原因；挂好的、没传的按条数列', () => {
    const text = buildStewardMessage([facts({ youtube: yt({ films: [
      film({ title: 'Blocked', state: 'stopped', text: '对不上纪录片：片名里没有有纪录片的城市，YouTube 不传也不发；Facebook 照常' }),
      film({ title: 'Ready', state: 'ready' }),
      film({ title: 'Waiting', state: 'not_uploaded' }),
    ] }) })], MON, 'unused')
    expect(text).toContain('YouTube（下周排了日子的 3 条）：')
    expect(text).toContain('· 被拦下：「Blocked」——对不上纪录片：片名里没有有纪录片的城市')
    expect(text).toContain('· 已传私享、纪录片挂好，等点公开：1 条——「Ready」')
    expect(text).toContain('· 还没传（每天早上自动补传，一次最多 4 条）：1 条——「Waiting」')
  })

  it('周卡已经把片名截到 40 字：截过的片名后面加「…」，不留半截空格', () => {
    const cut = 'China Unveiled short 2 — floor 22, just '
    const text = buildStewardMessage([facts({ youtube: yt({ films: [film({ title: cut, state: 'not_uploaded' })] }) })], MON, 'unused')
    expect(text).toContain('「China Unveiled short 2 — floor 22, just…」')
  })

  it('🔴 周卡是「到点自动公开」时写明（PM 12-07「跟」）：点同意后到点 Facebook 发出去 YouTube 跟着发；检查没过、纪录片没挂好、撤掉的照样不发', () => {
    const one = [film({ state: 'ready' })]
    const scheduled = buildStewardMessage([facts({ youtube: yt({ card_mode: 'scheduled', films: one }) })], MON, 'unused')
    expect(scheduled).toContain('到点跟着 Facebook 发')
    expect(scheduled).toContain('检查没过、纪录片没挂好的照样不发')
    expect(scheduled).toContain('撤掉的 Facebook 那条 YouTube 也不发')
    expect(scheduled).not.toContain('等点公开')
    const now = buildStewardMessage([facts({ youtube: yt({ card_mode: 'now', films: one }) })], MON, 'unused')
    expect(now).toContain('等点公开')
    expect(now).not.toContain('⚠️')
  })

  it('🔴 昨天到点自动公开的片：跟上的按条数列，没跟上的逐条写原因；读不到照实说', () => {
    const runs = [
      { work_order_id: 'a', title: 'Train film', followed: true, text: '到点跟着 Facebook 公开了', at: '2026-12-06T05:00:00Z' },
      { work_order_id: 'b', title: 'Floor film', followed: false, text: '到点再核：七项检查有 1 项没过：「已挂关联长视频」，YouTube 没跟着发；Facebook 照常', at: '2026-12-06T05:00:00Z' },
    ]
    const text = buildStewardMessage([facts({ youtube: yt({ card_mode: 'scheduled', hour_runs: runs }) })], MON, 'unused')
    expect(text).toContain('昨天到点自动公开的 2 条，YouTube：')
    expect(text).toContain('· 跟着公开了：1 条——「Train film」')
    expect(text).toContain('· 没跟上：「Floor film」——到点再核：七项检查有 1 项没过：「已挂关联长视频」')
    const unread = buildStewardMessage([facts({ youtube: yt({ hour_runs: 'unread' }) })], MON, 'unused')
    expect(unread).toContain('今天读不到昨天到点的片 YouTube 跟没跟上，不代表没事')
    expect(buildStewardMessage([facts()], MON, 'unused')).not.toContain('昨天到点')
  })

  it('YouTube 授权不通 → 写明私享上传和公开都会停下', () => {
    expect(buildStewardMessage([facts({ youtube: yt({ connected: false }) })], MON, 'unused')).toContain('YouTube 授权不通')
  })

  it('🔴 读不到照实说「读不到」，不当成 0 条；审片那句仍带审核页链接', () => {
    const text = buildStewardMessage([facts({ review: 'unread', week_card: 'unread', youtube: 'unread' })], MON, 'unused')
    expect(text).toContain(`审片：今天读不到几条等审，不代表没有 → ${APP}/dashboard/factory?client=client-a`)
    expect(text).toContain('周卡：今天读不到下一张周卡点没点，不代表不用点')
    expect(text).toContain('YouTube：今天读不到周卡上的片在 YouTube 走到哪了，不代表没事')
    expect(text).not.toContain('0 条')
  })

  it('没绑 YouTube 频道、周卡总闸关着 → 这两块不出现', () => {
    const text = buildStewardMessage([facts({ youtube: { state: 'no_channel' }, week_card: { state: 'off' } })], MON, 'unused')
    expect(text).not.toContain('YouTube（')
    expect(text).not.toContain('周卡：')
  })

  it('多个客户：每块带客户名，要做的事也带客户名', () => {
    const b = facts({ client_id: 'client-b', client_name: 'Second', review: { pending: 1, capped: false, href: `${APP}/dashboard/factory?client=client-b` } })
    const text = buildStewardMessage([facts(), b], MON, 'unused')
    expect(text).toContain('【Demo Client】')
    expect(text).toContain('【Second】')
    expect(text).toContain('1. 审片（Second）：1 条等你审')
  })

  it('没有客户开着每周社媒循环 → 就推自测那一行', () => {
    expect(buildStewardMessage([], MON, '社媒自测：没有客户开着每周社媒循环')).toBe('社媒自测：没有客户开着每周社媒循环')
  })

  it('太长就截断，不超过 Telegram 一条的上限', () => {
    const out = capMessage('字'.repeat(5000))
    expect(out.length).toBeLessThanOrEqual(STEWARD_MESSAGE_MAX)
    expect(out.endsWith('（太长，后面省略；全文在运行记录里）')).toBe(true)
  })

  describe('图文常设授权', () => {
    const IMG = `${APP}/dashboard/clients/client-a/daily-plan`
    const issue = (over: Record<string, unknown> = {}) => ({ plan_id: 'p1', dates: ['2026-12-12'], what: '离这个客户另一条图文太近', how: '把这一条的发布时间改开', ...over })

    it('没开就一个字不提', () => {
      expect(buildStewardMessage([facts({ image_posts: { state: 'off' } })], SAT, 'x')).not.toContain('图文')
      expect(buildStewardMessage([facts()], SAT, 'x')).not.toContain('图文')
    })

    it('🔴 有要人动手的：进「要你做」带直达链接，下面逐件写日子、原因和怎么办', () => {
      const text = buildStewardMessage([facts({ image_posts: { state: 'on', practice: false, issues: [issue(), issue({ plan_id: '*', dates: [], what: '系统出错了：X', how: '找开发' })], href: IMG } })], SAT, 'x')
      expect(text).toContain(`图文：2 件要你处理（系统放不了行或被拦下，到日子不会自动发） → ${IMG}`)
      expect(lines(text)).toContain('· 12-12：离这个客户另一条图文太近——把这一条的发布时间改开')
      expect(lines(text)).toContain('· 整个客户：系统出错了：X——找开发')
    })

    it('🔴 只演练要照实说；读不到要照实说；没事就一句', () => {
      expect(buildStewardMessage([facts({ image_posts: { state: 'on', practice: true, issues: [], href: IMG } })], SAT, 'x'))
        .toContain('图文：常设授权开着，但真发总开关没开，到点只演练、不会发')
      expect(buildStewardMessage([facts({ image_posts: 'unread' })], SAT, 'x')).toContain('图文：今天读不到自动发布最近一轮的检查结果，不代表没事')
      expect(buildStewardMessage([facts({ image_posts: { state: 'on', practice: false, issues: [], href: IMG } })], SAT, 'x'))
        .toContain('图文：自动发布没有放不了行或被拦下的')
    })

    it('件数多时只列前 8 件，写明还有几件', () => {
      const many = Array.from({ length: 11 }, (_, i) => issue({ plan_id: `p${i}` }))
      const text = buildStewardMessage([facts({ image_posts: { state: 'on', practice: false, issues: many, href: IMG } })], SAT, 'x')
      expect(text).toContain('· 还有 3 件，打开图文帖子页看')
    })
  })
})

