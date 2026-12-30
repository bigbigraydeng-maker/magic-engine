/**
 * Google Business Profile 评价回复 · 写。
 *
 * 🔴 发出去所有人都看得见。只许 `src/lib/capabilities/` 引用
 *    （登记在 `kernel/boundaries.ts` 的 PROVIDER_WRITE_MODULES）。
 *    PUT 是整条覆盖：同一条评价重复写同一段字，结果一样。
 */

import { GBP_REVIEWS_API_BASE, failureOfStatus, isReviewName, type GbpReviewResult } from './reviews'

const TIMEOUT_MS = 15_000

async function send(url: string, init: RequestInit): Promise<GbpReviewResult<null>> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return { ok: false, reason: failureOfStatus(res.status), detail: `Google 回了 ${res.status}` }
    return { ok: true, value: null }
  } catch (e) {
    return { ok: false, reason: 'api_failed', detail: e instanceof Error ? e.message : String(e) }
  }
}

export async function putGbpReviewReply(
  reviewName: string,
  comment: string,
  accessToken: string,
): Promise<GbpReviewResult<null>> {
  if (!isReviewName(reviewName)) return { ok: false, reason: 'not_found', detail: '评价编号形状不对' }
  return send(`${GBP_REVIEWS_API_BASE}/${reviewName}/reply`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ comment }),
  })
}

export async function deleteGbpReviewReply(reviewName: string, accessToken: string): Promise<GbpReviewResult<null>> {
  if (!isReviewName(reviewName)) return { ok: false, reason: 'not_found', detail: '评价编号形状不对' }
  return send(`${GBP_REVIEWS_API_BASE}/${reviewName}/reply`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
}
