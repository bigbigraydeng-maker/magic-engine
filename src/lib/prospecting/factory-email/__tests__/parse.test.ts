// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MAX_IMPORT_ROWS, contactDomainsOf, parseFactoryImport, splitDelimited, withParentDomains } from '../parse'

const HEADER = '工厂名,主营品类,官网,公开邮箱,来源渠道,record_id'

function rowsOf(csv: string) {
  const parsed = parseFactoryImport(csv)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rows
}

describe('factory list import', () => {
  it('reads a CSV with Chinese headers and keeps the workspace record id', () => {
    const [row] = rowsOf(`${HEADER}\nAcme Bags Co,tote bags,https://www.acme-bags.com/contact,Sales@Acme-Bags.com,官网联系页,recAAA111`)
    expect(row).toMatchObject({
      index: 0, error: null, factoryName: 'Acme Bags Co', category: 'tote bags', email: 'sales@acme-bags.com',
      emailDomain: 'acme-bags.com', websiteHost: 'acme-bags.com', sourceChannel: '官网联系页', airtableRecordId: 'recAAA111',
    })
  })

  it('reads English headers, tab-separated, and a JSON list', () => {
    expect(rowsOf('factory\tcategory\temail\tsource\nA Co\thats\ta@a-co.cn\t1688')[0]).toMatchObject({ error: null, email: 'a@a-co.cn' })
    expect(rowsOf(JSON.stringify([{ company: 'B Co', product: 'mugs', email: 'b@b-co.cn', website: 'b-co.cn' }]))[0])
      .toMatchObject({ error: null, websiteHost: 'b-co.cn' })
  })

  it('keeps quoted cells with commas and line breaks in one cell', () => {
    expect(splitDelimited('a,"b, c\nd",e\n1,2,3', ',')).toEqual([['a', 'b, c\nd', 'e'], ['1', '2', '3']])
  })

  it('blocks a bad mailbox, a missing mailbox and a system mailbox', () => {
    const rows = rowsOf(`${HEADER}\nA,hats,a.cn,not-an-email,web,\nB,hats,b.cn,,web,\nC,hats,c.cn,abc@sentry.io,web,`)
    expect(rows.map((r) => r.error)).toEqual(['邮箱格式不对。', '没有邮箱。', '这是占位或系统邮箱，不是工厂的业务邮箱。'])
  })

  it('blocks a row whose factory name or category is missing — an unfilled letter is never sent', () => {
    const rows = rowsOf(`${HEADER}\n,hats,a.cn,a@a.cn,web,\nB,,b.cn,b@b.cn,web,`)
    expect(rows[0].error).toMatch(/工厂名是空的/)
    expect(rows[1].error).toMatch(/主营品类是空的/)
  })

  it('refuses placeholder text that could change the letter: braces, links, mailboxes', () => {
    const rows = rowsOf(`${HEADER}\n{{x}} Co,hats,a.cn,a@a.cn,web,\nB Co,see http://evil.test,b.cn,b@b.cn,web,\nC Co,ask me@x.cn,c.cn,c@c.cn,web,`)
    for (const r of rows) expect(r.error).toMatch(/不能放进信里/)
  })

  it('blocks a row with neither a website nor a source: nothing says the mailbox is public', () => {
    expect(rowsOf(`${HEADER}\nA Co,hats,,a@a.cn,,`)[0].error).toMatch(/没法说明这个邮箱是公开的/)
  })

  it('dedupes by mailbox, case-insensitively', () => {
    const rows = rowsOf(`${HEADER}\nA,hats,,x@gmail.com,1688,\nB,caps,,X@Gmail.com,1688,`)
    expect(rows[0].error).toBeNull()
    expect(rows[1].error).toMatch(/第 1 行是同一个邮箱/)
  })

  it('dedupes by company domain: two mailboxes at one factory get one letter', () => {
    const rows = rowsOf(`${HEADER}\nA,hats,,sales@acme.cn,1688,\nA2,caps,,info@acme.cn,1688,\nA3,mugs,https://acme.cn,boss@qq.com,1688,`)
    expect(rows.map((r) => r.error === null)).toEqual([true, false, false])
    expect(rows[2].error).toMatch(/同一家（域名相同）/)
  })

  it('does not treat a shared mailbox provider as one company', () => {
    const rows = rowsOf(`${HEADER}\nA,hats,,a@163.com,1688,\nB,caps,,b@163.com,1688,`)
    expect(rows.map((r) => r.error)).toEqual([null, null])
    expect(contactDomainsOf(rows[0])).toEqual([])
  })

  it('does not treat a marketplace host as one company, and a website cell that is not an address is not fatal', () => {
    const rows = rowsOf(`${HEADER}\nA,hats,https://a.en.alibaba.com/shop,a@163.com,alibaba,\nB,caps,https://b.en.alibaba.com,b@163.com,alibaba,\nC,mugs,无,c@c.cn,1688,`)
    expect(rows.map((r) => r.error)).toEqual([null, null, null])
    expect(contactDomainsOf(rows[0])).toEqual([])
  })

  it('keeps the category a name, not a sentence, and catches a bare web address', () => {
    const rows = rowsOf(`${HEADER}\nA,hats. We confirm 5000 pcs now,a.cn,a@a.cn,web,\nAcme visit www.evil.cn,hats,b.cn,b@b.cn,web,\nC Co,see evil.com today,c.cn,c@c.cn,web,\nD Co. Ltd,hats & caps,d.cn,d@d.cn,web,`)
    expect(rows[0].error).toMatch(/不能带句子/)
    expect(rows[1].error).toMatch(/不能放进信里/)
    expect(rows[2].error).toMatch(/不能放进信里/)
    expect(rows[3].error).toBeNull()
  })

  it('lists a host with its parent domains for the refusal list', () => {
    expect(withParentDomains(['en.acme.com.cn'])).toEqual(['en.acme.com.cn', 'acme.com.cn', 'com.cn'])
  })

  it('a blocked row does not reserve its mailbox: the next valid row with it still goes', () => {
    const rows = rowsOf(`${HEADER}\n,hats,,a@acme.cn,1688,\nA,hats,,a@acme.cn,1688,`)
    expect(rows[1].error).toBeNull()
  })

  it('uses the first mailbox in a cell and says so', () => {
    const [row] = rowsOf(`${HEADER}\nA,hats,a.cn,"a@a.cn; b@a.cn",web,`)
    expect(row.email).toBe('a@a.cn')
    expect(row.warnings).toContain('这一格有多个邮箱，只用第一个。')
  })

  it('takes a Chinese category without a warning: the letter is written in Simplified Chinese', () => {
    const row = rowsOf(`${HEADER}\nA,帽子,a.cn,a@a.cn,web,`)[0]
    expect(row.error).toBeNull()
    expect(row.warnings).toEqual([])
  })

  it('rejects an empty paste, a header-only table, missing columns and an oversized list', () => {
    expect(parseFactoryImport('  ')).toMatchObject({ ok: false })
    expect(parseFactoryImport(42)).toMatchObject({ ok: false })
    expect(parseFactoryImport(HEADER)).toMatchObject({ ok: false })
    expect(parseFactoryImport('name,email\nA,a@a.cn')).toMatchObject({ ok: false })
    expect(parseFactoryImport('factory,category,email\nA,hats,a@a.cn')).toMatchObject({ ok: false })
    const big = [HEADER, ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `F${i},hats,,f${i}@f${i}.cn,web,`)].join('\n')
    expect(parseFactoryImport(big)).toMatchObject({ ok: false })
  })
})
