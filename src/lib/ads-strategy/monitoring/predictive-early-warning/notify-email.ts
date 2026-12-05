import { Resend } from 'resend'
import { meMailFrom } from '@/lib/email/sender'
import type { CostMetric } from '@/lib/ads-strategy/portfolio/goal-context'
import { metricLabel, resultNoun } from './compare'
import { deliverEarlyWarningTelegram, type EarlyWarningTelegramStatus } from './notify-telegram'

interface BaseFacts {
  clientName: string
  clientId: string
  accountDay: string
  currency: string
}

/** One alert. Every number shown to the reader comes from here; nothing is guessed in the wording. */
export type EarlyWarningEmailFacts = BaseFacts & (
  | {
      kind: 'cpl_spike'
      level: 'adset' | 'campaign'
      entityId: string
      entityName: string | null
      metric: CostMetric
      spendMajor: number
      resultCount: number
      todayCprMajor: number | null
      baselineCprMajor: number
      baselineDays: number
    }
  | { kind: 'spend_over_cap_margin'; capMajor: number; spendMajor: number; forecast: boolean }
  | { kind: 'yesterday_over_target'; metric: CostMetric; spendMajor: number; resultCount: number; targetMajor: number }
  | { kind: 'under_delivery'; spendMajor: number; usualMajor: number }
)

export type EarlyWarningEmailStatus = 'sent' | 'no_recipients' | 'no_api_key' | 'send_failed'

export interface EarlyWarningMailer {
  send(input: { to: string[]; subject: string; text: string }): Promise<{ ok: boolean; error?: string }>
}

export function buildEarlyWarningSubject(facts: EarlyWarningEmailFacts): string {
  return `【广告预警】${facts.clientName} ${headline(facts)}（${facts.accountDay}）`
}

export function buildEarlyWarningText(facts: EarlyWarningEmailFacts): string {
  return [
    `⚠️ ${facts.clientName} 广告：${headline(facts)}`,
    ...detail(facts),
    '这条只是提醒，系统没有自动暂停或改预算。',
    `看细节：https://app.magicengine.com.au/dashboard/clients/${encodeURIComponent(facts.clientId)}/ads-health`,
  ].join('\n')
}

/** One plain line: also what the to-do list and the daily patrol show. */
export function headline(facts: EarlyWarningEmailFacts): string {
  switch (facts.kind) {
    case 'cpl_spike': {
      const name = `${facts.level === 'adset' ? '广告组' : '广告系列'}「${facts.entityName ?? facts.entityId}」`
      if (facts.todayCprMajor === null) return `${name}今天花了 ${money(facts.spendMajor, facts)}，还没有${resultNoun(facts.metric)}`
      const pct = Math.round((facts.todayCprMajor / facts.baselineCprMajor - 1) * 100)
      return `${name}今天${metricLabel(facts.metric)} ${money(facts.todayCprMajor, facts)}，比前几天贵 ${pct}%`
    }
    case 'spend_over_cap_margin':
      return facts.forecast ? '今天预计会花超每天上限' : '昨天花超了每天上限'
    case 'yesterday_over_target':
      return facts.resultCount > 0
        ? `昨天${metricLabel(facts.metric)} ${money(facts.spendMajor / facts.resultCount, facts)}，高过合格线`
        : `昨天花了 ${money(facts.spendMajor, facts)}，一个${resultNoun(facts.metric)}都没有`
    case 'under_delivery':
      return '今天的钱花得比平时慢一半以上'
  }
}

function detail(facts: EarlyWarningEmailFacts): string[] {
  switch (facts.kind) {
    case 'cpl_spike': {
      const lines = [
        `今天到现在：花 ${money(facts.spendMajor, facts)}，${facts.resultCount} 个${resultNoun(facts.metric)}；前 ${facts.baselineDays} 天平均每个 ${money(facts.baselineCprMajor, facts)}。`,
      ]
      if (facts.resultCount < 5) lines.push('条数还少，有运气成分，先看一轮再动。')
      return lines
    }
    case 'spend_over_cap_margin':
      return [`${facts.forecast ? '预计全天' : '昨天全天'}花 ${money(facts.spendMajor, facts)}，每天上限 ${money(facts.capMajor, facts)}。`]
    case 'yesterday_over_target':
      return [`昨天花 ${money(facts.spendMajor, facts)}，${facts.resultCount} 个${resultNoun(facts.metric)}；合格线是每个 ${money(facts.targetMajor, facts)}。`]
    case 'under_delivery':
      return [`今天到现在花 ${money(facts.spendMajor, facts)}，平时这个时候大约 ${money(facts.usualMajor, facts)}。先看广告有没有被暂停、付款有没有问题。`]
  }
}

function money(value: number, facts: { currency: string }): string {
  return `${value.toFixed(2)} ${facts.currency}`
}

export async function deliverEarlyWarningEmail(
  recipients: string[],
  facts: EarlyWarningEmailFacts,
  mailer?: EarlyWarningMailer,
): Promise<EarlyWarningEmailStatus> {
  if (recipients.length === 0) return 'no_recipients'
  const subject = buildEarlyWarningSubject(facts)
  const text = buildEarlyWarningText(facts)
  if (mailer) {
    const r = await mailer.send({ to: recipients, subject, text })
    return r.ok ? 'sent' : 'send_failed'
  }
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return 'no_api_key'
  const resend = new Resend(apiKey)
  const { error } = await resend.emails.send({
    from: meMailFrom('Magic Engine 广告预警'),
    to: recipients,
    subject,
    text,
  })
  if (error) return 'send_failed'
  return 'sent'
}

export type EarlyWarningChannelResult = EarlyWarningEmailStatus | EarlyWarningTelegramStatus

export interface EarlyWarningChannels {
  email(to: string[], facts: EarlyWarningEmailFacts): Promise<EarlyWarningChannelResult>
  telegram?(chatIds: string[], text: string): Promise<EarlyWarningTelegramStatus>
}

export function defaultEarlyWarningChannels(): EarlyWarningChannels {
  return {
    email: (to, facts) => deliverEarlyWarningEmail(to, facts),
    telegram: (chatIds, text) => deliverEarlyWarningTelegram(chatIds, text),
  }
}