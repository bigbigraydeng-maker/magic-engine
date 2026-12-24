// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CHINA_OUTSOURCE_PRO_URL, ENQUIRY_ONLY_LINE, FACTORY_TEMPLATE_VERSION, MAGIC_PICKS_URL, OPT_OUT_LINE, WHATSAPP_LINK, WHATSAPP_NUMBER,
  bodySha256, renderFactoryLetter, unsafeLetterReason,
} from '../template'

const letter = renderFactoryLetter({ factoryName: '示例箱包厂', category: '帆布袋', senderName: 'Test Sender' })

describe('fixed factory letter', () => {
  it('fills the factory name and category everywhere and leaves no placeholder', () => {
    expect(letter.subject).toBe('新西兰买家询价：帆布袋 小批量订单（Magic Picks）')
    expect(letter.body.split('\n')[0]).toBe('示例箱包厂 负责人，您好：')
    expect(letter.body).toContain('我们在找 帆布袋 的供应商时')
    expect(letter.body).toContain('想请教贵司 帆布袋 的三件事：')
    expect(`${letter.subject}${letter.body}`).not.toMatch(/[{}]/)
    expect(unsafeLetterReason(letter)).toBeNull()
  })

  it('carries both sites, WhatsApp as the only messaging contact, and the way to opt out', () => {
    for (const must of [MAGIC_PICKS_URL, CHINA_OUTSOURCE_PRO_URL, WHATSAPP_NUMBER, WHATSAPP_LINK, OPT_OUT_LINE]) {
      expect(letter.body).toContain(must)
    }
    expect(letter.body).not.toMatch(/wechat|weixin|微信/i)
  })

  it('is written in Simplified Chinese from the buyer side, with the two exact site addresses', () => {
    expect(FACTORY_TEMPLATE_VERSION).toBe('factory-dual-site-zh-v1')
    expect(CHINA_OUTSOURCE_PRO_URL).toBe('https://chinaoutsourcepro.com/cn/')
    expect(MAGIC_PICKS_URL).toBe('https://magicpicks.co.nz/')
    expect(WHATSAPP_NUMBER).toBe('+64 27 546 0517')
    expect(letter.body).toContain('我们是买方')
    // No English sentence left over from the earlier letter, and no Traditional Chinese forms.
    expect(`${letter.subject}\n${letter.body}`).not.toMatch(/\b(Hello|enquiry|Best regards|We are|Could you|You are receiving)\b/i)
    expect(`${letter.subject}\n${letter.body}`).not.toMatch(/[們廠樣詢價單聯繫這個麼請問訂貴]/)
    const han = (letter.body.match(/[\u4e00-\u9fff]/g) ?? []).length
    expect(han).toBeGreaterThan(150)
  })

  it('puts every link on its own line so no punctuation is glued onto an address', () => {
    for (const url of [MAGIC_PICKS_URL, CHINA_OUTSOURCE_PRO_URL, WHATSAPP_LINK]) expect(letter.body.split('\n')).toContain(url)
  })

  it('stays an enquiry: no price, no order promise, no delivery promise', () => {
    expect(letter.body.split('\n')).toContain(ENQUIRY_ONLY_LINE)
    expect(letter.body).not.toMatch(/\$|￥|¥|USD|NZD|AUD|RMB|人民币|\d\s*元|保证|承诺|一定下单|长期合作|交期|几天内/i)
  })

  it('copies a `$` in a factory name literally', () => {
    expect(renderFactoryLetter({ factoryName: 'A$1 & $& Co', category: 'hats', senderName: 'S' }).body).toContain('A$1 & $& Co 负责人，您好：')
  })

  it('refuses a letter with a leftover placeholder, a WeChat mention, or a missing contact / site / opt-out line', () => {
    expect(unsafeLetterReason({ ...letter, body: `${letter.body}\n{{category}}` })).toMatch(/占位符/)
    expect(unsafeLetterReason({ ...letter, body: `${letter.body}\nWeChat: abc` })).toMatch(/微信/)
    expect(unsafeLetterReason({ ...letter, body: `${letter.body}\n加微信` })).toMatch(/微信/)
    expect(unsafeLetterReason({ ...letter, body: `${letter.body}\nＷｅＣｈａｔ me` })).toMatch(/微信/)
    expect(unsafeLetterReason({ ...letter, body: `${letter.body}\nwe chat: abc` })).toMatch(/微信/)
    expect(unsafeLetterReason({ ...letter, body: letter.body.replace(WHATSAPP_LINK, '') })).toMatch(/WhatsApp/)
    expect(unsafeLetterReason({ ...letter, body: letter.body.replace(MAGIC_PICKS_URL, '') })).toMatch(/两个网站/)
    expect(unsafeLetterReason({ ...letter, body: letter.body.replace(OPT_OUT_LINE, '') })).toMatch(/不想再收到/)
    expect(unsafeLetterReason({ ...letter, subject: 'a\nBcc: x@y.z' })).toMatch(/换行/)
  })

  it('hashes subject and body together: one changed character is a different letter', () => {
    expect(bodySha256(letter.subject, letter.body)).toMatch(/^[a-f0-9]{64}$/)
    expect(bodySha256(letter.subject, `${letter.body}.`)).not.toBe(bodySha256(letter.subject, letter.body))
  })
})
