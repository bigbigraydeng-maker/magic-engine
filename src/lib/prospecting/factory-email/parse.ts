/**
 * Import a factory list (CSV / TSV exported from the content workspace, or JSON) and vet each row:
 * mailbox format, placeholder safety, a stated public source, and one letter per mailbox / company domain.
 * Pure: no database, no network.
 */

import { normalizeRecipient } from '@/lib/crm/email-compose/validate'
import { hostOf } from '@/lib/prospecting/pool/domain'
import { isJunkContactEmail } from '@/lib/prospecting/tracking-detector'
import type { FactoryDraft } from './types'

export const MAX_IMPORT_ROWS = 500
export const MAX_IMPORT_CHARS = 1_000_000
const MAX_NAME_LENGTH = 120
const MAX_CATEGORY_LENGTH = 80
const MAX_SOURCE_LENGTH = 200

export type ParseFactoryResult = { ok: true; rows: FactoryDraft[] } | { ok: false; error: string }

const KEYS = {
  factory: ['factory', 'factoryname', 'company', 'companyname', 'name', '工厂', '工厂名', '工厂名称', '公司', '公司名', '公司名称'],
  category: ['category', 'maincategory', 'product', 'products', 'mainproduct', 'mainproducts', '品类', '主营品类', '主营', '产品', '主营产品'],
  website: ['website', 'url', 'site', '官网', '网站', '网址'],
  email: ['email', 'publicemail', 'mail', '邮箱', '公开邮箱', '外贸邮箱', '电子邮箱'],
  source: ['source', 'sourcechannel', 'channel', '来源', '来源渠道', '渠道'],
  record: ['recordid', 'airtablerecordid', 'airtableid', '记录id', '记录编号'],
} as const

/** Shared mailbox providers: the domain says nothing about which company it is, so it is not a dedupe key. */
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.com.cn',
  'yahoo.cn', 'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'proton.me', 'qq.com', 'vip.qq.com', 'foxmail.com',
  '163.com', 'vip.163.com', '126.com', 'vip.126.com', 'yeah.net', '188.com', 'sina.com', 'sina.cn', 'vip.sina.com',
  'sohu.com', '139.com', '189.cn', 'wo.cn', 'aliyun.com', '21cn.com', 'tom.com', '263.net',
])

/** Marketplaces and site builders: many factories share the host, so it never stands for one company. */
const SHARED_HOSTS = [
  'alibaba.com', '1688.com', 'made-in-china.com', 'globalsources.com', 'aliexpress.com', 'dhgate.com', 'tradekey.com',
  'ec21.com', 'hktdc.com', 'taobao.com', 'tmall.com', 'jd.com', 'amazon.com', 'facebook.com', 'instagram.com',
  'linkedin.com', 'youtube.com', 'tiktok.com', 'wixsite.com', 'myshopify.com', 'weebly.com', 'wordpress.com',
]

export function isSharedHost(host: string): boolean {
  const h = host.toLowerCase()
  return SHARED_HOSTS.some((s) => h === s || h.endsWith(`.${s}`))
}

/** The host and each parent with at least two labels: en.acme.cn → en.acme.cn, acme.cn. For the refusal list. */
export function withParentDomains(domains: readonly string[]): string[] {
  const out = new Set<string>()
  for (const domain of domains) {
    const labels = domain.toLowerCase().split('.')
    for (let i = 0; i + 2 <= labels.length; i++) out.add(labels.slice(i).join('.'))
  }
  return Array.from(out)
}

export function isFreeMailDomain(domain: string): boolean {
  return FREE_MAIL_DOMAINS.has(domain.toLowerCase())
}

function keyOf(raw: string): string {
  return raw.replace(/^﻿/, '').trim().toLowerCase().replace(/[\s_-]+/g, '')
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
}

/** Split delimited text into rows of cells. Quoted cells may hold the delimiter, doubled quotes and line breaks. */
export function splitDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  rows.push(row)
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

