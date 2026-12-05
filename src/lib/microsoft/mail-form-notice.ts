/**
 * 识别并解析「网站表单通知邮件」（联系表单 Contact form、团页表单 Tour enquiry）。
 *
 * 场景：网站把客户提交的表单，从公司邮箱发到公司邮箱自己。
 * 本模块只包含纯函数，不依赖 supabase / 网络。
 */

import { budgetBandCode, travelWindowCode, type BudgetBandCode, type TravelWindowCode } from '@/lib/crm/form-facts'

export interface FormNoticeCandidateArgs {
  direction: 'inbound' | 'outbound'
  subject: string | null
  fromAddress: string | null // 发件人地址
  mailbox: string // 已连接的邮箱地址
}

const FORM_SUBJECT_RE = /^(?:contact form:|tour enquiry:|campaign enquiry:|tailor-made enquiry\s*[—–-])/i

/**
 * 判断一封邮件是否可能是联系表单通知：
 * - 必须是 inbound
 * - 发件人地址（去空格、小写）必须等于已连接邮箱（去空格、小写）
 * - 主题（去空格）必须以 "contact form:" / "tour enquiry:" / "campaign enquiry:" / "tailor-made enquiry —" 开头
 *
 * 因此 "Re: Contact form: ..." / "Fwd: ..." / "回复: ..." 都会返回 false。
 */
export function isFormNoticeCandidate(a: FormNoticeCandidateArgs): boolean {
  if (a.direction !== 'inbound') return false
  if (!a.fromAddress || !a.mailbox) return false

  const from = a.fromAddress.trim().toLowerCase()
  const mailbox = a.mailbox.trim().toLowerCase()
  if (from !== mailbox) return false

  const subject = (a.subject ?? '').trim()
  return FORM_SUBJECT_RE.test(subject)
}

export interface FormNoticeInput {
  ownDomains: string[] // 客户自有域名（小写），例如 ['example.co.nz']
  replyTo: string[] // Reply-To 地址（可能为空）
  headers: Array<{ name: string; value: string }> // internetMessageHeaders
  body: string // 纯文本正文
  allowedDkimSelectors?: string[] // 默认 ['resend']
}

export interface FormNoticeUtm {
  source: string | null
  medium: string | null
  campaign: string | null
  content: string | null
}

export type FormNoticeKind = 'contact_form' | 'tour_enquiry' | 'campaign_enquiry' | 'tailor_made'

export interface FormNoticeLead {
  /** 哪一类表单：联系表单 / 团页表单。 */
  kind: FormNoticeKind
  /** 客人没留邮箱（只留电话，落地页首屏表单允许）时为 null —— 这类走按电话建人的单独路径。 */
  email: string | null
  name: string | null
  phone: string | null
  interest: string | null
  message: string | null
  submittedAt: string | null
  formUrl: string | null
  /** utm 四项,来自通知里的 UTM 行或 Form URL 的查询串;一项都没有为 null。 */
  utm?: FormNoticeUtm | null
  /** 官网「预计出发时间」答案的稳定代码；缺失 / 映射不到为 null（映射不到会进 unknownExtras）。 */
  travelWindow?: TravelWindowCode | null
  /** 官网「每人预算」答案的稳定代码。 */
  budgetBand?: BudgetBandCode | null
  /** 填了但映射不到代码的项（'travel_window' / 'budget_band'）—— 回执计 unknown，不乱存原文。 */
  unknownExtras?: string[]
  /** 广告点击编号（官网从广告点进来时记下的）；不像编号的值一律丢掉。没有为 null。 */
  clickIds?: FormNoticeClickIds | null
  /** 客人这次是从哪个页面进站、在哪页提交、经什么渠道来的（官网写进通知的行）。一项都没有为 null。 */
  journey?: FormNoticeJourney | null
}

export interface FormNoticeClickIds {
  /** Google Ads 自动标记的点击编号：有它就是谷歌广告点进来的。 */
  gclid: string | null
  /** Meta 的点击编号：自然帖点击也会带，单独有它不算付费。 */
  fbclid: string | null
}

