/**
 * Per-client switch for the unattended catalogue send (auto-send.ts). Pure.
 *
 * Read from `clients.leads_config.auto_catalogue` (client configuration, not shared code):
 *   mode              'off' (default) | 'dry_run' (decide and record, send nothing) | 'live'
 *   rules             which list groups go out by themselves; default all three
 *                       not_reached      — staff rang, nobody answered / voicemail
 *                       never_called     — nobody rang since the enquiry
 *                       catalogue_asked  — the latest staff note asks for the catalogue
 *   not_reached_minutes   wait after the last unanswered call (default 120, PM 2026-12-08 "2 小时")
 *   never_called_days     enquiry age before "nobody rang" counts (default 3, PM 2026-12-08)
 *   daily_max             at most this many catalogues per client per day, all senders together (default 30)
 *   catalogue_asked_to_ai  true: a guest whose staff note asks for the catalogue is handed to the AI after the send, like
 *                         not_reached (default false: catalogue only, stays with staff; PM 2026-12-09 true for CTS)
 *   min_calls_before_ai   separate dial attempts before not_reached hands a guest over (default 1; PM 2026-12-11 CTS 2).
 *                         With fewer, the guest goes only after never_called_days with no further call.
 *   since                 ISO time the switch was turned on: only guests who joined a group at or after it are sent
 *                         (PM 2026-12-08: the backlog is not sent unless PM says so; to send it, set an earlier time).
 *                         Required: without a valid time nothing is sent.
 *
 * Anything missing or malformed falls back to the default; a malformed mode is 'off' (never send by accident).
 */

import type { PickupConfig, PickupRule } from './pickup'

export type AutoRule = PickupRule | 'catalogue_asked'
export type AutoMode = 'off' | 'dry_run' | 'live'

export interface AutoCatalogueConfig {
  mode: AutoMode
  rules: ReadonlySet<AutoRule>
  notReachedMinutes: number
  neverCalledDays: number
  dailyMax: number
  catalogueAskToAi: boolean
  minCallsBeforeAi: number
  /** ISO; null = not set (nothing is sent). */
  since: string | null
}

export const AUTO_RULES: readonly AutoRule[] = ['not_reached', 'never_called', 'catalogue_asked']

export const DEFAULT_AUTO_CATALOGUE: AutoCatalogueConfig = {
  mode: 'off',
  rules: new Set(AUTO_RULES),
  notReachedMinutes: 120,
  neverCalledDays: 3,
  dailyMax: 30,
  catalogueAskToAi: false,
  minCallsBeforeAi: 1,
  since: null,
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function whole(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

function readRules(v: unknown): ReadonlySet<AutoRule> {
  if (!Array.isArray(v)) return DEFAULT_AUTO_CATALOGUE.rules
  return new Set(AUTO_RULES.filter((r) => v.includes(r)))
}

export function autoCatalogueConfig(leadsConfig: unknown): AutoCatalogueConfig {
  const raw = record(record(leadsConfig)?.auto_catalogue)
  if (raw === null) return DEFAULT_AUTO_CATALOGUE
  const mode: AutoMode = raw.mode === 'live' ? 'live' : raw.mode === 'dry_run' ? 'dry_run' : 'off'
  return {
    mode,
    rules: readRules(raw.rules),
    notReachedMinutes: whole(raw.not_reached_minutes, 30, 24 * 60, DEFAULT_AUTO_CATALOGUE.notReachedMinutes),
    neverCalledDays: whole(raw.never_called_days, 1, 30, DEFAULT_AUTO_CATALOGUE.neverCalledDays),
    dailyMax: whole(raw.daily_max, 0, 200, DEFAULT_AUTO_CATALOGUE.dailyMax),
    catalogueAskToAi: raw.catalogue_asked_to_ai === true,
    minCallsBeforeAi: whole(raw.min_calls_before_ai, 1, 5, DEFAULT_AUTO_CATALOGUE.minCallsBeforeAi),
    since: isoOrNull(raw.since),
  }
}

/**
 * The list's waits for a client whose unattended send is on (dry_run or live), so the page and the system see the
 * same guests. Off: undefined (the page keeps the list's own defaults). Pure.
 */
export function pickupConfigFor(cfg: AutoCatalogueConfig): PickupConfig | undefined {
  if (cfg.mode === 'off') return undefined
  return { neverCalledDays: cfg.neverCalledDays, afterLastCallMinutes: cfg.notReachedMinutes, catalogueAskToAi: cfg.catalogueAskToAi, minCallsBeforeAi: cfg.minCallsBeforeAi }
}
