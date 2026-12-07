/**
 * Scheduled week card: as things stand now, does YouTube follow a ticked video at its hour? Only a private copy with
 * its documentary linked does; every other state says which step is missing (PM 2026-12-07 「跟」).
 */
import { describe, expect, it } from 'vitest'
import { youtubeFollow } from '../youtube-follow'

describe('youtubeFollow', () => {
  it('documentary linked → follows', () => {
    expect(youtubeFollow({ result: { status: 'staged', text: 'x' }, link: 'linked' })).toEqual({ follows: true, text: 'YouTube 到点跟着发（发前再核一遍检查）' })
  })

  it('already public on YouTube → not again, even if linked', () => {
    expect(youtubeFollow({ result: { status: 'published', text: 'x' }, link: 'linked' })).toEqual({ follows: false, text: 'YouTube 已经公开过，不再发' })
  })

  it.each([
    [{ result: { status: 'staged', text: 'x' }, link: 'needs_link' as const }, '纪录片还没挂好，到点前挂好才跟着发'],
    [{ result: { status: 'staged', text: 'x' }, link: 'no_match' as const }, '找不到该挂哪一集纪录片，到点不跟'],
    [{ result: null, link: null }, '还没传私享版（每天早上自动补传），传好、挂好纪录片才跟'],
    [{ result: { status: 'pending', text: 'x' }, link: null }, '正在传私享版，传好、挂好纪录片才跟'],
    [{ result: { status: 'blocked', text: '上传前检查有 1 项没过：「标题对得上画面」' }, link: null }, '上传前检查有 1 项没过：「标题对得上画面」'],
  ])('%j → does not follow, says why', (input, why) => {
    expect(youtubeFollow(input)).toEqual({ follows: false, text: `YouTube 现在不跟：${why}` })
  })
})
