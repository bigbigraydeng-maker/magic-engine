/**
 * 把读回来的邮件变成 CRM 里的人、对话和触点。
 *
 * mail-graph.ts 负责「把信取回来」，这里负责「这些信在 CRM 里意味着什么」。
 * 分成两半是因为后一半全是判断，而每一条判断错了都会安静地毁掉销售的名单 ——
 * 判断必须能被单测一条条钉住，不能跟网络调用绑在一起。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 四条判断，和它们各自在防什么
 * ─────────────────────────────────────────────────────────────────────────
 *
 * **① 一整条线程共用一个「对方」，由第一封定，不逐封重算。**
 * 一封信被转发给同事、或者客人换了个邮箱回，逐封重算会把同一串来回拆成两个人。
 * 线程的身份取「第一封客人来信的发件人」（没有来信才退回第一封出站的收件人）。
 *
 * **② 客人自己开过口，才建人。**
 * 跟 Messenger 那边同一条护栏（见 lib/messenger/link-contacts 的开头）：纯出站
 * 的线程 —— 我们主动发给供应商、发给同行、发一封询价 —— 不配在 CRM 里变成一张
 * 「今天该联系谁」的卡。这种线程照存、照挂到**已经存在**的人身上，但绝不新建。
 *
 * **③ 判成机器人的线程整条丢掉，连出站那几封一起。**
 * 只丢入站不丢出站，会留下一条挂着 `noreply@shopify.com` 的对话，而且因为它有
 * 出站消息，看起来像「我们跟他聊过」。要么整条不要，要么整条要。
 *
 * **④ 自动回复不算「有人跟过他」。**
 * 「Automatic reply / 我不在办公室」会躺在已发送里，长得跟一封真回信一模一样。
 * 不挡的话，一个刚发来询价的热线索会因为收到一封自动回执而在早上的看板上变灰
 * —— 这正是 8/2 已经修过一次的那个错（Mailchimp 群发把整页标成已跟进），换了
 * 一件衣服又来一次。这里把它标进 `metadata.automated`，读路径据此忽略。
 *
 * 信本身**一封都不丢**（除了判成机器人的整条线程）—— 邮箱是完整的。这里丢掉的
 * 只是「要不要因为它在名单上多出一个人 / 少一张要跟的卡」。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { getValidTokenForConnection } from '@/lib/platform-oauth/token-manager'
import { fetchMailSince, type MailFolder, type MailMessage } from '@/lib/microsoft/mail-graph'
import { classifySender, isOwnAddress } from '@/lib/microsoft/mail-sender'
import { applyFormNotices, emptyFormStats, mirrorFormThread, type FormEnquiryStats } from '@/lib/microsoft/mail-form-ingest'
import type { FormNoticeLead } from '@/lib/microsoft/mail-form-notice'
import { resolveContact } from '@/lib/crm/identity'
import { isAutoReply } from './auto-reply'
import { contactKindOf, readDomainRules, type DomainRules } from '@/lib/crm/contact-kind'
import { extractAgentCustomers } from '@/lib/crm/travel-agent-customer-extract'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { CONVERSATION_MESSAGE_RECEIVED_EVENT } from '@/lib/conversations/events'

// ─── 计划（纯函数，不碰数据库） ──────────────────────────────────────────────

export interface PlannedMessage {
  /** Graph 的消息 id —— 幂等键就是它。 */
  id: string
  direction: 'inbound' | 'outbound'
  subject: string | null
  preview: string
  receivedAt: string
  /** 这封是自动回复（不算「有人跟过他」）。 */
  automated: boolean
  /** 网站表单通知里提取出的客人（见 mail-form-ingest）。有它时对方已被改写成这位客人。 */
  formLead?: FormNoticeLead
  /** 这封信的发件人其实是自己人（同事 / 点名的员工地址）：虽然躺在收件箱里，但不是客人说的话，已按「我们发出的」记。值为发件地址。 */
  staffSender?: string
  /** 同事本人写的信（不是自家的系统邮箱、不是公司邮箱自己的副本、不是自动回执）。只说明「真人写的」，写给谁要看 peers。 */
  staffReply?: boolean
  /** 这封信对面的外部地址：来信 = 发件人；我们发的 = 收件人（To）里不是自己人的。决定触点记到谁名下（见 messageTargets）。 */
  peers: string[]
}

export interface PlannedThread {
  /** conversations.conversation_id 用它。 */
  key: string
  subject: string | null
  /** 这条线程对面的那个人。整条线程共用一个，不逐封重算。 */
  counterparty: { address: string; name: string | null }
  messages: PlannedMessage[]
  /** 客人自己来过信 —— 只有 true 才允许新建联系人。 */
  hasInbound: boolean
  lastAt: string
  lastFrom: 'customer' | 'page'
}

export interface SkippedSender {
  address: string
  why: string
  /** 因为他被丢掉的邮件数 —— 判错了能从这个数看出规模。 */
  messages: number
}

export interface MailPlan {
  threads: PlannedThread[]
  skipped: SkippedSender[]
}

export { isAutoReply }

/**
 * 线程编号。Graph 一般会给 `conversationId`，给不出时退回「这封信自成一条线程」
 * —— 用 `mail:` 前缀跟 Messenger 的 `t_…` 彻底分开，两边共用同一张
 * conversations 表和同一个 (client_id, conversation_id) 唯一键。
 */
export function threadKey(m: MailMessage): string {
  // 网站表单通知每封自成一条线程：同主题的两位客人不能被 Exchange 的会话分组并到一起。
  if (m.formLead) return `mail-form:${m.id}`
  return m.conversationId ? `mail:${m.conversationId}` : `mail-msg:${m.id}`
}

export interface PlanOptions {
  /** 客户自己的邮件域名 —— 同域来信是同事，不建人（见 mail-sender）。 */
  ownDomains: string[]
  /** 正在同步的邮箱自己：它发的信在「已发送」里已有一份，收件箱里的副本不能再算一次真人回复。 */
  mailbox?: string
}

/**
 * 把一堆信排成「若干条线程 + 一份丢掉了谁的清单」。
 *
 * 纯函数：同样的输入永远同样的输出，不碰数据库、不碰网络。
 */
