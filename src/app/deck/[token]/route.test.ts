import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { makeReport } from '@/lib/reports/__tests__/deck-fixture'
import { generateShareToken } from '@/lib/reports/monthly-deck-share'

const findByTokenHash = vi.fn()
vi.mock('@/lib/reports/monthly-deck-store', () => ({ findByTokenHash: (...a: unknown[]) => findByTokenHash(...a) }))

import { GET } from './route'

const req = new NextRequest('http://localhost/deck/x')
const future = () => new Date(Date.now() + 86_400_000).toISOString()
const past = () => new Date(Date.now() - 86_400_000).toISOString()

describe('GET /deck/[token]', () => {
  beforeEach(() => findByTokenHash.mockReset())

  it('serves a published, unexpired deck with noindex + no-store + CSP, without internal fields', async () => {
    const { token, hash } = generateShareToken()
    findByTokenHash.mockResolvedValue({
      status: 'published',
      share_expires_at: future(),
      report_snapshot: makeReport(), // deliberately NOT pre-sanitised
      overrides: { coreConclusion: 'FDE 微调结论 XYZ', evil: '<script>x</script>' },
    })
    const res = await GET(req, { params: { token } })
    expect(findByTokenHash).toHaveBeenCalledWith(hash)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    const html = await res.text()
    expect(html).toContain('noindex,nofollow')
    expect(html).toContain('FDE 微调结论 XYZ')
    expect(html).toContain('导出 PDF')
    expect(html).not.toContain('secret-directive-uuid')
    expect(html).not.toContain('directive_id')
    expect(html).not.toContain('total_cost_usd')
  })

  it.each([
    ['unknown token', null],
    ['revoked', { status: 'revoked', share_expires_at: future() }],
    ['expired', { status: 'published', share_expires_at: past() }],
    ['draft', { status: 'draft', share_expires_at: null }],
  ])('returns an identical 404 for %s', async (_name, row) => {
    const { token } = generateShareToken()
    findByTokenHash.mockResolvedValue(row ? { ...row, report_snapshot: makeReport(), overrides: {} } : null)
    const res = await GET(req, { params: { token } })
    expect(res.status).toBe(404)
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    const body = await res.text()
    expect(body).toContain('链接已失效')
    expect(body).not.toContain('Acme')
  })

  it('rejects malformed tokens without touching the database', async () => {
    const res = await GET(req, { params: { token: '../../etc/passwd' } })
    expect(res.status).toBe(404)
    expect(findByTokenHash).not.toHaveBeenCalled()
  })

  it('shows only the matched row: lookup is by token hash alone', async () => {
    const { token } = generateShareToken()
    findByTokenHash.mockResolvedValue({
      status: 'published',
      share_expires_at: future(),
      report_snapshot: makeReport({ client_name: 'Client A Only' }),
      overrides: {},
    })
    const html = await (await GET(req, { params: { token } })).text()
    expect(html).toContain('Client A Only')
    expect(findByTokenHash).toHaveBeenCalledTimes(1)
  })

  it('answers 503 (never leaks data) when rendering fails on a corrupt snapshot', async () => {
    const { token } = generateShareToken()
    findByTokenHash.mockResolvedValue({
      status: 'published',
      share_expires_at: future(),
      report_snapshot: null,
      overrides: {},
    })
    const res = await GET(req, { params: { token } })
    expect(res.status).toBe(503)
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    expect(await res.text()).toContain('链接已失效')
  })
})
