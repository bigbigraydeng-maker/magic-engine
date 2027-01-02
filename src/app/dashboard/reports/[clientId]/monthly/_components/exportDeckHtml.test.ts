import { describe, it, expect } from 'vitest'
import type { MonthlyReportData } from '@/lib/reports/monthly-aggregator'
import {
  buildDeckExportHtml,
  escapeDeckHtml,
  type DeckExportOverrides,
} from './exportDeckHtml'

function makeReport(overrides: Partial<MonthlyReportData> = {}): MonthlyReportData {
  return {
    client_id: 'c-test',
    client_name: 'Acme Tours',
    period_label: 'May 2026',
    period_from: '2026-05-01',
    period_to: '2026-05-31',
    period_scope_note: '统计范围示例',
    overview: {
      this_month_avg_rank: 4,
      last_month_avg_rank: 6,
      rank_change: -2,
      this_month_mentions: 12,
      last_month_mentions: 9,
      mention_change: 3,
      queries_tracked: 25,
      engines_used: ['openai', 'perplexity'],
    },
    trend: [
      { week_of: '2026-05-05', avg_rank: 6, mentions_count: 2 },
      { week_of: '2026-05-12', avg_rank: 5, mentions_count: 3 },
      { week_of: '2026-05-19', avg_rank: 4.5, mentions_count: 4 },
      { week_of: '2026-05-26', avg_rank: 4, mentions_count: 3 },
    ],
    geo: {
      active_version: 2,
      directive_id: 'secret-directive-uuid',
      deployed_pages: ['/tours/auckland-day-trip'],
      deployed_pages_count: 1,
      published_blogs_this_month: 2,
    },
    competitive: [
      {
        question: 'best tours in Auckland',
        query_id: 'q1',
        client_rank: 2,
        competitors: [{ brand: 'Rival Co', rank: 1 }],
        engine: 'openai',
        run_at: '2026-05-20T00:00:00Z',
        measured: true,
      },
    ],
    links: {
      total_backlinks: 100,
      new_backlinks: 5,
      lost_backlinks: 1,
      referring_domains: 40,
      avg_domain_rank: 55,
      total_backlinks_delta: 4,
    },
    search: {
      tracked_keywords: 50,
      avg_rank: 12.3,
      top10_count: 8,
      top3_count: 2,
      improved_count: 3,
      top_movers: [],
    },
    local: {
      total_cities: 2,
      cities: [{ city: 'Auckland', avg_rank: 8, top3_count: 1, tracked_keywords: 10 }],
      top_opportunity_city: 'Wellington',
    },
    market: {
      total_keywords_compared: 20,
      keywords_competitor_wins: 5,
      avg_gap: 2.1,
      top_opportunities: [
        {
          keyword: 'nz coach hire',
          client_rank: 12,
          competitor_rank: 4,
          competitor_domain: 'rival.example',
          opportunity_score: 0.8,
        },
      ],
    },
    usage: {
      total_cost_usd: 42.5,
      total_calls: 99,
      services: [{ service: 'dataforseo_internal_key', api_calls: 10, cost_usd: 12 }],
    },
    ads: {
      currency: 'NZD',
      primaryResultLabel: '留资',
      spend: 800,
      results: 30,
      costPerResult: 26.67,
      targetCostPerResult: 35,
      vsTarget: 'at_or_below',
      qualifiedLeads: 6,
      qualifiedStagesLabel: 'quoted',
      topAdSets: [{ name: 'Set A', spend: 400, results: 15, costPerResult: 26.67 }],
      bottomAdSets: [],
      topCreatives: [],
      bottomCreatives: [],
      ledger: [
        {
          executedAt: '2026-05-10',
          actionLabel: '调整预算',
          entityName: 'Campaign 1',
          beforeText: '100',
          afterText: '120',
          observedResult: 'stable',
        },
      ],
      gaps: ['CRM 回传延迟 48h'],
    },
    generated_at: '2026-06-01T00:00:00Z',
    ...overrides,
  }
}

function slideCount(html: string): number {
  return (html.match(/<section class="slide/g) ?? []).length
}

function assertNoExternalRequests(html: string) {
  expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|unpkg\.|jsdelivr|cdn\.jsdelivr/)
  expect(html).not.toMatch(/<script[^>]+src=/i)
  expect(html).not.toMatch(/<link[^>]+href=["']https?:/i)
  expect(html).not.toMatch(/@import\s+url\(["']?https?:/i)
}

describe('buildDeckExportHtml', () => {
  it('renders full deck with nine slides and ME 2026 tokens', () => {
    const html = buildDeckExportHtml(makeReport())
    expect(slideCount(html)).toBe(9)
    expect(html).toContain('noindex,nofollow')
    expect(html).toContain('--yellow:#F9BE00')
    expect(html).toContain('Space Grotesk')
    expect(html).toContain('下月三件大事')
    expect(html).toContain('复盘议程')
    assertNoExternalRequests(html)
  })

  it('degrades when optional sections are null and skips empty slides', () => {
    const html = buildDeckExportHtml(
      makeReport({
        links: null,
        local: null,
        market: null,
        search: null,
        competitive: [],
        ads: null,
        trend: [],
      }),
    )
    expect(slideCount(html)).toBe(6)
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('NaN')
    assertNoExternalRequests(html)
  })

  it('escapes dynamic HTML', () => {
    const html = buildDeckExportHtml(
      makeReport({
        client_name: '<img src=x onerror=alert(1)>',
      }),
    )
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
    expect(escapeDeckHtml('a & b <c>')).toBe('a &amp; b &lt;c&gt;')
  })

  it('does not leak usage or geo.directive_id', () => {
    const html = buildDeckExportHtml(makeReport())
    expect(html).not.toContain('secret-directive-uuid')
    expect(html).not.toContain('directive_id')
    expect(html).not.toContain('dataforseo_internal_key')
    expect(html).not.toContain('total_cost_usd')
    expect(html).not.toContain('42.5')
    expect(html).not.toContain('Data Source Usage')
  })

  it('applies overrides for conclusion, priorities and agenda', () => {
    const overrides: DeckExportOverrides = {
      coreConclusion: '自定义核心结论 OVER-9000',
      nextMonthItems: [
        { title: '优先 A', body: '说明 A' },
        { title: '优先 B', body: '说明 B' },
        { title: '优先 C', body: '说明 C' },
      ],
      reviewAgendaItems: [{ title: 'only item', durationMin: 30, body: 'deep dive' }],
    }
    const html = buildDeckExportHtml(makeReport(), overrides)
    expect(html).toContain('自定义核心结论 OVER-9000')
    expect(html).toContain('优先 A')
    expect(html).toContain('only item')
    expect(html).toContain('30′')
  })

  it('treats a blank FDE conclusion as unset and falls back to the default', () => {
    const html = buildDeckExportHtml(makeReport(), { coreConclusion: '   ' })
    expect(html).toContain('<p class="prose">AI ')
    expect(html).not.toContain('<p class="prose"></p>')
  })

  it('does not double-turn pages on space over a focused button, supports swipe from tap zones, and prints long slides fully', () => {
    const html = buildDeckExportHtml(makeReport())
    expect(html).toContain("e.target.tagName==='BUTTON'")
    expect(html).toContain("document.addEventListener('touchstart'")
    expect(html).toContain("document.addEventListener('touchend'")
    expect(html).toContain('.slide-inner{max-height:none!important;overflow:visible!important}')
    expect(html).toContain('id="btn-pdf"')
    expect(html).toContain('window.print()')
  })
})
