#!/usr/bin/env node
/**
 * PM-side「撤」watcher for the frame auto-launch line (runs on the PM's own Mac, on a schedule).
 *
 * Reads new records in ~/.claude/channels/telegram/inbox.jsonl (written by the local poller; this
 * script never talks to the bot itself). A record counts only when it is exactly「撤」AND it replies
 * to a notice of this line (it carries「回复这条「撤」」: launched, or errored mid-launch), so the daily
 * ads patrol's own「撤」is untouched.
 * It then asks old ME to pause that ad (the id is taken from the notice), and reports back on Telegram.
 *
 * Usage: node scripts/ads/frame-revoke-watch.mjs --client <client uuid> [--base https://...] [--dry]
 * Key:   ~/.claude/channels/telegram/frame-agent.key (scope ads:frame-launch; never committed).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

const dir = path.join(os.homedir(), '.claude/channels/telegram')
const INBOX = path.join(dir, 'inbox.jsonl')
const CURSOR = path.join(dir, 'frame-revoke.cursor')
const KEY = path.join(dir, 'frame-agent.key')
const SEND = path.join(dir, 'send.sh')
const REVOKE_MARK = '回复这条「撤」'
const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const dry = process.argv.includes('--dry')
const client = arg('client')
const base = arg('base', 'https://app.magicengine.com.au')
if (!client || !UUID.test(client)) { console.error('need --client <uuid>'); process.exit(2) }

/** Pure: which inbox records ask to revoke, and which ad. */
export function revokeAsks(records, afterUpdateId) {
  return records
    .filter((r) => typeof r.update_id === 'number' && r.update_id > afterUpdateId)
    .filter((r) => typeof r.text === 'string' && r.text.trim() === '撤')
    .filter((r) => typeof r.reply_to_text === 'string' && r.reply_to_text.includes(REVOKE_MARK))
    .map((r) => ({ updateId: r.update_id, draftId: (r.reply_to_text.match(UUID) ?? [])[1] ?? 'latest' }))
}

function tell(text) {
  if (dry) return console.log(`[dry] telegram: ${text}`)
  const out = execFileSync(SEND, [text], { encoding: 'utf8' }).trim()
  if (out !== 'sent') console.error(`telegram send said: ${out}`)
}

const records = existsSync(INBOX)
  ? readFileSync(INBOX, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return {} } })
  : []
const maxId = records.reduce((m, r) => (typeof r.update_id === 'number' && r.update_id > m ? r.update_id : m), 0)
if (!existsSync(CURSOR)) {
  // First run: start from now, never act on old messages.
  if (!dry) writeFileSync(CURSOR, String(maxId))
  console.log(`cursor initialised at ${maxId}; nothing done`)
  process.exit(0)
}
const after = Number(readFileSync(CURSOR, 'utf8').trim()) || 0
const asks = revokeAsks(records, after)
if (asks.length === 0) { console.log(`no 撤 after ${after}`); if (!dry) writeFileSync(CURSOR, String(Math.max(after, maxId))); process.exit(0) }
const key = existsSync(KEY) ? readFileSync(KEY, 'utf8').trim() : ''
for (const ask of asks) {
  const url = `${base}/api/frame-agent/clients/${client}/launches/${ask.draftId}/revoke`
  if (dry) { console.log(`[dry] POST ${url}`); continue }
  if (!key) { tell('收到「撤」，但这台电脑上没有框内开投的钥匙，没撤成。请到老版 ME 广告页手动暂停。'); continue }
  try {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}` } })
    const body = await res.json().catch(() => ({}))
    tell(res.ok ? `已撤：${body.campaign_name ?? '这条广告'}。${body.readback ?? ''}` : `收到「撤」但没撤成：${body.reason ?? body.code ?? res.status}。请到老版 ME 广告页手动暂停。`)
  } catch (e) {
    tell(`收到「撤」但连不上老版 ME，没撤成。请到老版 ME 广告页手动暂停。`)
  }
}
if (!dry) writeFileSync(CURSOR, String(Math.max(after, maxId)))
