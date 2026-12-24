/**
 * The one fixed buyer-side enquiry letter. Code, not AI output: only the factory name and its
 * main category vary. Simplified Chinese (PM rule 2026-12-24: all outreach to factories in China
 * is written in Simplified Chinese). Same facts as the PM-approved outreach notes (2026-12-23):
 * an enquiry, no prices, no order promise, WhatsApp as the only messaging contact.
 */

import { createHash } from 'node:crypto'
import { senderIdentity } from '@/lib/prospecting/outreach'

export const FACTORY_TEMPLATE_VERSION = 'factory-dual-site-zh-v1'
export const WHATSAPP_NUMBER = '+64 27 546 0517'
export const WHATSAPP_LINK = 'https://wa.me/64275460517'
export const MAGIC_PICKS_URL = 'https://magicpicks.co.nz/'
/** The page written for factories in China, not the English buyer-facing home page. */
export const CHINA_OUTSOURCE_PRO_URL = 'https://chinaoutsourcepro.com/cn/'
export const ENQUIRY_ONLY_LINE = '这封邮件只是询价，目前还不是确认下单。'
export const OPT_OUT_LINE =
  '您收到这封一次性的询价邮件，是因为贵司的业务邮箱公开用于外贸询盘。如果不合适，回复「不需要」即可，我们不会再联系。'

const SUBJECT_TEMPLATE = '新西兰买家询价：{{category}} 小批量订单（Magic Picks）'

const BODY_TEMPLATE = [
  '{{factory_name}} 负责人，您好：',
  '',
  '我是 {{sender_name}}，在新西兰奥克兰。我们是买方，手上有两块业务：',
  '',
  'Magic Picks：给澳大利亚和新西兰的小商家、创作者做小批量定制，也自己选新品在澳大利亚线上销售。',
  MAGIC_PICKS_URL,
  '',
  'China Outsource Pro：帮海外买家在中国找工厂、谈条件、看样品。给国内工厂看的介绍页在这里：',
  CHINA_OUTSOURCE_PRO_URL,
  '',
  '我们在找 {{category}} 的供应商时，看到了贵司公开的业务邮箱。我们一般每单从 50 到 100 件起步。',
  '',
  '想请教贵司 {{category}} 的三件事：',
  '- 最小起订量是多少',
  '- 50 件、100 件、300 件分别的单价',
  '- 打样费是多少',
  '',
  ENQUIRY_ONLY_LINE,
  '',
  '找我最快的方式是 WhatsApp：',
  WHATSAPP_NUMBER,
  WHATSAPP_LINK,
  '',
  '直接回复这封邮件也可以。',
  '',
  '祝好',
  '{{sender_name}}',
  'Magic Picks / China Outsource Pro',
  '新西兰奥克兰',
  `WhatsApp ${WHATSAPP_NUMBER}`,
  '',
  OPT_OUT_LINE,
].join('\n')

export interface RenderedLetter {
  subject: string
  body: string
}

function fill(template: string, values: Record<string, string>): string {
  // Function replacer: a `$` in a value is copied literally, never read as a replacement pattern.
  return template.replace(/\{\{([a-z_]+)\}\}/g, (whole: string, key: string) => values[key] ?? whole)
}

export function renderFactoryLetter(input: { factoryName: string; category: string; senderName?: string }): RenderedLetter {
  const values = {
    factory_name: input.factoryName,
    category: input.category,
    sender_name: input.senderName ?? senderIdentity().name,
  }
  return { subject: fill(SUBJECT_TEMPLATE, values), body: fill(BODY_TEMPLATE, values) }
}

export function bodySha256(subject: string, body: string): string {
  return createHash('sha256').update(`${subject}\n\n${body}`).digest('hex')
}

/**
 * Last look at the exact text before it may leave. Returns the reason it is unsafe, or null.
 * Checked at preview, again at the confirm gate and again right before the transport.
 */
export function unsafeLetterReason(letter: RenderedLetter): string | null {
  const text = `${letter.subject}\n${letter.body}`.normalize('NFKC')
  if (/[{}]/.test(text)) return '信里还有没填的占位符。'
  if (/we\s*chat|weixin|微信|v信|\bvx\s*[:：]/i.test(text)) return '信里出现了微信，对外只留 WhatsApp。'
  if (!letter.body.includes(WHATSAPP_NUMBER) || !letter.body.includes(WHATSAPP_LINK)) return '信里缺 WhatsApp 联系方式。'
  if (!letter.body.includes(MAGIC_PICKS_URL) || !letter.body.includes(CHINA_OUTSOURCE_PRO_URL)) return '信里缺两个网站的地址。'
  if (!letter.body.includes(OPT_OUT_LINE)) return '信里缺「不想再收到怎么办」那一句。'
  if (/[\r]/.test(letter.subject) || letter.subject.includes('\n')) return '标题里有换行。'
  if (letter.subject.length > 200 || letter.body.length > 10_000) return '信太长。'
  return null
}
