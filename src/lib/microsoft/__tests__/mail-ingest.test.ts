/**
 * 「这些信在 CRM 里意味着什么」。
 *
 * 这里钉的四条判断，每一条错了都会安静地毁掉销售早上那一页：
 *   ① 一条线程只有一个「对方」 —— 逐封重算会把同一串来回拆成两个人
 *   ② 客人自己开过口才建人   —— 我们主动发的信不配变成一张要跟的卡
 *   ③ 机器人线程整条丢       —— 只丢一半会留下「我们跟 noreply@ 聊过」
 *   ④ 自动回执不算跟进       —— 一封「我不在办公室」会让热线索在早上变灰
 *
 * 第 ④ 条是 8/2 修过的那个错（Mailchimp 群发把整页标成已跟进）换了件衣服
 * 又来一次，所以钉得最死。
 */

import { describe, expect, it } from 'vitest'
import { isAutoReply, messageTargets, ownDomainsOf, planMailIngest, threadKey } from '../mail-ingest'
import type { MailMessage } from '../mail-graph'

const OWN = { ownDomains: ['ctstours.co.nz'] }

let seq = 0
function mail(over: Partial<MailMessage> & { direction: 'inbound' | 'outbound' }): MailMessage {
  seq += 1
  return {
    id: `m${seq}`,
    conversationId: 'cv1',
    subject: '想问一下行程',
    preview: '你好，我想问……',
    receivedAt: '2026-08-01T00:00:00.000Z',
    counterparty: { address: 'susan@gmail.com', name: 'Susan Lee' },
    hasAttachment: false,
    ...over,
  }
}

describe('线程编号', () => {
  it('用 Graph 的会话 id，带前缀跟私信彻底分开', () => {
    expect(threadKey(mail({ direction: 'inbound', conversationId: 'AAQk' }))).toBe('mail:AAQk')
  })

  /** 没有会话 id 时必须仍然唯一，否则两封无关的信会被并成一条线程。 */
  it('没有会话 id → 这封信自成一条线程', () => {
    const a = threadKey(mail({ direction: 'inbound', conversationId: null, id: 'x1' }))
    const b = threadKey(mail({ direction: 'inbound', conversationId: null, id: 'x2' }))
    expect(a).not.toBe(b)
    expect(a.startsWith('mail-msg:')).toBe(true)
  })
})

describe('① 一条线程只有一个「对方」', () => {
  it('客人来信 + 我们回信 → 一条线程，对方是客人', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({ direction: 'outbound', receivedAt: '2026-08-01T02:00:00.000Z' }),
      ],
      OWN,
    )
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0].counterparty.address).toBe('susan@gmail.com')
    expect(plan.threads[0].messages).toHaveLength(2)
  })

  /**
   * 线程中途被转发给同事，收件人变成了内部地址。逐封重算的话这条线程会
   * 突然「变成同事的」，客人的历史就断在这里。
   */
  it('中途转给同事 → 对方仍然是客人，不被后面那封改掉', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({
          direction: 'outbound',
          receivedAt: '2026-08-01T03:00:00.000Z',
          counterparty: { address: 'amy@ctstours.co.nz', name: 'Amy' },
        }),
      ],
      OWN,
    )
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0].counterparty.address).toBe('susan@gmail.com')
  })

  /** 传进来的顺序是乱的也要得到同样的结果 —— 身份由**最早**那封定。 */
  it('输入顺序打乱不影响谁是对方', () => {
    const later = mail({
      direction: 'outbound',
      receivedAt: '2026-08-01T03:00:00.000Z',
      counterparty: { address: 'amy@ctstours.co.nz', name: 'Amy' },
    })
    const earlier = mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' })
    expect(planMailIngest([later, earlier], OWN).threads[0].counterparty.address).toBe(
      'susan@gmail.com',
    )
  })

  it('两个不同的会话 id → 两条线程', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', conversationId: 'a' }),
        mail({ direction: 'inbound', conversationId: 'b' }),
      ],
      OWN,
    )
    expect(plan.threads).toHaveLength(2)
  })

  it('线程标题跟最新一封走 —— 跟邮箱里看到的一致', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', subject: '想问一下行程', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({ direction: 'outbound', subject: 'Re: 想问一下行程（报价）', receivedAt: '2026-08-01T02:00:00.000Z' }),
      ],
      OWN,
    )
    expect(plan.threads[0].subject).toBe('Re: 想问一下行程（报价）')
  })

  it('最后是客人说的话 → 记成「等我们回」', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'outbound', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z' }),
      ],
      OWN,
    )
    expect(plan.threads[0].lastFrom).toBe('customer')
    expect(plan.threads[0].lastAt).toBe('2026-08-01T02:00:00.000Z')
  })
})

