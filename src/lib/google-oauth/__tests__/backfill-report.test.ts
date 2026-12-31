import { describe, it, expect } from 'vitest'
import { buildBackfillReport } from '../backfill-report'

describe('buildBackfillReport', () => {
  it('sorts every legacy row into exactly one bucket', () => {
    const legacy = (client_id: string, scopes = ['a']) => ({ client_id, scopes, google_email: 'x@example.com' })
    const enc = (client_id: string, status: string, scopes: string[], day = 1, account_id = 'x@example.com') =>
      ({ client_id, status, scopes, account_id, created_at: `2026-01-0${day}T00:00:00Z` })

    const report = buildBackfillReport(
      [legacy('ok'), legacy('missing'), legacy('inactive'), legacy('narrow', ['a', 'b']), legacy('moved')],
      [
        enc('ok', 'revoked', [], 3),
        enc('ok', 'active', ['a', 'c'], 2),
        enc('inactive', 'error', ['a']),
        // An older row has every scope, but the app would use the newer, narrower one.
        enc('narrow', 'active', ['a', 'b'], 1),
        enc('narrow', 'active', ['a'], 2),
        enc('moved', 'active', ['a'], 1, 'y@example.com'),
      ],
    )

    expect(report).toEqual({
      legacy: 5,
      covered: 1,
      missing: ['missing'],
      inactive: ['inactive'],
      narrower: ['narrow'],
      otherAccount: ['moved'],
    })
  })
})
