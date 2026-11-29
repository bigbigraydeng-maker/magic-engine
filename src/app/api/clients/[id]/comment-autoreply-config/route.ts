/**
 * Social comment auto-reply config — per-client settings.
 *
 * GET   → current config (or safe defaults with enabled=false if none exists),
 *         plus whether the client has a published catalog to answer from.
 * PATCH → upsert config (enable flag, fb_page_id, per-category toggles, limits,
 *         auto-answer mode).
 *
 * Auto-answer mode: turning it on (dry run or live) makes the machine message
 * real customers, so only the admin tier may do that. Anyone who may save this
 * form may turn it off.
 *
 * Backs the Settings UI so FDE/PM never touch Supabase directly (CLAUDE.md
 * FDE-config-must-have-UI rule).
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireDashboardClientAccess } from '@/lib/auth/client-access'
import { hasPublishedCatalog } from '@/lib/tour-catalog/store-publish'
import { isAutoAnswerMode, parseAutoAnswerMode, type AutoAnswerMode } from '@/lib/social/comment-auto-answer'

interface ConfigBody {
  enabled?: unknown
  fb_page_id?: unknown
  auto_reply_praise?: unknown
  auto_reply_question?: unknown
  auto_reply_complaint?: unknown
  auto_hide_spam?: unknown
  private_reply_enabled?: unknown
  lookback_days?: unknown
  max_replies_per_run?: unknown
  pinned_post_ids?: unknown
  auto_answer_mode?: unknown
}

const DEFAULTS = {
  enabled: false,
  fb_page_id: '',
  auto_reply_praise: true,
  auto_reply_question: true,
  auto_reply_complaint: true,
  auto_hide_spam: false,
  private_reply_enabled: true,
  lookback_days: 7,
  max_replies_per_run: 20,
  pinned_post_ids: [] as string[],
  auto_answer_mode: 'off' as AutoAnswerMode,
}

/** true / false, or null when it could not be read (the panel then says nothing about it). */
async function catalogPublished(clientId: string): Promise<boolean | null> {
  try {
    const presence = await hasPublishedCatalog(supabaseAdmin, clientId)
    return presence.ok ? presence.present : null
  } catch {
    return null
  }
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: clientId } = await params
  const access = await requireDashboardClientAccess(clientId)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  const { data } = await supabaseAdmin
    .from('social_comment_config')
    .select('*')
    .eq('client_id', clientId)
    .maybeSingle()

  // A row saved before the column existed (or an unknown value) reads as 'off'.
  const config = data
    ? { ...data, auto_answer_mode: parseAutoAnswerMode(data.auto_answer_mode) }
    : { client_id: clientId, ...DEFAULTS }
  return NextResponse.json({ config, tour_catalog_published: await catalogPublished(clientId) })
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? Math.round(v) : NaN
  if (Number.isNaN(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** Normalise pinned post ids: strings only, trimmed, deduped, capped. */
function cleanPostIds(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  for (const raw of v) {
    if (typeof raw !== 'string') continue
    const id = raw.trim()
    if (id && !seen.has(id) && seen.size < 25) seen.add(id)
  }
  return Array.from(seen)
}

function rowFrom(clientId: string, body: ConfigBody, fbPageId: string, enabled: boolean) {
  return {
    client_id: clientId,
    enabled,
    fb_page_id: fbPageId,
    auto_reply_praise: bool(body.auto_reply_praise, DEFAULTS.auto_reply_praise),
    auto_reply_question: bool(body.auto_reply_question, DEFAULTS.auto_reply_question),
    auto_reply_complaint: bool(body.auto_reply_complaint, DEFAULTS.auto_reply_complaint),
    auto_hide_spam: bool(body.auto_hide_spam, DEFAULTS.auto_hide_spam),
    private_reply_enabled: bool(body.private_reply_enabled, DEFAULTS.private_reply_enabled),
    lookback_days: clampInt(body.lookback_days, 1, 30, DEFAULTS.lookback_days),
    max_replies_per_run: clampInt(body.max_replies_per_run, 1, 100, DEFAULTS.max_replies_per_run),
    pinned_post_ids: cleanPostIds(body.pinned_post_ids),
    updated_at: new Date().toISOString(),
  }
}

type ConfigRow = ReturnType<typeof rowFrom>

type Parsed =
  | { ok: true; row: ConfigRow; mode: AutoAnswerMode | undefined }
  | { ok: false; error: string }

/** The row to save and the requested mode, or why the body is refused (400). */
function parseBody(clientId: string, body: ConfigBody): Parsed {
  const fbPageId = typeof body.fb_page_id === 'string' ? body.fb_page_id.trim() : ''
  const enabled = bool(body.enabled, false)
  // Enabling with no page id is a foot-gun — the cron would silently no-op.
  if (enabled && !fbPageId) return { ok: false, error: 'fb_page_id is required to enable auto-reply' }

  // Only the three known modes. Absent = leave the stored mode as it is.
  const mode = body.auto_answer_mode
  if (mode !== undefined && !isAutoAnswerMode(mode)) {
    return { ok: false, error: 'auto_answer_mode must be "off", "dry_run" or "live"' }
  }
  return { ok: true, row: rowFrom(clientId, body, fbPageId, enabled), mode }
}

type ModeToWrite = { ok: true; mode: AutoAnswerMode | undefined } | { ok: false; error: string }

/**
 * Who may write which mode. Admin tier: any. Everyone else: 'off' only.
 * The form always sends the mode, so a non-admin saving other settings while
 * the stored mode is already on is not changing it: the mode is then left out
 * of the write (undefined) rather than refused.
 */
async function modeToWrite(clientId: string, mode: AutoAnswerMode | undefined, isAdmin: boolean): Promise<ModeToWrite> {
  if (mode === undefined || mode === 'off' || isAdmin) return { ok: true, mode }
  const { data } = await supabaseAdmin
    .from('social_comment_config')
    .select('*')
    .eq('client_id', clientId)
    .maybeSingle()
  const stored = parseAutoAnswerMode((data as { auto_answer_mode?: unknown } | null)?.auto_answer_mode)
  if (stored === mode) return { ok: true, mode: undefined }
  return { ok: false, error: '只有 Magic Engine 内部人员可以把「机器自己回留言」设成演练或开。' }
}

type Saved = { ok: true; config: unknown } | { ok: false; error: string }

async function saveConfig(row: ConfigRow, mode: AutoAnswerMode | undefined): Promise<Saved> {
  const save = (values: ConfigRow & { auto_answer_mode?: AutoAnswerMode }) =>
    supabaseAdmin
      .from('social_comment_config')
      .upsert(values, { onConflict: 'client_id' })
      .select('*')
      .single()

  let { data, error } = await save(mode === undefined ? row : { ...row, auto_answer_mode: mode })
  // The form always sends the mode. If the column is not in the database yet
  // (code deployed before its migration), saving 'off' must not block every
  // other setting: 'off' is what a missing column means anyway. Any other mode
  // still fails loudly.
  if (error && mode === 'off' && /auto_answer_mode/.test(error.message)) {
    ;({ data, error } = await save(row))
    // The retry did not write the mode. If the row that came back is not off,
    // the column does exist and "switch it off" has NOT happened: never report
    // that as a successful save.
    const storedMode = (data as { auto_answer_mode?: unknown } | null)?.auto_answer_mode
    if (!error && parseAutoAnswerMode(storedMode) !== 'off') {
      return { ok: false, error: 'Could not switch auto-answer off: the setting was not saved. Try again; SOCIAL_COMMENT_AUTO_ANSWER_KILL=1 stops it in the meantime.' }
    }
  }
  if (error) return { ok: false, error: `Failed to save config: ${error.message}` }
  return { ok: true, config: data }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: clientId } = await params
  const access = await requireDashboardClientAccess(clientId)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  let body: ConfigBody
  try {
    body = (await req.json()) as ConfigBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = parseBody(clientId, body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const allowed = await modeToWrite(clientId, parsed.mode, access.tier === 'admin')
  if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: 403 })

  const saved = await saveConfig(parsed.row, allowed.mode)
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 500 })
  return NextResponse.json({ success: true, config: saved.config })
}
