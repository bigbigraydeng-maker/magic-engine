/**
 * 🔴 **改授权权限清单的闸门** —— 这个测试挂了不是 bug，是提醒。
 *
 * ## 你为什么会看到这条失败
 *
 * 你改了某个 `*_SCOPES` 常量（加了/删了/改了一项权限）。改之前请先读完下面
 * 这段，再把本文件里钉住的清单同步过去 —— 钉住这份清单的唯一目的，就是**逼
 * 你在改的那一刻看到这段话**，而不是等客户断线九天之后才有人想起来。
 *
 * ## 2026-09-15 真实事故
 *
 * 那天给 `MICROSOFT_MAIL_SCOPES` 加了 `Mail.ReadWrite`（做邮件回复功能）。
 * 提交说明里写了一句「Existing connections (currently only CTS) will need to
 * reconnect」——**然后就没有然后了**。微软刷新令牌时会重放 scope 清单，带上
 * 客户从没同意过的新权限直接被拒（AADSTS65001），CTS 的 `info@` 和 `bdm@`
 * 两个邮箱当场断掉，客人发来的询价 **9 天**没进过客户管理系统，没有任何报错，
 * 每小时的同步任务照样报成功（它只捞 `status = active` 的连接）。
 *
 * **写在提交说明里不算下发**（CLAUDE.md 铁律 3 下半句：发现不许死在日志里，
 * 也不许死在提交说明里）。
 *
 * ## 改之前必须一起带上的三件事
 *
 * 1. **受影响客户的重连待办**：谁要重连、怎么重连、点哪里。现在只要判据接上
 *    就是自动的 —— 见 `connection-health.ts` 的 `SCOPE_REPLAYED_ON_REFRESH`：
 *    权限清单比要求的少会在**断掉之前**就进今日待办。新加的平台要自己进那张表。
 * 2. **断线监控**：这个平台在 `HEARTBEAT_POLICY` 里有没有心跳节奏？没有的话
 *    要写清为什么（`why` 字段），不许留空。
 * 3. **「N 天没新数据就报警」的判据**：就是上面那个 `staleHours`。
 *
 * ## 两家平台的差别（这一条决定后果有多严重）
 *
 * · **微软**：刷新时**重放** scope → 加新权限会**弄死**已有连接。必须在上线
 *   同一时间下发重连待办。
 * · **谷歌**：刷新时**不带** scope（见 token-manager 的 `refreshGoogleToken`）
 *   → 加新权限**不会**弄死已有连接，但老客户的令牌里没有新权限，用到它的
 *   功能会被判 403。所以要么让那个功能自己兜底报错，要么下发重连待办。
 *   2026-09-24 实测：全部 7 条谷歌连接都只有 `spreadsheets.readonly`，
 *   没有一条有读写版 —— 写客户表格那条新功能对所有老客户都还没通。
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MICROSOFT_MAIL_SCOPES } from '@/lib/microsoft/mail-oauth'
import { COMBINED_GOOGLE_SCOPES, GSC_SCOPES } from '@/lib/google-oauth/client'
import { META_CONSENT_SCOPES, META_INSTAGRAM_SCOPES, META_PAGE_SCOPES } from '@/lib/meta-oauth/client'
import { INSTAGRAM_PUBLISH_SCOPES, INSTAGRAM_SCOPES } from '@/lib/instagram-oauth/identity'
import { TIKTOK_SCOPES } from '@/lib/tiktok-oauth/client'
import { YOUTUBE_PUBLISH_SCOPES } from '@/lib/youtube-publish/client'

describe('授权权限清单变更闸门（改了就来读文件头注）', () => {
  it('微软邮箱的权限清单没有被悄悄改动', () => {
    expect([...MICROSOFT_MAIL_SCOPES]).toEqual([
      'offline_access',
      'https://graph.microsoft.com/User.Read',
      'https://graph.microsoft.com/Mail.Read',
      'https://graph.microsoft.com/Mail.ReadWrite',
      'https://graph.microsoft.com/Mail.Send',
    ])
  })

  it('谷歌合并授权的权限清单没有被悄悄改动', () => {
    expect([...COMBINED_GOOGLE_SCOPES]).toEqual([
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
      'https://www.googleapis.com/auth/indexing',
      'https://www.googleapis.com/auth/business.manage',
      'https://www.googleapis.com/auth/spreadsheets',
      'email',
    ])
  })

  it('谷歌单独授权（只要搜索数据那条）的清单没有被悄悄改动', () => {
    expect([...GSC_SCOPES]).toEqual([
      'https://www.googleapis.com/auth/webmasters.readonly',
      'email',
    ])
  })

  it('Facebook 主页授权的清单没有被悄悄改动', () => {
    expect([...META_PAGE_SCOPES]).toEqual([
      'pages_show_list',
      'pages_messaging',
      'pages_read_engagement',
      'pages_read_user_content',
      'pages_manage_posts',
      'leads_retrieval',
      'pages_manage_ads',
      'pages_manage_engagement',
    ])
  })

  // 2026-12-11（PM「接 IG」）：经主页授权给绑在主页上的 IG 专业号发内容，授权页上多要两条。
  // 文件头三件事：① Meta 刷新不重放权限（SCOPE_REPLAYED_ON_REFRESH 里 META 是 null），加这两条不会弄死
  //   任何已有连接；老连接没有它们，只影响以后的 IG 跟发，设置页 Facebook 卡上那行 IG 会写「缺权限」。
  //   要接 IG 的客户（目前只有 CTS）由 PM 本人点一次「重新授权 Facebook 发布主页」，写在改动单正文里。
  // ② / ③ META 的心跳口径不变（HEARTBEAT_POLICY 里已写明为什么没有）。
  // 另外：重新授权给的比原来少就不换上（scope-drop.ts），所以加请求不会顺手把这一行弄弱。
  it('Facebook 授权页另外请求的 Instagram 两条，以及实际请求的整份清单', () => {
    expect([...META_INSTAGRAM_SCOPES]).toEqual(['instagram_basic', 'instagram_content_publish'])
    expect([...META_CONSENT_SCOPES]).toEqual([...META_PAGE_SCOPES, 'instagram_basic', 'instagram_content_publish'])
  })

  it('Instagram 默认仅读取基本资料;发布开关打开时才多要发布权限', () => {
    expect([...INSTAGRAM_SCOPES]).toEqual(['instagram_business_basic'])
    expect([...INSTAGRAM_PUBLISH_SCOPES]).toEqual(['instagram_business_basic', 'instagram_business_content_publish'])
  })

  // 这两条 10 月就进了主干、一直没钉（本测试在主干上一直是红的），2026-12-11 接 IG 时顺手补钉，只改测试。
  // 一条是建表单广告前查的 Meta 权限，一条不是授权权限（素材的授权用途），按文字钉住内容。
  it('广告计划草稿查的 Meta 权限、素材库的授权用途，内容没有被悄悄改动', () => {
    const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')
    expect(read('src/lib/ads-strategy/plan-seed/eligibility.ts'))
      .toContain("const REQUIRED_SCOPES = ['leads_retrieval', 'pages_manage_ads']")
    expect(read('src/lib/factory/clip-library.ts'))
      .toContain("export const REQUIRED_LICENSE_SCOPES = ['commercial_use', 'modification', 'online_distribution'] as const")
  })

  it('TikTok 授权的清单没有被悄悄改动', () => {
    expect([...TIKTOK_SCOPES]).toEqual(['user.info.basic', 'video.publish'])
  })

  it('YouTube 发布授权的清单没有被悄悄改动', () => {
    expect([...YOUTUBE_PUBLISH_SCOPES]).toEqual([
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.force-ssl',
    ])
  })
})

/**
 * 🔴 光钉住「现在这几个常量」不够 —— 新加一个 `XXX_SCOPES` 常量，上面那几条
 * 断言一声不响。这道扫描保证**每一个** scope 常量都被钉在上面那份清单里。
 *
 * 新增了一个 scope 常量而这里挂了：先按文件头注把三件事做完，再把常量加进
 * `PINNED_SCOPE_CONSTANTS` 并在上面补一条钉住内容的断言。
 */
