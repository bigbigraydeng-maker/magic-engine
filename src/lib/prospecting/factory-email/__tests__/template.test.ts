// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CHINA_OUTSOURCE_PRO_URL, MAGIC_PICKS_URL, OPT_OUT_LINE, WHATSAPP_LINK, WHATSAPP_NUMBER,
  bodySha256, renderFactoryLetter, unsafeLetterReason,
} from '../template'

const letter = renderFactoryLetter({ factoryName: 'Acme Bags Co', category: 'tote bags', senderName: 'Test Sender' })

describe('fixed factory letter', () => {
  it('fills the factory name and category everywhere and leaves no placeholder', () => {
    expect(letter.subject).toBe('Small-batch enquiry for tote bags from Magic Picks, New Zealand')
    expect(letter.body).toContain('Hello Acme Bags Co team,')
    expect(letter.body).toContain('looking for tote bags suppliers')
    expect(`${letter.subject}${letter.body}`).not.toMatch(/[{}]/)
    expect(unsafeLetterReason(letter)).toBeNull()
  })

  it('carries both sites, WhatsApp as the only messaging contact, and the way to opt out', () => {
    for (const must of [MAGIC_PICKS_URL, CHINA_OUTSOURCE_PRO_URL, WHATSAPP_NUMBER, WHATSAPP_LINK, OPT_OUT_LINE]) {
      expect(letter.body).toContain(must)
    }
    expect(letter.body).not.toMatch(/wechat|weixin|微信/i)
  })

  it('puts every link on its own line so no punctuation is glued onto an address', () => {
    for (const url of [MAGIC_PICKS_URL, CHINA_OUTSOURCE_PRO_URL, WHATSAPP_LINK]) expect(letter.body.split('\n')).toContain(url)
  })

  it('stays an enquiry: no price, no order promise, no delivery promise', () => {
    expect(letter.body).toContain('This is an enquiry only. We are not confirming an order yet.')
    expect(letter.body).not.toMatch(/\$|USD|NZD|AUD|we will order|guarantee|deliver(y)? (in|within)/i)
  })

  it('copies a `$` in a factory name literally', () => {
    expect(renderFactoryLetter({ factoryName: 'A$1 & $& Co', category: 'hats', senderName: 'S' }).body).toContain('Hello A$1 & $& Co team,')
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
