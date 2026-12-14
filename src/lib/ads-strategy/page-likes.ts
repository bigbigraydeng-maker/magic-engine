/**
 * 主页涨粉广告（page_likes）在草稿卡上的几条硬规矩。纯函数，不碰 Meta。
 *
 * Meta 文档「Objective and Placements」表：PAGE_LIKES 只列了 `publisher_platforms: facebook`，
 * Instagram 不在里面。所以这种广告必须新建组时把版位锁成只投 Facebook；没写不会替你选。
 * 一次只新建一个广告组：不走多组，也不往已有的组里加（那个组的版位、优化目标不归它管，
 * 涨粉广告塞进留资组会被当成留资组判，2026-12-09 子牙、魏征复审）。
 * 草稿卡只建暂停状态的对象；开不开投由开投卡、由 PM 本人点名。
 */

import type { AdDraft, DraftProblem } from './ad-draft'
import { lockPlacements } from './placement-lock'

export const PAGE_LIKES_KIND = 'page_likes' as const

/** 按钮：点了给主页点赞 / 关注。value 里写主页编号。本仓还没有接口建成的实测记录，第一次真建就是验证。 */
export const PAGE_LIKES_CTA_TYPE = 'LIKE_PAGE'

const EXISTING_ADSET_MESSAGE = '主页涨粉要新建自己的广告组，不往已有的广告组里加'

const PLACEMENT_MESSAGE =
  '主页涨粉广告只能投 Facebook：placements 写 facebook（或 facebook_feed 这类 Facebook 位置）。没写不会替你选，写了 Instagram 也不建'

/** 版位写了、认得出、而且全是 Facebook 的位置。 */
export function pageLikesPlacementsOk(tokens: readonly string[] | undefined): boolean {
  if (!tokens || tokens.length === 0) return false
  const locked = lockPlacements(tokens)
  if (!locked.ok || !locked.lock) return false
  const platforms = locked.lock.publisherPlatforms
  return platforms.length === 1 && platforms[0] === 'facebook'
}

export function pageLikesDraftProblems(draft: AdDraft): DraftProblem[] {
  if (draft.kind !== PAGE_LIKES_KIND) return []
  const problems: DraftProblem[] = []
  if (Array.isArray(draft.adSets)) {
    problems.push({ field: 'adSets', message: '主页涨粉这次只建一个广告组，不走多个广告组' })
  }
  if (draft.existingAdSetId) {
    problems.push({ field: 'existingAdSetId', message: EXISTING_ADSET_MESSAGE })
  }
  if (!Array.isArray(draft.adSets) && !pageLikesPlacementsOk(draft.placements)) {
    problems.push({ field: 'placements', message: PLACEMENT_MESSAGE })
  }
  return problems
}

/** 旧的「开」按钮不能开它；只能从开投确认卡、由 PM 本人点名打开。 */
export function pageLikesOpenBlocked(kind: unknown, entry: string): boolean {
  return kind === PAGE_LIKES_KIND && entry !== 'go-live-card'
}

export const PAGE_LIKES_OPEN_REFUSAL = '主页涨粉只能从开投确认卡打开。这里没有开。'

/** 建之前最后一道：绕过 validateDraft 直接调 publisher 的，一次都不写。 */
export function pageLikesPublishRefusal(draft: AdDraft): { step: 'adset' | 'creative'; error: string } | null {
  if (draft.kind !== PAGE_LIKES_KIND) return null
  if (Array.isArray(draft.adSets)) {
    return { step: 'adset', error: '主页涨粉这次只建一个广告组，这次没有去建。' }
  }
  if (draft.existingAdSetId) {
    return { step: 'adset', error: `${EXISTING_ADSET_MESSAGE}，这次没有去建。` }
  }
  if (!pageLikesPlacementsOk(draft.placements)) {
    return { step: 'adset', error: '主页涨粉要新建一个只投 Facebook 的广告组，版位没锁成只投 Facebook，这次没有去建。' }
  }
  if (draft.creatives.some((creative) => !creative.videoId)) {
    return { step: 'creative', error: '主页涨粉用已上传的视频做素材，有一条没给视频，这次没有去建。' }
  }
  return null
}
