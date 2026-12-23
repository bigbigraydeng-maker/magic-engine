/**
 * Interactive 9-slide HTML deck export (ME 2026 VI).
 * Single-file, zero external requests — for PR 2/2 share links + FDE overrides.
 */
import type { MonthlyReportData } from '@/lib/reports/monthly-aggregator'
import { formatAdsMoney, vsTargetText } from '@/lib/reports/ads-monthly-present'

export interface DeckNextMonthItem {
  title: string
  body: string
}

export interface DeckReviewAgendaItem {
  title: string
  durationMin?: number
  body?: string
}

export interface DeckExportOverrides {
  /** Overrides page 2 core conclusion paragraph */
  coreConclusion?: string
  /** Page 8 — up to three priorities */
  nextMonthItems?: DeckNextMonthItem[]
  /** Page 9 — review meeting agenda */
  reviewAgendaItems?: DeckReviewAgendaItem[]
}

export function escapeDeckHtml(raw: string | number | null | undefined): string {
  if (raw == null) return ''
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Official repo logo uses legacy ochre; deck embeds VI-adapted vectors (#F9BE00). */
function meLogoSvg(variant: 'light' | 'dark'): string {
  const ink = variant === 'light' ? '#1C1E21' : '#FFFFFF'
  const sub = variant === 'light' ? '#65676B' : 'rgba(255,255,255,0.72)'
  const stroke = '#F9BE00'
  const node = variant === 'light' ? '#FFF6D6' : '#1C1E21'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="48" viewBox="0 0 200 48" role="img" aria-label="Magic Engine"><g fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"><path d="M8 12c16 4 28 12 40 16"/><path d="M8 20c18 2 30 8 40 12"/><path d="M8 28c20 2 30 4 40 8"/><path d="M8 36c16-4 28-10 40-14"/></g><g fill="${stroke}"><circle cx="8" cy="12" r="2.2"/><circle cx="8" cy="20" r="2.2"/><circle cx="8" cy="28" r="2.2"/><circle cx="8" cy="36" r="2.2"/></g><rect x="44" y="14" width="10" height="10" rx="2.5" fill="${node}" stroke="${stroke}" stroke-width="1.5"/><text x="60" y="26" font-family="Space Grotesk,system-ui,sans-serif" font-size="14" font-weight="600" fill="${ink}">Magic Engine</text><text x="60" y="38" font-family="Inter,system-ui,sans-serif" font-size="7" font-weight="500" fill="${sub}">by Magic Lab</text></svg>`
}

function trendChartSvg(trend: MonthlyReportData['trend']): string {
  const w = 520
  const h = 160
  const padX = 36
  const padY = 20
  const chartW = w - padX * 2
  const chartH = h - padY * 2
  const valid = trend.filter(p => p.avg_rank != null)
  if (valid.length < 2) {
    return `<div class="empty-state">本周起走势数据不足（需至少 2 个有效周次）。请持续运行 AI 可见度追踪。</div>`
  }
  const ranks = valid.map(p => p.avg_rank as number)
  const maxR = Math.max(...ranks)
  const minR = Math.min(...ranks)
  const rangeR = maxR - minR || 1
  const toX = (i: number) => padX + (i / (valid.length - 1)) * chartW
  const toY = (rank: number) => padY + ((rank - minR) / rangeR) * chartH
  const pathD = valid
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.avg_rank as number).toFixed(1)}`)
    .join(' ')
  const areaD =
    `${pathD} L ${toX(valid.length - 1).toFixed(1)} ${padY + chartH} L ${toX(0).toFixed(1)} ${padY + chartH} Z`
  const first = valid[0].avg_rank as number
  const last = valid[valid.length - 1].avg_rank as number
  const lineColor = last < first ? 'var(--ok)' : last > first ? 'var(--danger)' : 'var(--yellow)'
  const labels = valid
    .map(
      (p, i) =>
        `<text x="${toX(i).toFixed(1)}" y="${h - 4}" text-anchor="middle" font-size="9" fill="var(--subtle)">${escapeDeckHtml(p.week_of.slice(5))}</text>`,
    )
    .join('')
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Rank trend"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${lineColor}" stop-opacity="0.2"/><stop offset="100%" stop-color="${lineColor}" stop-opacity="0"/></linearGradient></defs><path d="${areaD}" fill="url(#tg)"/><path d="${pathD}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linejoin="round"/><text x="${padX - 6}" y="${padY + 4}" font-size="9" fill="var(--subtle)" text-anchor="end">${minR.toFixed(1)}</text><text x="${padX - 6}" y="${padY + chartH + 4}" font-size="9" fill="var(--subtle)" text-anchor="end">${maxR.toFixed(1)}</text>${labels}</svg>`
}

