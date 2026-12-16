/**
 * Prospect pool collector — shared types and limits.
 * Design: docs/specs/2026-12-01-prospect-pool-collector-v0.2.md
 *
 * The collector only finds companies, reads their own public website and puts
 * qualified ones into ME's own pool. It never sends mail, never submits a web
 * form and never solves a captcha. A human decides every contact.
 */

export const POOL_JOB = 'prospect-pool-collect'
/** 新西兰时间每天 02:10（半夜跑，PM 上班前已有结果）。唯一定义在这里；登记表和测试都引用它。 */
export const PROSPECT_POOL_CRON = '10 2 * * *'
export const PROSPECT_POOL_TZ = 'Pacific/Auckland'
export const POOL_EVENT_REQUESTED = 'prospecting/pool.run_requested'
export const POOL_EVENT_COMPLETED = 'prospecting/pool.run_completed'

// ── Limits (all hard-coded on purpose: changing one is a reviewed code change) ──
/** Rolling 24 h spend cap, dry runs included. */
export const DAILY_CAP_USD = 1
/** Booked per search. The public price is lower; this is the pessimistic figure. */
export const SEARCH_EST_USD = 0.005
/** Booked per AI call before it is made (≈3000 chars in, ≈300 tokens out on the cheapest tier). */
export const AI_EST_USD = 0.0005
export const MAX_QUERIES_PER_RUN = 20
export const MAX_SITES_PER_RUN = 80
export const DRY_RUN_MAX_QUERIES = 2
export const DRY_RUN_MAX_SITES = 5
/** 3 dry runs a day × 2 searches. */
export const DRY_RUN_MAX_SEARCHES_PER_DAY = 6
/** The gateway kills a step at ~125 s; one site gets far less. */
export const SITE_BUDGET_MS = 45_000
export const MAX_AI_INPUT_CHARS = 3000
export const MAX_RETRIES = 2
export const RETRY_AFTER_DAYS = 7
/** Most dropped candidates written into one run record (the total is always counted). */
export const MAX_DROPPED_IN_RECEIPT = 200

export const AI_MODEL = 'claude-haiku-5-5'
/** USD per million tokens, cheapest tier (local API reference, cached 2026-11-03). */
export const AI_PRICE_IN_PER_M = 0.1
export const AI_PRICE_OUT_PER_M = 0.5

export const USER_AGENT_TOKEN = 'MagicEngineProspectBot'
export const USER_AGENT = `${USER_AGENT_TOKEN}/1.0 (+https://magicengine.co.nz)`

export type CompanyType = 'exporter' | 'forwarder' | 'overseas_warehouse' | 'other'
export type CheckState = 'queued' | 'checked' | 'unreadable' | 'excluded' | 'imported'
export type Verdict = 'qualified' | 'unsure' | 'rejected'
export type HumanVerdict = 'keep' | 'remove' | 'contacted' | 'refused'

/** Why a site could not be tested. "Not tested" is never "bad site". */
export type UnreadableReason =
  | 'robots_disallow'
  | 'unreachable'
  | 'blocked_address'
  | 'not_html'
  | 'encoding'
  | 'challenge'
  | 'too_little_text'
  | 'redirected_away'
  | 'timeout'
  | 'invalid_url'

export type ExcludeReason =
  | 'excluded_platform'
  | 'too_large'
  | 'no_china_signal'
  | 'no_export_signal'

export type JudgeReason =
  | 'ok'
  | 'not_target_type'
  | 'not_own_site'
  | 'unclear_business'
  | 'quote_mismatch'
  | 'ai_parse_error'
  | 'ai_failed'
  | 'budget_stop'

export type ReasonCode = UnreadableReason | ExcludeReason | JudgeReason

/** Why a search result never became a site to check. */
export type SearchDropReason =
  | 'invalid_url'
  | 'excluded_host'
  | 'already_known'
  | 'duplicate_in_run'
  | 'over_site_limit'

