/**
 * FB Page metrics rollup (2026-08-01 · 社媒数据监控复活).
 *
 * The former per-post engagement pullback had run for weeks writing ZERO
 * metrics: it only read content_posts rows, but real posting happens straight
 * on the Facebook page and never lands there. Meanwhile
 * the comment-autoreply engine reads the SAME page's real posts daily via
 * the Graph API — proof the read path works.
 *
 * This module rolls that read path into daily account-level metrics:
 *   social.fb.posts_7d / reactions_7d / comments_7d / shares_7d
 *   social.fb.days_since_last_post   (断更监控 — the weekly report's
 *   "社媒栏" and streak alerts read these)
 *   social.fb.top_post_score         (best-performer signal)
 *   social.fb.followers              (主页粉丝数，2026-12-17 起每天一行；读不到就不写，不当 0)
 *
 * Source of truth = the live page feed, so posts published by ANY channel
 * (Business Suite, by hand, ME) all count.
 *
 * Page mapping: social_comment_config.fb_page_id (same table the autoreply
 * engine trusts), falling back to factory_config.publish_target.page_id.
 * Only active clients run (真客户闸门, cost gate 阶段 0).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { filterRowsWithClientId } from '@/lib/clients/external-data-pull-allowlist'
import { supabaseAdmin } from '@/lib/supabase'
import { fetchPagePosts, type PagePost } from '@/lib/meta/page-posts'
import { fetchPageFollowers } from '@/lib/meta/page-followers'
import { authorizeConfiguredPage } from '@/lib/meta/page-sync-authorization'
import { isSkippablePageTokenFailure, metaPageSyncHeld, rememberBrokenPageToken } from '@/lib/meta/broken-page-token'

const POSTS_TO_FETCH = 50

export interface SocialRollup {
  posts_7d: number
  reactions_7d: number
  comments_7d: number
  shares_7d: number
  days_since_last_post: number | null
  top_post_score: number
}

export interface PageMetricsClientResult {
  client_id: string
  page_id: string
  outcome: 'synced' | 'no_token' | 'error'
  posts_seen?: number
  error?: string
  /** 粉丝数读到了几；读不到时是 null，原因在 followers_error。 */
  followers?: number | null
  followers_error?: string
}

export interface PageMetricsSyncResult {
  clients: number
  synced: number
  results: PageMetricsClientResult[]
}

// ── Pure rollup ─────────────────────────────────────────────────────────────────

export function computeSocialRollup(posts: PagePost[], now: Date = new Date()): SocialRollup {
  const weekAgo = now.getTime() - 7 * 86_400_000

  let posts7d = 0
  let reactions7d = 0
  let comments7d = 0
  let shares7d = 0
  let newestPost: number | null = null
  let topScore = 0

  for (const post of posts) {
    const t = Date.parse(post.createdAt)
    if (Number.isNaN(t)) continue

    if (newestPost === null || t > newestPost) newestPost = t
    if (post.score > topScore) topScore = post.score

    if (t >= weekAgo) {
      posts7d += 1
      reactions7d += post.reactions
      comments7d += post.comments
      shares7d += post.shares
    }
  }

  return {
    posts_7d: posts7d,
    reactions_7d: reactions7d,
    comments_7d: comments7d,
    shares_7d: shares7d,
    days_since_last_post:
      newestPost === null ? null : Math.floor((now.getTime() - newestPost) / 86_400_000),
    top_post_score: topScore,
  }
}

// ── Page mapping ────────────────────────────────────────────────────────────────

interface PageMapping {
  client_id: string
  page_id: string
}

export async function loadPageMappings(supabase: SupabaseClient): Promise<PageMapping[]> {
  const [{ data: active, error: activeErr }, { data: commentCfg }] = await Promise.all([
    supabase
      .from('clients')
      .select('id, factory_config')
      .eq('client_status', 'active'),
    supabase.from('social_comment_config').select('client_id, fb_page_id'),
  ])
  if (activeErr) throw new Error(`active clients load failed: ${activeErr.message}`)

  const activeRows = (active ?? []) as Array<{
    id: string
    factory_config: { publish_target?: { platform?: string; page_id?: string } } | null
  }>
  const activeIds = new Set(activeRows.map((c) => c.id))

  const byClient = new Map<string, string>()

  // Primary: the autoreply config (already trusted to hold real page ids).
  for (const row of (commentCfg ?? []) as Array<{ client_id: string; fb_page_id: string | null }>) {
    if (row.fb_page_id && activeIds.has(row.client_id)) {
      byClient.set(row.client_id, row.fb_page_id)
    }
  }

  // Fallback: video-factory publish target.
  for (const client of activeRows) {
    if (byClient.has(client.id)) continue
    const target = client.factory_config?.publish_target
    if (target?.platform === 'facebook' && target.page_id) {
      byClient.set(client.id, target.page_id)
    }
  }

  const mappings = Array.from(byClient.entries()).map(([client_id, page_id]) => ({ client_id, page_id }))
  return filterRowsWithClientId(mappings)
}

