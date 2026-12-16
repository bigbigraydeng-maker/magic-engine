import type { TailorMadeItinerary } from './types'

/**
 * 上传行程文件前的「会不会冲掉另一位客人」检查。
 *
 * 上传是整张替换：新文件的每日行程、客人、编号会盖掉这张单原来的内容，
 * 顾问之后补的改动（客人名、编号、价格）也一起没了。
 * 2026-12（CTS）：顾问在一位客人已做好的单子里上传了另一位客人的 Word，
 * 原单被整张换掉，PDF 发出去了、后台却再也找不到那一单。
 *
 * 同一位客人的改版文件照样传进同一张单是正常用法（「2nd version …」），
 * 出票单也传在这里，所以不能一律拦。只在这种情况下提醒：
 * 这张单已经有内容，且文件名里的编号跟这张单的编号对不上。
 * 编号只比数字（去掉前导 0），不认任何客户的编号前缀。
 */

/** 6 位以上的数字串，去掉前导 0；报价编号和文件名里的编号都按这个比 */
function refNumbers(text: string): string[] {
  return (text.match(/\d{6,}/g) ?? []).map((n) => n.replace(/^0+/, ''))
}

function hasContent(current: TailorMadeItinerary): boolean {
  if (current.client.name.trim()) return true
  return current.days.some((d) => d.body.trim().length > 0)
}

export interface ImportOverwriteWarning {
  /** 文件名里读到的编号 */
  fileRef: string
  /** 这张单现在的编号 */
  currentRef: string
  /** 给顾问看的确认文字 */
  message: string
}

export function importOverwriteWarning(
  current: TailorMadeItinerary,
  filename: string,
): ImportOverwriteWarning | null {
  if (!hasContent(current)) return null

  const fileNums = refNumbers(filename)
  const currentNums = refNumbers(current.meta.quoteRef)
  if (fileNums.length === 0 || currentNums.length === 0) return null
  if (fileNums.some((n) => currentNums.includes(n))) return null

  const currentRef = current.meta.quoteRef.trim()
  const fileRef = fileNums[0]
  const who = current.client.name.trim()
  const title = current.trip.title.trim()
  const describe = [who && `客人 ${who}`, title && `「${title}」`].filter(Boolean).join(' · ')

  const message =
    `这张单（编号 ${currentRef}${describe ? `，${describe}` : ''}）已经有内容。\n` +
    `你要上传的文件名里编号是 ${fileRef}，跟这张单对不上，可能是另一位客人。\n\n` +
    `上传会把整张单换成新文件的内容，原来的内容和你后来改的地方都找不回来。\n\n` +
    `· 是另一位客人：点「取消」，回列表点「新建行程单」再上传。\n` +
    `· 确实是这位客人的新版本：点「确定」继续。`

  return { fileRef, currentRef, message }
}
