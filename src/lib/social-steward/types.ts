/**
 * 社媒总管 · 每天早上给 PM 的那一条消息要用到的事实（纯数据）。
 *
 * 一个客户一份：几条片等审、下一张周卡点没点、周卡上每条片的 YouTube 进度，再加上社媒线自测那一行。
 * 全部按 ME 自己库里的记录读，读不到写 'unread'，绝不当成 0 条或「没事」。
 * 客户名从库里读，代码里不写任何客户的事实。
 */

import type { ImagePostIssue } from '@/lib/campaign/daily-plan-auto-authorize-notice'
import type { ReelCardMode } from '@/lib/social/week-pack/switches'

/** 周卡上一条片在 YouTube 那边走到哪了。 */
export type StewardFilmState =
  /** YouTube 已公开 */
  | 'public'
  /** 已私享上传、纪录片已挂好：等人点公开 */
  | 'ready'
  /** 已私享上传、还没挂纪录片：等本机定时窗口去挂 */
  | 'needs_link'
  /** 正在私享上传 */
  | 'uploading'
  /** 上传前检查没过、对不上纪录片、上传失败、点了没发等：被拦下，text 写原因 */
  | 'stopped'
  /** 还没排过私享上传 */
  | 'not_uploaded'

export interface StewardFilm {
  work_order_id: string
  title: string
  /** 周卡上排了日子的（到点自动公开）：新西兰日期；没排为 null */
  scheduled_on: string | null
  state: StewardFilmState
  /** 最新那条 YouTube 回执的人话（receipt-text.ts）；没有回执为 '' */
  text: string
  /** needs_link：私享上传完成的时间；其余为最新回执的时间；没有为 null */
  since: string | null
  /** needs_link：这条在 YouTube 工作室的直达链接 */
  studio_href: string | null
}

/**
 * 一条片到点自动公开 Facebook 之后，YouTube 那边的结果（过去 24 小时里的）。PM 2026-12-07 回「跟」：
 * 周卡点同意 = 这几条片的 YouTube 也点了头，到点 Facebook 真发出去后 YouTube 跟着发；没跟上的第二天早上要说为什么。
 */
export interface StewardHourRun {
  work_order_id: string
  /** YouTube 标题；读不到为 null */
  title: string | null
  /** true = YouTube 已跟着公开 */
  followed: boolean
  /** receipt-text.ts 的人话 */
  text: string
  at: string
}

export type StewardWeekCard =
  | { state: 'off' }
  | {
      state: 'agreed' | 'declined' | 'open'
      week_start: string
      week_end: string
      /** 该点卡的那一天（新西兰日期） */
      approve_on: string
      approve_weekday: number
      href: string
    }

export type StewardYouTube =
  | { state: 'no_channel' }
  | {
      state: 'on'
      /** 授权有效（自测四平台体检里 YouTube 是「通」） */
      connected: boolean
      /** 周卡点同意时视频怎么走：now = 当场公开；scheduled = 到点自动公开（YouTube 到点跟着发，PM 2026-12-07「跟」）；off = 周卡不管视频 */
      card_mode: ReelCardMode
      /** 下一张周卡上排了那一周日子的片（周卡只授权这些） */
      films: StewardFilm[]
      /** 片单只读了最新 30 条（跟周卡同一个上限）；只进回执，不进消息 */
      truncated: boolean
      /** 过去 24 小时到点自动公开的片，YouTube 跟没跟；读不到为 'unread' */
      hour_runs: StewardHourRun[] | 'unread'
    }

/**
 * 图文按客户常设授权自动发（PM 2026-12-10）：最近一次每小时检查里要人动手的——系统放不了行的方案、被拦下的日子。
 * 社媒每天只推这一条，图文不另推（daily-plan-auto-authorize-notice.ts）。
 */
export type StewardImagePosts =
  | { state: 'off' }
  | {
      state: 'on'
      /** 这一轮只演练（真发总开关没开）：到点不会发 */
      practice: boolean
      issues: ImagePostIssue[]
      href: string
    }

export interface StewardClientFacts {
  client_id: string
  client_name: string
  review: { pending: number; capped: boolean; href: string } | 'unread'
  week_card: StewardWeekCard | 'unread'
  youtube: StewardYouTube | 'unread'
  /** 图文常设授权；没有这一项 = 没开 */
  image_posts?: StewardImagePosts | 'unread'
  /** 社媒线自测那一行（不带「社媒自测：」） */
  selftest_line: string
}

/** 总管从社媒自测那里接过来的东西（自测已经读过、判过的，不再读第二遍）。 */
export interface StewardInput {
  client_id: string
  client_name: string
  /** 社媒自测那一行（不带「社媒自测：」） */
  selftest_line: string
  /** 社媒自测四平台体检里 YouTube 是不是「通」 */
  youtube_connected: boolean
}
