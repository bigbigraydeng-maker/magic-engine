/**
 * 社媒线六站：每站怎么判（考卷 §3）。只看事实，不拿人工补的记录凑数。
 */
import { describe, expect, it } from 'vitest'
import {
  chainStations,
  judgeAllStations,
  judgeLearning,
  judgeLookBack,
  judgeProduction,
  judgePublish,
  judgeReview,
  judgeTopic,
  station,
  summarize,
} from '../stations'
import { NOW, facts, iso, order, plan, publicOrder } from './fixtures'

describe('第 1 站 选题', () => {
  it('最近两周系统排了每周计划（有条目）→ 通', () => {
    const r = judgeTopic(facts(), NOW)
    expect(r.status).toBe('pass')
    expect(r.evidence).toMatchObject({ weekly_plans: 1, latest_plan_week: '2026-11-30', latest_plan_items: 4, latest_plan_formats: ['reel×2', 'story×2'] })
  })

  it('视频工厂自己定的题也算 → 通', () => {
    const r = judgeTopic(facts({ plans: [], orders: [order({ source_kind: 'system_topic', created_at: iso(2) })] }), NOW)
    expect(r.status).toBe('pass')
    expect(r.evidence.factory_topic_orders).toBe(1)
  })

  it('🔴 人上传的片不算系统选题；空计划、两周前的计划也不算 → 断，并写明自动下单开关', () => {
    const r = judgeTopic(facts({ plans: [plan({ item_count: 0 }), plan({ id: 'old', created_at: iso(20) })], orders: [order({ source_kind: 'uploaded' })] }), NOW)
    expect(r.status).toBe('break')
    expect(r.basis).toContain('自动下单开关没开')
  })
})

describe('第 2 站 出片', () => {
  it('有做好的片 → 通，并分开数系统定题的和人上传的', () => {
    const r = judgeProduction(facts({ orders: [order(), order({ id: 'b', source_kind: 'system_topic' }), order({ id: 'c', source_kind: 'other' })] }), NOW)
    expect(r.status).toBe('pass')
    expect(r.evidence).toMatchObject({ videos: 3, factory_topic_videos: 1, uploaded_videos: 1, other_videos: 1 })
  })

  it('做坏的、没有视频的、两周前的都不算 → 断', () => {
    const r = judgeProduction(facts({ orders: [order({ status: 'failed' }), order({ id: 'b', has_video: false }), order({ id: 'c', created_at: iso(20) })] }), NOW)
    expect(r.status).toBe('break')
  })

  it('这周计划一条短视频都没排、工厂也没自己定题 → 这站不考（not_planned），不算断', () => {
    const r = judgeProduction(facts({ plans: [plan({ formats: { story: 3, image_post: 1 } })], orders: [] }), NOW)
    expect(r.status).toBe('not_planned')
    expect(r.basis).toContain('2026-11-30 那周的计划没排短视频')
  })

  it('计划排了短视频却没出片，或工厂自己定了题却没出片 → 断（不能借「没排」躲过去）', () => {
    expect(judgeProduction(facts({ plans: [plan({ formats: { reel: 1 } })], orders: [] }), NOW).status).toBe('break')
    const sysTopic = order({ source_kind: 'system_topic', has_video: false, created_at: iso(2) })
    expect(judgeProduction(facts({ plans: [plan({ formats: { story: 3 } })], orders: [sysTopic] }), NOW).status).toBe('break')
    expect(judgeProduction(facts({ plans: [], orders: [] }), NOW).status).toBe('break')
  })
})

describe('第 3 站 审', () => {
  it('马良画面检查通过 / 双审通过都算 → 通', () => {
    expect(judgeReview(facts({ orders: [order({ maliang: null, dual_review_passed: true })] }), NOW).status).toBe('pass')
    expect(judgeReview(facts({ orders: [order({ maliang: 'pass' })] }), NOW).status).toBe('pass')
  })

  it('都没过或都没审 → 断，并分开数', () => {
    const r = judgeReview(facts({ orders: [order({ maliang: 'fail' }), order({ id: 'b', maliang: 'unverifiable' }), order({ id: 'c', maliang: null })] }), NOW)
    expect(r.status).toBe('break')
    expect(r.evidence).toMatchObject({ machine_review_passed: 0, maliang_fail: 1, maliang_unverifiable: 1, not_reviewed: 1 })
  })
})

