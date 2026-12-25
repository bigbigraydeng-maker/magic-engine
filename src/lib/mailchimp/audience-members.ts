/**
 * Read a whole Mailchimp audience: address, status and tags of every member. Read-only.
 * Throws when any page fails or the pages do not add up: half a list must never look like the whole one.
 */

import { datacenterFromKey } from './client'
import type { MailchimpTagsConfig } from './tags'

const PAGE = 1000
const MAX_PAGES = 50
const TIMEOUT_MS = 30_000

export interface AudienceMember { email: string; status: string; tags: string[] }

interface RawPage {
  total_items?: number
  members?: Array<{ email_address?: string; status?: string; tags?: Array<{ name?: string }> }>
}

export async function listAudienceMembers(cfg: MailchimpTagsConfig): Promise<AudienceMember[]> {
  const base = `https://${datacenterFromKey(cfg.apiKey)}.api.mailchimp.com/3.0/lists/${encodeURIComponent(cfg.audienceId)}/members`
  const fields = 'total_items,members.email_address,members.status,members.tags'
  // Keyed by address: somebody joining between two pages shifts the rows, and one member may come twice.
  const out = new Map<string, AudienceMember>()
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await (cfg.fetchImpl ?? fetch)(`${base}?fields=${fields}&count=${PAGE}&offset=${page * PAGE}&sort_field=timestamp_opt&sort_dir=ASC`, {
      headers: { Authorization: `Basic ${Buffer.from(`me:${cfg.apiKey}`).toString('base64')}` },
      signal: AbortSignal.timeout(cfg.timeoutMs ?? TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`读 Mailchimp 名单失败: http_${res.status}`)
    const json = (await res.json()) as RawPage
    if (typeof json.total_items !== 'number' || !Array.isArray(json.members)) throw new Error('读 Mailchimp 名单失败: 返回的内容看不懂')
    for (const m of json.members) {
      const email = m.email_address?.trim().toLowerCase()
      if (email) out.set(email, { email, status: m.status ?? 'unknown', tags: (m.tags ?? []).map((t) => t.name ?? '').filter(Boolean) })
    }
    if ((page + 1) * PAGE >= json.total_items) {
      if (out.size < json.total_items) throw new Error(`读 Mailchimp 名单不完整: ${out.size}/${json.total_items}`)
      return [...out.values()]
    }
  }
  throw new Error(`Mailchimp 名单超过 ${PAGE * MAX_PAGES} 人，没有读完`)
}
