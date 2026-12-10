/**
 * One YouTube receipt -> one plain-Chinese line for the person who clicked go-public.
 * Pure. Says what happened and, when it did not go public, the first thing to do about it.
 */

import type { PublishGateId } from './gates'

export const GATE_LABEL: Record<PublishGateId, string> = {
  thumbnail_9x16_verified: '9:16 封面已核',
  title_matches_footage: '标题对得上画面',
  best_frame_in_first_second: '最好的一帧在第一秒',
  linked_long_video_saved: '已挂关联长视频',
  bgm_not_repeated_in_7_days: '7 天内配乐不重复',
  no_price_on_screen: '画面上没有价格',
  facts_have_website_evidence: '事实都能在官网找到',
}

const STAGING_REASON: Record<string, string> = {
  channel_not_configured: '这个客户没绑 YouTube 频道',
  work_order_not_approved: '这条片不在可发状态，或找不到成片文件',
  already_staged: '这条片有一次上传没结束（或传上去了没确认），不重复传，要人去 YouTube 工作室看一眼',
  channel_mismatch: '授权的谷歌账号管不了这个频道，要频道主人重新授权',
  readback_mismatch: '传上去后读回不是私享或频道不对，要人去 YouTube 工作室看一眼',
  staging_error: '上传出错（网络、额度或授权过期）',
  preflight_error: '上传前读资料出错',
  outlet_not_connected: 'YouTube 授权断了（频道还绑着，但没有对得上的有效授权），没传；要频道主人重新授权',
}

const PUBLIC_REASON: Record<string, string> = {
  authorization_invalid: '这次点击的授权无效（用过了或超过 30 分钟），没发',
  video_not_staged: '没找到这条片的私享上传，没发',
  channel_config_changed: '点击之后频道设置改过，没发',
  channel_mismatch: '授权的谷歌账号管不了这个频道，没发；要频道主人重新授权',
  video_not_found: 'YouTube 上找不到这条私享视频，没发',
  video_on_other_channel: '这条视频在别的频道上，没发',
  already_public: '这条在 YouTube 上已经是公开',
  thumbnail_missing: 'YouTube 还没生成封面（还在处理），没发；这条现在没有单独重发 YouTube 的入口，找技术窗口',
  status_unknown: '已提交改公开，但读回不是公开——去 YouTube 工作室看这条现在是什么状态',
  update_failed: 'YouTube 拒绝了改公开，没发',
  public_step_error: '后台出错，没发',
  go_public_error: '后台出错，没发',
  queue_failed: 'Facebook 照常；YouTube 这一下没排上（后台队列出错），没发——找技术窗口用这次点击补发',
  click_not_found: '后台核对不到这次点击的记录（或这条已被别的请求接手），没传也没发',
  click_expired: '这次点击过了 30 分钟才轮到后台处理，授权已过期，没传也没发',
  not_staged: '这条还没私享上传，YouTube 没发（要先私享上传、在 YouTube 工作室挂好纪录片，再点公开）；Facebook 照常',
  outlet_not_connected: 'Facebook 照常；YouTube 授权断了（频道还绑着，但没有对得上的有效授权），没发——要频道主人重新授权',
  scheduled_no_click: '这条到点自动公开了 Facebook，但它不是从周卡「同意这一周」批的（或批的时候 YouTube 没接上），YouTube 不跟着发',
}

export interface ReceiptLike {
  stage: string
  status: string
  reason: string | null
  detail: Record<string, unknown> | null
}

/**
 * The gate labels read as the thing that must hold (「标题对得上画面」), so each is quoted and the line says how many
 * did NOT hold — never 「检查没过：标题对得上画面」, which reads as if the title did match.
 */
function blockingText(detail: Record<string, unknown> | null): string {
  const blocking = Array.isArray(detail?.['blockingGates']) ? (detail!['blockingGates'] as Array<{ id?: string }>) : []
  const names = blocking.map((b) => GATE_LABEL[b.id as PublishGateId] ?? String(b.id)).filter(Boolean)
  const failed = (all: string) => (names.length > 0 ? `${all}有 ${names.length} 项没过：${names.map((n) => `「${n}」`).join('')}` : `${all}没过`)
  // Checked before any upload: nothing was put on the channel.
  if (detail?.['preflight'] === true) {
    const noDocumentary = rec(detail['documentary'])?.['kind'] === 'none' ? '（也对不上纪录片）' : ''
    return `${failed('上传前检查')}${noDocumentary}，YouTube 没传也没发；Facebook 照常`
  }
  return `${failed('七项检查')}，没发`
}

/** A go-public that rode on the week card's 「同意这一周」 (PM 2026-12-07 「跟」): nobody clicked this film at the hour. */
function isWeekCard(r: ReceiptLike): boolean {
  return r.stage === 'public_step' && r.detail?.['authorizationBasis'] === 'week_card'
}

