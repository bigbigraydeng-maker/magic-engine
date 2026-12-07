/**
 * Week card in scheduled mode: will YouTube Shorts follow this ticked video at its hour? (PM 2026-12-07 「跟」)
 *
 * Clicking 「同意这一周」 records a YouTube nod for the ticked videos; at the hour, after Facebook really published,
 * the seven checks (documentary link included) run again before YouTube goes public. So this only says
 * "as things stand now": a video whose private copy has its documentary linked follows; every other one says
 * which step is missing. Pure — display only, it decides nothing.
 */

export type DocumentaryLinkState = 'linked' | 'needs_link' | 'no_match'

export interface YouTubeFollowInput {
  /** Newest YouTube result for this video (status + plain words); null = none yet. */
  result: { status: string | null; text: string } | null
  /** Its documentary-link task state; null = not in the list (no private copy yet, or the list was not read). */
  link: DocumentaryLinkState | null
}

export interface YouTubeFollowView {
  follows: boolean
  text: string
}

const NOT_YET = 'YouTube 现在不跟：'

export function youtubeFollow({ result, link }: YouTubeFollowInput): YouTubeFollowView {
  if (result?.status === 'published') return { follows: false, text: 'YouTube 已经公开过，不再发' }
  if (link === 'linked') return { follows: true, text: 'YouTube 到点跟着发（发前再核一遍检查）' }
  if (link === 'needs_link') return { follows: false, text: `${NOT_YET}纪录片还没挂好，到点前挂好才跟着发` }
  if (link === 'no_match') return { follows: false, text: `${NOT_YET}找不到该挂哪一集纪录片，到点不跟` }
  if (!result) return { follows: false, text: `${NOT_YET}还没传私享版（每天早上自动补传），传好、挂好纪录片才跟` }
  if (result.status === 'pending') return { follows: false, text: `${NOT_YET}正在传私享版，传好、挂好纪录片才跟` }
  return { follows: false, text: `${NOT_YET}${result.text}` }
}
