/**
 * 社媒总管 · 消息里给 PM 的直达链接（纯函数）。跟今日待办、周卡页面同一套地址。
 */

import { APP_BASE } from '@/lib/pm-todo/binding-request-items'

/** 审核页，只看这个客户的片。 */
export const reviewHref = (clientId: string) => `${APP_BASE}/dashboard/factory?client=${encodeURIComponent(clientId)}`

/** 本周总览拉到「批下一周」那张周卡。 */
export const weekCardHref = (clientId: string) =>
  `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/daily-plan?tab=overview#approve-week`
