/**
 * 考卷 题A「回报在发、广告没在用」（图纸 §5）。
 * 照某个客户的只读现状改写：名字全中性、数字换成整数。🔴 不许写回任何客户名、客户编号、客户数字。
 *
 * 甲 = act_100（近 30 天花钱的账户）；乙 = act_200（老账户，近 30 天没花钱）。
 */

import type {
  AdsetInput,
  AudienceDetailInput,
  AudienceSnapshotInput,
  LedgerBuildInput,
} from '../../types'

export const EXAM_AS_OF = '2026-03-15'
export const EXAM_NOW_MS = Date.parse('2026-03-15T00:00:00Z')
export const ACCT_JIA = 'act_100'
export const ACCT_YI = 'act_200'

const DAY_MS = 86_400_000

export function daysAgoIso(days: number): string {
  return new Date(EXAM_NOW_MS - days * DAY_MS).toISOString()
}

function audience(
  id: string,
  adAccountId: string,
  subtype: string,
  countLower: number | null,
  createdDaysAgo: number,
  retentionDays: number | null,
): AudienceSnapshotInput {
  return { id, name: `名单 ${id}`, adAccountId, subtype, countLower, retentionDays, createdAt: daysAgoIso(createdDaysAgo) }
}

function detail(
  snap: AudienceSnapshotInput,
  deliveryCode: number | null,
  seeds: string[] | null,
  updatedDaysAgo: number | null,
): AudienceDetailInput {
  return {
    id: snap.id,
    name: snap.name,
    subtype: snap.subtype,
    adAccountId: snap.adAccountId,
    createdAt: snap.createdAt,
    retentionDays: snap.retentionDays,
    deliveryCode,
    deliveryDescription: deliveryCode === 200 ? 'This audience is ready for use.' : deliveryCode === null ? null : 'Audience is too small.',
    updatedAt: updatedDaysAgo === null ? null : daysAgoIso(updatedDaysAgo),
    seedAudienceIds: seeds,
    countLower: snap.countLower,
  }
}

function adset(
  id: string,
  adAccountId: string,
  spend30d: number,
  effectiveStatus: string,
  excluded: string[],
): AdsetInput {
  return {
    id,
    name: `组 ${id}`,
    adAccountId,
    effectiveStatus,
    optimizationGoal: 'LEAD_GENERATION',
    destinationType: 'ON_AD',
    includedAudienceIds: [],
    excludedAudienceIds: excluded,
    advantageAudience: 1,
    spend30d,
    lastSpendDay: spend30d > 0 ? '2026-03-14' : null,
  }
}

/** 题A：每次调用给一份新的，测试里可以随便改。 */
export function examA(): LedgerBuildInput {
  // 甲：4 个池子、4 个能投的相似人群、没有上传名单
  const poolForm = audience('aud_pool_form', ACCT_JIA, 'ENGAGEMENT', 1000, 120, 90)
  const poolVideo = audience('aud_pool_video', ACCT_JIA, 'ENGAGEMENT', 50_000, 120, 365)
  const poolPage = audience('aud_pool_page', ACCT_JIA, 'ENGAGEMENT', 3000, 120, 365)
  const poolOpen = audience('aud_pool_open', ACCT_JIA, 'ENGAGEMENT', 1300, 120, 90)
  const lal1 = audience('aud_lal_1', ACCT_JIA, 'LOOKALIKE', -1, 60, 0)
  const lal2 = audience('aud_lal_2', ACCT_JIA, 'LOOKALIKE', 1000, 60, 0)
  const lal3 = audience('aud_lal_3', ACCT_JIA, 'LOOKALIKE', 1000, 60, 0)
  const lal4 = audience('aud_lal_4', ACCT_JIA, 'LOOKALIKE', 1000, 60, 0)
  // 乙：1 份上传名单（乙的相似人群的种子）、1 份排除名单（建了 45 天）、1 个能投的相似人群
  const list = audience('aud_list', ACCT_YI, 'CUSTOM', 1000, 90, 0)
  const excl = audience('aud_excl', ACCT_YI, 'CUSTOM', 1000, 45, 0)
  const lalB = audience('aud_lal_b', ACCT_YI, 'LOOKALIKE', 35_000, 80, 0)

  const audiences = [poolForm, poolVideo, poolPage, poolOpen, lal1, lal2, lal3, lal4, list, excl, lalB]
  const details: AudienceDetailInput[] = [
    detail(poolForm, 200, [], 2),
    detail(poolVideo, 200, [], 2),
    detail(poolPage, 200, [], 2),
    detail(poolOpen, 200, [], 2),
    detail(lal1, 200, ['aud_pool_form'], 60),
    detail(lal2, 200, ['aud_pool_form'], 60),
    detail(lal3, 200, ['aud_pool_form'], 60),
    detail(lal4, 200, ['aud_pool_video'], 60),
    detail(list, 200, [], 90),
    detail(excl, 200, [], 45),
    detail(lalB, 200, ['aud_list'], 80),
  ]

  const adsets: AdsetInput[] = [
    adset('as_1', ACCT_JIA, 500, 'ACTIVE', []),
    adset('as_2', ACCT_JIA, 300, 'ACTIVE', []),
    adset('as_3', ACCT_JIA, 200, 'ACTIVE', ['aud_pool_form']),
    // 乙的老组：近 30 天没花钱、停着；只有它排除过排除名单
    adset('as_old', ACCT_YI, 0, 'PAUSED', ['aud_excl']),
  ]

  return {
    clientId: 'client-exam-a',
    asOfDate: EXAM_AS_OF,
    nowMs: EXAM_NOW_MS,
    accounts: [ACCT_JIA, ACCT_YI],
    audiences,
    details,
    adsets,
    registry: [],
    signals: {
      mode: 'live',
      tiers: [
        { eventName: 'tier_one', count30d: 300, lastDay: '2026-03-14' },
        { eventName: 'tier_two', count30d: 60, lastDay: '2026-03-14' },
        { eventName: 'tier_three', count30d: 20, lastDay: '2026-03-13' },
        { eventName: 'tier_four', count30d: 5, lastDay: '2026-03-10' },
      ],
      // 6 天没跑，全在 7 天以前
      jobMissedDays: ['2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23', '2026-02-24', '2026-02-25'],
    },
    snapshotCapturedAt: daysAgoIso(1),
  }
}