describe('② 客人自己开过口才建人', () => {
  it('客人来过信 → 允许建人', () => {
    const plan = planMailIngest([mail({ direction: 'inbound' })], OWN)
    expect(plan.threads[0].hasInbound).toBe(true)
  })

  /** 我们主动发出去的询价 / 通知，对面不该因此在「今天该联系谁」里多一张卡。 */
  it('只有我们发出去的 → 不允许建人（线程照存）', () => {
    const plan = planMailIngest([mail({ direction: 'outbound' })], OWN)
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0].hasInbound).toBe(false)
  })
})

describe('③ 机器人 / 内部线程整条丢', () => {
  it('noreply 来信 → 整条不要', () => {
    const plan = planMailIngest(
      [mail({ direction: 'inbound', counterparty: { address: 'noreply@shopify.com', name: null } })],
      OWN,
    )
    expect(plan.threads).toHaveLength(0)
    expect(plan.skipped[0]).toMatchObject({ address: 'noreply@shopify.com', messages: 1 })
  })

  /**
   * 只丢入站不丢出站，会剩下一条挂着 noreply@ 的对话，而且因为它有出站消息，
   * 看起来像「我们跟他聊过」。
   */
  it('机器人线程里我们回的那封也一起丢，不留半条', () => {
    const plan = planMailIngest(
      [
        mail({
          direction: 'inbound',
          receivedAt: '2026-08-01T01:00:00.000Z',
          counterparty: { address: 'noreply@shopify.com', name: null },
        }),
        mail({
          direction: 'outbound',
          receivedAt: '2026-08-01T02:00:00.000Z',
          counterparty: { address: 'noreply@shopify.com', name: null },
        }),
      ],
      OWN,
    )
    expect(plan.threads).toHaveLength(0)
    expect(plan.skipped[0].messages).toBe(2)
  })

  /**
   * 真正需要「记住这条线程已经作废」的场景：机器人开的头，我们在这条线程里
   * 回了一封给真人（订单通知转给客人、供应商邮件抄给客人）。
   *
   * 不记的话，那封出站会**另起一条**挂着机器人主题的对话，看起来像我们主动
   * 联系过这个客人 —— 上面那条「整条丢」的用例撞不到这里，因为它两封信的对方
   * 是同一个机器人，重判一次仍然会被丢掉。
   */
  it('机器人线程里我们回给真人的那封，也跟着作废，不另起一条幽灵对话', () => {
    const plan = planMailIngest(
      [
        mail({
          direction: 'inbound',
          receivedAt: '2026-08-01T01:00:00.000Z',
          counterparty: { address: 'noreply@bookingsystem.com', name: null },
        }),
        mail({
          direction: 'outbound',
          receivedAt: '2026-08-01T02:00:00.000Z',
          counterparty: { address: 'susan@gmail.com', name: 'Susan Lee' },
        }),
      ],
      OWN,
    )
    expect(plan.threads).toHaveLength(0)
    expect(plan.skipped.reduce((n, s) => n + s.messages, 0)).toBe(2)
  })

  it('同事之间的内部邮件不建人', () => {
    const plan = planMailIngest(
      [mail({ direction: 'inbound', counterparty: { address: 'amy@ctstours.co.nz', name: 'Amy' } })],
      OWN,
    )
    expect(plan.threads).toHaveLength(0)
    expect(plan.skipped[0].why).toBe('公司内部邮箱')
  })

  it('读不出对方是谁的信 → 不猜，丢掉并说明', () => {
    const plan = planMailIngest([mail({ direction: 'inbound', counterparty: null })], OWN)
    expect(plan.threads).toHaveLength(0)
    expect(plan.skipped[0].why).toContain('读不出对方')
  })

  /** 丢掉了谁、丢了几封要说得出来 —— 判据判错了要能从这个数看出规模。 */
  it('按发件人汇总丢掉的数量', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', conversationId: 'a', counterparty: { address: 'noreply@x.com', name: null } }),
        mail({ direction: 'inbound', conversationId: 'b', counterparty: { address: 'noreply@x.com', name: null } }),
      ],
      OWN,
    )
    expect(plan.skipped).toHaveLength(1)
    expect(plan.skipped[0].messages).toBe(2)
  })

  it('真客人不受影响', () => {
    const plan = planMailIngest([mail({ direction: 'inbound' })], OWN)
    expect(plan.threads).toHaveLength(1)
    expect(plan.skipped).toHaveLength(0)
  })
})

