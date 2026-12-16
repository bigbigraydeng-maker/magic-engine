/**
 * Cheap code-only screen before any AI money is spent: is there any China signal,
 * any export/channel signal, and is it obviously a large listed company?
 * Lenient on purpose: it only drops what has no signal at all.
 */

import type { ExcludeReason, PageText, PoolProfile } from './types'

export type PrefilterResult = { pass: true } | { pass: false; reason: ExcludeReason }

export function prefilter(host: string, pages: PageText[], profile: PoolProfile): PrefilterResult {
  const text = pages.map((p) => `${p.title} ${p.text}`).join(' \n ').slice(0, 60_000)
  const china = host.endsWith('.cn') || /[一-鿿]/.test(text) || profile.chinaSignals.some((re) => re.test(text))
  if (!china) return { pass: false, reason: 'no_china_signal' }
  if (!profile.exportSignals.some((re) => re.test(text))) return { pass: false, reason: 'no_export_signal' }
  if (profile.largeCompanySignals.some((re) => re.test(text))) return { pass: false, reason: 'too_large' }
  return { pass: true }
}
