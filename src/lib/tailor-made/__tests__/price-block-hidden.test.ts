/**
 * 行程单价格框：顾问把金额、说明、计价方式都清空 = 有意不报价，PDF 上不能再出现
 * 「Your price」框（CTS 2026-12-08：客户收到的行程单不该带价格）。
 * 有金额或有说明时照旧显示，不能被这条规则误伤。
 *
 * 模板是在浏览器里跑脚本排版的，所以这里用 JSDOM 真跑一遍模板脚本再看页面文字。
 */

import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { renderItineraryHtml } from '../render'
import { createBlankItinerary } from '../types'

type Pricing = ReturnType<typeof createBlankItinerary>['pricing']

async function pageText(pricing: Partial<Pricing>): Promise<string> {
  const itinerary = createBlankItinerary('CTS-TEST')
  itinerary.pricing = { ...itinerary.pricing, ...pricing }
  const dom = new JSDOM(await renderItineraryHtml(itinerary), { runScripts: 'dangerously' })
  // 模板脚本自己的源码里也有「Your price」字样，只看画出来的内容
  const body = dom.window.document.body.cloneNode(true) as HTMLElement
  body.querySelectorAll('script').forEach((s) => s.remove())
  return body.textContent ?? ''
}

describe('行程单价格框', () => {
  it('金额、说明、计价方式全空时不画价格框', async () => {
    const text = await pageText({ amount: null, amountNote: '', basis: '', optional: [] })
    expect(text).toContain('Please note') // 确认模板脚本真的跑完了，不是空页面
    expect(text).not.toContain('Your price')
  })

  it('只有说明文字时照旧显示', async () => {
    const text = await pageText({ amount: null, amountNote: 'Quotation issued separately', basis: '' })
    expect(text).toContain('Your price')
    expect(text).toContain('Quotation issued separately')
  })

  it('有金额时照旧显示', async () => {
    const text = await pageText({ amount: 1999, currency: 'NZD', amountNote: '', basis: 'Land only' })
    expect(text).toContain('Your price')
  })
})