function defaultCoreConclusion(report: MonthlyReportData): string {
  const { overview, ads } = report
  const rankBit =
    overview.rank_change != null
      ? overview.rank_change < 0
        ? `AI 平均排名比上月提升 ${Math.abs(overview.rank_change)} 位`
        : overview.rank_change > 0
          ? `AI 平均排名比上月回落 ${overview.rank_change} 位`
          : 'AI 平均排名与上月持平'
      : 'AI 排名暂无可比上月数据'
  const mentionBit = `本月 AI 提及 ${overview.this_month_mentions} 次（${overview.mention_change >= 0 ? '+' : ''}${overview.mention_change}）`
  let paidBit = '付费广告数据本月未接入或未完整同步。'
  if (ads && ads.spend != null) {
    const noun = ads.primaryResultLabel ?? '主结果'
    paidBit = `付费投放花费 ${formatAdsMoney(ads.spend, ads.currency)}，带来 ${ads.results ?? '—'} 个${noun}，单次成本 ${formatAdsMoney(ads.costPerResult, ads.currency)}（${vsTargetText(ads.vsTarget, ads.targetCostPerResult, ads.currency)}）。`
  }
  return `${rankBit}；${mentionBit}。自然可见度与付费获客：${paidBit}`
}

function defaultNextMonthItems(report: MonthlyReportData): DeckNextMonthItem[] {
  const items: DeckNextMonthItem[] = []
  const ads = report.ads
  if (ads?.gaps?.length) {
    for (const g of ads.gaps.slice(0, 2)) {
      items.push({ title: '补齐广告数据闭环', body: g })
    }
  }
  if (ads?.vsTarget === 'above') {
    items.push({
      title: '优化付费获客成本',
      body: '单次成本高于目标，下月优先排查低效广告组与素材，收窄预算到高转化单元。',
    })
  }
  const weak = report.competitive.filter(r => r.measured && (r.client_rank == null || r.client_rank > 5))
  for (const row of weak.slice(0, 2)) {
    items.push({
      title: `提升「${row.question.slice(0, 48)}${row.question.length > 48 ? '…' : ''}」可见度`,
      body: '针对该问句加强 GEO 内容与竞品对标，目标进入 AI 答案前三。',
    })
  }
  if (report.geo.deployed_pages_count === 0 && report.geo.active_version == null) {
    items.push({
      title: '启动 GEO 部署',
      body: '在核心落地页发布结构化片段，并配套 1–2 篇月度主题博客。',
    })
  }
  const fallbacks: DeckNextMonthItem[] = [
    { title: '巩固 AI 可见度监测', body: '保持全量问句周检，跟踪排名与提及趋势。' },
    { title: '内容与本地信号协同', body: '联动搜索词、本地城市包与外链质量，放大自然流量。' },
    { title: '月度复盘对齐目标', body: '与客户确认下月 KPI、预算区间与重点市场。' },
  ]
  for (const f of fallbacks) {
    if (items.length >= 3) break
    if (!items.some(i => i.title === f.title)) items.push(f)
  }
  return items.slice(0, 3)
}