/** 主页这一腿里，真正算进 failed_count 的条数。已知坏令牌不算，它们有自己的待办。 */
export function countPageMetricFailures(
  pageMetrics: PageMetricsSyncResult | { error: string },
): number {
  if (!('results' in pageMetrics)) {
    return isSkippablePageTokenFailure({ error: pageMetrics.error }) ? 0 : 1
  }
  return pageMetrics.results.filter(
    (row) => row.outcome === 'error' && !isSkippablePageTokenFailure({ error: row.error }),
  ).length
}

// ── Sync ────────────────────────────────────────────────────────────────────────

export async function syncPageMetrics(
  supabase: SupabaseClient = supabaseAdmin,
): Promise<PageMetricsSyncResult> {
  const mappings = await loadPageMappings(supabase)
  const results: PageMetricsClientResult[] = []

  for (const { client_id, page_id } of mappings) {
    try {
      if (await metaPageSyncHeld(supabase, client_id, page_id)) {
        results.push({ client_id, page_id, outcome: 'error', error: 'connection_unhealthy' })
        continue
      }
      // AD-SEC-4: both mapping sources are client-editable, so only read a Page
      // verified as this client's (bound + gate, or its own OAuth connection).
      // Token order is unchanged: stored OAuth Page token, else env-derived.
      const auth = await authorizeConfiguredPage(supabase, client_id, page_id, process.env)
      if (!auth.ok) {
        const error = auth.skipped === 'page_not_verified' ? `page_not_verified: ${auth.reason}` : undefined
        if (error) await rememberBrokenPageToken(supabase, client_id, page_id, error)
        results.push(
          error
            ? { client_id, page_id, outcome: 'error', error }
            : { client_id, page_id, outcome: 'no_token' },
        )
        continue
      }
      const pageToken = auth.pageToken

      const posts = await fetchPagePosts(page_id, pageToken, POSTS_TO_FETCH)
      const rollup = computeSocialRollup(posts)
      // 粉丝数单独读：读不到不影响上面几项照常记，只是这一天少一行粉丝数。
      const followers = await fetchPageFollowers(page_id, pageToken)

      const measuredAt = new Date().toISOString()
      const base = {
        client_id,
        flywheel: 'social' as const,
        source: 'meta_page',
        source_ref: { fb_page_id: page_id },
        measured_at: measuredAt,
      }
      const rows = [
        { ...base, metric_key: 'social.fb.posts_7d', metric_value: rollup.posts_7d },
        { ...base, metric_key: 'social.fb.reactions_7d', metric_value: rollup.reactions_7d },
        { ...base, metric_key: 'social.fb.comments_7d', metric_value: rollup.comments_7d },
        { ...base, metric_key: 'social.fb.shares_7d', metric_value: rollup.shares_7d },
        { ...base, metric_key: 'social.fb.top_post_score', metric_value: rollup.top_post_score },
        ...(rollup.days_since_last_post !== null
          ? [{ ...base, metric_key: 'social.fb.days_since_last_post', metric_value: rollup.days_since_last_post }]
          : []),
        ...(followers.ok
          ? [{
            ...base,
            source_ref: { fb_page_id: page_id, field: 'followers_count' },
            metric_key: 'social.fb.followers',
            metric_value: followers.followers,
          }]
          : []),
      ]

      const { error: insertErr } = await supabase.from('flywheel_metrics').insert(rows)
      if (insertErr) throw new Error(insertErr.message)

      results.push({
        client_id, page_id, outcome: 'synced', posts_seen: posts.length,
        followers: followers.ok ? followers.followers : null,
        ...(followers.ok ? {} : { followers_error: followers.reason }),
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await rememberBrokenPageToken(supabase, client_id, page_id, error)
      results.push({ client_id, page_id, outcome: 'error', error })
    }
  }

  return {
    clients: results.length,
    synced: results.filter((r) => r.outcome === 'synced').length,
    results,
  }
}
