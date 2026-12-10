/**
 * 社媒总管 · 周卡上一条片在 YouTube 走到哪一步：只按 ME 自己的回执判，一句人话跟周卡页面同一套。
 */
import { describe, expect, it } from 'vitest'
import { filmFrom, type FilmReceipt } from '../films'

const FILM = { work_order_id: 'wo-1', title: 'Shanghai in 30 seconds', scheduled_on: '2026-12-15' }
const VIDEO = 'abcdefghijk'

function r(stage: string, status: string, created_at: string, over: Partial<FilmReceipt> = {}): FilmReceipt {
  return { stage, status, reason: null, video_id: null, detail: null, created_at, ...over }
}

function link(recordedAt: string) {
  return {
    episodeKey: 'city-episode', url: 'https://www.youtube.com/watch?v=xxxxxxxxxxx', linkedBy: 'link-window', linkedAt: recordedAt,
    recordedBy: 'admin@example.com', recordedAt, readback: { method: 'studio_reload', observedText: 'City | Episode', observedAt: recordedAt },
  }
}

const staged = (created: string, detail: Record<string, unknown> = { documentary: { key: 'city-episode' } }) =>
  r('staging', 'staged', created, { video_id: VIDEO, detail })

describe('filmFrom', () => {
  it('一条回执都没有 → 还没传', () => {
    expect(filmFrom(FILM, [])).toMatchObject({ state: 'not_uploaded', text: '', since: null, studio_href: null, scheduled_on: '2026-12-15' })
  })

  it('私享上传还在跑 → 正在传', () => {
    expect(filmFrom(FILM, [r('staging', 'pending', '2026-12-06T18:00:00Z')])).toMatchObject({ state: 'uploading', text: '正在私享上传' })
  })

  it('上传前检查没过 → 被拦下，带一句原因', () => {
    const blocked = r('staging', 'blocked', '2026-12-06T18:00:00Z', {
      reason: 'gates_not_passed', detail: { preflight: true, blockingGates: [{ id: 'no_price_on_screen' }] },
    })
    const f = filmFrom(FILM, [blocked])
    expect(f.state).toBe('stopped')
    expect(f.text).toContain('上传前检查有 1 项没过：「画面上没有价格」')
  })

  it('对不上纪录片 → 被拦下，说清对不上', () => {
    const f = filmFrom(FILM, [r('staging', 'blocked', '2026-12-06T18:00:00Z', { reason: 'no_matching_documentary', detail: { documentary: { reason: 'no_place_in_title' } } })])
    expect(f).toMatchObject({ state: 'stopped' })
    expect(f.text).toContain('片名里没有有纪录片的城市')
  })

  it('私享版传好、没挂纪录片 → 等本机定时窗口挂，带 YouTube 工作室直达链接和传好的时间', () => {
    const f = filmFrom(FILM, [staged('2026-12-06T18:00:00Z')])
    expect(f).toMatchObject({ state: 'needs_link', since: '2026-12-06T18:00:00Z', studio_href: `https://studio.youtube.com/video/${VIDEO}/edit` })
    expect(f.text).toContain('等在 YouTube 工作室挂纪录片 city-episode')
  })

  it('没挂纪录片时点过公开被拦 → 仍算「等挂纪录片」（挂是下一步）', () => {
    const f = filmFrom(FILM, [staged('2026-12-06T18:00:00Z'), r('public_step', 'blocked', '2026-12-06T19:00:00Z', { reason: 'gates_not_passed' })])
    expect(f.state).toBe('needs_link')
  })

  it('纪录片挂好了 → 等点公开', () => {
    const f = filmFrom(FILM, [staged('2026-12-06T18:00:00Z', { long_video_link: link('2026-12-06T19:00:00.000Z') })])
    expect(f).toMatchObject({ state: 'ready', text: '已私享上传，纪录片已挂好，等点公开', since: '2026-12-06T19:00:00.000Z' })
  })

  it('挂好之后到点自动公开、没人点 → 被拦下，说 YouTube 不跟着发', () => {
    const f = filmFrom(FILM, [
      staged('2026-12-06T18:00:00Z', { long_video_link: link('2026-12-06T19:00:00.000Z') }),
      r('public_step', 'blocked', '2026-12-14T20:00:00Z', { reason: 'scheduled_no_click' }),
    ])
    expect(f.state).toBe('stopped')
    expect(f.text).toContain('YouTube 不跟着发')
  })

  it('🔴 时间按毫秒比：库里带微秒和 +00:00 的那次拦截早于挂好 → 仍是等点公开', () => {
    const f = filmFrom(FILM, [
      staged('2026-12-07T05:00:00.123456+00:00', { long_video_link: link('2026-12-07T05:30:00.000Z') }),
      r('public_step', 'blocked', '2026-12-07T05:10:00.5+00:00', { reason: 'gates_not_passed' }),
    ])
    expect(f.state).toBe('ready')
  })

  it('演练回执不算一次真点击', () => {
    const f = filmFrom(FILM, [
      staged('2026-12-06T18:00:00Z', { long_video_link: link('2026-12-06T19:00:00.000Z') }),
      r('public_step', 'dry_run_ok', '2026-12-06T20:00:00Z'),
    ])
    expect(f.state).toBe('ready')
  })

  it('任何一条是已公开 → 已公开', () => {
    const f = filmFrom(FILM, [staged('2026-12-06T18:00:00Z'), r('public_step', 'published', '2026-12-15T20:00:00Z')])
    expect(f).toMatchObject({ state: 'public', text: '已公开，YouTube 读回确认是公开' })
  })
})