export function planMailIngest(messages: MailMessage[], opts: PlanOptions): MailPlan {
  // 从旧到新 —— 线程的身份由**第一封**定，顺序错了身份就错了。
  const ordered = [...messages].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))

  const threads = new Map<string, PlannedThread>()
  const skipped = new Map<string, SkippedSender>()
  /** 已经判成机器人的线程 —— 整条丢，连它的出站消息一起。 */
  const droppedThreads = new Map<string, string>()

  const drop = (address: string, why: string) => {
    const cur = skipped.get(address)
    if (cur) cur.messages += 1
    else skipped.set(address, { address, why, messages: 1 })
  }

  /** 由同事的抄送信开头的线程：客人第一次来信时，身份让给客人。 */
  const startedByStaff = new Set<string>()

  for (const m of ordered) {
    const key = threadKey(m)

    const alreadyDropped = droppedThreads.get(key)
    if (alreadyDropped) {
      drop(m.counterparty?.address ?? '(未知)', alreadyDropped)
      continue
    }

    if (!m.counterparty) {
      // 一封连对方是谁都读不出来的信。不猜 —— 猜错会把信挂到别人名下。
      drop('(读不出对方)', '这封信读不出对方是谁')
      continue
    }

    const senderIsStaff = m.direction === 'inbound' && isOwnAddress(m.counterparty.address, opts.ownDomains)
    const staffIsPerson =
      senderIsStaff &&
      m.counterparty.address !== opts.mailbox?.trim().toLowerCase() &&
      classifySender({ address: m.counterparty.address }).kind === 'customer'
    const outside = (m.to ?? []).filter((a) => !isOwnAddress(a, opts.ownDomains))
    const outsidePerson = outside.find((a) => classifySender({ address: a }).kind === 'customer')

    const existing = threads.get(key)
    if (!existing) {
      // 同事写给客人、抄送公司邮箱的信（或我们发出、第一个收件人是同事的信）：对方是收件人里的外人。
      // 同步每次只看最近几小时，这一批的第一封常常就是同事的回信，不能因此把整条线程丢掉。
      const ownFirst = isOwnAddress(m.counterparty.address, opts.ownDomains)
      const counterparty =
        ownFirst && outsidePerson && (!senderIsStaff || staffIsPerson) ? { address: outsidePerson, name: null } : m.counterparty
      const verdict = classifySender({
        address: counterparty.address,
        ownDomains: opts.ownDomains,
      })
      if (verdict.kind === 'skip') {
        if (ownFirst) {
          // 自己人发的、对面没有真人的一封：只丢它自己。整条作废会把同一批里客人后面的来信也丢掉。
          drop(m.counterparty.address, verdict.why)
          continue
        }
        // 整条线程作废，后面同一条线程的信直接跟着丢（判断①③）。
        droppedThreads.set(key, verdict.why)
        drop(m.counterparty.address, verdict.why)
        continue
      }
      threads.set(key, {
        key,
        subject: m.subject,
        counterparty,
        messages: [],
        hasInbound: false,
        lastAt: m.receivedAt,
        lastFrom: m.direction === 'inbound' && !senderIsStaff ? 'customer' : 'page',
      })
      if (senderIsStaff) startedByStaff.add(key)
    }

    const thread = threads.get(key)!
    // 同事开头的线程，第一封外部来信才定身份；来的是机器人就只丢这一封，不能让它变成一个人（判断③）。
    if (m.direction === 'inbound' && !senderIsStaff && !thread.hasInbound && startedByStaff.has(key)) {
      const verdict = classifySender({ address: m.counterparty.address, ownDomains: opts.ownDomains })
      if (verdict.kind === 'skip') {
        drop(m.counterparty.address, verdict.why)
        continue
      }
      thread.counterparty = m.counterparty
    }
    // 方向本来由文件夹决定（收件箱 = 客人来信），但同事从自己的邮箱发信、抄送到
    // 公司收件箱时也躺在收件箱里；若只看文件夹，会把同事的报价当成客人回了话
    // （CTS 出票同事的机票报价事故）。线程的第一封信仍按原规则判（自己人发起的
    // 线程整条丢，见上面 `if (!existing)`）。
    const staffSent = senderIsStaff
    const direction: 'inbound' | 'outbound' = staffSent ? 'outbound' : m.direction
    thread.messages.push({
      id: m.id,
      direction,
      subject: m.subject,
      preview: m.preview,
      receivedAt: m.receivedAt,
      // 只有出站才可能是自动回执；客人那边发来的自动回复不归我们管，
      // 而且把它标成 automated 会让一条真的来信从「他回话了」里消失。
      // 同事发的信在这里一律先标 automated（例如回复全部时去掉了客人的内部往来，不能算「有人跟进过他」）。
      // 收件人里确实有这位客人时，写触点那一步才改成「有人回过」（见 messageTargets）。信照存。
      automated: staffSent || (direction === 'outbound' && isAutoReply(m.subject)),
      formLead: m.formLead,
      staffSender: staffSent ? m.counterparty.address : undefined,
      staffReply: staffIsPerson && !isAutoReply(m.subject) ? true : undefined,
      peers: direction === 'inbound' ? [m.counterparty.address] : outside,
    })
    if (direction === 'inbound') thread.hasInbound = true
    // 主题以**最新一封**为准 —— 线程标题跟着最后一次来回走，跟邮箱里看到的一致。
    if (m.subject) thread.subject = m.subject
    // 同事的信只存触点，不动线程的「最后一句是谁说的 / 几点」：否则同事内部往来会让
    // 「客人写了超过一天没人回」这条提醒把客人丢掉（子牙复审 P1）。回的确实是这位客人时，
    // 认清人以后再改（见 markAnsweredByStaff）—— 这里只知道这一批里第一个是谁，不知道对话是谁的。
    if (!staffSent) {
      thread.lastAt = m.receivedAt
      thread.lastFrom = direction === 'inbound' ? 'customer' : 'page'
    }
  }

  return { threads: Array.from(threads.values()), skipped: Array.from(skipped.values()) }
}

// ─── 落库 ────────────────────────────────────────────────────────────────────

