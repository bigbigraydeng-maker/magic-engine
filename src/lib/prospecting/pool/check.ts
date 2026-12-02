/**
 * Read one company's own public website for the prospect pool.
 *
 * Rules: robots.txt first (own parser, honest user agent); homepage plus at most one
 * about page and one contact page of the SAME site; GET only through the platform's
 * connection-bound `safeFetchText`; the whole site gets one time budget so a step never
 * outlives the gateway. Anything that cannot be read becomes a named "not tested" reason.
 * No form is submitted, no captcha is touched, no login is attempted.
 */

import { BlockedAddressError, DnsTimeoutError, safeFetchText } from '@/lib/net/safe-fetch'
import { extractText, extractTitle, looksLikeChallenge } from '@/lib/tools-lab/site-check/homepage'
import { findAnchors, pickSiteLinks } from './extract'
import { robotsAllows } from './robots'
import { SITE_BUDGET_MS, USER_AGENT, USER_AGENT_TOKEN } from './types'
import type { PageText, PoolProfile, SiteReadResult, UnreadableReason } from './types'

type FetchText = typeof safeFetchText

export interface SiteReadDeps {
  fetchText: FetchText
  nowMs: () => number
}

/** Pages shorter than this (visible characters) are treated as "not enough to judge". */
const MIN_VISIBLE_CHARS = 200
const MAX_PAGE_BYTES = 1_500_000
const MAX_ROBOTS_BYTES = 200_000
const MAX_STORED_HTML = 300_000

class BudgetExhausted extends Error {}

function classify(err: unknown): UnreadableReason {
  if (err instanceof BlockedAddressError) return 'blocked_address'
  if (err instanceof BudgetExhausted || err instanceof DnsTimeoutError) return 'timeout'
  const name = err instanceof Error ? err.name : ''
  const msg = err instanceof Error ? err.message.toLowerCase() : ''
  if (name === 'TimeoutError' || name === 'AbortError' || msg.includes('timeout') || msg.includes('timed out')) return 'timeout'
  return 'unreachable'
}

function sameSite(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)
}

function looksGarbled(text: string, html: string): boolean {
  if (/<meta[^>]{0,200}charset\s*=\s*["']?\s*(?:gb2312|gbk|gb18030|big5)/i.test(html.slice(0, 4096))) return true
  const sample = text.slice(0, 4000)
  if (sample.length === 0) return false
  let bad = 0
  for (const ch of sample) if (ch === '�') bad++
  return bad / sample.length > 0.02
}

export async function readSite(
  host: string,
  profile: PoolProfile,
  deps: SiteReadDeps,
  budgetMs: number = SITE_BUDGET_MS,
): Promise<SiteReadResult> {
  const deadline = deps.nowMs() + budgetMs
  // Every request is raced against what is left of the site's budget, so one slow host (or a chain of
  // slow redirect hops, each with its own timeout inside safeFetchText) can never outlive the step.
  const get = async (url: string, maxBytes: number) => {
    const left = deadline - deps.nowMs()
    if (left < 1000) throw new BudgetExhausted()
    let timer: ReturnType<typeof setTimeout> | undefined
    const expiry = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BudgetExhausted()), left)
    })
    try {
      return await Promise.race([
        deps.fetchText(url, {
          timeoutMs: Math.min(8000, left),
          dnsTimeoutMs: 3000,
          maxRedirects: 3,
          maxResponseBytes: maxBytes,
          userAgent: USER_AGENT,
          headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7' },
        }),
        expiry,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // 1. robots.txt: the first address that answers sets the site's origin (bare host, www host, plain http).
  //    404-type answers mean "no rules"; a server error or timeout means "not tested".
  let robotsTxt = ''
  let origin = ''
  let robotsFailure: UnreadableReason = 'unreachable'
  for (const base of [`https://${host}`, `https://www.${host}`, `http://${host}`]) {
    try {
      const res = await get(`${base}/robots.txt`, MAX_ROBOTS_BYTES)
      if (res.status >= 500 || res.status === 429) return { ok: false, reason: 'unreachable' }
      if (res.ok) robotsTxt = res.text
      origin = base
      break
    } catch (err) {
      robotsFailure = classify(err)
      if (robotsFailure !== 'unreachable') return { ok: false, reason: robotsFailure }
    }
  }
  if (!origin) return { ok: false, reason: robotsFailure }
  if (!robotsAllows(robotsTxt, '/', USER_AGENT_TOKEN)) return { ok: false, reason: 'robots_disallow' }

  // 2. homepage on the origin that answered
  let home
  try {
    home = await get(`${origin}/`, MAX_PAGE_BYTES)
  } catch (err) {
    return { ok: false, reason: classify(err) }
  }
  if (!home.ok) return { ok: false, reason: 'unreachable' }
  let finalHost: string
  try {
    finalHost = new URL(home.url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }
  if (!sameSite(finalHost, host)) return { ok: false, reason: 'redirected_away' }
  const type = (home.headers.get('content-type') ?? '').toLowerCase()
  if (type && !type.includes('html')) return { ok: false, reason: 'not_html' }

  const title = extractTitle(home.text)
  const text = extractText(home.text)
  if (looksGarbled(text, home.text)) return { ok: false, reason: 'encoding' }
  if (looksLikeChallenge(title, text, home.text)) return { ok: false, reason: 'challenge' }
  if (text.length < MIN_VISIBLE_CHARS) return { ok: false, reason: 'too_little_text' }
  const pages: PageText[] = [{ url: home.url, title, text, html: home.text.slice(0, MAX_STORED_HTML) }]

  // 3. at most one about page and one contact page of the same site, each allowed by robots.txt
  const links = pickSiteLinks(findAnchors(home.text), home.url, host, profile)
  let contactUrl: string | null = null
  for (const target of [links.contact, links.about]) {
    if (!target) continue
    let path = '/'
    try {
      path = new URL(target).pathname
    } catch {
      continue
    }
    if (!robotsAllows(robotsTxt, path, USER_AGENT_TOKEN)) continue
    try {
      const res = await get(target, MAX_PAGE_BYTES)
      if (!res.ok) continue
      if (!sameSite(new URL(res.url).hostname.toLowerCase().replace(/^www\./, ''), host)) continue
      const t = (res.headers.get('content-type') ?? '').toLowerCase()
      if (t && !t.includes('html')) continue
      if (target === links.contact) contactUrl = res.url
      pages.push({ url: res.url, title: extractTitle(res.text), text: extractText(res.text), html: res.text.slice(0, MAX_STORED_HTML) })
    } catch {
      // A subpage that cannot be read does not make the site unreadable.
    }
  }
  return { ok: true, pages, finalHost, contactUrl }
}