/** One candidate the run let go, and why — so a run record shows which sites were dropped, not just counts. */
export interface DroppedCandidate {
  url: string
  query: string | null
  stage: 'search' | 'site'
  reason: SearchDropReason | ReasonCode | 'do_not_contact'
}

export interface PoolSearchParams {
  /** DataForSEO location. Initial values are UNVERIFIED — the live dry run is the acceptance check. */
  locationCode: number
  languageCode: string
  googleDomain: string
  depth: number
}

export interface PoolProfile {
  poolKey: string
  search: PoolSearchParams
  /** One query style per kind of company; `places` overrides the profile list (e.g. English spellings). */
  categories: Array<{ type: CompanyType; terms: string[]; templates: string[]; places?: string[] }>
  places: string[]
  /** Hosts (and their subdomains) that are never a company's own site. */
  excludedHosts: string[]
  /** TLD-style suffixes that are never a target (government, schools). */
  excludedSuffixes: string[]
  /** Host fragments typical for exhibition organisers / directories. */
  excludedHostFragments: string[]
  chinaSignals: RegExp[]
  exportSignals: RegExp[]
  largeCompanySignals: RegExp[]
  /** Keep a public role mailbox found on the company's own site (PM chose "开始" = yes). */
  recordBusinessEmail: boolean
  roleMailboxPrefixes: string[]
  refusalPhrases: string[]
  aboutHints: string[]
  contactHints: string[]
}

export interface SearchHit {
  url: string
  domain: string
  title: string
}

export interface Candidate {
  domain: string
  homepage: string
  sourceQuery: string
  sourceUrl: string
  title: string
}

export interface PageText {
  url: string
  title: string
  text: string
  html: string
}

export type SiteReadResult =
  | { ok: true; pages: PageText[]; finalHost: string; contactUrl: string | null }
  | { ok: false; reason: UnreadableReason }

export interface JudgeOutput {
  type: CompanyType
  size: 'small_medium' | 'large' | 'unknown'
  isOwnSite: boolean
  verdict: Verdict
  reason: ReasonCode
  region: string
  companyName: string
  quotes: string[]
}

export interface SpendRow {
  id: string
  kind: 'search' | 'ai'
  queryKey: string | null
  estCostUsd: number
  dryRun: boolean
  runId: string | null
}

export interface PoolRowInput {
  poolKey: string
  domain: string
  companyName: string | null
  companyType: CompanyType | null
  region: string | null
  checkState: CheckState
  verdict: Verdict | null
  reasonCode: ReasonCode | null
  evidence: string[]
  contactPageUrl: string | null
  businessEmail: string | null
  businessEmailSourceUrl: string | null
  businessEmailSeenOn: string | null
  refusalFound: boolean
  sourceQuery: string | null
  sourceUrl: string | null
  retryCount: number
  nextCheckAt: string | null
}

export interface PoolReceipt {
  request_id: string
  dry_run: boolean
  disabled: boolean
  status: 'ok' | 'disabled' | 'table_missing' | 'cap_reached' | 'failed'
  searches: number
  candidates: number
  checked: number
  qualified: number
  unsure: number
  rejected: number
  unreadable: Record<string, number>
  excluded: Record<string, number>
  ai_calls: number
  ai_failed: number
  /** AI answered but not in the required shape. A high share means the prompt or token limit is wrong. */
  ai_parse_errors: number
  /** A site step threw after its retries (counted, the run carries on). */
  site_errors: number
  search_errors: number
  spend_usd: number
  stopped_by: string | null
  /** Dry runs only: what would have been stored, one line per company (no contacts). */
  sample: Array<{ domain: string; state: CheckState; verdict: Verdict | null; reason: ReasonCode | null }>
  /** Every candidate dropped at search or site stage (first MAX_DROPPED_IN_RECEIPT), with the reason. */
  dropped: DroppedCandidate[]
  /** All drops, including any beyond the list limit. */
  dropped_total: number
}