/**
 * 第一次同步往回捞多久。
 *
 * 30 天：够把「上个月发来询价、还没人回」的人捞回来，又不至于把三年的历史
 * 一次灌进看板（几千个早就没戏的人会把「今天该联系谁」直接淹掉）。
 */
const FIRST_RUN_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000

/**
 * 每次都往回多读 6 小时。
 *
 * 水位线不留重叠的话，一次失败的同步就会在时间线上留一个**永久**的洞 ——
 * 下一次从更新的时间开始读，中间那段永远读不到，而且不会报错。
 */
const WATERMARK_LOOKBACK_MS = 6 * 60 * 60 * 1000

/**
 * 要同步的**一个邮箱**，不是一个客户。
 *
 * 一个客户可以连不止一个邮箱（设置页上就有「再连一个邮箱」）。按客户同步会
 * 永远只读到最新连的那一个，较早连的那个一封信都读不到、而且不会报错 ——
 * 所以这里的单位是连接，不是客户。
 */
export interface MailboxTarget {
  clientId: string
  clientName: string | null
  /** clients.domain —— 判「同域来信是同事」用。 */
  domain: string | null
  /** platform_oauth_connections.id —— 令牌按这条连接取，不按「客户最新那条」。 */
  connectionId: string
  /** 这个邮箱的地址。同时是线程归属标记（写进 conversations.page_id）。 */
  mailbox: string
  /**
   * 设置页上填的「客户自己的邮件域名」（关联公司等）。
   *
   * 官网域名和收信域名覆盖不到关联公司 —— `pa@chinatravel.co.nz` 就是这么
   * 变成客人的。这份清单只有 FDE 知道，所以要能填、且在建人这一步就生效。
   */
  ownDomains?: string[]
}

export interface MailSyncResult {
  clientId: string
  clientName: string | null
  mailbox: string
  /** 这次从邮箱读回来几封。 */
  fetched: number
  /** 这次落了几条对话（含更新已有的）。 */
  threads: number
  /** 这次新存了几条消息。 */
  messages: number
  /** 这次新建了几个联系人 —— PM 真正会问的那个数。 */
  newContacts: number
  /** 这次写了几条触点。 */
  touchpoints: number
  /** 按发件人分组，这次丢掉了谁。 */
  skipped: SkippedSender[]
  /** 邮箱太忙，一次没读完 —— 如实说，别让人以为读全了。 */
  truncated: boolean
  /**
   * 有线程处理失败，这次**提前停了**，后面更新的线程一条都没落。
   *
   * 这是刻意的：水位线是「已存对话里最新那封信的时间」，如果跳过失败的线程
   * 继续处理更新的，下一次的水位线就会**永久越过**失败那条，那些人再也不会
   * 进 CRM，而 cron 还记这次成功。宁可这一轮少读一点，下一轮重来。
   */
  stoppedEarly?: string
  /** 网站表单通知的处理结果（只有这个邮箱出现过表单通知才有）。 */
  formEnquiries?: FormEnquiryStats
  error?: string
}

/**
 * 这个**邮箱**已经读到哪儿了。没有记录就是第一次同步。
 *
 * 按邮箱算、不按客户算：一个客户连了两个邮箱时，忙的那个会把水位线一路推到
 * 今天，安静的那个再也读不到自己那些更早的信。归属靠 `page_id` ——
 * 私信那边它存的是「哪个 Facebook 主页收到的」，邮件这边存「哪个邮箱收到的」，
 * 是同一件事。
 */
async function getMailWatermark(clientId: string, mailbox: string): Promise<Date> {
  const { data } = await supabaseAdmin
    .from('conversations')
    .select('last_message_at')
    .eq('client_id', clientId)
    .eq('channel', 'email')
    .eq('page_id', mailbox)
    .not('last_message_at', 'is', null)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const newest = data?.last_message_at as string | undefined
  if (!newest) return new Date(Date.now() - FIRST_RUN_LOOKBACK_MS)
  return new Date(new Date(newest).getTime() - WATERMARK_LOOKBACK_MS)
}

/**
 * 客户自己的邮件域名。
 *
 * 三个来源都要：
 *   · 连进来的那个邮箱的域名（info@ctstours.co.nz → ctstours.co.nz）
 *   · clients.domain（官网域名可能跟收信域名不同，比如官网 .com、邮箱 .co.nz）
 *   · **设置页上填的那份清单**（`extra`）
 *
 * 第三条是 2026-08-04 补的，起因是 `pa@chinatravel.co.nz` —— CTS 的关联公司，
 * 员工却进了客人名单，客户当场反馈。前两条都覆盖不到关联公司的域名，
 * 而这种域名只有 FDE 知道，所以必须能填、且填了要在**这里**生效：
 * 只在归类那一侧认它的话，同事的邮件照样会建出一个新联系人来，
 * 只是建完之后被藏起来 —— 数据还是脏的。
 */
export function ownDomainsOf(
  mailbox: string | null,
  clientDomain: string | null,
  extra: readonly string[] = [],
): string[] {
  const out = new Set<string>()
  for (const d of extra) {
    const v = d.trim().toLowerCase()
    if (v) out.add(v)
  }
  const at = (mailbox ?? '').lastIndexOf('@')
  if (at > 0) out.add(mailbox!.slice(at + 1).trim().toLowerCase())
  const d = (clientDomain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
  if (d) out.add(d)
  return Array.from(out).filter(Boolean)
}

/** 这个邮箱在系统里已经是谁了。找不到返回 null —— **绝不新建**。 */
async function findContactByEmail(clientId: string, email: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('contact_identities')
    .select('contact_id')
    .eq('client_id', clientId)
    .eq('kind', 'email')
    .eq('value', email)
    .maybeSingle()
  return (data?.contact_id as string | undefined) ?? null
}

/** 这些地址分别是系统里的谁。认不到的不在结果里 —— **绝不新建**。查库出错就抛：猜错会把信记到别人名下。 */
async function contactsByEmail(clientId: string, addresses: readonly string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(addresses))
  if (unique.length === 0) return new Map()
  const out = new Map<string, string>()
  // 分批：群发信的收件人可能上百个，一次塞进网址会超长，而且每一轮都会卡在同一封上。
  for (let i = 0; i < unique.length; i += 50) {
    const { data, error } = await supabaseAdmin
      .from('contact_identities')
      .select('contact_id, value')
      .eq('client_id', clientId)
      .eq('kind', 'email')
      .in('value', unique.slice(i, i + 50))
    if (error) throw new Error(`按邮箱认人失败: ${error.message}`)
    for (const r of data ?? []) out.set(r.value as string, r.contact_id as string)
  }
  return out
}