export interface FormNoticeJourney {
  firstLandingPath: string | null
  submittedFromPath: string | null
  /** 官网写的「Arrived via」：utm 三段或外部来源域名（如 www.google.com）。 */
  arrivedVia: string | null
}

export type FormNoticeReason =
  | 'bad_marker'
  | 'reply_to_count'
  | 'bad_email'
  | 'email_mismatch'
  | 'auth_failed'
  /** 没留邮箱、电话又不像电话号码：认不出是谁，不建人。 */
  | 'bad_phone'

export type FormNoticeParse =
  | { ok: true; lead: FormNoticeLead }
  | { ok: false; reason: FormNoticeReason }

const CONTACT_MARKER_RE = /^New message\s*[—–-]\s*Contact form/i
const TOUR_MARKER_RE = /^New tour enquiry\s*[—–-]/i
const CAMPAIGN_MARKER_RE = /^New campaign enquiry\s*[—–-]/i
const TAILOR_MARKER_RE = /^Tailor-made enquiry\s*[—–-]/i
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/
const DMARC_PASS_RE = /\bdmarc=pass\b/
const HEADER_FROM_RE = /header\.from=([a-z0-9.-]+)/i
const DKIM_DOMAIN_RE = /(?:^|[;\s])d=([a-z0-9.-]+)/i
const DKIM_SELECTOR_RE = /(?:^|[;\s])s=([a-z0-9._-]+)/i

const DEFAULT_DKIM_SELECTORS = ['resend']

/** 去掉域名末尾的点并转小写 */
function normaliseDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.+$/, '')
}

/** 规范化邮箱地址：去空格、小写 */
function normaliseEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** 邮箱地址是否合法（不允许空白、逗号、分号、尖括号） */
function isValidEmail(email: string): boolean {
  if (/[\s,;<>]/.test(email)) return false
  return EMAIL_RE.test(email)
}

/** 每种表单的「兴趣」写在哪一行（标签已转小写）。 */
const INTEREST_LABEL: Record<FormNoticeKind, string> = {
  contact_form: 'travel interest',
  tour_enquiry: 'tour',
  campaign_enquiry: 'tour of interest',
  tailor_made: 'destinations',
}

/** 像不像电话号码：只含数字、空格、+、括号、连字符，数字 7–15 位。 */
function isPlausiblePhone(raw: string | null): boolean {
  const v = raw?.trim() ?? ''
  if (!/^[\d\s+()-]+$/.test(v)) return false
  const digits = v.replace(/\D/g, '').length
  return digits >= 7 && digits <= 15
}

/** 取第一个非空行 */
function firstNonEmptyLine(body: string): string {
  const lines = body.split(/\r?\n/)
  for (const line of lines) {
    if (line.trim() !== '') return line
  }
  return ''
}

/** 判断某行是否为 "Message" 分隔行 */
function isMessageLine(line: string): boolean {
  const t = line.trim().toLowerCase()
  // 活动页表单的分隔行写成「Message:」。
  return t === 'message' || t === 'message:'
}

/**
 * 解析正文头部块（"Message" 行之前的部分）。
 * 标签行格式：`Label<tab 或 2+ 空格>value`，标签大小写不敏感，位于行首。
 * 每个标签只取第一次出现。
 */
