/**
 * 社媒总管 · 消息里给 PM 的直达链接（纯函数）。跟今日待办、周卡页面同一套地址。
 */

import { APP_BASE } from '@/lib/pm-todo/binding-request-items'

/** 审核页，只看这个客户的片。 */
export const reviewHref = (clientId: string) => `${APP_BASE}/dashboard/factory?client=${encodeURIComponent(clientId)}`

/** 客户设置页「社媒授权与连接」那一块：Facebook、YouTube 重新授权的按钮都在这里。 */
export const socialConnectionsHref = (clientId: string) =>
  `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/settings?tab=connect&section=social-connections`

/** 图文帖子页（每日计划），自动发布那一块和「停止自动发布」都在这里。 */
export const imagePostsHref = (clientId: string) => `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/daily-plan`

/** 本周总览拉到「批下一周」那张周卡。 */
export const weekCardHref = (clientId: string) =>
  `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/daily-plan?tab=overview#approve-week`
