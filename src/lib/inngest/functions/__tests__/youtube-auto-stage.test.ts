/**
 * 每天早上自动补传私享版的 Inngest 外壳：叫醒方式、关掉的开关、同一时间只跑一轮、登记表的定时跟代码一致、排在每周出稿之后和社媒总管之前。
 */
import { describe, expect, it } from 'vitest'
import {
  YOUTUBE_AUTO_STAGE_CRON,
  YOUTUBE_AUTO_STAGE_FUNCTION_ID,
  YOUTUBE_AUTO_STAGE_JOB,
  autoStageEnabled,
  requestFromEvent,
  youtubeAutoStage,
} from '../youtube-auto-stage'
import { SOCIAL_LINE_SELFTEST_CRON } from '../social-line-selftest'
import { YOUTUBE_AUTO_STAGE_REQUESTED } from '@/lib/youtube-publish/auto-stage'

describe('youtube-auto-stage 外壳', () => {
  it('定时叫醒 = 真排；手动叫醒写明 dry_run: true 才演练', () => {
    expect(requestFromEvent({ name: 'inngest/scheduled.timer' }, {})).toEqual({ trigger: 'cron', dryRun: false, enabled: true })
    expect(requestFromEvent({ name: YOUTUBE_AUTO_STAGE_REQUESTED, data: {} }, {})).toEqual({ trigger: 'manual', dryRun: false, enabled: true })
    expect(requestFromEvent({ name: YOUTUBE_AUTO_STAGE_REQUESTED, data: { dry_run: true } }, {})).toEqual({ trigger: 'manual', dryRun: true, enabled: true })
    expect(requestFromEvent({ name: YOUTUBE_AUTO_STAGE_REQUESTED, data: { dry_run: 'yes' } }, {})).toEqual({ trigger: 'manual', dryRun: false, enabled: true })
  })

  it('默认开；Render 上设 YOUTUBE_AUTO_STAGE=off 就关', () => {
    expect(autoStageEnabled({})).toBe(true)
    expect(autoStageEnabled({ YOUTUBE_AUTO_STAGE: 'off' })).toBe(false)
    expect(autoStageEnabled({ YOUTUBE_AUTO_STAGE: ' OFF ' })).toBe(false)
    expect(autoStageEnabled({ YOUTUBE_AUTO_STAGE: 'on' })).toBe(true)
  })

  it('同一时间只许跑一轮；不重跑；有失败收口', () => {
    expect(YOUTUBE_AUTO_STAGE_FUNCTION_ID).toBe('cloud-youtube-auto-stage')
    expect(youtubeAutoStage.opts.singleton).toEqual({ mode: 'skip' })
    expect(youtubeAutoStage.opts.retries).toBe(0)
    expect(typeof youtubeAutoStage.opts.onFailure).toBe('function')
  })

  it('登记表里的定时就是代码里那一条（去掉时区前缀）；06:50 在社媒总管 07:25 之前', async () => {
    const { CRON_REGISTRY } = await import('@/lib/cron/registry')
    const entry = CRON_REGISTRY.find(e => e.jobName === YOUTUBE_AUTO_STAGE_JOB)
    expect(entry?.schedule).toBe(YOUTUBE_AUTO_STAGE_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(entry?.scheduler).toBe('inngest')
    expect(entry?.logsRuns).toBe(true)
    expect(entry?.service).toBe(`inngest:${YOUTUBE_AUTO_STAGE_FUNCTION_ID}`)
    expect(YOUTUBE_AUTO_STAGE_CRON).toBe('TZ=Pacific/Auckland 50 6 * * *')
    expect(SOCIAL_LINE_SELFTEST_CRON).toBe('TZ=Pacific/Auckland 25 7 * * *')
  })

  // 第一次载入整份函数清单要两秒多，放宽到 30 秒。
  it('已注册进云端函数清单', async () => {
    const { cloudFunctions } = await import('../index')
    expect(cloudFunctions.map(f => f.id())).toContain(YOUTUBE_AUTO_STAGE_FUNCTION_ID)
  }, 30_000)
})