function defaultReviewAgenda(): DeckReviewAgendaItem[] {
  return [
    { title: '开场与目标确认', durationMin: 5, body: '核对本月业务重点与下月可量化目标。' },
    { title: '自然与 AI 可见度复盘', durationMin: 8, body: '过一遍排名、提及、GEO 与竞品差距。' },
    { title: '付费广告与线索质量', durationMin: 7, body: '花费、单次成本、合格询盘与素材表现。' },
    { title: '下月三件大事拍板', durationMin: 7, body: '确认优先级、责任人与验收方式。' },
    { title: '风险与资源', durationMin: 3, body: '预算、素材、落地页与数据缺口。' },
  ]
}

function signalsEmpty(report: MonthlyReportData): boolean {
  const { links, local, market } = report
  if (links && (links.total_backlinks > 0 || links.new_backlinks > 0)) return false
  if (local && local.total_cities > 0) return false
  if (market && market.total_keywords_compared > 0) return false
  return links == null && local == null && market == null
}

function competitiveEmpty(report: MonthlyReportData): boolean {
  if (report.competitive.length > 0) return false
  const s = report.search
  if (s && s.tracked_keywords > 0) return false
  return true
}

function slideShell(
  theme: 'paper' | 'dark',
  inner: string,
): string {
  const logo = meLogoSvg(theme === 'dark' ? 'dark' : 'light')
  return `<div class="slide-inner theme-${theme}">${logo}${inner}</div>`
}

