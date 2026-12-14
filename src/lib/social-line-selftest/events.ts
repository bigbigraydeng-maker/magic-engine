/**
 * 社媒线六站自测的手动叫醒事件。定时叫醒不走它（Inngest 定时器自己的事件）。
 *
 * data.dry_run = true：照样读库、判站、写回执，只是不推 Telegram。
 * 🔴 只读：不发布、不调平台接口、不给任何客户发东西。
 */
export const SOCIAL_LINE_SELFTEST_REQUESTED = 'social.line_selftest.requested'

export interface SocialLineSelftestRequestedData {
  readonly dry_run?: boolean
  /** 谁叫醒的 / 为什么；只进日志 */
  readonly reason?: string
}