function parseHeaderBlock(body: string): {
  fields: Map<string, string>
  message: string | null
} {
  const lines = body.split(/\r?\n/)
  const fields = new Map<string, string>()

  const labelRe = /^([A-Za-z][A-Za-z ]*?)(?:\t| {2,})(.*)$/
  // 真实通知里多词标签后面只有一个空格（"Travel interest Custom Itinerary"），单词标签才是多空格/制表符。
  // 已知的多词标签单独认，不放宽通用规则（放宽会把留言里的句子当标签）。
  // 已知标签（单词或多词）后面可能只有一个空格：长的写前面，免得 'Tour' 抢走 'Tour pages viewed'。
  const multiWordRe = /^(Tour of interest|Preferred contact|Preferred travel date|Budget \(pp\)|How they heard|Include flights|Destinations|Travel interest|Form URL|First landing page|Submitted from|Arrived via|Tour pages viewed|Ad source|Facebook click ID|Google click ID|Travel window|Budget per person \(NZD\)|Tour|URL|Source|Submitted|Name|Email|Phone)\s+(.*)$/i

  let messageStart = -1
  for (let i = 0; i < lines.length; i++) {
    if (isMessageLine(lines[i])) {
      messageStart = i
      break
    }
    const match = multiWordRe.exec(lines[i]) ?? labelRe.exec(lines[i])
    if (!match) continue
    const label = match[1].trim().toLowerCase()
    const value = match[2].trim()
    if (!fields.has(label)) {
      fields.set(label, value)
    }
  }

  let message: string | null = null
  if (messageStart >= 0) {
    const raw = lines
      .slice(messageStart + 1)
      .join('\n')
      .trim()
    const collapsed = raw.replace(/\s+/g, ' ').trim()
    if (collapsed !== '') {
      message = collapsed.slice(0, 200)
    }
  }

  return { fields, message }
}

/** 从 Form URL 值中只保留 '<' 之前的部分 */
function extractFormUrl(value: string | undefined): string | null {
  if (value === undefined) return null
  const idx = value.indexOf('<')
  const url = (idx >= 0 ? value.slice(0, idx) : value).trim()
  return url === '' ? null : url
}

/**
 * utm 四项:通知里的独立行(`UTM source` 等)优先,没有再从 Form URL 查询串取。
 * 值只截 200 字(客人可控的 URL);一项都没有返回 null(旧通知保持原行为)。
 */
function extractUtm(
  fields: Map<string, string>,
  formUrl: string | null,
): FormNoticeUtm | null {
  let params: URLSearchParams | null = null
  if (formUrl) {
    const q = formUrl.indexOf('?')
    if (q >= 0) params = new URLSearchParams(formUrl.slice(q + 1).split('#')[0])
  }
  const pick = (name: 'source' | 'medium' | 'campaign' | 'content'): string | null => {
    const raw = fields.get(`utm ${name}`) ?? params?.get(`utm_${name}`) ?? null
    const v = raw?.trim().slice(0, 200)
    return v ? v : null
  }
  const utm = {
    source: pick('source'),
    medium: pick('medium'),
    campaign: pick('campaign'),
    content: pick('content'),
  }
  return Object.values(utm).some((v) => v !== null) ? utm : null
}

const CLICK_ID_RE = /^[\w.-]{1,255}$/

/** 点击编号只认 URL 安全字符（与官网 sanitizeGclid 同一规则）；别的一律当没有。 */
function cleanClickId(raw: string | null | undefined): string | null {
  const v = raw?.trim() ?? ''
  return CLICK_ID_RE.test(v) ? v : null
}

/**
 * 点击编号两处来源：团页表单是独立行（`Google click ID` / `Facebook click ID`）；
 * 落地页首屏表单（/china-tours 等）把它写在留言末尾的「--- Lead source ---」段里（`gclid: xxx`）。
 * 独立行优先。留言段只看最后一个「--- Lead source ---」之后的部分。
 */
function extractClickIds(fields: Map<string, string>, body: string): FormNoticeClickIds | null {
  // 只认官网自己追加在最后的「--- Lead source ---」段：留言是客人写的，前面写一句 `gclid: x` 不能冒充谷歌来源。
  const marker = body.toLowerCase().lastIndexOf('--- lead source ---')
  const tail = marker >= 0 ? body.slice(marker) : ''
  const fromMessage = (key: 'gclid' | 'fbclid'): string | null => {
    // 邮件转纯文本时留言里的换行可能被压成空格，所以不要求独占一行：前面是行首或空白即可。
    const m = new RegExp(`(?:^|\\s)${key}:[ \\t]*([\\w.-]{1,255})(?=\\s|$)`, 'i').exec(tail)
    return m ? m[1] : null
  }
  const ids = {
    gclid: cleanClickId(fields.get('google click id') ?? fromMessage('gclid')),
    fbclid: cleanClickId(fields.get('facebook click id') ?? fromMessage('fbclid')),
  }
  return ids.gclid || ids.fbclid ? ids : null
}

