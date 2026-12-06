/**
 * 卫青 · 主脑考试入口：跟正式跑同一条 decideFromFacts，只是读数来自假题诊断、不调模型、不推送。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { EXAM_NO_MODEL_REASON, examFacts, runHeadExam, type HeadExamRecorder } from '../exam'
import { diag } from './fixtures'

const NOW = new Date('2026-12-14T18:15:00Z')
const input = {
  clientId: 'demo-client', label: '演示旅行社',
  diagnoses: [diag('D3', 'adset_a'), diag('D3', 'adset_b', { status: 'not_comparable' })],
  evalDate: '2026-12-14', roundStartedAt: '2026-12-14T18:15:00.000Z',
}

function recorder(): HeadExamRecorder & { finished: Array<{ id: string; opts: CronRunFinishOpts }> } {
  const finished: Array<{ id: string; opts: CronRunFinishOpts }> = []
  return { finished, start: vi.fn(async () => 'exam-1'), finish: vi.fn(async (id, _ms, opts) => { finished.push({ id, opts }) }), now: () => NOW }
}

describe('主脑考试入口', () => {
  it('把假题诊断装成「巡察那一行能用」，目标卡、框和花费写「考试不看」', () => {
    const f = examFacts(input, NOW)
    expect([f.today, f.dataThrough, f.patrol.usable, f.patrol.date]).toEqual(['2026-12-15', '2026-12-14', true, '2026-12-14'])
    expect(f.goal).toEqual({ ok: false, reason: '考试只考排先后，不看目标卡、框和花费' })
    expect(f.frame).toEqual({ ok: false, reason: '考试只考排先后，不看目标卡、框和花费' })
    expect(f.patrol.problems).toHaveLength(2)
  })

  it('🔴 决定记录：只收成立的发现、挑中 A 组、固定规则排（不调模型）、不推送、写明只提议；记在考试专用的运行记录里', async () => {
    const rec = recorder()
    const r = await runHeadExam(input, rec)
    expect(rec.start).toHaveBeenCalledTimes(1)
    expect(rec.finished).toHaveLength(1)
    expect(rec.finished[0].id).toBe('exam-1')
    expect(rec.finished[0].opts.summary).toEqual({ ...r })
    expect([r.trigger, r.exam_round_started_at, r.client_ids, r.request_id]).toEqual(['exam', input.roundStartedAt, ['demo-client'], 'exam-1'])
    const c = r.clients[0]
    expect(c.candidates.map(x => x.id)).toEqual(['D3:adset_a'])
    expect(c.rank).toMatchObject({ method: 'fallback', model: null, usage: null, fallbackReason: EXAM_NO_MODEL_REASON })
    expect(c.rank.picks).toEqual([{ candidateId: 'D3:adset_a', rank: 1, why: '固定先后：花钱没结果' }])
    expect([c.delivery, c.delivery_fix, c.execution]).toEqual(['not_sent_exam', null, 'proposal_only_not_executed'])
  })
})