describe('第 4 站 发布（PM 点头 → 发出 → 读回确认）', () => {
  it('人点过头、平台读回是公开、两周内 → 通', () => {
    const r = judgePublish(facts({ public_orders: [publicOrder('p1', 3)] }), NOW)
    expect(r.status).toBe('pass')
    expect(r.evidence.public_after_approval).toBe(1)
  })

  it('🔴 只存成草稿、没人点头、人在后台手动转公开（时间是估的）、Story 发出但没读回 —— 都不算', () => {
    const r = judgePublish(facts({
      orders: [
        order({ id: 'draft', approved: true, published: { platform: 'facebook', video_state: 'DRAFT', ref: 'v1', published_at: iso(2), estimated: false } }),
      ],
      public_orders: [
        publicOrder('no-nod', 3, { approved: false }),
        publicOrder('manual', 4, { published: { platform: 'facebook', video_state: 'PUBLISHED', ref: 'v3', published_at: iso(4), estimated: true } }),
        publicOrder('old', 40),
      ],
      stories: { sent_in_window: 9, last_sent_at: iso(1) },
    }), NOW)
    expect(r.status).toBe('break')
    expect(r.evidence).toMatchObject({ public_after_approval: 0, uploaded_as_draft: 1, manual_public_total: 1, stories_sent_in_window: 9, story_readback_exists: false })
    expect(r.basis).toContain('存成草稿 1 条')
    expect(r.basis).toContain('Story 发出 9 条，但系统没有读回确认那一步')
    expect(r.basis).toMatch(/系统最近一次公开在 \d{4}-\d{2}-\d{2}/)
  })

  it('从没公开过 → 写明「系统从没公开过一条」', () => {
    expect(judgePublish(facts(), NOW).basis).toContain('系统从没公开过一条')
  })
})

describe('第 5 站 回头看', () => {
  it('公开还不满 96 小时（95 小时）→ 还没到时候（waiting），不算断，说明里写 96 小时', () => {
    const r = judgeLookBack(facts({ public_orders: [publicOrder('p1', 95 / 24)] }), NOW)
    expect(r.status).toBe('waiting')
    expect(r.basis).toContain('96 小时')
  })

  it('满 96 小时（97 小时）没读到数 → 断；读不出来（unmeasurable）也不算读到', () => {
    expect(judgeLookBack(facts({ public_orders: [publicOrder('p1', 97 / 24)] }), NOW).status).toBe('break')
    const f = facts({ public_orders: [publicOrder('p1', 6)], measurements: [{ post_id: `${'9'.repeat(10)}_v-p1`, status: 'unmeasurable', measured_at: iso(3) }] })
    expect(judgeLookBack(f, NOW).status).toBe('break')
  })

  it('读到 72 小时的数（部分读到也算；回执编号可能是「主页号_视频号」）→ 通', () => {
    const f = facts({ public_orders: [publicOrder('p1', 6)], measurements: [{ post_id: '1234567890_v-p1', status: 'partial', measured_at: iso(3) }] })
    expect(judgeLookBack(f, NOW).status).toBe('pass')
  })

  it('不满 96 小时但已经读到数了 → 通（不是「还没到时候」）', () => {
    const f = facts({ public_orders: [publicOrder('p1', 3.5)], measurements: [{ post_id: 'v-p1', status: 'ok', measured_at: iso(0, 12) }] })
    const r = judgeLookBack(f, NOW)
    expect(r.status).toBe('pass')
    expect(r.basis).toBe('1 条片读到了 72 小时的数')
  })

  it('🔴 编号只是包含、不是「等于」或「_ 结尾」的读数不算这条片的', () => {
    const f = facts({ public_orders: [publicOrder('p1', 6)], measurements: [{ post_id: 'v-p1-other', status: 'ok', measured_at: iso(3) }, { post_id: 'xv-p1', status: 'ok', measured_at: iso(3) }] })
    expect(judgeLookBack(f, NOW).status).toBe('break')
  })
})

