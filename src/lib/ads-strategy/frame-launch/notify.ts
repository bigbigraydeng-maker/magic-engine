/**
 * One-line Telegram notices to the PM for the frame auto-launch line.
 * Sent through the existing ops bot sender (outbound only; replies are read on the PM's machine).
 */
import { readOpsChatIds } from '../monitoring/predictive-early-warning/fde-outreach'
import { deliverEarlyWarningTelegram } from '../monitoring/predictive-early-warning/notify-telegram'
import type { AdDraft } from '../ad-draft'
import type { ReviewCheck } from './review-checks'

export type Notify = (text: string) => Promise<boolean>

export const telegramNotify: Notify = async (text) => {
  const status = await deliverEarlyWarningTelegram(readOpsChatIds(), text)
  return status === 'sent' || status === 'partial_sent'
}

/** Pure: who the ad goes to, in a few words. */
export function audienceLine(draft: AdDraft): string {
  const where = draft.geoCountries.join('/') || '没写地区'
  const age = `${draft.ageMin}-${draft.ageMax} 岁`
  const inc = draft.audienceIds?.length ?? 0
  const exc = draft.excludedAudienceIds?.length ?? 0
  const lists = inc > 0 ? `，只投 ${inc} 个自定人群${exc > 0 ? `、排除 ${exc} 个` : ''}` : ''
  return `${where} ${age}${lists}`
}

function money(draft: AdDraft, currency: string): string {
  return `每天 ${currency} ${draft.dailyBudget}`
}

/** The trailing id lets the PM-side watcher pause exactly this ad when the PM replies to this message. */
export function launchLine(client: string, draft: AdDraft, currency: string, draftActionId: string): string {
  return `${client} 脸书广告已自动开投：${draft.campaignName}；${money(draft, currency)}；投给 ${audienceLine(draft)}。审核 agent 逐项通过。回复这条「撤」就停。编号 ${draftActionId}`
}

/** Something threw mid-launch: say so, and keep 撤 working (the id lets the watcher find it). */
export function errorLine(client: string, draft: AdDraft, draftActionId: string): string {
  return `${client} 一条脸书广告开投途中出错，可能已经在投：${draft.campaignName}。回复这条「撤」就停，或到老版 ME 广告页看。编号 ${draftActionId}`
}

export function blockedLine(client: string, draft: AdDraft | null, checks: readonly ReviewCheck[], reason?: string): string {
  const name = draft?.campaignName ?? '一条草稿'
  const bad = checks.filter((c) => c.status !== 'pass').slice(0, 3).map((c) => c.detail)
  const why = bad.length > 0 ? bad.join('；') : reason ?? '原因没读到'
  return `${client} 一条脸书广告没开投：${name}。卡在：${why}。没花钱，草稿保持暂停。`
}

export function heldLine(client: string, draft: AdDraft, reason: string): string {
  return `${client} 脸书广告审核过了但没开成：${draft.campaignName}。${reason} 没花钱。`
}

export function dryRunLine(client: string, draft: AdDraft | null, verdict: string, detail: string): string {
  return `【试跑，没花钱】${client} ${draft?.campaignName ?? '草稿'}：审核 ${verdict}。${detail}`
}
