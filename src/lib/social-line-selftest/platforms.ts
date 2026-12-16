/**
 * 社媒线自测 · 四平台体检（Facebook / Instagram / YouTube Shorts / TikTok），纯函数。考卷 §6。
 *
 * 每个平台问四件事：账号连没连 / 授权过期没有、几天内到不到期 / 视频工厂出口接没接 / 最近一次真发出去是哪天。
 * 连没连复用设置页同一套判断（buildSocialConnections）；它只在过期之后才报，这里补「快到期」的提前预警。
 *
 * 🔴 全部按 ME 自己库里的记录判，不拿客户的授权去调平台接口（回执里固定写 basis: system_records_only）。
 */

import { REVIEW_OUTLETS } from '@/lib/factory/outlets'
import { buildSocialConnections, type SocialChannelStatus, type SocialConnectionFact } from '@/lib/platform-oauth/social-onboarding'
import { EXPIRY_WARN_DAYS, daysUntil, laterOf } from './exam'
import { isSystemPublic, type LineFacts } from './facts'
import { CHECKED_PLATFORMS, type CheckedPlatform, type PlatformCheck, type PlatformWord } from './types'

const LABEL: Record<CheckedPlatform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
}

/** 连接记录里的平台名。 */
const PROVIDER: Record<CheckedPlatform, string> = {
  facebook: 'meta',
  instagram: 'instagram',
  youtube: 'google_youtube',
  tiktok: 'tiktok',
}

/**
 * 授权能不能自己续：
 * - Facebook（Meta 主页授权）：系统里没有续期。但记录上的到期日不等于断（见 pastRecordedDate）。
 * - Instagram：只有在发布前、开关开着时才顺手续；长期不发就会过期，按「不能自己续」预警。
 * - YouTube：每次用的时候自己续。
 * - TikTok：短期凭据每次用的时候拿长期凭据换新的（src/lib/tiktok/token.ts），记录上的到期时间过了不代表断了。
 */
export const RENEWS_ITSELF: Readonly<Record<CheckedPlatform, boolean>> = {
  facebook: false,
  instagram: false,
  youtube: true,
  tiktok: true,
}

function outletFor(platform: CheckedPlatform): { wired: boolean; note: string } {
  const outlet = REVIEW_OUTLETS.find(o => o.key === platform)
  if (!outlet) return { wired: false, note: '审核页没有这个出口' }
  return { wired: outlet.connected, note: outlet.note }
}

/** 设置页认定的那一条连接（同平台、同账号、没断开）；找不到为 null。 */
function connectionRow(platform: CheckedPlatform, channel: SocialChannelStatus | undefined, rows: readonly SocialConnectionFact[]): SocialConnectionFact | null {
  const accountId = channel?.identity?.accountId ?? null
  if (!accountId) return null
  return rows.find(r => r.provider === PROVIDER[platform] && r.purpose === 'legacy' && r.status !== 'revoked' && r.account_id === accountId) ?? null
}

function lastPublished(platform: CheckedPlatform, f: LineFacts): PlatformCheck['last_published'] {
  if (platform === 'facebook') {
    const reels = [...f.orders, ...f.public_orders]
      .filter(o => isSystemPublic(o) && o.published?.platform === 'facebook')
      .map(o => o.published?.published_at ?? null)
      .reduce<string | null>((acc, at) => laterOf(acc, at), null)
    const sources: Array<[string, string | null]> = [
      ['reel', reels],
      ['story', f.stories.last_sent_at],
      ['daily_plan_post', f.daily_plan_posts.last_published_at],
    ]
    const at = sources.reduce<string | null>((acc, [, d]) => laterOf(acc, d), null)
    const source = sources.find(([, d]) => d !== null && d === at)?.[0] ?? 'none_recorded'
    return { at, source }
  }
  if (platform === 'youtube') return { at: f.youtube.last_published_at, source: f.youtube.last_published_at ? 'youtube_publish_receipts' : 'none_recorded' }
  if (platform === 'instagram') {
    const at = [...f.orders, ...f.public_orders]
      .filter(o => isSystemPublic(o) && o.published?.platform === 'instagram')
      .map(o => o.published?.published_at ?? null)
      .reduce<string | null>((acc, d) => laterOf(acc, d), null)
    return { at, source: at ? 'reel' : 'none_recorded' }
  }
  return { at: null, source: 'no_dated_record' }
}

/**
 * 一个平台的短词。顺序 = 先说最挡路的：没连 → 授权已过期 → 要处理 → 要核对 → 授权快到期 → 没接 → 通。
 * 「授权快到期」排在「没接」前面：不能自己续的平台（Instagram 出口还没接）也要提前预警，不然只会从「没接」直接跳成「授权已过期」。
 */
