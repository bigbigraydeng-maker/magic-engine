/**
 * 「已报价客人该不该追」只读判断（`src/lib/crm/followup-progress/quoted-judge.ts` 的真实数据干跑）。
 * 全程只读：没有任何 insert / update / delete / rpc，不调大模型，不发信。
 * 输出只含联系人编号、动作和原因代码，不含姓名、邮箱、电话、邮件原文；请写到仓库之外的目录。
 *
 * 怎么跑（密钥由 node --env-file 加载，脚本不读、不打印密钥）：
 *   node --env-file=/path/.env.local node_modules/tsx/dist/cli.mjs scripts/crm-quoted-followup-judge.ts \
 *     --client <clientId> [--stages quoted,contacted] --out /path/outside/repo/result.json
 */

import fs from 'node:fs'
import { supabaseAdmin as sb } from '@/lib/supabase'
import { fetchAll } from '@/lib/supabase-paginate'
import { judgeQuoted, type TouchIn } from '@/lib/crm/followup-progress/quoted-judge'
import { loadBookedPeople } from '@/lib/crm/followup-progress/letter-list-prod'
import { sameAsBookedGuest } from '@/lib/crm/followup-progress/booked-identity'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function installReadOnlyGuard(): void {
  const origFrom = sb.from.bind(sb)
  const blocked = (what: string) => () => {
    throw new Error(`read-only dry run: blocked ${what}`)
  }
  Object.defineProperty(sb, 'from', {
    value: (table: string) => {
      const qb = origFrom(table)
      for (const m of ['insert', 'upsert', 'update', 'delete']) Object.defineProperty(qb, m, { value: blocked(`${m} on ${table}`) })
      return qb
    },
  })
  Object.defineProperty(sb, 'rpc', { value: blocked('rpc') })
}

interface ContactRow {
  id: string
  display_name: string | null
  primary_email: string | null
  primary_phone: string | null
  stage: string | null
  do_not_contact: boolean | null
  snooze_until: string | null
  ai_takeover_since: string | null
}
interface TouchRow {
  contact_id: string
  channel: string
  direction: string
  occurred_at: string
  source: string | null
  summary: string | null
  raw: string | null
  metadata: Record<string, unknown> | null
}

async function main(): Promise<void> {
  const clientId = arg('client')
  const out = arg('out')
  if (!clientId || !out) throw new Error('need --client and --out')
  if (out.includes('/magic-engine/')) throw new Error('write --out outside the repository')
  installReadOnlyGuard()
  const stages = (arg('stages') ?? 'quoted').split(',')
  const now = new Date()

  const contacts = await fetchAll<ContactRow>((from, to) =>
    sb
      .from('contacts')
      .select('id, display_name, primary_email, primary_phone, stage, do_not_contact, snooze_until, ai_takeover_since')
      .eq('client_id', clientId)
      .in('stage', stages)
      .order('id', { ascending: true })
      .range(from, to),
  )
  const byContact = new Map<string, TouchRow[]>()
  for (let i = 0; i < contacts.length; i += 100) {
    const ids = contacts.slice(i, i + 100).map((c) => c.id)
    const rows = await fetchAll<TouchRow>((from, to) =>
      sb
        .from('contact_touchpoints')
        .select('contact_id, channel, direction, occurred_at, source, summary, raw, metadata')
        .eq('client_id', clientId)
        .in('contact_id', ids)
        .order('id', { ascending: true })
        .range(from, to),
    )
    for (const r of rows) byContact.set(r.contact_id, [...(byContact.get(r.contact_id) ?? []), r])
  }
  const booked = await loadBookedPeople(sb, clientId)

  const results = contacts.map((c) => {
    const touches: TouchIn[] = (byContact.get(c.id) ?? []).map((t) => ({
      channel: t.channel,
      direction: t.direction,
      occurredAt: t.occurred_at,
      source: t.source,
      summary: t.summary,
      text: t.raw ? t.raw.slice(0, 4000) : null,
      metadata: t.metadata,
    }))
    const isBooked = booked.ids.has(c.id) || sameAsBookedGuest(c, booked)
    const j = judgeQuoted({
      now,
      contact: {
        doNotContact: c.do_not_contact === true,
        snoozeUntil: c.snooze_until,
        aiTakeoverSince: c.ai_takeover_since,
        hasEmail: !!c.primary_email,
        hasPhone: !!c.primary_phone,
      },
      booked: isBooked,
      touches,
    })
    return { id: c.id, stage: c.stage, ...j }
  })

  fs.writeFileSync(out, JSON.stringify({ asOf: now.toISOString(), stages, results }, null, 1))
  const tally = (key: (r: (typeof results)[number]) => string): Record<string, number> => {
    const m: Record<string, number> = {}
    for (const r of results) m[key(r)] = (m[key(r)] ?? 0) + 1
    return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]))
  }
  console.log(JSON.stringify({ total: results.length, byAction: tally((r) => r.action), byReason: tally((r) => `${r.action}:${r.reasons.join('+')}`), nudgeByTour: tally((r) => (r.action === 'nudge' ? (r.tour ?? '?') : '-')) }, null, 1))
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
