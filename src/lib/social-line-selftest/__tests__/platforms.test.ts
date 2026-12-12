/**
 * 四平台体检：每个平台一个短词 + 回执细节（考卷 §6）。全部按库里的记录判。
 */
import { describe, expect, it } from 'vitest'
import { META_PAGE_SCOPES } from '@/lib/meta-oauth/client'
import { RENEWS_ITSELF, checkPlatforms, platformWord, platformsText } from '../platforms'
import { CHANNEL_ID, NOW, conn, facts, iso, publicOrder } from './fixtures'

const YT_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
]

function byPlatform(checks: ReturnType<typeof checkPlatforms>) {
  return Object.fromEntries(checks.map(c => [c.platform, c]))
}

describe('四平台体检', () => {
  it('🔴 主页授权一天后到期（不能自己续）→ 授权快到期；没登记 IG → 没连；YouTube 连着、审核页出口已接 → 通；TikTok 连着但工厂没出口 → 没接', () => {
    const f = facts({
      connections: [
        conn({ token_expiry: iso(-1) }),
        conn({ id: 'yt', provider: 'google_youtube', account_id: CHANNEL_ID, scopes: YT_SCOPES, token_expiry: iso(40) }),
        // TikTok 的短期凭据记录上过期了，但每次用都会换新的——不能报「授权已过期」
        conn({ id: 'tt', provider: 'tiktok', account_id: 'tt-open-id', scopes: ['user.info.basic', 'video.publish'], token_expiry: iso(30) }),
        conn({ id: 'tt-old', provider: 'tiktok', account_id: 'tt-old', status: 'revoked', scopes: ['user.info.basic', 'video.publish'], token_expiry: iso(90) }),
      ],
    })
    const checks = checkPlatforms(f, NOW)
    const p = byPlatform(checks)
    expect(p.facebook.word).toBe('授权快到期')
    expect(p.facebook.connection).toMatchObject({ renews_itself: false, days_left: 1 })
    expect(p.instagram.word).toBe('没连')
    expect(p.youtube.word).toBe('通')
    expect(p.youtube.outlet).toMatchObject({ wired: true })
    expect(p.youtube.outlet.note).toContain('七项检查')
    expect(p.tiktok.word).toBe('没接')
    expect(p.tiktok.connection).toMatchObject({ authorization: 'refresh_pending', renews_itself: true })
    expect(checks.every(c => c.basis === 'system_records_only')).toBe(true)
    expect(platformsText(checks)).toBe('Facebook 授权快到期、Instagram 没连、YouTube 通、TikTok 没接')
  })

  it('主页授权还早 → 通；已过期 → 授权已过期', () => {
    expect(byPlatform(checkPlatforms(facts(), NOW)).facebook.word).toBe('通')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ token_expiry: iso(2) })] }), NOW)).facebook.word).toBe('授权已过期')
  })

  it('没有发布目标 → 没连；缺发帖权限 → 要处理；授权被断开 → 没连', () => {
    expect(byPlatform(checkPlatforms(facts({ social_facts: { ...facts().social_facts, facebookPublishPageId: null } }), NOW)).facebook.word).toBe('没连')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ scopes: ['pages_show_list'] })] }), NOW)).facebook.word).toBe('要处理')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ status: 'revoked' })] }), NOW)).facebook.word).toBe('没连')
  })

  // 2026-12-11（169）：主页那一行上表单客人 / 私信 / 评论 / 快拍要用的权限，少一项 07:25 就报「要处理」，不只看发帖那一项。
  it('主页授权少了表单客人或私信权限 → 要处理（不再只看发帖权限）', () => {
    const withoutLeads = META_PAGE_SCOPES.filter(scope => scope !== 'leads_retrieval')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ scopes: withoutLeads })] }), NOW)).facebook.word).toBe('要处理')
    const withoutMessaging = META_PAGE_SCOPES.filter(scope => scope !== 'pages_messaging')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ scopes: withoutMessaging })] }), NOW)).facebook.word).toBe('要处理')
    expect(byPlatform(checkPlatforms(facts({ connections: [conn({ scopes: [...META_PAGE_SCOPES, 'instagram_basic'] })] }), NOW)).facebook.word).toBe('通')
  })

  it('Facebook 最近一次真发出去：Reel 公开、Story 发出、每日计划帖子里取最晚的；草稿和手动转公开不算', () => {
    const f = facts({
      public_orders: [
        publicOrder('p1', 30),
        publicOrder('manual', 1, { published: { platform: 'facebook', video_state: 'PUBLISHED', ref: 'm', published_at: iso(1), estimated: true } }),
      ],
      stories: { sent_in_window: 3, last_sent_at: iso(2) },
      daily_plan_posts: { last_published_at: iso(10) },
    })
    const p = byPlatform(checkPlatforms(f, NOW))
    expect(p.facebook.last_published).toEqual({ at: iso(2), source: 'story' })
    expect(p.youtube.last_published).toEqual({ at: null, source: 'none_recorded' })
    expect(p.tiktok.last_published).toEqual({ at: null, source: 'no_dated_record' })
  })

  it('🔴 谁能自己续授权：钉死。Facebook、Instagram 不能（要提前预警）；YouTube、TikTok 用的时候自己续', () => {
    // TikTok 记成能自己续：src/lib/tiktok/token.ts 每次用都拿长期凭据换新的。
    // connection-health.ts 的心跳表把 TikTok 记成不能续，那是它的误报（考卷「老版对照」写了），这里不跟着错。
    expect(RENEWS_ITSELF).toEqual({ facebook: false, instagram: false, youtube: true, tiktok: true })
  })

  it('短词的先后：最挡路的先说', () => {
    expect(platformWord({ authorization: 'needs_attention', renewsItself: false, daysLeft: -3, outletWired: false })).toBe('授权已过期')
    expect(platformWord({ authorization: 'needs_attention', renewsItself: false, daysLeft: 20, outletWired: true })).toBe('要处理')
    expect(platformWord({ authorization: 'ambiguous', renewsItself: false, daysLeft: 20, outletWired: true })).toBe('要核对')
    // 不能自己续、出口也没接（Instagram 的样子）：快到期要先说，不能一直报「没接」直到过期
    expect(platformWord({ authorization: 'saved', renewsItself: false, daysLeft: 2, outletWired: false })).toBe('授权快到期')
    expect(platformWord({ authorization: 'saved', renewsItself: false, daysLeft: 30, outletWired: false })).toBe('没接')
    expect(platformWord({ authorization: 'saved', renewsItself: true, daysLeft: 2, outletWired: false })).toBe('没接')
    expect(platformWord({ authorization: 'saved', renewsItself: true, daysLeft: -5, outletWired: true })).toBe('通')
    expect(platformWord({ authorization: 'saved', renewsItself: false, daysLeft: 7, outletWired: true })).toBe('通')
    expect(platformWord({ authorization: 'saved', renewsItself: false, daysLeft: 6, outletWired: true })).toBe('授权快到期')
  })
})