function buildSlideBodies(report: MonthlyReportData, overrides?: DeckExportOverrides): string[] {
  const slides: string[] = []
  const period = `${escapeDeckHtml(report.period_from)} → ${escapeDeckHtml(report.period_to)}`

  slides.push(
    slideShell(
      'dark',
      `<p class="eyebrow">月度增长洞察 · 互动 Deck</p><h1>${escapeDeckHtml(report.client_name)}</h1><p class="lead">${escapeDeckHtml(report.period_label)}</p><p class="meta">${period}</p><p class="tagline">自然可见度 × 付费获客 × 可执行下一步</p>`,
    ),
  )

  const conclusion = overrides?.coreConclusion?.trim() || defaultCoreConclusion(report)
  const { overview } = report
  slides.push(
    slideShell(
      'paper',
      `<h2>执行摘要</h2><p class="prose">${escapeDeckHtml(conclusion)}</p><div class="kpi-row">
        <div class="kpi"><span class="kpi-k">AI 平均排名</span><span class="kpi-v">${overview.this_month_avg_rank != null ? `#${overview.this_month_avg_rank}` : '—'}</span></div>
        <div class="kpi"><span class="kpi-k">AI 提及</span><span class="kpi-v">${overview.this_month_mentions}</span></div>
        <div class="kpi"><span class="kpi-k">追踪问句</span><span class="kpi-v">${overview.queries_tracked}</span></div>
        <div class="kpi"><span class="kpi-k">引擎数</span><span class="kpi-v">${overview.engines_used.length}</span></div>
      </div><p class="footnote">自然信号来自 AI 可见度监测；付费对比见广告专页。</p>`,
    ),
  )

  const trendBody =
    report.trend.length === 0
      ? `<h2>趋势走势</h2><div class="empty-state">本月暂无周度快照。</div>`
      : `<h2>趋势走势</h2><p class="prose">平均 AI 排名（越低越好）与周度提及。</p>${trendChartSvg(report.trend)}<ul class="trend-list">${report.trend
          .map(
            t =>
              `<li><strong>${escapeDeckHtml(t.week_of)}</strong> · 排名 ${t.avg_rank != null ? `#${t.avg_rank}` : '—'} · 提及 ${t.mentions_count}</li>`,
          )
          .join('')}</ul>`
  slides.push(slideShell('paper', trendBody))

  const { geo } = report
  const geoUrls =
    geo.deployed_pages.length > 0
      ? `<ul class="url-list">${geo.deployed_pages.map(u => `<li>${escapeDeckHtml(u)}</li>`).join('')}</ul>`
      : `<div class="empty-state">尚无已部署页面 URL。</div>`
  slides.push(
    slideShell(
      'paper',
      `<h2>AI 引擎表现 · GEO</h2><div class="kpi-row">
        <div class="kpi"><span class="kpi-k">生效版本</span><span class="kpi-v">${geo.active_version != null ? `v${geo.active_version}` : '—'}</span></div>
        <div class="kpi"><span class="kpi-k">部署页面</span><span class="kpi-v">${geo.deployed_pages_count}</span></div>
        <div class="kpi"><span class="kpi-k">本月博客</span><span class="kpi-v">${geo.published_blogs_this_month}</span></div>
      </div>${geoUrls}`,
    ),
  )

  if (!competitiveEmpty(report)) {
    const compRows = report.competitive
      .map(row => {
        const label = !row.measured ? '—' : row.client_rank != null ? `#${row.client_rank}` : 'N/M'
        const comps =
          !row.measured || row.competitors.length === 0
            ? '—'
            : row.competitors.map(c => `#${c.rank} ${escapeDeckHtml(c.brand)}`).join(' · ')
        return `<tr><td>${escapeDeckHtml(row.question)}</td><td class="c">${label}</td><td>${comps}</td><td class="c">${escapeDeckHtml(row.engine)}</td></tr>`
      })
      .join('')
    const compTable =
      report.competitive.length > 0
        ? `<table class="data"><thead><tr><th>问句</th><th>你的排名</th><th>竞品</th><th>引擎</th></tr></thead><tbody>${compRows}</tbody></table>`
        : `<div class="empty-state">暂无竞品问句数据。</div>`
    const s = report.search
    const searchBlock =
      s == null
        ? `<div class="empty-state">搜索可见度数据未接入。</div>`
        : s.tracked_keywords === 0
          ? `<div class="empty-state">尚未追踪搜索关键词。</div>`
          : `<div class="kpi-row">
        <div class="kpi"><span class="kpi-k">追踪词</span><span class="kpi-v">${s.tracked_keywords}</span></div>
        <div class="kpi"><span class="kpi-k">平均排名</span><span class="kpi-v">${s.avg_rank != null ? s.avg_rank.toFixed(1) : '—'}</span></div>
        <div class="kpi"><span class="kpi-k">Top10</span><span class="kpi-v">${s.top10_count}</span></div>
        <div class="kpi"><span class="kpi-k">Top3</span><span class="kpi-v">${s.top3_count}</span></div>
      </div>`
    slides.push(
      slideShell('paper', `<h2>竞品与核心词</h2><h3>AI 竞品问句</h3>${compTable}<h3>搜索可见度</h3>${searchBlock}`),
    )
  }

  if (!signalsEmpty(report)) {
    const { links, local, market } = report
    const linkBlock =
      links == null
        ? `<div class="empty-state">外链情报未接入。</div>`
        : `<p class="prose">反链 ${links.total_backlinks}（新增 ${links.new_backlinks} / 流失 ${links.lost_backlinks}）· 引用域 ${links.referring_domains}</p>`
    const localBlock =
      local == null || local.total_cities === 0
        ? `<div class="empty-state">本地可见度暂无城市包数据。</div>`
        : `<ul class="trend-list">${local.cities
            .slice(0, 6)
            .map(
              c =>
                `<li>${escapeDeckHtml(c.city)} · 均排名 ${c.avg_rank != null ? c.avg_rank.toFixed(1) : '—'} · Top3 ${c.top3_count}</li>`,
            )
            .join('')}</ul>`
    const marketBlock =
      market == null || market.total_keywords_compared === 0
        ? `<div class="empty-state">市场对标数据暂缺。</div>`
        : `<p class="prose">对比 ${market.total_keywords_compared} 词 · 竞品领先 ${market.keywords_competitor_wins} 词</p><ul class="trend-list">${market.top_opportunities
            .slice(0, 4)
            .map(
              o =>
                `<li>${escapeDeckHtml(o.keyword)} · 你 ${o.client_rank ?? '—'} vs ${escapeDeckHtml(o.competitor_domain)} ${o.competitor_rank ?? '—'}</li>`,
            )
            .join('')}</ul>`
    slides.push(
      slideShell(
        'paper',
        `<h2>外链 / 本地 / 市场</h2><h3>外链</h3>${linkBlock}<h3>本地</h3>${localBlock}<h3>市场机会</h3>${marketBlock}`,
      ),
    )
  }

  if (report.ads) {
    const ads = report.ads
    const noun = escapeDeckHtml(ads.primaryResultLabel ?? '主结果')
    const ledger =
      ads.ledger.length === 0
        ? '<div class="empty-state">本月无广告操作记录。</div>'
        : `<ul class="trend-list">${ads.ledger
            .slice(0, 5)
            .map(
              l =>
                `<li><strong>${escapeDeckHtml(l.actionLabel)}</strong> ${escapeDeckHtml(l.entityName ?? '')} — ${escapeDeckHtml([l.beforeText, l.afterText].filter(Boolean).join(' → '))}</li>`,
            )
            .join('')}</ul>`
    const gaps =
      ads.gaps.length > 0
        ? `<ul class="warn-list">${ads.gaps.map(g => `<li>${escapeDeckHtml(g)}</li>`).join('')}</ul>`
        : ''
    slides.push(
      slideShell(
        'paper',
        `<h2>付费广告与获客成本</h2><p class="footnote">${escapeDeckHtml(report.period_scope_note)}</p><div class="kpi-row">
        <div class="kpi"><span class="kpi-k">花费</span><span class="kpi-v">${escapeDeckHtml(formatAdsMoney(ads.spend, ads.currency))}</span></div>
        <div class="kpi"><span class="kpi-k">${noun}</span><span class="kpi-v">${ads.results ?? '—'}</span></div>
        <div class="kpi"><span class="kpi-k">单次成本</span><span class="kpi-v">${escapeDeckHtml(formatAdsMoney(ads.costPerResult, ads.currency))}</span></div>
        <div class="kpi"><span class="kpi-k">合格询盘</span><span class="kpi-v">${ads.qualifiedLeads ?? '—'}</span></div>
      </div>${gaps}<h3>本月调整</h3>${ledger}`,
      ),
    )
  }

  const nextItems = overrides?.nextMonthItems?.length
    ? overrides.nextMonthItems.slice(0, 3)
    : defaultNextMonthItems(report)
  slides.push(
    slideShell(
      'dark',
      `<h2>下月三件大事</h2><ol class="big-list">${nextItems
        .map(
          (it, i) =>
            `<li><span class="num">${i + 1}</span><div><strong>${escapeDeckHtml(it.title)}</strong><p>${escapeDeckHtml(it.body)}</p></div></li>`,
        )
        .join('')}</ol>`,
    ),
  )

  const agenda = overrides?.reviewAgendaItems?.length
    ? overrides.reviewAgendaItems
    : defaultReviewAgenda()
  slides.push(
    slideShell(
      'paper',
      `<h2>复盘议程（约 30 分钟）</h2><ol class="agenda">${agenda
        .map(
          a =>
            `<li><span class="dur">${a.durationMin != null ? `${a.durationMin}′` : '—'}</span><div><strong>${escapeDeckHtml(a.title)}</strong>${a.body ? `<p>${escapeDeckHtml(a.body)}</p>` : ''}</div></li>`,
        )
        .join('')}</ol><p class="footnote">生成时间 ${escapeDeckHtml(new Date(report.generated_at).toLocaleString('en-AU'))} · Magic Engine</p>`,
    ),
  )

  return slides
}

