/**
 * 假题本身对不对：用真实的诊断编排（runDiagnostics）跑一遍，A 组必须被认出来，B 组不能被报。
 * 输入按 loader.ts 的同一套整理函数拼（latestSnapshotsAsOf / realSettingChanges / …），不另写判断。
 */
import { describe, expect, it } from 'vitest'
import { localDayEndUtc } from '@/lib/ads-strategy/portfolio/diagnostics/context'
import { adPageSightings, latestAdRowsEver, latestSnapshotsAsOf, realSettingChanges } from '@/lib/ads-strategy/portfolio/diagnostics/loader'
import { runDiagnostics } from '@/lib/ads-strategy/portfolio/diagnostics/run'
import type { AccountInput, DailyRow, DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import { EXAM_IDS, EXAM_OUTCOME, SELFTEST_AD_ACCOUNT_ID, SELFTEST_CLIENT_ID, SELFTEST_TIMEZONE, buildExamRows, examEvalDate } from '../exam'

const NOW = new Date('2026-12-05T18:30:00Z') // 新西兰 12-06 07:30

function inputFrom(now: Date): DiagnosisInput {
  const exam = buildExamRows(now)
  const endMs = localDayEndUtc(exam.evalDate, SELFTEST_TIMEZONE)
  const toDaily = (r: (typeof exam.daily)[number]): DailyRow => ({ ...r, video_thruplays: null, frequency_7d: null })
  const account: AccountInput = {
    adAccountId: SELFTEST_AD_ACCOUNT_ID, shared: false, hiddenFromAdHealth: false,
    timezone: SELFTEST_TIMEZONE, currency: 'NZD',
    snapshots: latestSnapshotsAsOf(exam.snapshots, endMs),
    daily: exam.daily.filter(r => r.level !== 'ad').map(toDaily),
    hourly: {}, hourlyError: null,
    latestCaptures: exam.captures.map(c => ({ level: c.level, complete: c.complete, skipped_shared: c.skipped_shared, error: c.error, captured_at: c.captured_at })),
    lastInsightDate: exam.evalDate,
    adDaily: exam.daily.filter(r => r.level === 'ad').map(toDaily),
    settingChanges: realSettingChanges(exam.snapshots),
    audienceHistory: [],
    recentAds: latestAdRowsEver(exam.snapshots),
    adPageHistory: adPageSightings(exam.snapshots),
  }
  return {
    clientId: SELFTEST_CLIENT_ID, date: exam.evalDate, evaluatedAt: now.toISOString(),
    outcome: EXAM_OUTCOME,
    outcomeConfigured: true, messagingReferralAvailable: false, digestRecipients: [],
    clientPageId: null, accounts: [account],
  }
}

describe('自测假题', () => {
  it('评估日是新西兰的昨天', () => {
    expect(examEvalDate(NOW)).toBe('2026-12-05')
  })

  it('真实诊断认出 A 组花钱没结果，B 组不被报', () => {
    const run = runDiagnostics(inputFrom(NOW))
    const hits = run.diagnoses.filter(d => d.status === 'hit')
    const d3 = hits.filter(d => d.code === 'D3')
    expect(d3).toHaveLength(1)
    expect(d3[0].units.map(u => u.id)).toEqual([EXAM_IDS.badAdset])
    expect(hits.some(d => d.units.some(u => u.id === EXAM_IDS.okAdset || u.id === EXAM_IDS.okAd))).toBe(false)
  })

  it('换一天跑，题目一样（只是日期前滚）', () => {
    const later = new Date(NOW.getTime() + 3 * 86_400_000)
    const a = buildExamRows(NOW)
    const b = buildExamRows(later)
    expect(b.evalDate).toBe('2026-12-08')
    expect(b.daily.length).toBe(a.daily.length)
    expect(b.daily.map(r => [r.level, r.entity_id, r.spend, r.leads])).toEqual(a.daily.map(r => [r.level, r.entity_id, r.spend, r.leads]))
    const d3 = runDiagnostics(inputFrom(later)).diagnoses.filter(d => d.code === 'D3' && d.status === 'hit')
    expect(d3.map(d => d.units[0].id)).toEqual([EXAM_IDS.badAdset])
  })

  it('所有造出来的行都只属于演示旅行社', () => {
    const exam = buildExamRows(NOW)
    const ids = new Set([...exam.snapshots, ...exam.captures, ...exam.daily].map(r => r.client_id))
    expect([...ids]).toEqual([SELFTEST_CLIENT_ID])
  })
})
