/**
 * 广告线六站自测 · 推给 PM 的那一行 + 发不出去时的人工任务三件套。纯函数。
 */

import { STATION_NAMES, type DeliveryStatus, type StationNo, type StationResult } from './types'

/** Render 上对外生产 web 服务（crazycontent）的环境变量页（docs/ENV.md 第 10 行）。 */
export const RENDER_ENV_HREF = 'https://dashboard.render.com/web/srv-d79s6d95pdvs73boptcg/env'

/** 跟 #4017 同一个设置名：ME 自己人的 Telegram 对话编号，逗号分隔，只收数字。 */
export const OPS_CHAT_IDS_ENV = 'ADS_ALERT_OPS_CHAT_IDS'

/** 读 ME 自己人的 Telegram 对话编号（口径同 #4017 的 readOpsChatIds）。 */
export function readOpsChatIds(raw: string | undefined): string[] {
  const ids = (raw ?? '').split(',').map(id => id.trim()).filter(id => /^-?\d+$/.test(id))
  return Array.from(new Set(ids))
}

/** 从第 1 站起连续通过的站数，和第一个不通的站。 */
export function summarize(stations: readonly StationResult[]): { passedCount: number; brokenAt: StationNo | null } {
  const ordered = [...stations].sort((a, b) => a.station - b.station)
  let passedCount = 0
  for (const s of ordered) {
    if (s.status !== 'pass') return { passedCount, brokenAt: s.station }
    passedCount += 1
  }
  return { passedCount, brokenAt: null }
}

/** 那一行：`自测：6 站通了 N 站，断在第 X 站「站名」`；全通写「全通」。 */
export function buildLine(stations: readonly StationResult[], dryRun = false): string {
  const { passedCount, brokenAt } = summarize(stations)
  const tail = dryRun ? '（演练，没推送）' : ''
  if (brokenAt === null) return `自测：6 站全通${tail}`
  return `自测：6 站通了 ${passedCount} 站，断在第 ${brokenAt} 站「${STATION_NAMES[brokenAt - 1]}」${tail}`
}

/**
 * 自测这台机器自己坏了（演示客户不干净 / 喂题或收题失败 / 重跑也不行）时推的那一行。
 * 跟「断在第 X 站」分开写：那是广告线的问题，这是自测自己的问题，PM 要能一眼分清。
 */
export function buildAbortLine(reason: string, fakeDataLeft: boolean): string {
  const short = reason.replace(/\s+/g, ' ').trim().slice(0, 120) || '没留原因'
  const left = fakeDataLeft ? '；假数据也没删掉，会混进周报，今天要先处理' : ''
  return `自测：今天这轮没跑完（自测自己出了问题，不是广告线断了）——${short}${left}`
}

/** 第 2 站：发出去了才算通；部分对话没收到也算通（至少一个人收到了），回执里照记。 */
export function deliveryPassed(status: DeliveryStatus): boolean {
  return status === 'sent' || status === 'partial_sent'
}

/** 发不出去时，给 PM 的三件套：缺什么 / 去哪填 / 直达链接。发出去了返回 null。subject = 推的是什么（自测结果 / 卫青早报）。 */
export function deliveryFix(status: DeliveryStatus, subject = '自测结果'): { what: string; how: string; href: string } | null {
  if (status === 'telegram_unconfigured') {
    return {
      what: `服务器上没有 ME 广告提醒机器人的密钥，${subject}推不到你的 Telegram`,
      how: '在 Render 的 crazycontent 服务 → Environment 加一项 TELEGRAM_BOT_TOKEN_ME，值是 BotFather 给这个机器人的那串密钥；保存后会自动重新部署',
      href: RENDER_ENV_HREF,
    }
  }
  if (status === 'no_chat_ids') {
    return {
      what: `服务器上没填你的 Telegram 对话编号，${subject}不知道推给谁`,
      how: `在 Render 的 crazycontent 服务 → Environment 加一项 ${OPS_CHAT_IDS_ENV}，值是你跟 ME 广告提醒机器人的对话编号（纯数字，多个用逗号隔开）`,
      href: RENDER_ENV_HREF,
    }
  }
  if (status === 'send_failed') {
    return {
      what: `Telegram 拒收了${subject}（机器人密钥不对，或你还没跟这个机器人说过话）`,
      how: `先在 Telegram 里给 ME 广告提醒机器人发一句 /start；再核对 Render 上 TELEGRAM_BOT_TOKEN_ME 和 ${OPS_CHAT_IDS_ENV} 是不是这个机器人和这个对话的`,
      href: RENDER_ENV_HREF,
    }
  }
  return null
}
