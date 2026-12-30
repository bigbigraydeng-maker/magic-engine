/** 内容规则和执行共用：拿这个客户的 Google 授权，读线上那一条评价。 */

import { getGbpAccessToken } from '@/lib/gbp/auth'
import { getGbpReview, reviewBelongsToLocation, type GbpReview, type GbpReviewFailure } from '@/lib/gbp/reviews'

export interface ReviewAccessDeps {
  getToken: typeof getGbpAccessToken
  getReview: typeof getGbpReview
}

export const defaultReviewAccessDeps = (): ReviewAccessDeps => ({
  getToken: getGbpAccessToken,
  getReview: getGbpReview,
})

export type LiveReviewResult =
  | { readonly ok: true; readonly review: GbpReview; readonly accessToken: string }
  | { readonly ok: false; readonly transient: boolean; readonly reason: string }

const FAILURE_TEXT: Readonly<Record<GbpReviewFailure, string>> = {
  not_allowed: 'Google 不让我们读这家店的评价',
  not_found: '这条评价在 Google 上找不到了，可能已被删除',
  rate_limited: 'Google 说读得太频繁',
  api_failed: 'Google 暂时没有正常回应',
}

export async function readLiveReview(
  deps: ReviewAccessDeps,
  clientId: string,
  reviewName: string,
): Promise<LiveReviewResult> {
  const auth = await deps.getToken(clientId)
  if (!auth.ok) {
    return { ok: false, transient: false, reason: 'Google 商家页没有连上，或授权已失效' }
  }
  const location = auth.connection.location_name
  if (!location || !reviewBelongsToLocation(reviewName, location)) {
    return { ok: false, transient: false, reason: '这条评价不是这个客户门店的，不能回' }
  }
  const live = await deps.getReview(reviewName, auth.accessToken)
  if (!live.ok) {
    const transient = live.reason === 'api_failed' || live.reason === 'rate_limited'
    return { ok: false, transient, reason: `${FAILURE_TEXT[live.reason]}（${live.detail}）` }
  }
  return { ok: true, review: live.value, accessToken: auth.accessToken }
}
