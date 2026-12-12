// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { judgeCallHandoff, readHandoffFeedback, type HandoffFact } from '../call-handoff-verdict'

const g = (key: string, value = 'x', quote = 'x'): HandoffFact => ({ key, value, quote, speaker: 'customer' })
const e = (key: string, value = 'x', quote = 'x'): HandoffFact => ({ key, value, quote, speaker: 'employee' })

describe('judgeCallHandoff（通话后 AI 试判：留给员工还是交给 AI，只判不动）', () => {
  it('客人没开口 / 要求别联系：不判', () => {
    expect(judgeCallHandoff([g('not_ready_now')], 'no')).toBeNull()
    expect(judgeCallHandoff([g('not_ready_now')], 'unclear')).toBeNull()
    expect(judgeCallHandoff([g('do_not_contact')], 'yes')).toBeNull()
  })

  it('客人说了出发时间 / 人数 / 想去的团 / 约回电：留给员工，哪怕也说了「先发资料」', () => {
    const r = judgeCallHandoff([g('travel_window', 'March'), g('party_size', '2'), g('next_step', 'send brochure', 'send me the brochure')], 'yes')
    expect(r).toMatchObject({ verdict: 'stay_staff', unsure: false })
    expect(r?.reason).toContain('出发时间')
    expect(judgeCallHandoff([g('callback_time', 'Friday 3pm')], 'yes')).toMatchObject({ verdict: 'stay_staff' })
  })

  it('员工介绍的团不算客人想去', () => {
    expect(judgeCallHandoff([e('destination_or_tour'), g('next_step', 'send info', 'just email me the info')], 'yes')).toMatchObject({ verdict: 'to_ai' })
  })

  it('客人说没准备好 / 不考虑 / 只要资料：交给 AI', () => {
    expect(judgeCallHandoff([g('not_ready_now')], 'yes')?.verdict).toBe('to_ai')
    expect(judgeCallHandoff([g('not_interested')], 'yes')?.verdict).toBe('to_ai')
    expect(judgeCallHandoff([g('next_step', 'email itinerary', 'can you email me the itinerary')], 'yes')?.verdict).toBe('to_ai')
  })

  it('什么都没听出来：留给员工并标「拿不准」', () => {
    expect(judgeCallHandoff([e('next_step', 'will email', 'I will email you')], 'yes')).toMatchObject({ verdict: 'stay_staff', unsure: true })
  })

  it('读员工打分：格式不对当没打', () => {
    expect(readHandoffFeedback({ verdict: 'to_ai', correct: true, at: '2026-12-11T00:00:00Z' })).toMatchObject({ correct: true, rule: 1 })
    expect(readHandoffFeedback({ verdict: 'x', correct: true, at: 'a' })).toBeNull()
    expect(readHandoffFeedback(null)).toBeNull()
  })
})
