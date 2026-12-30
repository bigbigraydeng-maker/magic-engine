/**
 * 回复文字规则。纯函数。自动发之前判两次（授权时、发出前），
 * 任何一条不过就转给人看，不自己改字硬发。
 */

export const MAX_REPLY_WORDS = 100
export const MAX_REPLY_CHARS = 700

const PATTERNS: ReadonlyArray<{ readonly re: RegExp; readonly problem: string }> = [
  { re: /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|co|nz|au|io|biz|shop)\b/i, problem: '带了网址' },
  { re: /[^\s@]+@[^\s@]+\.[^\s@]+/, problem: '带了邮箱' },
  { re: /(?:\+?\d[\s().-]?){7,}/, problem: '带了电话号码' },
  { re: /[$€£¥]\s*\d|\b\d+(?:\.\d+)?\s*(?:dollars?|bucks|aud|nzd|usd|元|块)\b|\d+\s*(?:%|percent\b)/i, problem: '带了价格或折扣数字' },
  { re: /\b(?:refund|reimburse|compensat\w*|discount\w*|voucher|coupon|free of charge|for free|complimentary)\b|退款|赔偿|折扣|优惠|免费/i, problem: '提到退款、赔偿、折扣或免费' },
  { re: /\b(?:guarantee\w*|warrant(?:y|ies|ed)|lifetime|liab(?:le|ility)|legal action|lawyer)\b|保证|保修|质保/i, problem: '作了保证或说到责任' },
  { re: /[<>{}[\]]|\*\*|\bas an ai\b/i, problem: '带了占位符或机器痕迹' },
]

function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
}

/** 返回所有问题；空数组 = 全过。 */
export function checkReplyText(text: string, forbiddenPhrases: readonly string[] = []): string[] {
  const trimmed = text.normalize('NFKC').trim()
  if (trimmed === '') return ['回复是空的']
  const problems = PATTERNS.filter((p) => p.re.test(trimmed)).map((p) => p.problem)
  if (trimmed.length > MAX_REPLY_CHARS || trimmed.split(/\s+/).length > MAX_REPLY_WORDS) problems.push('太长了')
  const folded = fold(trimmed)
  for (const phrase of forbiddenPhrases) {
    if (phrase.trim() !== '' && folded.includes(fold(phrase.trim()))) problems.push(`用了这个客户不许说的词「${phrase.trim()}」`)
  }
  return problems
}