/** 进站路径行：值只留路径本身（去查询串、截 120 字），「—」或不像路径的当没有。 */
function cleanPathField(raw: string | undefined): string | null {
  const v = (raw ?? '').split(/[?#]/)[0].trim().slice(0, 120)
  return v.startsWith('/') && !/\s/.test(v) ? v : null
}

function extractJourney(fields: Map<string, string>): FormNoticeJourney | null {
  const via = (fields.get('arrived via') ?? '').trim()
  const journey = {
    firstLandingPath: cleanPathField(fields.get('first landing page')),
    submittedFromPath: cleanPathField(fields.get('submitted from')),
    // 官网写的是 utm 三段或来源域名；只留这类字符，别的（尖括号、控制字符）一律当没有。
    arrivedVia: /^[\w .:/-]{1,120}$/.test(via) ? via : null,
  }
  return Object.values(journey).some((v) => v !== null) ? journey : null
}

/** 校验认证结果（DMARC + DKIM） */
function checkAuth(
  input: FormNoticeInput,
  ownDomains: string[],
): boolean {
  const allowedSelectors = (
    input.allowedDkimSelectors ?? DEFAULT_DKIM_SELECTORS
  ).map((s) => s.trim().toLowerCase())

  // 只使用第一个 Authentication-Results 头
  const authHeader = input.headers.find(
    (h) => h.name.trim().toLowerCase() === 'authentication-results',
  )
  if (!authHeader) return false

  const authValue = authHeader.value
  if (!DMARC_PASS_RE.test(authValue)) return false

  const headerFromMatch = HEADER_FROM_RE.exec(authValue)
  if (!headerFromMatch) return false
  const headerFromDomain = normaliseDomain(headerFromMatch[1])
  if (!ownDomains.includes(headerFromDomain)) return false

  // 🔴 DKIM 必须是**收件服务器验证通过**的：Authentication-Results 里要有 `dkim=pass ... header.d=<自家域>`。
  // 只看 DKIM-Signature 头不够 —— 那一行是发件人自己写的，可以原样伪造（魏征 2026-10-19 复审 R1）。
  const dkimPassRe = /dkim=pass[^;]*?header\.d=([a-z0-9.-]+)/gi
  let dkimVerified = false
  for (let m = dkimPassRe.exec(authValue); m; m = dkimPassRe.exec(authValue)) {
    if (ownDomains.includes(normaliseDomain(m[1]))) dkimVerified = true
  }
  if (!dkimVerified) return false

  // 至少一个 DKIM-Signature，其 d= 属于自有域名，s= 在允许列表中
  const dkimOk = input.headers.some((h) => {
    if (h.name.trim().toLowerCase() !== 'dkim-signature') return false
    const dMatch = DKIM_DOMAIN_RE.exec(h.value)
    if (!dMatch) return false
    const domain = normaliseDomain(dMatch[1])
    if (!ownDomains.includes(domain)) return false

    const sMatch = DKIM_SELECTOR_RE.exec(h.value)
    if (!sMatch) return false
    const selector = sMatch[1].trim().toLowerCase()
    return allowedSelectors.includes(selector)
  })

  return dkimOk
}

/**
 * 解析联系表单通知邮件。
 * 按顺序检查，返回第一个失败原因。
 */
export function parseFormNotice(input: FormNoticeInput): FormNoticeParse {
  const ownDomains = input.ownDomains.map(normaliseDomain)

  // 1. 标记行
  const markerLine = firstNonEmptyLine(input.body)
  const kind: FormNoticeKind | null = CONTACT_MARKER_RE.test(markerLine)
    ? 'contact_form'
    : TOUR_MARKER_RE.test(markerLine)
      ? 'tour_enquiry'
      : CAMPAIGN_MARKER_RE.test(markerLine)
        ? 'campaign_enquiry'
        : TAILOR_MARKER_RE.test(markerLine)
          ? 'tailor_made'
          : null
  if (!kind) {
    return { ok: false, reason: 'bad_marker' }
  }

  // 2. 认证
  if (!checkAuth(input, ownDomains)) {
    return { ok: false, reason: 'auth_failed' }
  }

  const replyToAddresses = input.replyTo
    .map((r) => r.trim())
    .filter((r) => r !== '')

  // 3. 解析正文头部块
  const { fields, message } = parseHeaderBlock(input.body)

  // 活动页表单的 Email 是 mailto 链接，转纯文本后是「a@b.com<mailto:a@b.com>」：只取 '<' 之前。
  const bodyEmailRaw = fields.get('email')?.split('<')[0]
  const name = fields.get('name') ?? null
  const phone = fields.get('phone') ?? null
  // 兴趣在哪一行看表单种类。兴趣内容可被客人控制，会进主题/摘要/触点：截到 200 字（与留言上限一致）。
  const interestRaw = fields.get(INTEREST_LABEL[kind]) ?? null
  const interest = interestRaw === null ? null : interestRaw.slice(0, 200)
  const submittedAt = fields.get('submitted') ?? null
  const formUrl = extractFormUrl(fields.get('form url') ?? fields.get('url'))

  // 4. 只留电话的客人（落地页首屏表单允许）：正文 Email 是「—」、官网也不设 Reply-To。
  //    这时电话就是唯一能认人的东西，必须像个电话号码。
  const noEmail = bodyEmailRaw === undefined || /^[—–-]?$/.test(bodyEmailRaw.trim())
  let email: string | null = null
  if (noEmail && replyToAddresses.length === 0) {
    if (!isPlausiblePhone(phone)) return { ok: false, reason: 'bad_phone' }
  } else {
    // 5. 有邮箱的常规路径：Reply-To 恰好一个、正文邮箱合法且与 Reply-To 一致。
    if (replyToAddresses.length !== 1) {
      return { ok: false, reason: 'reply_to_count' }
    }
    if (bodyEmailRaw === undefined) {
      return { ok: false, reason: 'bad_email' }
    }
    const bodyEmail = normaliseEmail(bodyEmailRaw)
    const replyToEmail = normaliseEmail(replyToAddresses[0])
    if (!isValidEmail(bodyEmail) || !isValidEmail(replyToEmail)) {
      return { ok: false, reason: 'bad_email' }
    }
    // 6. 邮箱一致性
    if (bodyEmail !== replyToEmail) {
      return { ok: false, reason: 'email_mismatch' }
    }
    email = bodyEmail
  }

  // 新增的两个必填问题（旧页面提交的邮件没有这两行 → 缺失就是 null，不当 0、不报错）。
  const rawWindow = fields.get('travel window') ?? null
  const rawBudget = fields.get('budget per person (nzd)') ?? null
  const travelWindow = travelWindowCode(rawWindow)
  const budgetBand = budgetBandCode(rawBudget)
  const unknownExtras: string[] = []
  if (rawWindow && rawWindow.trim() && !travelWindow) unknownExtras.push('travel_window')
  if (rawBudget && rawBudget.trim() && !budgetBand) unknownExtras.push('budget_band')

  return {
    ok: true,
    lead: {
      kind,
      travelWindow,
      budgetBand,
      unknownExtras,
      email,
      name,
      phone,
      interest,
      message,
      submittedAt,
      formUrl,
      utm: extractUtm(fields, formUrl),
      clickIds: extractClickIds(fields, input.body),
      journey: extractJourney(fields),
    },
  }
}