const DECK_STYLES = `
:root{
  --yellow:#F9BE00;--yellow-hover:#E6AF00;--yellow-soft:#FFF6D6;
  --black:#000000;--white:#FFFFFF;--paper:#F5F6F7;
  --ink:#1C1E21;--muted:#65676B;--subtle:#8A8D91;
  --line:#E4E6EB;--line-dark:rgba(255,255,255,.15);
  --ok:#4A7139;--ok-dark:#8FD17A;--danger:#C0392B;--danger-soft:#FDF2F1;
  --font-display:'Space Grotesk','Noto Sans CJK SC','Noto Sans SC','PingFang SC',system-ui,sans-serif;
  --font-body:'Inter','Noto Sans CJK SC','Noto Sans SC','PingFang SC','Microsoft YaHei',system-ui,sans-serif;
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;background:var(--black);color:var(--ink);font-family:var(--font-body);-webkit-text-size-adjust:100%}
#deck{position:relative;width:100%;height:100dvh;overflow:hidden}
.slide{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:clamp(16px,4vw,48px);opacity:0;pointer-events:none;transition:opacity .35s ease}
.slide.active{opacity:1;pointer-events:auto}
.slide-inner{width:min(960px,100%);max-height:100%;overflow:auto;padding:clamp(20px,3vw,36px);border-radius:16px}
.theme-paper{background:var(--paper);border:1px solid var(--line)}
.theme-dark{background:var(--black);color:var(--white);border:1px solid var(--line-dark)}
.theme-dark h2,.theme-dark h3{color:var(--white)}
.theme-dark .prose,.theme-dark .footnote,.theme-dark .meta{color:rgba(255,255,255,.78)}
.theme-dark .empty-state{color:rgba(255,255,255,.55);border-color:var(--line-dark)}
h1,h2,h3{font-family:var(--font-display);letter-spacing:-.02em}
h1{font-size:clamp(28px,7vw,44px);line-height:1.05;margin-top:12px}
h2{font-size:clamp(22px,5vw,32px);margin-bottom:16px}
h3{font-size:15px;margin:18px 0 8px;color:var(--muted)}
.theme-dark h3{color:rgba(255,255,255,.72)}
.eyebrow{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--yellow)}
.lead{font-size:clamp(18px,4vw,26px);font-weight:600;margin-top:8px}
.meta,.footnote{font-size:12px;color:var(--subtle);margin-top:8px}
.tagline{margin-top:20px;font-size:14px;color:var(--yellow)}
.prose{font-size:14px;line-height:1.65;color:var(--muted);margin-bottom:16px}
.theme-dark .tagline{color:var(--yellow)}
.kpi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px;margin:12px 0}
.kpi{background:var(--white);border:1px solid var(--line);border-radius:12px;padding:12px}
.theme-dark .kpi{background:rgba(255,255,255,.06);border-color:var(--line-dark)}
.kpi-k{display:block;font-size:11px;color:var(--subtle)}
.kpi-v{display:block;font-size:22px;font-weight:700;margin-top:4px;font-family:var(--font-display)}
.empty-state{padding:16px;border:1px dashed var(--line);border-radius:12px;font-size:13px;color:var(--muted);margin:8px 0}
.data{width:100%;border-collapse:collapse;font-size:12px;margin:8px 0}
.data th,.data td{padding:8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.data th{font-size:11px;color:var(--subtle)}
.data .c{text-align:center;white-space:nowrap}
.trend-list,.warn-list{margin:8px 0 0 18px;font-size:13px;line-height:1.5;color:var(--muted)}
.warn-list{color:var(--danger)}
.url-list{list-style:none;margin:8px 0;font-size:11px;word-break:break-all}
.url-list li{padding:6px 0;border-bottom:1px solid var(--line)}
.big-list{list-style:none;display:flex;flex-direction:column;gap:16px;margin-top:8px}
.big-list li{display:flex;gap:14px;align-items:flex-start}
.big-list .num{flex:0 0 32px;height:32px;border-radius:50%;background:var(--yellow);color:var(--black);font-weight:700;display:grid;place-items:center;font-size:14px}
.big-list p{font-size:13px;color:rgba(255,255,255,.75);margin-top:4px}
.agenda{list-style:none;display:flex;flex-direction:column;gap:12px}
.agenda li{display:flex;gap:12px}
.agenda .dur{flex:0 0 36px;font-weight:700;color:var(--yellow);font-size:13px}
.agenda p{font-size:13px;color:var(--muted);margin-top:2px}
.nav{position:fixed;bottom:max(12px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:rgba(0,0,0,.72);padding:8px 14px;border-radius:999px;z-index:20}
.nav button{background:var(--yellow);color:var(--black);border:0;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:600;touch-action:manipulation}
.nav span{color:var(--white);font-size:12px;min-width:72px;text-align:center}
.hint{position:fixed;top:12px;right:12px;font-size:11px;color:rgba(255,255,255,.45);z-index:20}
.tap-prev,.tap-next{position:fixed;top:0;bottom:72px;width:22%;z-index:10;opacity:0}
.tap-prev{left:0}.tap-next{right:0}
@media(max-width:480px){
  .slide-inner{padding:16px;border-radius:12px}
  .data{font-size:11px}
}
@media print{
  @page{size:16in 9in;margin:0}
  body{background:var(--paper)}
  #deck{height:auto;overflow:visible}
  .slide{position:relative;opacity:1!important;pointer-events:auto!important;page-break-after:always;min-height:9in;aspect-ratio:16/9;display:flex;padding:0.75in}
  .nav,.hint,.tap-prev,.tap-next{display:none!important}
  .slide-inner{max-height:none!important;overflow:visible!important}
}
`

