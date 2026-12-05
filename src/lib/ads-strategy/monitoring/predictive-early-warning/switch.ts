/** Per-client switch and thresholds. Human-set only: the cron never writes leads_config (see ./state). */

export const PREDICTIVE_EARLY_WARNING_KEY = 'ads_predictive_early_warning'
export const PREDICTIVE_EARLY_WARNING_CONFIG_KEY = 'ads_predictive_early_warning_config'

export const DEFAULT_MIN_SPEND_MAJOR = 20
export const DEFAULT_OVER_PCT = 120
export const DEFAULT_BASELINE_DAYS = 7

/** Ranges the settings page accepts; a stored value outside its range is ignored. */
export const EARLY_WARNING_LIMITS = {
  minSpendMajor: { min: 1, max: 10_000 },
  overPct: { min: 110, max: 500 },
  baselineDays: { min: 2, max: 14 },
} as const

export interface PredictiveEarlyWarningConfig {
  minSpendMajor: number
  /** Alert when today's cost per result is above this % of the baseline average. */
  overPct: number
  baselineDays: number
}

export function predictiveEarlyWarningEnabled(leadsConfig: unknown): boolean {
  return objectOf(leadsConfig)?.[PREDICTIVE_EARLY_WARNING_KEY] === true
}

export function parsePredictiveEarlyWarningConfig(leadsConfig: unknown): PredictiveEarlyWarningConfig {
  const raw = objectOf(objectOf(leadsConfig)?.[PREDICTIVE_EARLY_WARNING_CONFIG_KEY])
  return {
    minSpendMajor: inRange(raw?.min_spend_major, 'minSpendMajor') ?? DEFAULT_MIN_SPEND_MAJOR,
    overPct: inRange(raw?.over_pct, 'overPct') ?? DEFAULT_OVER_PCT,
    baselineDays: inRange(raw?.baseline_days, 'baselineDays') ?? DEFAULT_BASELINE_DAYS,
  }
}

export interface EarlyWarningSettings extends PredictiveEarlyWarningConfig {
  enabled: boolean
}

export function readEarlyWarningSettings(leadsConfig: unknown): EarlyWarningSettings {
  return { enabled: predictiveEarlyWarningEnabled(leadsConfig), ...parsePredictiveEarlyWarningConfig(leadsConfig) }
}

/** Settings-page input -> the two leads_config keys. Any missing or out-of-range field refuses the whole save. */
export function earlyWarningSettingsPatch(
  input: unknown,
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const o = objectOf(input)
  if (!o || typeof o.enabled !== 'boolean') return { ok: false, error: '广告预警开关必须是 true / false' }
  const minSpend = inRange(o.minSpendMajor, 'minSpendMajor')
  const overPct = inRange(o.overPct, 'overPct')
  const days = inRange(o.baselineDays, 'baselineDays')
  if (minSpend === null) return { ok: false, error: '「花到多少才判」要在 1 到 10000 之间' }
  if (overPct === null || !Number.isInteger(overPct)) return { ok: false, error: '「贵多少算变差」要是 110 到 500 的整数' }
  if (days === null || !Number.isInteger(days)) return { ok: false, error: '「跟前几天比」要是 2 到 14 的整数' }
  return {
    ok: true,
    patch: {
      [PREDICTIVE_EARLY_WARNING_KEY]: o.enabled,
      [PREDICTIVE_EARLY_WARNING_CONFIG_KEY]: { min_spend_major: minSpend, over_pct: overPct, baseline_days: days },
    },
  }
}

function inRange(value: unknown, key: keyof typeof EARLY_WARNING_LIMITS): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const { min, max } = EARLY_WARNING_LIMITS[key]
  return value >= min && value <= max ? value : null
}

export function objectOf(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}
