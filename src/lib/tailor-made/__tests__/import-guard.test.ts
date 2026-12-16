import { describe, expect, it } from 'vitest'
import { importOverwriteWarning } from '../import-guard'
import { createBlankItinerary, type TailorMadeItinerary } from '../types'

/**
 * 2026-12 事故复盘：顾问在一位客人已经做好的单子（编号 …4271010）里，
 * 上传了另一位客人的 Word（文件名编号 …4270826），原单被整张替换，后台再也找不到。
 */
function filled(quoteRef: string): TailorMadeItinerary {
  const draft = createBlankItinerary(quoteRef)
  draft.client.name = 'Guest A'
  draft.trip.title = 'Heritage & Beach'
  draft.days = [{ ...draft.days[0], body: 'Depart from Auckland.' }]
  return draft
}

describe('上传前的整张覆盖提醒', () => {
  it('已有内容 + 文件编号对不上 → 提醒，并点名两边编号', () => {
    const w = importOverwriteWarning(filled('CTS4271010'), 'CTS4270826-Guest B Stopover package.docx')
    expect(w).not.toBeNull()
    expect(w?.fileRef).toBe('4270826')
    expect(w?.currentRef).toBe('CTS4271010')
    expect(w?.message).toContain('新建行程单')
    expect(w?.message).toContain('Guest A')
  })

  it('同一位客人的改版文件（编号一致）不提醒', () => {
    expect(importOverwriteWarning(filled('CTS4270104'), 'CTS4270104-Guest A  Rev 3.docx')).toBeNull()
  })

  it('编号前导 0 不同也算同一张', () => {
    expect(importOverwriteWarning(filled('CTS04270826'), 'CTS4270826-Guest.docx')).toBeNull()
  })

  it('空白新单不提醒（新建后第一次上传）', () => {
    expect(importOverwriteWarning(createBlankItinerary('CTS-2026-0068'), 'CTS4271010-Guest.docx')).toBeNull()
  })

  it('文件名或单号里没有编号 → 不提醒（出票单、无编号文件照常传）', () => {
    expect(importOverwriteWarning(filled('CTS4271010'), 'e-ticket DFSNHG.pdf')).toBeNull()
    expect(importOverwriteWarning(filled('Draft'), 'CTS4270826-Guest.docx')).toBeNull()
  })

  it('只填了客人名、还没有行程正文，也算已有内容', () => {
    const draft = createBlankItinerary('CTS4271010')
    draft.client.name = 'Guest A'
    expect(importOverwriteWarning(draft, 'CTS4270826-Guest B.docx')).not.toBeNull()
  })
})
