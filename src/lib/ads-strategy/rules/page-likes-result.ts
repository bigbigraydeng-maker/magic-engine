/**
 * 广告级规则 · 主页涨粉广告的结果口径（纯函数，无 I/O）。
 *
 * 优化目标是 PAGE_LIKES 的广告组只按「涨了几个粉」判：Meta 报表里的 `like` 动作（主页新增的赞 / 关注）。
 * 不按留资、开聊判 —— 这种广告本来就不收联系方式，按留资数永远是 0，拿去判「花钱没结果」就是误判。
 * 它不进 `CoreMetric`（留资 / 开聊那套口径给成绩单、单次成本灯、合格客人用），只在需要的几处单独认。
 */

export const PAGE_LIKES_GOAL = 'PAGE_LIKES'

/** Meta 报表里主页新增赞 / 关注的动作名（字段 `like`，别名 `actions:like`）。 */
export const PAGE_LIKE_ACTION = 'like'

export function isPageLikesGoal(goal: string | null | undefined): boolean {
  return typeof goal === 'string' && goal.toUpperCase() === PAGE_LIKES_GOAL
}

/**
 * 一行日数据里主页新增了几个粉。
 * actions 读不到 = null（读不到 ≠ 0，不许拿 0 顶）；读到了但里面没有 like 动作 = 0。
 * like 那一项的数不是一个非负数（空、null、乱码）= null，同样不当 0。
 */
export function pageLikesOf(actions: ReadonlyArray<{ action_type: string; value: string } | null> | null | undefined): number | null {
  if (!Array.isArray(actions)) return null
  const hit = actions.find((a) => a !== null && typeof a === 'object' && a.action_type === PAGE_LIKE_ACTION)
  if (!hit) return 0
  const raw: unknown = hit.value
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : null
  if (typeof raw !== 'string' || !/^\d+(\.\d+)?$/.test(raw.trim())) return null
  return Number(raw.trim())
}
