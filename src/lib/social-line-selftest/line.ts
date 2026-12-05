/**
 * 社媒线六站自测 · 推给 PM 的那一行（纯函数）。考卷 §7。
 *
 * 一个客户一行：`社媒自测：6 站通了 N 站，断在第 X 站「站名」；Facebook 通、Instagram 没连、YouTube 没接、TikTok 没接`。
 * 多个客户时每行前面带客户名（名字从库里读，不写进代码）。
 * 推送用的收件名单、发不出去时的三件套，跟广告线自测共用同一套（不新增设置项）。
 */

import { platformsText } from './platforms'
import { summarize } from './stations'
import { SOCIAL_STATION_NAMES, type ClientExam, type PlatformCheck, type SocialStationResult, type SocialStationStatus } from './types'

/** 不算「断」、只是停在这一站的几种情况，括号里给 PM 的说明。 */
const PAUSED_NOTE: Partial<Record<SocialStationStatus, string>> = {
  waiting: '还没到时候',
  not_planned: '这周计划没排短视频',
  too_few_samples: '回看样本还不够',
}

/** 单个客户那一行（不带「社媒自测：」和客户名）。 */
export function clientLine(stations: readonly SocialStationResult[], platforms: readonly PlatformCheck[]): string {
  const { passedCount, brokenAt } = summarize(stations)
  let head = '6 站全通'
  if (brokenAt !== null) {
    const name = SOCIAL_STATION_NAMES[brokenAt - 1]
    const stop = stations.find(s => s.station === brokenAt)
    const note = stop ? PAUSED_NOTE[stop.status] : undefined
    head = note
      ? `6 站通了 ${passedCount} 站，停在第 ${brokenAt} 站「${name}」（${note}）`
      : `6 站通了 ${passedCount} 站，断在第 ${brokenAt} 站「${name}」`
  }
  return `${head}；${platformsText(platforms)}`
}

/** 推给 PM 的全文。 */
export function buildSocialLine(exams: readonly Pick<ClientExam, 'client_name' | 'line'>[], dryRun = false): string {
  const tail = dryRun ? '（演练，没推送）' : ''
  if (exams.length === 0) return `社媒自测：没有客户开着每周社媒循环，今天没东西可考${tail}`
  if (exams.length === 1) return `社媒自测：${exams[0].line}${tail}`
  return exams.map(e => `社媒自测·${e.client_name}：${e.line}`).join('\n') + tail
}

/**
 * 自测这台机器自己坏了（读库失败、重跑也不行）时推的那一行。
 * 跟「断在第 X 站」分开写：那是社媒线的问题，这是自测自己的问题，PM 要能一眼分清。
 */
export function buildSocialAbortLine(reason: string): string {
  const short = reason.replace(/\s+/g, ' ').trim().slice(0, 120) || '没留原因'
  return `社媒自测：今天这轮没跑完（自测自己出了问题，不是社媒线断了）——${short}`
}