function detectDelimiter(headerLine: string): string {
  if (headerLine.includes('\t')) return '\t'
  if (headerLine.includes(';') && !headerLine.includes(',')) return ';'
  return ','
}

/** Text that will be dropped into the fixed letter. Refuses anything that could change the letter's shape. */
function placeholderValue(raw: string, max: number, label: string, sentenceFree = false): { value: string | null; error: string | null } {
  const value = raw.normalize('NFKC').replace(/[\u0000-\u001F\u007F\u0085\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim()
  if (value === '') return { value: null, error: `${label}是空的，这家先不发。` }
  if (value.length > max) return { value: null, error: `${label}太长（最多 ${max} 个字）。` }
  if (/[{}<>]/.test(value) || /https?:\/\/|www\.|\.(com|cn|net|org|io|shop|store|top|xyz)\b/i.test(value) || value.includes('@')) {
    return { value: null, error: `${label}里有网址、邮箱或括号，不能放进信里。` }
  }
  if (sentenceFree && /[.!?;:。！？；：\n]/.test(value)) return { value: null, error: `${label}只写品类名，不能带句子。` }
  return { value, error: null }
}

function pickEmail(raw: string): { email: string | null; extra: boolean } {
  const parts = raw.split(/[\s,;，；、/|]+/).map((p) => p.trim()).filter((p) => p !== '')
  const valid = parts.map((p) => normalizeRecipient(p)).filter((p): p is string => p !== null)
  return { email: valid[0] ?? null, extra: new Set(valid).size > 1 }
}

function websiteHost(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  return hostOf(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
}

interface RawRow { factory: string; category: string; website: string; email: string; source: string; record: string }

function draftFrom(index: number, raw: RawRow): FactoryDraft {
  const warnings: string[] = []
  const name = placeholderValue(raw.factory, MAX_NAME_LENGTH, '工厂名')
  const category = placeholderValue(raw.category, MAX_CATEGORY_LENGTH, '主营品类', true)
  const picked = pickEmail(raw.email)
  const host = websiteHost(raw.website)
  const source = raw.source.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, MAX_SOURCE_LENGTH)
  const record = raw.record.trim().slice(0, 64)
  let error: string | null = null
  if (raw.email.trim() === '') error = '没有邮箱。'
  else if (picked.email === null) error = '邮箱格式不对。'
  else if (isJunkContactEmail(picked.email)) error = '这是占位或系统邮箱，不是工厂的业务邮箱。'
  else if (name.error !== null) error = name.error
  else if (category.error !== null) error = category.error
  else if (host === null && source === '') error = '没有官网也没有来源渠道，没法说明这个邮箱是公开的。'
  if (picked.extra) warnings.push('这一格有多个邮箱，只用第一个。')
  if (category.value !== null && /[^\x20-\x7E]/.test(category.value)) warnings.push('主营品类不是英文，放进英文信里会夹着中文。')
  return {
    index,
    factoryName: name.value,
    category: category.value,
    website: host === null ? null : raw.website.trim(),
    websiteHost: host,
    email: picked.email,
    emailDomain: picked.email === null ? null : picked.email.slice(picked.email.indexOf('@') + 1),
    sourceChannel: source === '' ? null : source,
    airtableRecordId: record === '' ? null : record,
    error,
    warnings,
  }
}

/** The company domains a row stands for: its website host, and its mailbox domain unless that is a shared provider. */
export function contactDomainsOf(draft: Pick<FactoryDraft, 'websiteHost' | 'emailDomain'>): string[] {
  const out = new Set<string>()
  if (draft.websiteHost && !isSharedHost(draft.websiteHost)) out.add(draft.websiteHost)
  if (draft.emailDomain && !isFreeMailDomain(draft.emailDomain)) out.add(draft.emailDomain)
  return Array.from(out)
}

/** First valid row wins. A later row with the same mailbox or the same company domain is blocked, not merged. */
export function markDuplicates(rows: readonly FactoryDraft[]): FactoryDraft[] {
  const emailSeen = new Map<string, number>()
  const domainSeen = new Map<string, number>()
  return rows.map((row) => {
    if (row.error !== null || row.email === null) return row
    const domains = contactDomainsOf(row)
    const emailHit = emailSeen.get(row.email)
    const domainHit = domains.map((d) => domainSeen.get(d)).find((n) => n !== undefined)
    if (emailHit !== undefined) return { ...row, error: `和第 ${emailHit + 1} 行是同一个邮箱，只发一封。` }
    if (domainHit !== undefined) return { ...row, error: `和第 ${domainHit + 1} 行是同一家（域名相同），只发一封。` }
    emailSeen.set(row.email, row.index)
    for (const d of domains) domainSeen.set(d, row.index)
    return row
  })
}

function parseJson(text: string): ParseFactoryResult | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed) as unknown
  } catch {
    return { ok: false, error: 'JSON 读不出来，请检查括号和逗号。' }
  }
  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { rows?: unknown }).rows)
      ? (parsed as { rows: unknown[] }).rows
      : null
  if (list === null) return { ok: false, error: 'JSON 需要是名单数组，或带 rows 的对象。' }
  if (list.length === 0) return { ok: false, error: '名单是空的。' }
  if (list.length > MAX_IMPORT_ROWS) return { ok: false, error: `一次最多导入 ${MAX_IMPORT_ROWS} 行。` }
  const rows = list.map((item, index) => {
    const rec = typeof item === 'object' && item !== null && !Array.isArray(item) ? (item as Record<string, unknown>) : {}
    const pick = (keys: readonly string[]): string => {
      for (const [k, v] of Object.entries(rec)) if (keys.includes(keyOf(k))) return asText(v)
      return ''
    }
    return draftFrom(index, {
      factory: pick(KEYS.factory), category: pick(KEYS.category), website: pick(KEYS.website),
      email: pick(KEYS.email), source: pick(KEYS.source), record: pick(KEYS.record),
    })
  })
  return { ok: true, rows: markDuplicates(rows) }
}