export function platformWord(input: { authorization: string; renewsItself: boolean; daysLeft: number | null; outletWired: boolean }): PlatformWord {
  const { authorization, renewsItself, daysLeft, outletWired } = input
  if (authorization === 'not_connected' || authorization === 'target_missing' || authorization === 'not_available') return '没连'
  if (authorization === 'needs_attention') return !renewsItself && daysLeft !== null && daysLeft < 0 ? '授权已过期' : '要处理'
  if (authorization !== 'saved' && authorization !== 'refresh_pending') return '要核对'
  if (!renewsItself && daysLeft !== null && daysLeft < EXPIRY_WARN_DAYS) return daysLeft < 0 ? '授权已过期' : '授权快到期'
  if (!outletWired) return '没接'
  return '通'
}

/** 过了记录上的到期日，最近这么多小时内要真用成过一次才算「通」；再久没用过就是「未知」，不会一直绿下去。 */
export const PROVEN_USE_HOURS = 72

/**
 * Facebook 最近一次「当场拿存下来的主页授权去发、发成了」：Story 发出、Reel 转公开。
 * 图文不算：它可以提前交给 Facebook 定时，到点发出来不代表那一刻授权还能用。
 */
function lastLiveFacebookSend(f: LineFacts): string | null {
  const reels = [...f.orders, ...f.public_orders]
    .filter(o => isSystemPublic(o) && o.published?.platform === 'facebook')
    .map(o => o.published?.published_at ?? null)
  return [...reels, f.stories.last_sent_at].reduce<string | null>((acc, at) => laterOf(acc, at), null)
}

/**
 * Facebook 过了记录上的到期日：那个日期是连接时我们自己写的「60 天后」，主页授权本身不按它断
 * （api/auth/facebook/callback 的 TOKEN_LIFETIME_DAYS；2026-12-07 到期的那条之后一直发得出去，提醒却天天报「已过期」）。
 * 所以不看日期，看到期之后有没有真用成过：有 → 通；没有 → 未知（AI 去核，不说成断了）。
 * 真断了由同步任务把连接标成 error（meta/broken-page-token.ts），跟缺权限一样照旧报「要处理」。没过日子返回 null，走原来的判断。
 */
function pastRecordedDate(f: LineFacts, row: SocialConnectionFact | null, now: Date): { word: PlatformWord; provenAt: string | null } | null {
  const expiry = Date.parse(row?.token_expiry ?? '')
  if (!row || !Number.isFinite(expiry) || expiry > now.getTime()) return null
  const undated = f.connections.map(c => (c.id === row.id ? { ...c, token_expiry: new Date(now.getTime() + 86_400_000).toISOString() } : c))
  const otherwise = buildSocialConnections(f.social_facts, undated, now, f.instagram_available).find(c => c.platform === 'facebook')?.authorization
  if (otherwise !== 'saved') return { word: otherwise === 'needs_attention' ? '要处理' : '要核对', provenAt: null }
  const sentAt = lastLiveFacebookSend(f)
  const sent = Date.parse(sentAt ?? '')
  const proven = sent > expiry && sent <= now.getTime() && now.getTime() - sent <= PROVEN_USE_HOURS * 3_600_000
  return { word: proven ? '通' : '未知', provenAt: proven ? sentAt : null }
}

/**
 * 这个平台要谁动手：pm_reconnect = 授权真断了或权限不全，只有能管这个账号的人登录才接得回来；
 * agent_check = 状态要核，AI 去查；null = 没事，或视频工厂还没接这个平台的出口（没在用，不提）。
 */
export function platformAsk(check: PlatformCheck): 'pm_reconnect' | 'agent_check' | null {
  if (!check.outlet.wired) return null
  if (check.word === '要处理' || check.word === '授权已过期') return 'pm_reconnect'
  if (check.word === '要核对' || check.word === '未知' || check.word === '授权快到期') return 'agent_check'
  return check.connection.authorization === 'not_connected' ? 'agent_check' : null
}

export function checkPlatforms(f: LineFacts, now: Date): PlatformCheck[] {
  const channels = buildSocialConnections(f.social_facts, f.connections, now, f.instagram_available)
  return CHECKED_PLATFORMS.map(platform => {
    const channel = channels.find(c => c.platform === platform)
    const row = connectionRow(platform, channel, f.connections)
    const expiresAt = row?.token_expiry ?? null
    const daysLeft = daysUntil(expiresAt, now)
    const outlet = outletFor(platform)
    const authorization = channel?.authorization ?? 'not_connected'
    const past = platform === 'facebook' ? pastRecordedDate(f, row, now) : null
    return {
      platform,
      label: LABEL[platform],
      word: past?.word ?? platformWord({ authorization, renewsItself: RENEWS_ITSELF[platform], daysLeft, outletWired: outlet.wired }),
      connection: {
        authorization,
        detail: channel?.detail ?? '',
        expires_at: expiresAt,
        renews_itself: RENEWS_ITSELF[platform],
        days_left: daysLeft,
        used_after_expiry_at: past?.provenAt ?? null,
      },
      outlet,
      last_published: lastPublished(platform, f),
      basis: 'system_records_only' as const,
    }
  })
}

/** 一行里的平台那半句：`Facebook 通、Instagram 没连、YouTube 没接、TikTok 没接`。 */
export function platformsText(checks: readonly PlatformCheck[]): string {
  return checks.map(c => `${c.label} ${c.word}`).join('、')
}
