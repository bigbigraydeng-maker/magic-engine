/**
 * Live wiring for the collector: DataForSEO search (organic results only), the cheapest Claude
 * tier for the one classification, and the platform's safe fetch. Nothing here runs unless the
 * Inngest function is invoked; no client is created at module load.
 */

import { callClaudeChat } from '@/lib/anthropic/client'
import { resolveOrganicTarget } from '@/lib/dataforseo/serp'
import { safeFetchText } from '@/lib/net/safe-fetch'
import { validateEnvVar } from '@/lib/validation-utils'
import { hostOf } from './domain'
import { CN_EXPORT_PROFILE } from './profiles/cn-export'
import type { PoolDeps } from './run'
import { createSupabasePoolStore } from './store'
import { AI_MODEL } from './types'
import type { PoolProfile, SearchHit } from './types'

const DATAFORSEO_API_BASE = 'https://api.dataforseo.com/v3'

interface OrganicItem {
  type?: string
  title?: string | null
  url?: string | null
  domain?: string | null
  breadcrumb?: string | null
  website_name?: string | null
}

/** Organic results only (no AI overview / ads parsing). Throws on any API failure. */
export async function searchOrganic(query: string, profile: PoolProfile): Promise<SearchHit[]> {
  const login = validateEnvVar('DATAFORSEO_LOGIN')
  const password = validateEnvVar('DATAFORSEO_PASSWORD')
  const res = await fetch(`${DATAFORSEO_API_BASE}/serp/google/organic/live/advanced`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{
      keyword: query,
      location_code: profile.search.locationCode,
      language_code: profile.search.languageCode,
      se_domain: profile.search.googleDomain,
      depth: profile.search.depth,
    }]),
  })
  if (!res.ok) throw new Error(`DataForSEO SERP error: ${res.status}`)
  const json = (await res.json()) as {
    tasks?: Array<{ status_code?: number; status_message?: string; result?: Array<{ items?: OrganicItem[] }> }>
  }
  const task = json.tasks?.[0]
  if (task?.status_code !== 20000) throw new Error(`DataForSEO SERP task ${task?.status_code ?? 'missing'}: ${task?.status_message ?? 'unknown'}`)
  const hits: SearchHit[] = []
  for (const it of task.result?.[0]?.items ?? []) {
    if (it.type !== 'organic') continue
    const target = resolveOrganicTarget(it)
    const host = target.url ? hostOf(target.url) : null
    if (host) hits.push({ url: target.url, domain: host, title: (it.title ?? '').slice(0, 200) })
  }
  return hits
}

export function createLiveDeps(): PoolDeps {
  return {
    profile: CN_EXPORT_PROFILE,
    store: createSupabasePoolStore(CN_EXPORT_PROFILE.poolKey),
    search: searchOrganic,
    fetchText: safeFetchText,
    judge: async ({ system, user }) => {
      const r = await callClaudeChat({
        systemPrompt: system,
        messages: [{ role: 'user', content: user }],
        model: AI_MODEL,
        singleAttempt: true,
        // Generous on purpose: if the model spends part of the allowance on reasoning, the JSON must still fit.
        maxOutputTokens: 1500,
        timeoutMs: 30_000,
      })
      return { text: r.text, inputTokens: r.input_tokens, outputTokens: r.output_tokens }
    },
    nowMs: () => Date.now(),
  }
}