function parseTable(text: string): ParseFactoryResult {
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? ''
  const table = splitDelimited(text, detectDelimiter(firstLine))
  if (table.length < 2) return { ok: false, error: '表格至少要有表头和一行工厂。' }
  const header = table[0].map(keyOf)
  const at = (keys: readonly string[]): number => header.findIndex((h) => keys.includes(h))
  const cols = {
    factory: at(KEYS.factory), category: at(KEYS.category), website: at(KEYS.website),
    email: at(KEYS.email), source: at(KEYS.source), record: at(KEYS.record),
  }
  if (cols.factory < 0 || cols.category < 0 || cols.email < 0) {
    return { ok: false, error: '表头需要有工厂名、主营品类、公开邮箱三列（官网、来源渠道至少再有一列）。' }
  }
  if (cols.website < 0 && cols.source < 0) return { ok: false, error: '表头需要有官网或来源渠道，用来说明邮箱是公开的。' }
  const data = table.slice(1)
  if (data.length > MAX_IMPORT_ROWS) return { ok: false, error: `一次最多导入 ${MAX_IMPORT_ROWS} 行。` }
  const cell = (line: string[], i: number): string => (i >= 0 ? line[i] ?? '' : '')
  const rows = data.map((line, index) => draftFrom(index, {
    factory: cell(line, cols.factory), category: cell(line, cols.category), website: cell(line, cols.website),
    email: cell(line, cols.email), source: cell(line, cols.source), record: cell(line, cols.record),
  }))
  return { ok: true, rows: markDuplicates(rows) }
}

export function parseFactoryImport(raw: unknown): ParseFactoryResult {
  if (typeof raw !== 'string') return { ok: false, error: '请粘贴名单文本。' }
  if (raw.length > MAX_IMPORT_CHARS) return { ok: false, error: '粘贴内容太长。' }
  if (raw.trim() === '') return { ok: false, error: '请粘贴名单。' }
  return parseJson(raw) ?? parseTable(raw)
}