describe('④ 自动回执不算「有人跟过他」', () => {
  it.each([
    'Automatic reply: 想问一下行程',
    'Out of Office',
    'Re: Automatic reply: 想问一下行程',
    '自动回复：我们已收到您的邮件',
    'Undeliverable: 想问一下行程',
  ])('%s → 标成自动，不算跟进', (subject) => {
    expect(isAutoReply(subject)).toBe(true)
  })

  it.each(['Re: 想问一下行程', '报价来了', '关于 out of office 期间的行程安排', null])(
    '%s → 是真回信',
    (subject) => {
      expect(isAutoReply(subject)).toBe(false)
    },
  )

  it('我们发的自动回执被标出来', () => {
    const plan = planMailIngest(
      [mail({ direction: 'outbound', subject: 'Automatic reply: 想问一下行程' })],
      OWN,
    )
    expect(plan.threads[0].messages[0].automated).toBe(true)
  })

  /**
   * 客人那边的自动回复不归我们管。把它标成 automated 会让一条真的来信从
   * 「他回话了」里消失 —— 那是把热线索埋掉，比多标一次贵得多。
   */
  it('客人发来的自动回复不标 —— 那是他的事，不是我们跟进过', () => {
    const plan = planMailIngest(
      [mail({ direction: 'inbound', subject: 'Automatic reply: 想问一下行程' })],
      OWN,
    )
    expect(plan.threads[0].messages[0].automated).toBe(false)
  })

  it('人写的回信不会被误标 —— 误标等于让销售以为自己没跟过，重复联系客人', () => {
    const plan = planMailIngest([mail({ direction: 'outbound', subject: 'Re: 想问一下行程' })], OWN)
    expect(plan.threads[0].messages[0].automated).toBe(false)
  })
})

