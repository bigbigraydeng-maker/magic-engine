/**
 * The one fixed buyer-side enquiry letter. Code, not AI output: only the factory name and its
 * main category vary. Wording follows the PM-approved outreach notes (2026-12-23): an enquiry,
 * no prices, no order promise, WhatsApp as the only messaging contact.
 */

import { createHash } from 'node:crypto'
import { senderIdentity } from '@/lib/prospecting/outreach'

export const FACTORY_TEMPLATE_VERSION = 'factory-dual-site-v1'
export const WHATSAPP_NUMBER = '+64 27 546 0517'
export const WHATSAPP_LINK = 'https://wa.me/64275460517'
export const MAGIC_PICKS_URL = 'https://magicpicks.co.nz'
export const CHINA_OUTSOURCE_PRO_URL = 'https://chinaoutsourcepro.com'
export const OPT_OUT_LINE =
  'You are receiving this one-off enquiry because your business email is publicly listed for trade enquiries. ' +
  'If it is not relevant, reply "no thanks" and we will not contact you again.'

const SUBJECT_TEMPLATE = 'Small-batch enquiry for {{category}} from Magic Picks, New Zealand'

const BODY_TEMPLATE = [
  'Hello {{factory_name}} team,',
  '',
  'I am {{sender_name}}, based in Auckland, New Zealand. We are on the buying side, through two businesses:',
  '',
  'Magic Picks: custom small-batch orders for small businesses and creators in Australia and New Zealand, plus new products we select to sell online in Australia.',
  MAGIC_PICKS_URL,
  '',
  'China Outsource Pro: we help overseas buyers find factories in China, discuss terms and check samples.',
  CHINA_OUTSOURCE_PRO_URL,
  '',
  'We found your publicly listed business email while looking for {{category}} suppliers. We usually start at 50 to 100 pieces per order.',
  '',
  'Could you tell us three things about your {{category}}:',
  '- your minimum order quantity',
  '- your unit price at 50, 100 and 300 pieces',
  '- your sample fee',
  '',
  'This is an enquiry only. We are not confirming an order yet.',
  '',
  'The quickest way to reach me is WhatsApp:',
  WHATSAPP_NUMBER,
  WHATSAPP_LINK,
  '',
  'You can also reply to this email.',
  '',
  'Best regards,',
  '{{sender_name}}',
  'Magic Picks / China Outsource Pro',
  'Auckland, New Zealand',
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
