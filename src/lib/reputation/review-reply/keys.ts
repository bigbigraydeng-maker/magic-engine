/** 两个动作键。单独一个文件、零 import：客户端组件和待办都能引用。 */
export const REPLY_REVIEW_ACTION_KEY = 'reputation.reply_review'
export const REPLY_REVIEW_PRAISE_ACTION_KEY = 'reputation.reply_review_praise'
/** 设置页里这一块的锚点。 */
export const REVIEW_REPLY_SECTION = 'google-review-reply'

export function reviewReplySettingsPath(clientId: string): string {
  return `/dashboard/clients/${encodeURIComponent(clientId)}/settings?section=${REVIEW_REPLY_SECTION}`
}
