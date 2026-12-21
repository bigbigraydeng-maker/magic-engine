import { isUuid, normalizeRecipient, sanitizeBody, sanitizeSubject } from '@/lib/crm/email-compose/validate'

export const MAX_IMPORT_ROWS = 200
export const MAX_IMPORT_CHARS = 500_000

export interface ImportDraft {
  index: number
  contactId: string | null
  email: string | null
  subject: string | null
  body: string | null
  error: string | null
}

export type ParseImportResult = { ok: true; rows: ImportDraft[] } | { ok: false; error: string }

const CONTACT_KEYS = ['contactid', 'contact_id', 'contact', '联系人id', '联系人']
const EMAIL_KEYS = ['email', '邮箱', 'mail']
const SUBJECT_KEYS = ['subject', 'title', '标题', '主题']
const BODY_KEYS = ['body', 'text', '正文', '内容']

function keyOf(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '')
}

function pick(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const [k, v] of Object.entries(record)) {
    if (keys.includes(keyOf(k))) return v
  }
  return undefined
}

function asText(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null
}

function draftFromFields(index: number, contactRaw: unknown, emailRaw: unknown, subjectRaw: unknown, bodyRaw: unknown): ImportDraft {
  const contactText = asText(contactRaw)?.trim() ?? ''
  const emailText = asText(emailRaw)?.trim() ?? ''
  const contactId = contactText !== '' && isUuid(contactText) ? contactText.toLowerCase() : null
  const emailFromContact = contactId === null && contactText !== '' ? normalizeRecipient(contactText) : null
  const email = normalizeRecipient(emailText) ?? emailFromContact
  const subject = sanitizeSubject(subjectRaw)
  const body = sanitizeBody(bodyRaw)
  let error: string | null = null
  if (contactText !== '' && contactId === null && emailFromContact === null) error = '联系人编号或邮箱格式不对。'
  else if (contactId === null && email === null) error = '这一行没有联系人编号，也没有有效邮箱。'
  else if (emailText !== '' && email === null) error = '邮箱格式不对。'
  else if (subject === null) error = '标题是空的，或超过长度上限。'
  else if (body === null) error = '正文是空的，或超过长度上限。'
  return { index, contactId, email, subject, body, error }
}

function parseJson(text: string): ParseImportResult | null {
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
  if (list.length > MAX_IMPORT_ROWS) return { ok: false, error: `一次最多导入 ${MAX_IMPORT_ROWS} 封。` }
  const rows = list.map((item, i) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { index: i, contactId: null, email: null, subject: null, body: null, error: '这一行不是一条信件记录。' }
    }
    const rec = item as Record<string, unknown>
    return draftFromFields(i, pick(rec, CONTACT_KEYS), pick(rec, EMAIL_KEYS), pick(rec, SUBJECT_KEYS), pick(rec, BODY_KEYS))
  })
  return { ok: true, rows }
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

function detectDelimiter(header: string): string {
  if (header.includes('\t')) return '\t'
  if (header.includes(';') && !header.includes(',')) return ';'
  return ','
}

function parseTable(text: string): ParseImportResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
  if (lines.length < 2) return { ok: false, error: '表格至少要有表头和一行信件。也可用 JSON 名单。' }
  const delimiter = detectDelimiter(lines[0])
  const header = splitCsvLine(lines[0], delimiter).map(keyOf)
  const contactAt = header.findIndex((h) => CONTACT_KEYS.includes(h))
  const emailAt = header.findIndex((h) => EMAIL_KEYS.includes(h))
  const subjectAt = header.findIndex((h) => SUBJECT_KEYS.includes(h))
  const bodyAt = header.findIndex((h) => BODY_KEYS.includes(h))
  if (subjectAt < 0 || bodyAt < 0 || (contactAt < 0 && emailAt < 0)) {
    return { ok: false, error: '表头需要包含联系人编号或邮箱，以及标题和正文。' }
  }
  const data = lines.slice(1)
  if (data.length > MAX_IMPORT_ROWS) return { ok: false, error: `一次最多导入 ${MAX_IMPORT_ROWS} 封。` }
  const rows = data.map((line, i) => {
    const cols = splitCsvLine(line, delimiter)
    return draftFromFields(
      i,
      contactAt >= 0 ? cols[contactAt] : '',
      emailAt >= 0 ? cols[emailAt] : '',
      cols[subjectAt] ?? '',
      cols[bodyAt] ?? '',
    )
  })
  return { ok: true, rows }
}

export function parseFixedCopyImport(raw: unknown): ParseImportResult {
  if (typeof raw !== 'string') return { ok: false, error: '请粘贴名单文本。' }
  if (raw.length > MAX_IMPORT_CHARS) return { ok: false, error: '粘贴内容太长。' }
  if (raw.trim() === '') return { ok: false, error: '请粘贴名单。' }
  return parseJson(raw) ?? parseTable(raw)
}