const DECK_SCRIPT = `
(function(){
  var slides=[].slice.call(document.querySelectorAll('.slide'));
  var idx=0, total=slides.length;
  var counter=document.getElementById('counter');
  function show(i){
    if(i<0||i>=total)return;
    slides[idx].classList.remove('active');
    idx=i;
    slides[idx].classList.add('active');
  counter.textContent=(idx+1)+' / '+total;
  }
  function next(){show(Math.min(idx+1,total-1))}
  function prev(){show(Math.max(idx-1,0))}
  document.getElementById('btn-prev').addEventListener('click',prev);
  document.getElementById('btn-next').addEventListener('click',next);
  var pdf=document.getElementById('btn-pdf');
  if(pdf)pdf.addEventListener('click',function(){window.print()});
  document.querySelector('.tap-prev').addEventListener('click',prev);
  document.querySelector('.tap-next').addEventListener('click',next);
  document.addEventListener('keydown',function(e){
    if(e.key===' '&&e.target&&e.target.tagName==='BUTTON')return;
    if(e.key==='ArrowRight'||e.key===' '){e.preventDefault();next()}
    if(e.key==='ArrowLeft'){e.preventDefault();prev()}
  });
  var touchX=null;
  document.addEventListener('touchstart',function(e){touchX=e.changedTouches[0].clientX},{passive:true});
  document.addEventListener('touchend',function(e){
    if(touchX==null)return;
    var dx=e.changedTouches[0].clientX-touchX;
    if(dx>50)prev();else if(dx<-50)next();
    touchX=null;
  },{passive:true});
  show(0);
})();
`

export function buildDeckExportHtml(
  report: MonthlyReportData,
  overrides?: DeckExportOverrides,
): string {
  const bodies = buildSlideBodies(report, overrides)
  const slideHtml = bodies
    .map(
      (body, i) =>
        `<section class="slide${i === 0 ? ' active' : ''}" data-slide="${i + 1}" aria-label="Slide ${i + 1}">${body}</section>`,
    )
    .join('\n')

  const title = `${report.client_name} — ${report.period_label} — Deck`

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${escapeDeckHtml(title)}</title>
<style>${DECK_STYLES}</style>
</head>
<body>
<div class="hint">← → / 空格翻页</div>
<div id="deck">${slideHtml}</div>
<div class="tap-prev" aria-hidden="true"></div>
<div class="tap-next" aria-hidden="true"></div>
<nav class="nav" aria-label="Slide navigation">
  <button type="button" id="btn-prev">上一页</button>
  <span id="counter">1 / ${bodies.length}</span>
  <button type="button" id="btn-next">下一页</button>
  <button type="button" id="btn-pdf">导出 PDF</button>
</nav>
<script>${DECK_SCRIPT}</script>
</body>
</html>`
}