/** 一封信该记到谁名下。`matched` = 靠这封信自己的收发地址认到的那个地址。 */
export interface MessageTarget {
  contactId: string | null
  matched: string | null
}

/**
 * 逐封定触点归谁。一条线程常有几个人（客人、同行、地接），整条都记到第一个人名下的话，
 * 我们回了客人，客人那张卡上却看不到。
 *
 * 只有这封信的地址**已经是系统里另一个人**时才改记给他；线程本来的人也在其中就仍归他；认不到就照旧归线程。
 */
export function messageTargets(
  messages: readonly PlannedMessage[],
  threadContactId: string | null,
  known: ReadonlyMap<string, string>,
): Map<string, MessageTarget> {
  const out = new Map<string, MessageTarget>()
  for (const m of messages) {
    const hits = m.peers.filter((a) => known.has(a))
    const matched = hits.find((a) => known.get(a) === threadContactId) ?? hits[0] ?? null
    out.set(m.id, { contactId: matched ? known.get(matched)! : threadContactId, matched })
  }
  return out
}

interface ConversationRow {
  id: string
  contact_id: string | null
}

interface StoredThread {
  conversationId: string
  contactId: string | null
  newMessages: number
  /**
   * Graph 消息 id，这一轮真正新插进 `conversation_messages` 的那些（不含被
   * `ignoreDuplicates` 挡掉的重复行）。`syncMailbox` 用它决定该给哪几条消息
   * emit `conversation/message.received`——只有"这一轮真的新存了"才该触发
   * 下游 F1-F4，重放/重复同步不能对着同一封信再触发一遍。
   */
  insertedMessageIds: string[]
}

/**
 * 「同一封信」的兜底指纹——方向 + 发送时间，精确到秒（Graph 给的时间戳本身
 * 就是秒级精度，取毫秒只是白多一层假精确）。
 *
 * PR #1714 把 `mail-graph.ts` 读信时用的消息 id 从 Graph 默认的 REST id 换成了
 * `ImmutableId`。这个同步在那之前已经长期把 REST id 存进 `message_id` /
 * `source_ref`，上线当次的水位线回看窗口（6 小时，见 `WATERMARK_LOOKBACK_MS`）
 * 会把刚存过的信再读一遍——但这次 Graph 吐出来的是另一种 id，跟库里存的对不上，
 * `(conversation_id, message_id)` / `(client_id, source, source_ref)` 两个唯一键
 * 都认不出是同一封，会被当成新信重复插入。同一封信不管用哪种 id 格式，方向和
 * 发送时间不会变，拿它兜底再认一次（2026-09-15 Codex 复审 PR #1714 指出）。
 *
 * 🔴 **只在切换那一刻之前收到的信上生效，不是永久规则**（2026-09-15 子牙架构
 * 复审同一个 PR 指出）。真实邮件时间戳只有秒级精度——同一条线程 / 同一个人
 * 名下，只要同一秒内来了两封方向相同的不同邮件（客户连发两条、或历史批量
 * 回填时的巧合），指纹会撞上，第二封会被**永久静默丢弃**，违反这个同步自己
 * 「一封都不能丢」的铁律。这个兜底存在的理由只是「换 id 格式那一刻，库里
 * 已经躺着一批用旧格式存的信」——`IMMUTABLE_ID_CUTOVER_AT` 之后收到的信，
 * 从第一次读到最后一次读用的都是同一种（`ImmutableId`）格式，根本不会撞上
 * 这个问题，也就不该承担这份「误判成重复」的风险。
 */
const IMMUTABLE_ID_CUTOVER_AT = new Date('2026-09-15T20:00:00Z').getTime()

function messageSignature(direction: string, at: string): string {
  return `${direction}|${Math.floor(new Date(at).getTime() / 1000)}`
}

/** 这封信收到时，`mail-graph.ts` 是不是已经在用稳定 id 了——是的话直接信 id，不用指纹兜底。 */
function receivedBeforeIdFormatCutover(at: string): boolean {
  return new Date(at).getTime() < IMMUTABLE_ID_CUTOVER_AT
}

/** 存一条邮件线程和它的信。抛异常一路上抛 —— 调用方要靠它决定停不停。 */
async function storeThread(
  clientId: string,
  mailbox: string,
  thread: PlannedThread,
): Promise<StoredThread> {
  const { data: row, error } = await supabaseAdmin
    .from('conversations')
    .upsert(
      {
        client_id: clientId,
        channel: 'email',
        // 「这条线程是从我们哪个信箱看到的」。私信那边这一列存 Facebook 主页 id，
        // 是同一个角色。水位线按它分邮箱算，不然两个邮箱会互相推。
        page_id: mailbox,
        conversation_id: thread.key,
        subject: thread.subject,
        // 只知道地址、不知道名字时不送这一列，免得把已有的名字擦掉。
        ...(thread.counterparty.name ? { participant_name: thread.counterparty.name } : {}),
        last_message_at: thread.lastAt,
        last_message_from: thread.lastFrom,
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'client_id,conversation_id' },
    )
    // contact_id 要带回来：upsert 不会送它，所以已经挂上的人不会被覆盖，
    // 但下面要靠它判断「这条线程挂过人没有」。
    .select('id, contact_id')
    .single()

  if (error || !row) {
    throw new Error(`存邮件对话失败: ${error?.message}`)
  }
  return storeMessages({ id: row.id as string, contact_id: (row.contact_id as string | null) ?? null }, thread)
}