describe('第 6 站 记下来交回选题', () => {
  // 读到数在 iso(3) = 新西兰 2026-12-03；回看建议日期要晚于这天才算带上了这次的数
  const measured = { public_orders: [publicOrder('p1', 6)], measurements: [{ post_id: 'v-p1', status: 'ok', measured_at: iso(3) }] }
  const longAgo = { public_orders: [publicOrder('p1', 12)], measurements: [{ post_id: 'v-p1', status: 'ok', measured_at: iso(9) }] }

  it('读到数之后排的每周计划带上了更新的回看建议 → 通', () => {
    const r = judgeLearning(facts({ ...measured, plans: [plan({ created_at: iso(1), readback_read: 'ok', readback_as_of: '2026-12-05' })] }), NOW)
    expect(r.status).toBe('pass')
    expect(r.evidence).toMatchObject({ plans_with_readback: 1, first_measured_on: '2026-12-03', latest_plan_readback_as_of: '2026-12-05' })
  })

  it('🔴 计划是读到数之后重存的，但沿用的是旧回看建议（日期不晚于读到数那天）→ 不算通', () => {
    for (const asOf of ['2026-11-30', '2026-12-03']) {
      const r = judgeLearning(facts({ ...measured, plans: [plan({ created_at: iso(1), readback_read: 'ok', readback_as_of: asOf })] }), NOW)
      expect(r.status).not.toBe('pass')
    }
    expect(judgeLearning(facts({ ...measured, plans: [plan({ created_at: iso(1), readback_read: 'ok', readback_as_of: null })] }), NOW).status).not.toBe('pass')
  })

  it('读到数还不满 8 天、还没有新计划带上它 → 还没到时候（waiting），不算断', () => {
    expect(judgeLearning(facts({ ...measured, plans: [] }), NOW).status).toBe('waiting')
    expect(judgeLearning(facts({ ...measured, plans: [plan({ created_at: iso(1), readback_read: 'none' })] }), NOW).status).toBe('waiting')
    expect(judgeLearning(facts({ ...measured, plans: [plan({ created_at: iso(5), readback_read: 'ok', readback_as_of: '2026-12-05' })] }), NOW).status).toBe('waiting')
  })

  it('读到数已经 8 天以上，之后的计划都没带上 → 断', () => {
    const r = judgeLearning(facts({ ...longAgo, plans: [plan({ created_at: iso(1), readback_read: 'none' })] }), NOW)
    expect(r.status).toBe('break')
    expect(r.basis).toContain('8 天以上')
  })

  it('没有读到数的片 → 断', () => {
    expect(judgeLearning(facts(), NOW).basis).toBe('没有读到数的片，没东西可记')
  })
})

describe('串起来', () => {
  it('第一个不通的站之后都是「没轮到」，原始结果留着', () => {
    const chained = chainStations([station(1, 'pass', 'a'), station(2, 'break', 'b'), station(3, 'pass', 'c'), station(4, 'break', 'd'), station(5, 'pass', 'e'), station(6, 'pass', 'f')])
    expect(chained.map(s => s.status)).toEqual(['pass', 'break', 'not_reached', 'not_reached', 'not_reached', 'not_reached'])
    expect(chained[2].evidence).toMatchObject({ raw_status: 'pass', raw_basis: 'c' })
    expect(summarize(chained)).toEqual({ passedCount: 1, brokenAt: 2 })
  })

  it('第 2 站「这周没排短视频」也算停在这一站，后面都没轮到', () => {
    const chained = chainStations([station(1, 'pass', ''), station(2, 'not_planned', ''), station(3, 'break', ''), station(4, 'break', ''), station(5, 'break', ''), station(6, 'break', '')])
    expect(summarize(chained)).toEqual({ passedCount: 1, brokenAt: 2 })
    expect(chained.slice(2).every(s => s.status === 'not_reached')).toBe(true)
  })

  it('「还没到时候」也算停在这一站', () => {
    const chained = chainStations([station(1, 'pass', ''), station(2, 'pass', ''), station(3, 'pass', ''), station(4, 'pass', ''), station(5, 'waiting', ''), station(6, 'break', '')])
    expect(summarize(chained)).toEqual({ passedCount: 4, brokenAt: 5 })
    expect(chained[5].status).toBe('not_reached')
  })

  it('一条人上传、机审过、点了头却只存成草稿的线 → 通 3 站，断在第 4 站「发布」', () => {
    const f = facts({
      orders: [order({ approved: true, published: { platform: 'facebook', video_state: 'DRAFT', ref: 'v1', published_at: iso(4), estimated: false } })],
    })
    const s = judgeAllStations(f, NOW)
    expect(summarize(s)).toEqual({ passedCount: 3, brokenAt: 4 })
    expect(s[3].name).toBe('发布')
  })

  it('整条走通 → 6 站全通', () => {
    const f = facts({
      plans: [plan({ created_at: iso(1), readback_read: 'ok', readback_as_of: '2026-12-05' })],
      public_orders: [publicOrder('p1', 6)],
      measurements: [{ post_id: 'v-p1', status: 'ok', measured_at: iso(3) }],
    })
    expect(summarize(judgeAllStations(f, NOW))).toEqual({ passedCount: 6, brokenAt: null })
  })
})
