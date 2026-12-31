import { describe, it, expect } from 'vitest'
import { buildBackfillReport } from '../backfill-report'

describe('buildBackfillReport', () => {
  it('sorts every legacy row into exactly one bucket', () => {
    const report = buildBackfillReport(
      [
        { client_id: 'ok', scopes: ['a'] },
        { client_id: 'missing', scopes: ['a'] },
        { client_id: 'inactive', scopes: ['a'] },
        { client_id: 'narrow', scopes: ['a', 'b'] },
      ],
      [
        { client_id: 'ok', status: 'revoked', scopes: [] },
        { client_id: 'ok', status: 'active', scopes: ['a', 'c'] },
        { client_id: 'inactive', status: 'error', scopes: ['a'] },
        { client_id: 'narrow', status: 'active', scopes: ['a'] },
      ],
    )

    expect(report).toEqual({
      legacy: 4,
      covered: 1,
      missing: ['missing'],
      inactive: ['inactive'],
      narrower: ['narrow'],
    })
  })
})