/** 把这一批信存进一条已有的对话（不动对话本身的「最后一句是谁说的」）。 */
async function storeMessages(row: ConversationRow, thread: PlannedThread): Promise<StoredThread> {

  // 先看这条线程库里已经有哪些信——message_id 精确匹配的照常交给下面的 upsert
  // 去重；id 对不上但「方向 + 发送时间」对得上的，说明是同一封信换了个 id 格式
  // 读回来的，直接跳过，不再插一行。
  const { data: existingRows } = await supabaseAdmin
    .from('conversation_messages')
    .select('message_id, direction, sent_at')
    .eq('conversation_id', row.id)

  const existingIds = new Set((existingRows ?? []).map((r) => r.message_id as string))
  const existingSignatures = new Set(
    (existingRows ?? []).map((r) =>
      messageSignature(r.direction as string, r.sent_at as string),
    ),
  )
  const toStore = thread.messages.filter((m) => {
    if (existingIds.has(m.id)) return true
    // 换过 id 格式那一刻之后收到的信，从第一次读到之后每一次都是同一种格式，
    // 不会撞上「同一封信、两种 id」这个问题——不用指纹兜底，直接当新信存，
    // 免得把同一秒内两封方向相同的不同邮件误判成重复、悄悄丢掉一封。
    if (!receivedBeforeIdFormatCutover(m.receivedAt)) return true
    return !existingSignatures.has(messageSignature(m.direction, m.receivedAt))
  })

  let inserted: { id: string; message_id: string }[] | null = []
  if (toStore.length > 0) {
    const { data, error: msgErr } = await supabaseAdmin
      .from('conversation_messages')
      .upsert(
        toStore.map((m) => ({
          conversation_id: row.id,
          message_id: m.id,
          direction: m.direction,
          sender_name: m.direction === 'inbound' ? thread.counterparty.name : null,
          body: m.preview,
          sent_at: m.receivedAt,
        })),
        { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
      )
      // `ignoreDuplicates: true` 生成 `ON CONFLICT DO NOTHING`——PostgREST 的
      // `.select()` 只回传真正插进去的行，被去重挡掉的重复行不会出现在这里。
      // `insertedMessageIds` 因此天然就是"这一轮真的新存了"的集合，不用另外
      // 再比对一次 existingIds。
      .select('id, message_id')

    if (msgErr) {
      // 信没存下是可惜，但线程行已经在了、人还能接上 —— 不为此放弃整条线程。
      console.error('[mail-ingest] 存邮件正文失败:', msgErr)
    }
    inserted = data
  }

  // 消息数用**库里实际有多少条**，不能用这一批的条数。
  //
  // 第一次之后，每批只带水位线回看窗口里的几封 —— 拿它当总数，一条已经有十封
  // 来回的线程会在下一轮倒退成 2。列表上的计数会失真，而且靠「消息数变了没」
  // 判断要不要重出 AI 卡的逻辑会长期以为旧卡还是最新的。
  const { count } = await supabaseAdmin
    .from('conversation_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', row.id)

  await supabaseAdmin
    .from('conversations')
    .update({ message_count: count ?? thread.messages.length })
    .eq('id', row.id)

  return {
    conversationId: row.id,
    contactId: row.contact_id,
    newMessages: inserted?.length ?? 0,
    insertedMessageIds: (inserted ?? []).map((r) => r.message_id),
  }
}

/**
 * 这一轮真正新存的入站信，逐条 emit `conversation/message.received`——issue
 * #1745 调研结论指出的缺口：Messenger/WhatsApp webhook 早就在 emit 这个事件，
 * 邮件同步却从来没有，导致就算 `channel-dispatch.ts` 认识了 `'email'`，F1-F4
 * 也永远不会被邮件触发。
 *
 * Best-effort，跟 Messenger/WhatsApp webhook 同一个态度（见
 * `webhooks/whatsapp/route.ts` emit 前的注释）：消息已经落库是这次同步真正要
 * 保证的事，emit 失败只打日志，不能让一次 Inngest 网络抖动导致整个邮箱同步
 * 提前失败、更晚的线程也读不到。
 *
 * 只处理入站（`direction === 'inbound'`）——我们自己发出去的信（比如
 * `sendMailReply` 立刻写进时间线那条）不该触发一次"客户消息进来了"。
 */
async function emitNewInboundMessageEvents(
  clientId: string,
  conversationId: string,
  targets: ReadonlyMap<string, MessageTarget>,
  thread: PlannedThread,
  insertedMessageIds: readonly string[],
): Promise<void> {
  if (insertedMessageIds.length === 0) return
  const insertedIds = new Set(insertedMessageIds)
  // 网站表单通知默认不触发自动回复相关事件（客人之后的真回复不带 formLead，仍正常触发）。
  const newInbound = thread.messages.filter((m) => m.direction === 'inbound' && insertedIds.has(m.id) && !m.formLead)

  for (const m of newInbound) {
    try {
      await sendInngestEvent({
        id: `mail:${conversationId}:${m.id}`,
        name: CONVERSATION_MESSAGE_RECEIVED_EVENT,
        data: {
          channel: 'email',
          client_id: clientId,
          conversation_id: conversationId,
          contact_id: targets.get(m.id)?.contactId ?? null,
          message_id: m.id,
          direction: 'inbound',
          sent_at: m.receivedAt,
        },
      })
    } catch (err) {
      console.error(`[mail-ingest] emit ${CONVERSATION_MESSAGE_RECEIVED_EVENT} 失败（消息已入库）:`, err)
    }
  }
}

/** 一封信 = 一条触点。幂等键是 Graph 的消息 id。 */
async function writeTouchpoints(
  clientId: string,
  contactId: string,
  thread: PlannedThread,
  targets: ReadonlyMap<string, MessageTarget>,
): Promise<number> {
  // 按**这个人**取已有触点，不按这条线程——线程缺 conversationId 时会用
  // `mail-msg:<id>` 自成一条线程（见 threadKey），id 格式一换，那条线程本身
  // 都是新的，光比对同一条线程里的旧记录挡不住重复。同一个人身上不会有两条
  // 「同一时刻、同一方向」的真实触点，按人比对能兜住这种情况。
  const { data: existingRows } = await supabaseAdmin
    .from('contact_touchpoints')
    .select('source_ref, direction, occurred_at')
    .eq('client_id', clientId)
    .eq('contact_id', contactId)
    .eq('channel', 'email')

  const existingRefs = new Set((existingRows ?? []).map((r) => r.source_ref as string))
  const existingSignatures = new Set(
    (existingRows ?? []).map((r) =>
      messageSignature(r.direction as string, r.occurred_at as string),
    ),
  )
  const toWrite = thread.messages.filter((m) => {
    if (existingRefs.has(m.id)) return true
    // 同上（见 storeThread）：只在换 id 格式那一刻之前收到的信上信这份指纹，
    // 这份兜底比消息去重更宽——按人比对，不按单条线程——过了切换时刻还
    // 继续按指纹判重复，撞车概率会比消息去重更高。
    if (!receivedBeforeIdFormatCutover(m.receivedAt)) return true
    return !existingSignatures.has(messageSignature(m.direction, m.receivedAt))
  })

  if (toWrite.length === 0) return 0

  const { data, error } = await supabaseAdmin
    .from('contact_touchpoints')
    .upsert(
      toWrite.map((m) => {
        const matched = targets.get(m.id)?.matched ?? null
        // 同事从自己邮箱发的信，收件人里就是这位客人 = 真的有人回过他（自动回执除外）。
        const staffToGuest = m.staffReply === true && matched !== null
        return {
          client_id: clientId,
          contact_id: contactId,
          channel: 'email',
          direction: m.direction,
          occurred_at: m.receivedAt,
          summary: m.subject ?? m.preview.slice(0, 120) ?? null,
          raw: m.preview,
          metadata: {
            subject: m.subject,
            counterparty: matched ?? thread.counterparty.address,
            // 自动回执不算「有人跟过他」。读路径（今天该联系谁）据此忽略。
            automated: staffToGuest ? false : m.automated,
            // 邮件同步不知道是哪位同事按的发送 —— 留空，不假装。
            logged_by: null,
            // 同事发的信（不是客人说的话），留下发件地址方便回查。
            ...(m.staffSender ? { staff_sender: m.staffSender } : {}),
            ...(staffToGuest ? { staff_to_guest: true } : {}),
          },
          source: 'microsoft_mail',
          source_ref: m.id,
        }
      }),
      { onConflict: 'client_id,source,source_ref', ignoreDuplicates: true },
    )
    .select('id')

  if (error) {
    throw new Error(`写邮件触点失败: ${error.message}`)
  }
  return data?.length ?? 0
}

/** 按每封信真正的对方分组写触点。 */
async function writeByTarget(
  clientId: string,
  thread: PlannedThread,
  targets: ReadonlyMap<string, MessageTarget>,
): Promise<number> {
  const byContact = new Map<string, PlannedMessage[]>()
  for (const m of thread.messages) {
    const id = targets.get(m.id)?.contactId
    if (id) byContact.set(id, [...(byContact.get(id) ?? []), m])
  }
  let written = 0
  for (const [contactId, messages] of Array.from(byContact)) {
    written += await writeTouchpoints(clientId, contactId, { ...thread, messages }, targets)
  }
  return written
}

/** 库里已有的这条对话；没有 → null。 */
async function findConversation(clientId: string, key: string): Promise<ConversationRow | null> {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .select('id, contact_id')
    .eq('client_id', clientId)
    .eq('conversation_id', key)
    .maybeSingle()
  if (error) throw new Error(`读邮件对话失败: ${error.message}`)
  return data ? { id: data.id as string, contact_id: (data.contact_id as string | null) ?? null } : null
}

/**
 * 同事亲笔回了**这条对话的客人** → 「最后一句」改成我们。只往后改（比库里记的更晚才写），
 * 所以客人后来又写了信时不会被盖掉；同一封信被重复读到也不会改坏。
 *
 * 只许在整批线程都落库之后调用：`last_message_at` 就是水位线，提前写成同事那封的时间，
 * 后面还没处理的旧线程一旦失败，下一轮就再也读不到它们。
 */
async function markAnsweredByStaff(
  conversationId: string,
  owner: string | null,
  thread: PlannedThread,
  targets: ReadonlyMap<string, MessageTarget>,
): Promise<void> {
  if (!owner) return
  const at = thread.messages
    .filter((m) => m.staffReply && targets.get(m.id)?.matched && targets.get(m.id)?.contactId === owner)
    .map((m) => m.receivedAt)
    .sort()
    .pop()
  if (!at) return
  const { error } = await supabaseAdmin
    .from('conversations')
    .update({ last_message_at: at, last_message_from: 'page', updated_at: new Date().toISOString() })
    .eq('id', conversationId)
    .lt('last_message_at', at)
  if (error) throw new Error(`更新邮件对话失败: ${error.message}`)
}

/**
 * 同步**一个邮箱**。
 *
 * **永不抛异常** —— 一个邮箱挂掉不能让整个 cron 停下（别的客户的信照样要进来）。
 */
export async function syncMailbox(target: MailboxTarget): Promise<MailSyncResult> {
  const base: MailSyncResult = {
    clientId: target.clientId,
    clientName: target.clientName,
    mailbox: target.mailbox,
    fetched: 0,
    threads: 0,
    messages: 0,
    newContacts: 0,
    touchpoints: 0,
    skipped: [],
    truncated: false,
  }

  let token: string
  try {
    // 按**这条连接**取令牌，不是按「这个客户最新的那条」—— 客户连了两个邮箱时，
    // 后者永远只会拿到最新那个的令牌，较早那个一封信都读不到且不报错。
    token = await getValidTokenForConnection(target.connectionId)
  } catch (err) {
    return { ...base, error: err instanceof Error ? err.message : String(err) }
  }

  // 同行域名清单只读一次，整轮共用。读失败不管 —— readDomainRules 对 null
  // 宽容，返回空清单，hook 自然不会触发。
  let domainRules: DomainRules
  try {
    const { data: clientRow } = await supabaseAdmin
      .from('clients')
      .select('leads_config')
      .eq('id', target.clientId)
      .maybeSingle()
    domainRules = readDomainRules(clientRow?.leads_config ?? null)
  } catch (err) {
    // 读不到就当没配置 —— 测试 mock 里没这张表也走这条路。
    // agent-customer hook 会自然跳过，不影响主同步。
    console.warn('[agent-customer-hook] leads_config 读失败，本轮跳过 trade 检测：', err)
    domainRules = { own: [], trade: [] }
  }

  const since = await getMailWatermark(target.clientId, target.mailbox)

  // 收件箱和已发送分开读 —— 方向由文件夹决定，不靠比对发件人猜（见 mail-graph）。
  const folders: MailFolder[] = ['inbox', 'sentitems']
  const all: MailMessage[] = []
  let truncated = false
  for (const folder of folders) {
    const res = await fetchMailSince(token, folder, since)
    if (!res.ok) {
      // 一个文件夹读失败就整次失败：只拿到一半（比如只有已发送）会让方向判断
      // 失衡 —— 线程看起来全是我们在说话，热线索被当成「已经跟过」。
      return {
        ...base,
        error: `读${folder === 'inbox' ? '收件箱' : '已发送'}失败: ${res.error}`,
      }
    }
    all.push(...res.messages)
    truncated = truncated || res.truncated
  }

  const ownDomains = ownDomainsOf(target.mailbox, target.domain, target.ownDomains ?? [])

  // 网站表单通知（发件人是本邮箱自己）：识别 → 提取客人 → 改写对方。认不出的丢掉并计数。
  const formStats = emptyFormStats()
  const readable = await applyFormNotices({
    token,
    mailbox: target.mailbox,
    clientId: target.clientId,
    // 表单通知认证只认真域名；点名的员工地址（含 @）不能当成整个域名交过去。
    ownDomains: ownDomains.filter((d) => !d.includes('@')),
    messages: all,
    stats: formStats,
  })

  // 官网改了出发时间/预算的选项文案 → 映射不到稳定代码（已存空）：不能静默，留一条日志（不含任何客人信息）。
  if (formStats.unknownExtras > 0) {
    console.warn(
      `[mail-form] ${formStats.unknownExtras} 封网站表单的出发时间/预算选项映射不到稳定代码（官网可能改了选项），已存空；邮箱 ${target.mailbox}`,
    )
  }

  const plan = planMailIngest(readable, { ownDomains, mailbox: target.mailbox })

  // **从旧到新处理**，配合下面「一条失败就停」。
  //
  // 水位线是「已存对话里最新那封信的时间」。跳过失败的线程继续处理更新的，
  // 下一次的水位线就会永久越过失败那条 —— 那几个人再也不会进 CRM，而 cron
  // 还把这次记成成功。宁可这一轮少读一点，下一轮从原地重来。
  const ordered = [...plan.threads].sort((a, b) => a.lastAt.localeCompare(b.lastAt))

  let messages = 0
  let newContacts = 0
  let touchpoints = 0
  let done = 0
  let stoppedEarly: string | undefined
  const answered: Array<() => Promise<void>> = []

  for (const thread of ordered) {
    try {
      const known = await contactsByEmail(
        target.clientId,
        thread.messages.filter((m) => !m.formLead).flatMap((m) => m.peers),
      )

      // 这一批里只有同事抄送来的信：没有一封是真人写给系统里的人（写给供应商、自动回执等）就照旧不要；
      // 对话已经在库里，就只记触点和正文，不整条重写 —— 否则会把主题、名字、「客人在等我们回」盖掉。
      if (thread.messages.every((m) => m.staffSender)) {
        const row = await findConversation(target.clientId, thread.key)
        const staffTargets = messageTargets(thread.messages, row?.contact_id ?? null, known)
        const real = thread.messages.filter((m) => m.staffReply && staffTargets.get(m.id)?.matched)
        if (real.length === 0) {
          done += 1
          continue
        }
        if (row) {
          const toOwner = real.filter((m) => staffTargets.get(m.id)?.contactId === row.contact_id)
          if (toOwner.length > 0) messages += (await storeMessages(row, { ...thread, messages: toOwner })).newMessages
          touchpoints += await writeByTarget(target.clientId, { ...thread, messages: real }, staffTargets)
          answered.push(() => markAnsweredByStaff(row.id, row.contact_id, thread, staffTargets))
          done += 1
          continue
        }
      }

      const stored = await storeThread(target.clientId, target.mailbox, thread)
      messages += stored.newMessages

      let contactId = stored.contactId
      const hasFormLead = thread.messages.some((m) => m.formLead)
      if (hasFormLead) {
        // 网站表单：走 mirrorWebFormLead（reject 策略、不覆盖老客人姓名、写 web_form 触点），
        // 不走下面默认的 resolveContact。放在 `!contactId` 判断之外：线程可能已被员工回复挂到老联系人上，
        // 放里面会漏写 web_form 触点（写入靠 source_ref 幂等）。
        // 只在这条会话还没挂上联系人时做：表单线程每小时都会被重读，对已挂好的会话再 mirror 一次
        // 会把已有联系人的 last_seen_at 回退到旧通知的时间（魏征 2026-10-19 复审 R2）。
        // mirror 失败（抛错）→ 会话没挂人 → 下一轮自然重试。
        if (!stored.contactId) {
          const formContact = await mirrorFormThread({ clientId: target.clientId, messages: thread.messages })
          contactId = formContact
          if (contactId) {
            await supabaseAdmin
              .from('conversations')
              .update({ contact_id: contactId, updated_at: new Date().toISOString() })
              .eq('id', stored.conversationId)
              .is('contact_id', null)
          } else {
            // 识别成功却没认到人（邮箱被身份规则拒绝）：不静默 —— 记日志并计入回执。
            console.error('[mail-form] 表单通知识别成功但没能挂上联系人:', thread.key)
            formStats.failed += 1
            formStats.failedReasons.no_contact = (formStats.failedReasons.no_contact ?? 0) + 1
          }
        }
      } else if (!contactId) {
        if (thread.hasInbound) {
          // 客人自己开过口 —— 认人，认不到就按邮箱新建（判断②）。
          // 只带**一个**身份，所以结构上不可能触发两个真人的不可逆合并。
          const res = await resolveContact({
            clientId: target.clientId,
            identities: [{ kind: 'email', value: thread.counterparty.address }],
            displayName: thread.counterparty.name,
            // 邮件显示名质量最差（对方没设时 Graph 给的就是邮箱），不覆盖已有名字（子牙 B2）。
            overwriteDisplayName: false,
            fillEmptyDisplayName: true,
            source: 'email',
            seenAt: thread.lastAt,
            autoAssign: true,
          })
          contactId = res.contactId
          if (res.created) newContacts += 1
        } else {
          // 纯出站线程：能接上已有的人就接，接不上就留白，绝不建人。
          contactId = await findContactByEmail(target.clientId, thread.counterparty.address)
        }

        if (contactId) {
          // 这位刚按这个地址认到（可能是这一轮新建的）：同一批里同事给他的回信也要认得出。
          known.set(thread.counterparty.address, contactId)
          await supabaseAdmin
            .from('conversations')
            .update({ contact_id: contactId, updated_at: new Date().toISOString() })
            .eq('id', stored.conversationId)
            // 只补空，不抢别人已经挂好的人。
            .is('contact_id', null)
        }
      }

      // 下游 F1-F4 靠这个事件驱动（issue #1745）——contact_id 允许 null（客人
      // 第一次来信、这条对话还没认到人），下游据此决定要不要跳过需要联系方式
      // 的步骤，跟 Messenger/WhatsApp webhook 是同一个约定。
      const targets = messageTargets(thread.messages, contactId, known)
      await emitNewInboundMessageEvents(
        target.clientId,
        stored.conversationId,
        targets,
        thread,
        stored.insertedMessageIds,
      )

      // 表单通知只写 web_form 触点（上面已写），不再写一条邮件触点 —— 同一封信不重复计数。
      touchpoints += await writeByTarget(
        target.clientId,
        { ...thread, messages: thread.messages.filter((m) => !m.formLead) },
        targets,
      )
      answered.push(() => markAnsweredByStaff(stored.conversationId, contactId, thread, targets))
      if (contactId) {
        const emailThread = {
          ...thread,
          messages: thread.messages.filter((m) => !m.formLead && targets.get(m.id)?.contactId === contactId),
        }
        await runAgentCustomerHook(target.clientId, contactId, emailThread, stored.conversationId, domainRules)
      }
      done += 1
    } catch (err) {
      // 停在这里。已经处理完的都落了库，水位线也就停在这条之前 ——
      // 下一轮会从这条重新读，不会留下一个永远补不回来的洞。
      stoppedEarly = `线程 ${thread.key} 失败：${err instanceof Error ? err.message : String(err)}`
      console.error('[mail-ingest]', stoppedEarly)
      break
    }
  }

  // 中途停过就一个都不改（见 markAnsweredByStaff）。下一轮多半会重新读到再改；补读跨度超过回看窗口时
  // 可能读不到，那位客人会继续显示「在等我们回」—— 宁可多提醒一次，也不丢掉没处理的人。
  if (!stoppedEarly) {
    try {
      for (const mark of answered) await mark()
    } catch (err) {
      stoppedEarly = err instanceof Error ? err.message : String(err)
      console.error('[mail-ingest]', stoppedEarly)
    }
  }

  return {
    ...base,
    fetched: all.length,
    threads: done,
    messages,
    newContacts,
    touchpoints,
    skipped: plan.skipped,
    truncated,
    stoppedEarly,
    ...(formStats.recognised > 0 ? { formEnquiries: formStats } : {}),
  }
}

/**
 * 如果这条线程的对手方是 trade 类（同行 Agent），跑 AI 提取，把新拿到的
 * 终端客户 UPSERT 进 agent_customers。
 *
 * 提取失败一律吞：这是新加的旁路，绝不能让它把主同步搞挂。
 * 同一个 (agent_contact_id, customer_name) 视为同一个终端客户；已经存在的
 * 就更新 last_contact_at / last_contact_summary / 空字段补齐，stage 不动。
 */
async function runAgentCustomerHook(
  clientId: string,
  contactId: string,
  thread: PlannedThread,
  conversationId: string,
  rules: DomainRules,
): Promise<void> {
  try {
    if (contactKindOf([thread.counterparty.address], rules) !== 'trade') return

    const inbound = thread.messages.filter((m) => m.direction === 'inbound').slice(-20)
    if (inbound.length === 0) return

    const latestInbound = inbound[inbound.length - 1]
    const latestInboundAt = latestInbound.receivedAt
    const latestInboundSummary = latestInbound.subject ?? latestInbound.preview.slice(0, 120) ?? null

    const result = await extractAgentCustomers({
      clientId,
      agentContactId: contactId,
      conversationId,
      emails: inbound.map((m) => ({
        subject: m.subject,
        bodyPreview: m.preview,
        direction: m.direction,
        occurredAt: m.receivedAt,
      })),
    })
    if (result.customers.length === 0) return

    for (const customer of result.customers) {
      if (!customer.customerName) continue

      // 单次 upsert 走 ON CONFLICT —— 先 select 再 insert/update 在并发下会插两条。
      // 幂等键跟 migration 里的 UNIQUE INDEX 列顺序一致。
      //
      // 「不覆盖已有非空字段」靠 payload 里**只在有值时才带这个键**实现：
      // upsert 不会重写 payload 里没出现的列，所以 AI 这次没抽到的字段保持原样。
      const payload: Record<string, unknown> = {
        client_id: clientId,
        agent_contact_id: contactId,
        conversation_id: conversationId,
        customer_name: customer.customerName,
        last_contact_at: latestInboundAt,
        last_contact_summary: latestInboundSummary,
        updated_at: new Date().toISOString(),
      }
      if (customer.pax != null) payload.pax = customer.pax
      if (customer.tripType != null) payload.trip_type = customer.tripType
      if (customer.travelDates != null) payload.travel_dates = customer.travelDates
      if (customer.specificNeeds != null) payload.specific_needs = customer.specificNeeds
      // 只在这次触发 suspicious 时才写 true —— PM 过目后手动改成 false 的行，
      // 只要新一批不再触发，就不会被拉回 true。
      if (customer.suspicious === true) payload.needs_review = true

      await supabaseAdmin
        .from('agent_customers')
        .upsert(payload, {
          onConflict: 'client_id,agent_contact_id,conversation_id,customer_name',
        })
    }
  } catch (err) {
    console.warn('[agent-customer-hook] AI 提取或 UPSERT 失败（不影响主同步）：', {
      clientId,
      contactId,
      err: err instanceof Error ? err.message : String(err),
    })
  }
}
