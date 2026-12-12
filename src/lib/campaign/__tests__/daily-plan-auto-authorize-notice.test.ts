/**
 * What a client's image posts need from a person, read from one hourly run's log (daily-plan-auto-authorize-notice.ts).
 * Nothing is pushed hourly any more; the 07:25 steward message lists these.
 */
import { describe, expect, it } from 'vitest'
import { imagePostIssues } from '../daily-plan-auto-authorize-notice'

const TODAY = '2026-12-11'

function runLog(opts: { authorize?: unknown[]; sweep?: unknown[] }) {
  return {
    authorizations: 2,
    records: opts.sweep ?? [],
    auto_authorize: { ran: true, killed: false, clients: 2, counts: {}, quiet: { ALREADY_AUTHORIZED: 3 }, records: opts.authorize ?? [] },
  }
}

describe('imagePostIssues', () => {
  it('lists plans the system could not grant, in plain words with what to do, for this client only', () => {
    const out = imagePostIssues(runLog({
      authorize: [
        { client_id: 'c1', plan_id: 'p1', result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: ['2026-12-12', '2026-12-13'] },
        { client_id: 'c1', plan_id: 'p2', result: 'authorized', dates: ['2026-12-12'] },
        { client_id: 'c2', plan_id: 'p9', result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: ['2026-12-12'] },
      ],
    }), 'c1', TODAY)
    expect(out.issues).toEqual([
      { plan_id: 'p1', dates: ['2026-12-12', '2026-12-13'], what: '这份方案还没开始审', how: '在图文帖子页把帖子审完，下个整点系统会自己放行' },
    ])
    expect(out.practice).toBe(false)
  })

  it('leaves out skips the next run clears by itself; an error is listed with its reason', () => {
    const out = imagePostIssues(runLog({
      authorize: [
        { client_id: 'c1', plan_id: 'p1', result: 'skipped', reason: 'GRANT_CHANGED_MEANWHILE' },
        { client_id: 'c1', plan_id: 'p2', result: 'skipped', reason: 'PUBLISH_QUEUE_CONFLICT: x' },
        { client_id: 'c1', plan_id: '*', result: 'error', reason: 'CLIENTS_UNREADABLE' },
      ],
    }), 'c1', TODAY)
    expect(out.issues).toHaveLength(1)
    expect(out.issues[0]).toMatchObject({ plan_id: '*', what: '系统出错了：CLIENTS_UNREADABLE' })
  })

  it('🔴 lists dates stopped from today on, one line per plan and reason; dates already past are history', () => {
    const out = imagePostIssues(runLog({
      sweep: [
        { client_id: 'c1', plan_id: 'p1', date: '2026-12-11', mode: 'live', result: 'blocked', reason: 'POST_TIME_TOO_CLOSE' },
        { client_id: 'c1', plan_id: 'p1', date: '2026-12-12', mode: 'live', result: 'blocked', reason: 'POST_TIME_TOO_CLOSE' },
        { client_id: 'c1', plan_id: 'p2', date: '2026-12-10', mode: 'live', result: 'blocked', reason: 'ASSET_BLOCKED' },
        { client_id: 'c1', plan_id: 'p3', date: '2026-12-12', mode: 'live', result: 'unknown_outcome' },
        { client_id: 'c1', plan_id: 'p4', date: '2026-12-12', mode: 'live', result: 'published' },
      ],
    }), 'c1', TODAY)
    expect(out.issues).toEqual([
      expect.objectContaining({ plan_id: 'p1', dates: ['2026-12-11', '2026-12-12'], what: expect.stringContaining('太近') }),
      expect.objectContaining({ plan_id: 'p3', dates: ['2026-12-12'], what: '发没发出去不确定，系统不会重发' }),
    ])
  })

  it('an unknown stop reason is still listed, with its code, never dropped', () => {
    const out = imagePostIssues(runLog({
      sweep: [{ client_id: 'c1', plan_id: 'p1', date: '2026-12-12', mode: 'live', result: 'blocked', reason: 'PRICE_FACT_UNVERIFIED' }],
    }), 'c1', TODAY)
    expect(out.issues[0].what).toBe('被发布前的检查拦下（PRICE_FACT_UNVERIFIED）')
  })

  it('🔴 says when the dates were only rehearsed (the global real-publish switch is off)', () => {
    const out = imagePostIssues(runLog({
      sweep: [{ client_id: 'c1', plan_id: 'p1', date: '2026-12-12', mode: 'practice', result: 'would_publish' }],
    }), 'c1', TODAY)
    expect(out).toEqual({ practice: true, issues: [] })
  })

  it('🔴 a date the system will not touch again is listed every run, not only the run where it happened', () => {
    // First run: result unknown_outcome. Every later run only notes it as a skip with reason UNKNOWN_OUTCOME.
    const later = imagePostIssues(runLog({
      sweep: [
        { client_id: 'c1', plan_id: 'p1', date: '2026-12-12', mode: 'live', result: 'skipped', reason: 'UNKNOWN_OUTCOME' },
        { client_id: 'c1', plan_id: 'p1', date: '2026-12-13', mode: 'live', result: 'skipped', reason: 'ALREADY_PUBLISHED' },
        { client_id: 'c1', plan_id: 'p1', date: '2026-12-14', mode: 'live', result: 'skipped', reason: 'FAILED_FINAL' },
      ],
    }), 'c1', TODAY)
    expect(later.issues.map(i => [i.plan_id, i.dates, i.what])).toEqual([
      ['p1', ['2026-12-12'], '发没发出去不确定，系统不会重发'],
      ['p1', ['2026-12-14'], '发不出去，系统试过几次后不再试'],
    ])
  })

  it('🔴 last night\'s unsure / failed / missed dates come from the attempt rows, merged with the log, other statuses ignored', () => {
    const out = imagePostIssues(
      runLog({ sweep: [{ client_id: 'c1', plan_id: 'p1', date: '2026-12-11', mode: 'live', result: 'unknown_outcome', reason: 'RECEIPT_FAILED_UNKNOWN' }] }),
      'c1',
      TODAY,
      [
        { plan_id: 'p1', date: '2026-12-10', status: 'unknown_outcome' },
        { plan_id: 'p1', date: '2026-12-11', status: 'unknown_outcome' },
        { plan_id: 'p2', date: '2026-12-10', status: 'missed_window' },
        { plan_id: 'p3', date: '2026-12-10', status: 'published' },
        { plan_id: 'p4', date: '2026-12-09', status: 'failed_final' },
        'junk',
      ],
      '2026-12-10',
    )
    expect(out.issues.map(i => [i.plan_id, i.dates, i.what])).toEqual([
      ['p1', ['2026-12-10', '2026-12-11'], '发没发出去不确定，系统不会重发'],
      ['p2', ['2026-12-10'], '到点时没发出去，当天晚上 9 点前也没能顺延发出，系统不再补发'],
    ])
  })

  it('an empty or malformed log has nothing to list (the caller says "unread" when there is no log at all)', () => {
    expect(imagePostIssues(null, 'c1', TODAY)).toEqual({ practice: false, issues: [] })
    expect(imagePostIssues({ records: 'x', auto_authorize: [] }, 'c1', TODAY)).toEqual({ practice: false, issues: [] })
  })
})
