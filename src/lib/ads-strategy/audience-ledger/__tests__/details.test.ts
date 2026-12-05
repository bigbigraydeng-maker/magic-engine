import { describe, expect, it, vi } from 'vitest'
import { fetchAudienceDetailsByIds } from '@/lib/meta/entity-settings'
import { loadAudienceDetails, normalizeAccountId, toDetailInput } from '../details'

vi.mock('@/lib/meta/entity-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/meta/entity-settings')>()),
  fetchAudienceDetailsByIds: vi.fn(),
}))

describe('audience ledger details', () => {
  it('normalizes account ids to the act_ form', () => {
    expect(normalizeAccountId('123')).toBe('act_123')
    expect(normalizeAccountId('act_9')).toBe('act_9')
  })

  it('maps a lookalike detail, pulling the custom_audience seed out of origin', () => {
    const out = toDetailInput({
      id: 'l',
      subtype: 'LOOKALIKE',
      account_id: '777',
      time_created: 1700000000,
      time_updated: 1700086400,
      delivery_status: { code: 200, description: 'ok' },
      approximate_count_lower_bound: 35000,
      lookalike_spec: {
        origin: [
          { id: 's1', type: 'custom_audience' },
          { id: 'p', type: 'page' },
        ],
      },
    })
    expect(out.adAccountId).toBe('act_777')
    expect(out.seedAudienceIds).toEqual(['s1'])
    expect(out.deliveryCode).toBe(200)
    expect(out.createdAt).toBe(new Date(1700000000000).toISOString())
    expect(out.countLower).toBe(35000)
  })

  it('a lookalike without lookalike_spec has unknown seeds (null), not empty', () => {
    const out = toDetailInput({ id: 'l', subtype: 'LOOKALIKE' })
    expect(out.seedAudienceIds).toBeNull()
  })

  it('a non-lookalike has no seeds and a missing delivery_status is null', () => {
    const out = toDetailInput({ id: 'e', subtype: 'ENGAGEMENT' })
    expect(out.seedAudienceIds).toEqual([])
    expect(out.deliveryCode).toBeNull()
  })

  it('reads lookalike seeds in a second call', async () => {
    const mock = vi.mocked(fetchAudienceDetailsByIds)
    mock.mockReset()
    mock.mockResolvedValueOnce({
      rows: [
        {
          id: 'l',
          subtype: 'LOOKALIKE',
          lookalike_spec: { origin: [{ id: 's1', type: 'custom_audience' }] },
        },
      ],
      complete: true,
      error: null,
    })
    mock.mockResolvedValueOnce({
      rows: [{ id: 's1', subtype: 'CUSTOM' }],
      complete: true,
      error: null,
    })

    const out = await loadAudienceDetails(['l'], 'tok')

    expect(out.details.map((d) => d.id)).toEqual(['l', 's1'])
    expect(out.note).toBeNull()
    expect(mock).toHaveBeenCalledTimes(2)
    expect(mock.mock.calls[1][0]).toEqual(['s1'])
  })

  it('unreadable ids produce a human note', async () => {
    const mock = vi.mocked(fetchAudienceDetailsByIds)
    mock.mockReset()
    mock.mockResolvedValueOnce({
      rows: [{ id: 'a' }],
      complete: false,
      error: { status: 0, code: null, message: 'not readable' },
    })

    const out = await loadAudienceDetails(['a', 'b'], 'tok')

    expect(out.note).toContain('1 份名单')
  })

  it('first round throttled: no second (seed) round, and the note says throttled, not deleted', async () => {
    const mock = vi.mocked(fetchAudienceDetailsByIds)
    mock.mockReset()
    mock.mockResolvedValueOnce({
      rows: [{ id: 'l', subtype: 'LOOKALIKE', lookalike_spec: { origin: [{ id: 's1', type: 'custom_audience' }] } }],
      complete: false,
      error: { status: 400, code: 17, message: 'User request limit reached' },
    })

    const out = await loadAudienceDetails(['l', 'x'], 'tok')

    expect(mock).toHaveBeenCalledTimes(1)
    expect(out.note).toContain('限流或授权失效')
  })
})