describe('公司自己的域名', () => {
  it('从连进来的邮箱地址推出来', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', null)).toEqual(['ctstours.co.nz'])
  })

  /** 官网域名和收信域名可能不是同一个（官网 .com、邮箱 .co.nz），两个都要认。 */
  it('官网域名和邮箱域名不同 → 两个都算内部', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', 'https://www.ctstours.com/')).toEqual([
      'ctstours.co.nz',
      'ctstours.com',
    ])
  })

  it('两处一样时不重复', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', 'ctstours.co.nz')).toEqual(['ctstours.co.nz'])
  })

  it('两处都没有 → 空，调用方据此不做内部判断，不猜', () => {
    expect(ownDomainsOf(null, null)).toEqual([])
  })

  /**
   * **2026-08-04 的真实事故。** `pa@chinatravel.co.nz` 是 CTS 关联公司的员工，
   * 却进了客人名单，客户当场反馈。收信域名和官网域名都覆盖不到关联公司 ——
   * 那个域名只有 FDE 知道，所以设置页填的清单必须在**这里**生效：
   * 只在归类那一侧认它的话，同事的邮件照样会建出一个新联系人，
   * 只是建完之后被藏起来 —— 数据还是脏的。
   */
  it('设置页填的关联公司域名也算内部', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', null, ['chinatravel.co.nz'])).toContain(
      'chinatravel.co.nz',
    )
  })

  it('设置页填的跟推出来的重复时不重复', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', null, ['CTSTOURS.co.nz', ' ', ''])).toEqual([
      'ctstours.co.nz',
    ])
  })

  it('设置页一条没填 → 跟以前完全一样', () => {
    expect(ownDomainsOf('info@ctstours.co.nz', 'ctstours.com', [])).toEqual(
      ownDomainsOf('info@ctstours.co.nz', 'ctstours.com'),
    )
  })
})

// WP-1a：方向由文件夹定（收件箱 = 客人来信），但同事从自己的邮箱发信、抄送到公司收件箱时
// 也躺在收件箱里。CTS 出票同事的机票报价曾因此被记成「客人回了话」。
describe('⑤ 同事发的信不能记成客人来信', () => {
  const STAFF = ['ctstours.co.nz', 'op3@asiascapeholidays.com']
  const customerFirst = mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' })

  it('客人来信之后，自家域名的同事回复（落在收件箱）按「我们发出的」记，线程最后一句不是客人', () => {
    const plan = planMailIngest(
      [
        customerFirst,
        mail({
          direction: 'inbound',
          receivedAt: '2026-08-01T02:00:00.000Z',
          counterparty: { address: 'ticketing@ctstours.co.nz', name: 'Ticketing' },
          subject: 'Air fare quote',
        }),
      ],
      { ownDomains: STAFF },
    )
    expect(plan.threads).toHaveLength(1)
    const [first, quote] = plan.threads[0].messages
    expect(first.direction).toBe('inbound')
    expect(quote.direction).toBe('outbound')
    expect(quote.staffSender).toBe('ticketing@ctstours.co.nz')
    expect(plan.threads[0].lastFrom).toBe('customer') // 同事的信不动「最后一句是谁说的」
  })

  it('点名的员工地址同样生效；同域的其他人不受影响（仍是客人来信）', () => {
    const plan = planMailIngest(
      [
        customerFirst,
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'op3@asiascapeholidays.com', name: 'Summer' } }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T03:00:00.000Z', counterparty: { address: 'other@asiascapeholidays.com', name: 'Other' } }),
      ],
      { ownDomains: STAFF },
    )
    expect(plan.threads[0].messages.map((m) => m.direction)).toEqual(['inbound', 'outbound', 'inbound'])
    expect(plan.threads[0].lastFrom).toBe('customer')
  })

  it('线程里只有客人来信时 hasInbound 照旧；只有同事的信不会让线程变成「客人开过口」', () => {
    const onlyStaff = planMailIngest(
      [
        customerFirst,
        mail({ direction: 'outbound', receivedAt: '2026-08-01T01:30:00.000Z' }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' } }),
      ],
      { ownDomains: STAFF },
    )
    expect(onlyStaff.threads[0].hasInbound).toBe(true) // 第一封是真客人
    const staffReplyOnly = planMailIngest(
      [
        mail({ direction: 'outbound', receivedAt: '2026-08-01T01:30:00.000Z' }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' } }),
      ],
      { ownDomains: STAFF },
    )
    expect(staffReplyOnly.threads[0].hasInbound).toBe(false)
  })

  it('没配自家域名 → 不猜，方向照文件夹', () => {
    const plan = planMailIngest(
      [customerFirst, mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' } })],
      { ownDomains: [] },
    )
    expect(plan.threads[0].messages.map((m) => m.direction)).toEqual(['inbound', 'inbound'])
  })

  it('员工自动回执（Automatic reply）按出站自动回执处理，不算有人跟进', () => {
    const plan = planMailIngest(
      [
        customerFirst,
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' }, subject: 'Automatic reply: Options' }),
      ],
      { ownDomains: STAFF },
    )
    expect(plan.threads[0].messages[1]).toMatchObject({ direction: 'outbound', automated: true })
  })
})

describe('⑤b 同事的信不算「有人跟进过客人」（子牙 P1-1）', () => {
  it('同事发的信照存，但标 automated：看不到收件人，不能证明发给了客人', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T02:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' }, subject: 'RE: quote' }),
      ],
      { ownDomains: ['ctstours.co.nz'] },
    )
    expect(plan.threads[0].messages[1]).toMatchObject({ direction: 'outbound', automated: true, staffSender: 'ticketing@ctstours.co.nz' })
  })
})

