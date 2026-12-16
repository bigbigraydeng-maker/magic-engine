/**
 * Domain helpers for the prospect pool: normalise hosts, apply the profile's
 * exclusion lists, turn search hits into deduplicated candidates.
 */

import { vetUrl } from '@/lib/tools-lab/site-check/guards'
import type { Candidate, PoolProfile, SearchDropReason, SearchHit } from './types'

/** Lower-case host without a leading "www.", or null if the input is not a public http(s) address. */
export function hostOf(input: string): string | null {
  const url = vetUrl(input)
  if (!url) return null
  return url.hostname.toLowerCase().replace(/^www\./, '')
}

function hostMatches(host: string, listed: string): boolean {
  return host === listed || host.endsWith(`.${listed}`)
}

/** True when the host is a platform, registry, government/school site or exhibition organiser/directory. */
export function isExcludedHost(host: string, profile: PoolProfile): boolean {
  if (profile.excludedHosts.some((h) => hostMatches(host, h))) return true
  if (profile.excludedSuffixes.some((s) => host.endsWith(s))) return true
  return profile.excludedHostFragments.some((f) => host.includes(f))
}

export function homepageUrl(host: string): string {
  return `https://${host}/`
}

/**
 * Turn raw hits into candidates: homepage domains only, exclusions applied, deduplicated against
 * `known` (pool rows, do-not-contact list, outbound_prospects domains) and within the batch.
 * Mutates only `seenInBatch`; returns every dropped hit with its reason so the run record can show it.
 */
export function toCandidates(
  hits: SearchHit[],
  query: string,
  profile: PoolProfile,
  known: ReadonlySet<string>,
  seenInBatch: Set<string>,
): {
  candidates: Candidate[]
  excluded: number
  duplicates: number
  dropped: Array<{ url: string; reason: SearchDropReason }>
} {
  const candidates: Candidate[] = []
  const dropped: Array<{ url: string; reason: SearchDropReason }> = []
  let excluded = 0
  let duplicates = 0
  for (const hit of hits) {
    const host = hostOf(hit.domain ? `https://${hit.domain}` : hit.url) ?? hostOf(hit.url)
    if (!host) {
      dropped.push({ url: hit.url || hit.domain, reason: 'invalid_url' })
      continue
    }
    if (isExcludedHost(host, profile)) {
      excluded++
      dropped.push({ url: hit.url || host, reason: 'excluded_host' })
      continue
    }
    if (known.has(host) || seenInBatch.has(host)) {
      duplicates++
      dropped.push({ url: hit.url || host, reason: known.has(host) ? 'already_known' : 'duplicate_in_run' })
      continue
    }
    seenInBatch.add(host)
    candidates.push({ domain: host, homepage: homepageUrl(host), sourceQuery: query, sourceUrl: hit.url, title: hit.title })
  }
  return { candidates, excluded, duplicates, dropped }
}

/** One item from each list in turn, so a truncated result still draws on every list. */
export function roundRobin<T>(lists: readonly T[][]): T[] {
  const out: T[] = []
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest; i++) {
    for (const list of lists) if (i < list.length) out.push(list[i]!)
  }
  return out
}

/** Query strings from the profile (term × place × template, categories taking turns), least recently run first. */
export function buildQueries(profile: PoolProfile, lastRun: Record<string, number>, limit: number): string[] {
  const all = roundRobin(profile.categories.map((cat) => cat.terms.flatMap((term) =>
    (cat.places ?? profile.places).flatMap((place) =>
      cat.templates.map((tpl) => tpl.replace('{term}', term).replace('{place}', place))))))
  // Never-run queries (time 0) first; stable order inside equal times.
  return all
    .map((q, i) => ({ q, i, t: lastRun[q] ?? 0 }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .slice(0, Math.max(0, limit))
    .map((x) => x.q)
}