const PINNED_SCOPE_CONSTANTS = [
  'src/app/api/clients/[id]/comment-autoreply-probe/route.ts:REQUIRED_SCOPES',
  'src/lib/ads-strategy/plan-seed/eligibility.ts:REQUIRED_SCOPES',
  'src/lib/factory/clip-library.ts:REQUIRED_LICENSE_SCOPES',
  'src/lib/google-oauth/client.ts:COMBINED_GOOGLE_SCOPES',
  'src/lib/google-oauth/client.ts:GSC_SCOPES',
  'src/lib/meta-oauth/client.ts:META_PAGE_SCOPES',
  'src/lib/meta-oauth/client.ts:META_INSTAGRAM_SCOPES',
  'src/lib/meta-oauth/client.ts:META_CONSENT_SCOPES',
  'src/lib/microsoft/mail-oauth.ts:MICROSOFT_MAIL_SCOPES',
  'src/lib/tiktok-oauth/client.ts:TIKTOK_SCOPES',
  'src/lib/instagram-oauth/identity.ts:INSTAGRAM_SCOPES',
  'src/lib/instagram-oauth/identity.ts:INSTAGRAM_PUBLISH_SCOPES',
  'src/lib/youtube-publish/client.ts:YOUTUBE_PUBLISH_SCOPES',
]

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue
      walk(full, out)
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      if (!entry.includes('.test.')) out.push(full)
    }
  }
  return out
}

describe('新增的权限清单常量也必须被钉住', () => {
  it('仓库里的每一个 *_SCOPES 常量都在钉住清单里', () => {
    const root = join(process.cwd(), 'src')
    const found: string[] = []
    for (const file of walk(root)) {
      const rel = file.slice(process.cwd().length + 1)
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        const m = /^(?:export )?const ([A-Z][A-Z0-9_]*SCOPES)\s*=/.exec(line)
        if (m) found.push(`${rel}:${m[1]}`)
      }
    }
    expect(found.sort()).toEqual([...PINNED_SCOPE_CONSTANTS].sort())
  })
})