describe('⑤c 同事的信不动线程的「最后一句是谁说的 / 几点」（子牙复审 P1）', () => {
  it('客人来信后跟一封同事内部信 → lastFrom 仍是 customer，lastAt 仍是客人那封', () => {
    const plan = planMailIngest(
      [
        mail({ direction: 'inbound', receivedAt: '2026-08-01T01:00:00.000Z' }),
        mail({ direction: 'inbound', receivedAt: '2026-08-01T05:00:00.000Z', counterparty: { address: 'ticketing@ctstours.co.nz', name: 'T' } }),
      ],
      { ownDomains: ['ctstours.co.nz'] },
    )
    expect(plan.threads[0].messages).toHaveLength(2) // 信照存
    expect(plan.threads[0].lastFrom).toBe('customer')
    expect(plan.threads[0].lastAt).toBe('2026-08-01T01:00:00.000Z')
  })
})

// 2026-12-25：Baker 从自己的邮箱回客人、抄送公司邮箱，CRM 里却显示没人回。
describe('⑥ 同事从自己邮箱回客人，不能漏', () => {
  const O = { ownDomains: ['ctstours.co.nz', 'chinatravel.co.nz'] }
  const BAKER = { address: 'baker@chinatravel.co.nz', name: 'Baker' }
  const at = (h: number) => `2026-12-20T0${h}:00:00.000Z`
  const staffTo = (to: string[], h: number, over: Partial<MailMessage> = {}) =>
    mail({ direction: 'inbound', counterparty: BAKER, to, receivedAt: at(h), subject: 'Re: quote', ...over })

  it('这一批的第一封就是同事的回信 → 线程留下，对方是收件人里的客人', () => {
    const plan = planMailIngest([staffTo(['info@ctstours.co.nz', 'susan@gmail.com'], 1)], O)
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0]).toMatchObject({ counterparty: { address: 'susan@gmail.com' }, hasInbound: false, lastFrom: 'page' })
    expect(plan.threads[0].messages[0]).toMatchObject({ direction: 'outbound', staffReply: true, staffSender: BAKER.address, peers: ['susan@gmail.com'] })
  })

  it('纯内部的一封只丢它自己，同一批里客人后面的来信照收', () => {
    const plan = planMailIngest([staffTo(['info@ctstours.co.nz'], 1), mail({ direction: 'inbound', receivedAt: at(2) })], O)
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0]).toMatchObject({ counterparty: { address: 'susan@gmail.com' }, hasInbound: true, lastFrom: 'customer' })
    expect(plan.threads[0].messages).toHaveLength(1)
    expect(plan.skipped[0].why).toBe('公司内部邮箱')
  })

  it('同事先写给地接、客人随后来信 → 这条线程是客人的', () => {
    const plan = planMailIngest([staffTo(['lucy@partner.com'], 1), mail({ direction: 'inbound', receivedAt: at(2) })], O)
    expect(plan.threads[0].counterparty.address).toBe('susan@gmail.com')
  })

  it('同事的信在这一步不动「最后一句是谁说的」（还不知道对话是谁的），只标出是不是真人写的', () => {
    const guest = mail({ direction: 'inbound', receivedAt: at(1) })
    const one = (over: Partial<MailMessage>) => planMailIngest([guest, staffTo(['susan@gmail.com'], 2, over)], { ...O, mailbox: 'info@ctstours.co.nz' }).threads[0]
    expect(one({})).toMatchObject({ lastFrom: 'customer', lastAt: at(1) })
    expect(one({}).messages[1].staffReply).toBe(true)
    expect(one({ subject: 'Automatic reply: quote' }).messages[1].staffReply).toBeUndefined()
    expect(one({ counterparty: { address: 'noreply@ctstours.co.nz', name: null } }).messages[1].staffReply).toBeUndefined()
    expect(one({ counterparty: { address: 'info@ctstours.co.nz', name: null } }).messages[1].staffReply).toBeUndefined()
  })

  it('自家的系统邮箱发给客人的信 → 只丢它自己', () => {
    const plan = planMailIngest([staffTo(['susan@gmail.com'], 1, { counterparty: { address: 'noreply@ctstours.co.nz', name: null } }), mail({ direction: 'inbound', receivedAt: at(2) })], O)
    expect(plan.threads[0].messages).toHaveLength(1)
    expect(plan.threads[0].counterparty.address).toBe('susan@gmail.com')
  })

  it('同事开头的线程里来了一封机器人信 → 不当成客人开过口', () => {
    const plan = planMailIngest([staffTo(['help@air.com'], 1), mail({ direction: 'inbound', receivedAt: at(2), counterparty: { address: 'noreply@air.com', name: null } })], O)
    expect(plan.threads[0]).toMatchObject({ hasInbound: false, counterparty: { address: 'help@air.com' } })
    expect(plan.threads[0].messages).toHaveLength(1)
  })

  it('收件人里机器人排在前面 → 对方仍是真人', () => {
    expect(planMailIngest([staffTo(['accounts@hotel.com', 'susan@gmail.com'], 1)], O).threads[0].counterparty.address).toBe('susan@gmail.com')
  })

  it('我们发出、第一个收件人是同事第二个才是客人 → 不丢，对方是客人', () => {
    const plan = planMailIngest([mail({ direction: 'outbound', counterparty: BAKER, to: [BAKER.address, 'susan@gmail.com'] })], O)
    expect(plan.threads[0].counterparty.address).toBe('susan@gmail.com')
  })

  it('同事写给机器人的一封只丢它自己，客人后面的来信照收', () => {
    const plan = planMailIngest([staffTo(['noreply@x.com'], 1), mail({ direction: 'inbound', receivedAt: at(2) })], O)
    expect(plan.threads).toHaveLength(1)
    expect(plan.threads[0].messages).toHaveLength(1)
  })
})

describe('⑦ 每封信记到真正的对方名下', () => {
  const msg = (id: string, peers: string[]) => ({
    id, peers, direction: 'outbound' as const, subject: null, preview: '', receivedAt: '2026-12-20T01:00:00.000Z', automated: false,
  })
  const known = new Map([['guest@x.com', 'guest'], ['lucy@partner.com', 'lucy']])

  it('线程挂在地接名下，信是发给客人的 → 记给客人', () => {
    expect(messageTargets([msg('a', ['guest@x.com'])], 'lucy', known).get('a')).toEqual({ contactId: 'guest', matched: 'guest@x.com' })
  })
  it('线程本来的人也在收件人里 → 仍归他，不管排第几', () => {
    expect(messageTargets([msg('a', ['lucy@partner.com', 'guest@x.com'])], 'guest', known).get('a')?.contactId).toBe('guest')
  })
  it('认不到地址（客人换了邮箱）→ 照旧归线程的人，matched 为空', () => {
    expect(messageTargets([msg('a', ['new@x.com'])], 'guest', known).get('a')).toEqual({ contactId: 'guest', matched: null })
  })
})