const WEEK_CARD_REASON: Record<string, string> = {
  click_not_found: '到点后台核对不到周卡授权的记录，YouTube 没跟着发；Facebook 照常',
  click_expired: '到点后排队超过 30 分钟才轮到 YouTube，授权过期，没跟着发；Facebook 照常',
  queue_failed: 'Facebook 照常；到点 YouTube 没排上（后台队列出错），没跟着发——找技术窗口',
}

/** The week-card wording where the click wording would mislead (「再点公开」 has no meaning at the hour). */
function weekCardText(r: ReceiptLike): string | null {
  if (r.status === 'published') return '到点跟着 Facebook 公开了，YouTube 读回确认是公开'
  if (r.reason === 'not_staged') {
    const inner = notStagedText(r.detail)
    return inner === PUBLIC_REASON['not_staged'] ? '到点时这条还没私享上传，YouTube 没跟着发；Facebook 照常' : `到点 YouTube 没跟着发：${inner}`
  }
  if (r.reason === 'gates_not_passed') return `到点再核：${blockingText(r.detail).replace(/，没发$/, '')}，YouTube 没跟着发；Facebook 照常`
  return (r.reason && WEEK_CARD_REASON[r.reason]) || null
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

const NO_DOCUMENTARY: Record<string, string> = {
  no_documentaries: '这个客户还没有挂在 YouTube 上的纪录片',
  no_place_in_title: '片名里没有有纪录片的城市',
  ambiguous_place: '片名里的城市对上了不止一集纪录片，系统不替人挑',
}

/** Staging stopped because no documentary episode fits this film's title. */
function noDocumentaryText(detail: Record<string, unknown> | null): string {
  const d = rec(detail?.['documentary'])
  const why = (typeof d?.['reason'] === 'string' && NO_DOCUMENTARY[d['reason']]) || '对不上纪录片'
  const places = Array.isArray(d?.['places']) ? (d!['places'] as unknown[]).filter((p) => typeof p === 'string') : []
  const list = places.length > 0 ? `（有纪录片的：${places.join('、')}）` : ''
  return `对不上纪录片：${why}${list}，YouTube 不传也不发；Facebook 照常`
}

/** A private copy: still waiting for its documentary link in Studio, or linked and waiting for the click. */
function stagedText(detail: Record<string, unknown> | null): string {
  if (rec(detail?.['long_video_link'])) return '已私享上传，纪录片已挂好，等点公开'
  const episode = rec(detail?.['documentary'])
  if (typeof episode?.['key'] === 'string') return `已私享上传，等在 YouTube 工作室挂纪录片 ${episode['key']}；挂好前不能公开`
  return '已私享上传，还没公开'
}

/**
 * A click found no private copy. When the film's own upload attempt says why (stopped before upload, still
 * uploading, failed), that reason is the answer; the generic line is only for a film never sent to upload.
 */
function notStagedText(detail: Record<string, unknown> | null): string {
  const staging = rec(detail?.['staging'])
  const status = typeof staging?.['status'] === 'string' ? staging['status'] : null
  if (!staging || !status || status === 'staged') return PUBLIC_REASON['not_staged']
  if (status === 'pending') return '私享上传还没传完，这次点公开 YouTube 没发；Facebook 照常'
  const inner = receiptText({ stage: 'staging', status, reason: typeof staging['reason'] === 'string' ? staging['reason'] : null, detail: rec(staging['detail']) })
  return inner.includes('Facebook') ? inner : `${inner}；Facebook 照常`
}

export function receiptText(r: ReceiptLike): string {
  const weekCard = isWeekCard(r) ? weekCardText(r) : null
  if (weekCard) return weekCard
  if (r.status === 'published') return '已公开，YouTube 读回确认是公开'
  if (r.reason === 'not_staged') return notStagedText(r.detail)
  if (r.status === 'staged') return stagedText(r.detail)
  if (r.reason === 'no_matching_documentary') return noDocumentaryText(r.detail)
  if (r.status === 'pending') return '正在私享上传'
  if (r.status === 'dry_run_ok') return '演练通过（没发）'
  if (r.reason === 'gates_not_passed') return blockingText(r.detail)
  if (r.reason === 'staging_not_ready') {
    const why = typeof r.detail?.['stagingReason'] === 'string' ? STAGING_REASON[r.detail['stagingReason'] as string] : undefined
    return `私享上传没成：${why ?? '原因见回执'}，没发`
  }
  const table = r.stage === 'staging' ? STAGING_REASON : PUBLIC_REASON
  return (r.reason && table[r.reason]) || `没发（${r.reason ?? r.status}）`
}
