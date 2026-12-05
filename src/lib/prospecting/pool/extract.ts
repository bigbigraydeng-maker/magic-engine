/**
 * Page extraction for the prospect pool: links to about/contact pages, public
 * business mailboxes, refusal statements, and masking of anything stored.
 * All scanning is linear-time (pages are attacker-supplied).
 */

import type { PoolProfile } from './types'

const MAX_HTML = 500_000
const MAX_TEXT = 300_000

export interface Anchor {
  href: string
  text: string
}

function attrValue(tag: string, name: string): string {
  const lower = tag.toLowerCase()
  const at = lower.indexOf(`${name}=`)
  if (at === -1) return ''
  const start = at + name.length + 1
  const q = tag[start]
  if (q === '"' || q === "'") {
    const end = tag.indexOf(q, start + 1)
    return end === -1 ? '' : tag.slice(start + 1, end)
  }
  const m = /^[^\s>]+/.exec(tag.slice(start, start + 500))
  return m ? m[0] : ''
}

function stripTags(s: string): string {
  let out = ''
  let inTag = false
  for (const ch of s) {
    if (ch === '<') inTag = true
    else if (ch === '>') inTag = false
    else if (!inTag) out += ch
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Anchors (`<a href>`) found by a single forward scan; at most `max`. */
export function findAnchors(html: string, max = 400): Anchor[] {
  const src = html.slice(0, MAX_HTML)
  const lower = src.toLowerCase()
  const out: Anchor[] = []
  let pos = 0
  while (out.length < max) {
    const i = lower.indexOf('<a', pos)
    if (i === -1) break
    const c = lower[i + 2]
    if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') {
      pos = i + 2
      continue
    }
    const gt = lower.indexOf('>', i)
    if (gt === -1) break
    const href = attrValue(src.slice(i, Math.min(gt + 1, i + 1500)), 'href')
    const close = lower.indexOf('</a', gt)
    const innerEnd = close === -1 ? gt + 300 : Math.min(close, gt + 300)
    if (href) out.push({ href, text: stripTags(src.slice(gt + 1, innerEnd)) })
    pos = gt + 1
  }
  return out
}

function matchesHint(value: string, hints: string[]): boolean {
  const v = value.toLowerCase()
  return hints.some((h) => v.includes(h.toLowerCase()))
}

/** Same-site "about" and "contact" pages from a page's links: at most one of each. */
export function pickSiteLinks(
  anchors: Anchor[],
  baseUrl: string,
  siteHost: string,
  profile: PoolProfile,
): { about: string | null; contact: string | null } {
  let about: string | null = null
  let contact: string | null = null
  for (const a of anchors) {
    let url: URL
    try {
      url = new URL(a.href, baseUrl)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    if (url.hostname.toLowerCase().replace(/^www\./, '') !== siteHost) continue
    if (url.pathname === '/' || url.pathname === '') continue
    const key = `${url.pathname} ${a.text}`
    const clean = `${url.origin}${url.pathname}`
    if (!contact && matchesHint(key, profile.contactHints)) contact = clean
    else if (!about && matchesHint(key, profile.aboutHints)) about = clean
    if (about && contact) break
  }
  return { about, contact }
}

const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}/g

export interface FoundEmail {
  email: string
  pageUrl: string
}

/** Every address in a page's text or its `mailto:` links, lower-cased and deduplicated. */
export function extractEmails(html: string, text: string, pageUrl: string): FoundEmail[] {
  const found = new Map<string, FoundEmail>()
  const add = (raw: string) => {
    const email = raw.trim().toLowerCase().replace(/[.,;:)]+$/, '')
    if (email && !found.has(email)) found.set(email, { email, pageUrl })
  }
  for (const a of findAnchors(html)) {
    if (a.href.toLowerCase().startsWith('mailto:')) add((a.href.slice(7).split('?')[0] ?? '').trim())
  }
  for (const m of text.slice(0, MAX_TEXT).matchAll(EMAIL_RE)) add(m[0])
  return [...found.values()]
}

function relatedHost(emailHost: string, siteHost: string): boolean {
  // Same host or a subdomain of the site. A PARENT domain (site acme.wixsite.com, mail @wixsite.com)
  // belongs to a platform, not to the company.
  return emailHost === siteHost || emailHost.endsWith(`.${siteHost}`)
}

/**
 * The one mailbox worth keeping: same domain as the site AND a role prefix (info, sales …).
 * Personal mailboxes and third-party domains (gmail, qq …) are never kept.
 */
export function pickBusinessEmail(emails: FoundEmail[], siteHost: string, profile: PoolProfile): FoundEmail | null {
  for (const e of emails) {
    const [local, host] = e.email.split('@')
    if (!local || !host) continue
    if (!relatedHost(host, siteHost)) continue
    if (profile.roleMailboxPrefixes.includes(local)) return e
  }
  return null
}

/** The first refusal phrase found in the text (case-insensitive), or null. */
export function findRefusal(text: string, profile: PoolProfile): string | null {
  const lower = text.slice(0, MAX_TEXT).toLowerCase()
  for (const phrase of profile.refusalPhrases) {
    if (lower.includes(phrase.toLowerCase())) return phrase
  }
  return null
}

/** Whitespace-collapsed copy used to compare quotes against page text. */
export function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Replace mailboxes and phone-like numbers before anything is stored. */
export function maskSensitive(s: string): string {
  return s
    .slice(0, 400)
    .replace(/[A-Za-z0-9._%+-]{1,64}＠[A-Za-z0-9.-]{1,255}/g, '[邮箱]')
    .replace(/[A-Za-z0-9._%+-]{1,64}\s*[[(（]\s*(?:at|AT|@)\s*[\])）]\s*[A-Za-z0-9.-]{1,255}/g, '[邮箱]')
    .replace(EMAIL_RE, '[邮箱]')
    .replace(/[+＋]?[\d０-９][\d０-９\s\-－().（）]{6,}[\d０-９]/g, '[电话]')
}
