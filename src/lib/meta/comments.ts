/**
 * Meta Graph API — Page comment read/reply/hide/private-reply.
 *
 * Mirrors the style of meta/client.ts: thin fetch wrappers, graceful failure
 * (return null / false and log rather than throw), Page access token passed in.
 *
 * Requires a Page Access Token with pages_read_engagement + pages_read_user_content
 * (reading comments other people wrote) and pages_manage_engagement (reply/hide).
 * Without pages_read_user_content Graph answers #10 on every such read.
 * Private replies additionally require pages_messaging and only work within
 * 7 days of the comment, once per comment. They are sent through the Page's
 * /messages edge (see sendPrivateReply), not through the comment.
 */

import { GRAPH_BASE } from './graph-base'

export interface PageComment {
  commentId: string
  postId: string
  message: string
  fromId: string | null
  fromName: string | null
  createdAt: string
  /** True when this comment was written by the Page itself (skip — avoids reply loops). */
  isFromPage: boolean
  /** The comment this one replies to. Null / absent for a top-level comment on the post. */
  parentId?: string | null
}

interface RawComment {
  id: string
  message?: string
  created_time?: string
  from?: { id?: string; name?: string }
  parent?: { id?: string }
}

function toPageComment(raw: RawComment, postId: string, pageId: string): PageComment {
  const fromId = raw.from?.id ?? null
  return {
    commentId: raw.id,
    postId,
    message: raw.message ?? '',
    fromId,
    fromName: raw.from?.name ?? null,
    createdAt: raw.created_time ?? new Date().toISOString(),
    isFromPage: fromId === pageId,
    parentId: typeof raw.parent?.id === 'string' ? raw.parent.id : null,
  }
}

/**
 * Why a comment read failed, in the only terms that matter to the caller:
 * is calling again next run capable of a different answer?
 *
 *   permission_denied  — the token may not read other people's comments here
 *                        (Graph #10 / #200). Needs a human to widen the scope.
 *   object_gone        — deleted, or invisible to this token (Graph #100/33).
 *   deprecated_object  — Graph has no endpoint for this object any more (#12).
 *                        Legacy "status" objects; there is no replacement call.
 *   token_invalid      — token expired / revoked (#190). Page-wide, not per-post.
 *   transient          — rate limit, 5xx, network. Retrying is the right move.
 */
export type CommentFetchFailureReason =
  | 'permission_denied'
  | 'object_gone'
  | 'deprecated_object'
  | 'token_invalid'
  | 'transient'

export interface CommentFetchFailure {
  reason: CommentFetchFailureReason
  /** Graph `error.code`, null when the body was not Graph JSON. */
  code: number | null
  /** Graph `error.error_subcode`, null when absent. */
  subcode: number | null
  message: string
  /** true = worth calling again next run; false = nothing changes until a human/config does. */
  transient: boolean
}

export type CommentFetchResult =
  | { ok: true; comments: PageComment[] }
  | { ok: false; failure: CommentFetchFailure }

interface GraphErrorBody {
  error?: {
    message?: string
    code?: number
    error_subcode?: number
    type?: string
    /** Meta's own explanation of a refusal, when it sends one. `message` is often only "Invalid parameter". */
    error_user_title?: string
    error_user_msg?: string
    error_data?: unknown
    is_transient?: boolean
    fbtrace_id?: string
  }
}

function reasonFor(
  code: number | null,
  subcode: number | null,
  message: string,
): CommentFetchFailureReason {
  if (code === 190) return 'token_invalid'
  if (code === 10 || code === 200) return 'permission_denied'
  if (code === 12) return 'deprecated_object'
  if (code === 100) {
    // #100/33 is Meta's single answer for "deleted" and "your token cannot see
    // it" — indistinguishable from outside, and a dead end either way.
    return subcode === 33 || /does not exist/i.test(message) ? 'object_gone' : 'transient'
  }
  return 'transient'
}

/**
 * Turn a Graph error body into a verdict. Exported for tests — the whole
 * retry/skip decision hangs on this, so it must be checkable without a network.
 *
 * Unrecognised shapes fall through to 'transient': over-retrying a handful of
 * posts is cheap, permanently skipping a post that would have worked is not.
 */
export function classifyCommentFetchError(rawBody: string): CommentFetchFailure {
  let parsed: GraphErrorBody | null = null
  try {
    parsed = JSON.parse(rawBody) as GraphErrorBody
  } catch {
    parsed = null
  }
  const err = parsed?.error
  const code = typeof err?.code === 'number' ? err.code : null
  const subcode = typeof err?.error_subcode === 'number' ? err.error_subcode : null
  const message = err?.message ?? rawBody.slice(0, 200)
  const reason = reasonFor(code, subcode, message)
  return { reason, code, subcode, message, transient: reason === 'transient' }
}

/**
 * Fetch comments on a single post, newest first — telling the caller WHY a read
 * failed instead of flattening every failure into an empty list.
 *
 * `postId` must be the id Graph accepts on the /comments edge: for a Page feed
 * post that is the full `<page_id>_<post_id>` form. Passing the bare suffix
 * makes Graph resolve it as a legacy singular status object and answer #12.
 *
 * `pageId` is used only to mark self-authored comments (isFromPage).
 *
 * `withParent` also asks for each comment's `parent`, which tells a reply
 * under another comment from a top-level comment. It is asked for only by the
 * callers that need it (the auto-answer modes), so every other read stays the
 * request it has always been.
 */
export async function fetchPostCommentsResult(
  postId: string,
  pageId: string,
  pageAccessToken: string,
  limit = 50,
  options: { withParent?: boolean } = {},
): Promise<CommentFetchResult> {
  const params = new URLSearchParams({
    fields: options.withParent ? 'id,message,created_time,from,parent' : 'id,message,created_time,from',
    // 'stream' returns ALL comments (top-level + nested replies + comments that
    // arrived via paid/boosted delivery), whereas the default 'toplevel' hides
    // most of them on a boosted post/Reel.
    filter: 'stream',
    order: 'reverse_chronological',
    limit: String(limit),
    access_token: pageAccessToken,
  })
  const url = `${GRAPH_BASE}/${postId}/comments?${params.toString()}`

  let res: Response
  try {
    res = await fetch(url)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[meta/comments] fetchPostComments error:', message)
    return { ok: false, failure: { reason: 'transient', code: null, subcode: null, message, transient: true } }
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const failure = classifyCommentFetchError(body)
    // Keep the old log prefix (ops greps for it) but say which kind of failure
    // it is — a 400 that repeats hourly and a 400 we will never retry are not
    // the same event, and the old line could not tell them apart.
    console.error(
      `[meta/comments] fetchPostComments HTTP ${res.status} post=${postId} reason=${failure.reason}:`,
      failure.message.slice(0, 200),
    )
    return { ok: false, failure }
  }

  const json = (await res.json()) as { data?: RawComment[] }
  return { ok: true, comments: (json.data ?? []).map((c) => toPageComment(c, postId, pageId)) }
}

/**
 * Post a public reply nested under a comment.
 * Returns the new reply's comment id, or null on failure.
 */
export async function replyToComment(
  commentId: string,
  message: string,
  pageAccessToken: string,
): Promise<string | null> {
  const url = `${GRAPH_BASE}/${commentId}/comments`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message, access_token: pageAccessToken }).toString(),
    })
  } catch (err) {
    console.error('[meta/comments] replyToComment error:', err)
    return null
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[meta/comments] replyToComment HTTP ${res.status}:`, body.slice(0, 300))
    return null
  }

  const json = (await res.json()) as { id?: string }
  return json.id ?? null
}

/** Remove the access token from text that is about to be logged or stored. */
function withoutToken(text: string, pageAccessToken: string): string {
  let out = text
  if (pageAccessToken.length > 0) {
    out = out.split(pageAccessToken).join('[token]').split(encodeURIComponent(pageAccessToken)).join('[token]')
  }
  return out.replace(/access_token=[^&\s"']+/gi, 'access_token=[token]')
}

/** One line, no token, at most `max` characters. Scrub before cutting: a cut through the middle of the token would leave a piece no pattern matches. */
function scrubbedLine(text: string, pageAccessToken: string, max: number): string {
  return withoutToken(text, pageAccessToken).replace(/\s+/g, ' ').trim().slice(0, max)
}

/**
 * Whatever else Meta said about a refusal, each as a labelled piece. Only the
 * fields Meta sent appear. Kept because `message` alone is often no more than
 * "Invalid parameter", which cannot tell "this person cannot be messaged" from
 * "this message was not accepted".
 */
function graphFailureDetail(err: NonNullable<GraphErrorBody['error']>, pageAccessToken: string): string[] {
  const detail: string[] = []
  if (typeof err.error_user_title === 'string' && err.error_user_title.trim() !== '') {
    detail.push(`user_title: ${scrubbedLine(err.error_user_title, pageAccessToken, 120)}`)
  }
  if (typeof err.error_user_msg === 'string' && err.error_user_msg.trim() !== '') {
    detail.push(`user_msg: ${scrubbedLine(err.error_user_msg, pageAccessToken, 240)}`)
  }
  if (err.error_data !== undefined && err.error_data !== null) {
    const data = typeof err.error_data === 'string' ? err.error_data : JSON.stringify(err.error_data)
    if (data.trim() !== '') detail.push(`data: ${scrubbedLine(data, pageAccessToken, 240)}`)
  }
  if (typeof err.is_transient === 'boolean') detail.push(`transient: ${err.is_transient}`)
  if (typeof err.fbtrace_id === 'string' && err.fbtrace_id.trim() !== '') {
    detail.push(`trace: ${scrubbedLine(err.fbtrace_id, pageAccessToken, 40)}`)
  }
  return detail
}

/**
 * A token-free line for a failed Graph call: status, Graph code / subcode /
 * type, start of the message, then any further explanation Meta gave.
 */
function graphFailureSummary(status: number, rawBody: string, pageAccessToken: string): string {
  let parsed: GraphErrorBody | null = null
  try {
    parsed = JSON.parse(rawBody) as GraphErrorBody
  } catch {
    parsed = null
  }
  const err = parsed?.error
  const parts = [`HTTP ${status}`]
  if (typeof err?.code === 'number') parts.push(`code ${err.code}`)
  if (typeof err?.error_subcode === 'number') parts.push(`subcode ${err.error_subcode}`)
  if (typeof err?.type === 'string') parts.push(scrubbedLine(err.type, pageAccessToken, 60))
  const message = scrubbedLine(typeof err?.message === 'string' ? err.message : rawBody, pageAccessToken, 200)
  const detail = err && typeof err === 'object' ? graphFailureDetail(err, pageAccessToken) : []
  return [`${parts.join(' ')}: ${message}`, ...detail].join(' | ')
}

export type PrivateReplyResult = { ok: true } | { ok: false; error: string }

/**
 * Send ONE private reply (a Messenger message) to the person who wrote a comment.
 *
 * Meta's rule (Messenger Platform → Private Replies): POST /{PAGE-ID}/messages
 * with `recipient.comment_id`. One private reply per comment, only within 7 days
 * of the comment, and the conversation can continue only after the person
 * replies. The older /{comment-id}/private_replies edge this function used to
 * call never delivered a message.
 *
 * `error` is safe to store and show: it never contains the access token.
 */
export async function sendPrivateReply(
  commentId: string,
  message: string,
  pageId: string,
  pageAccessToken: string,
): Promise<PrivateReplyResult> {
  const url = `${GRAPH_BASE}/${pageId}/messages?access_token=${encodeURIComponent(pageAccessToken)}`
  const payload = {
    recipient: { comment_id: commentId },
    message: { text: message },
    messaging_type: 'RESPONSE',
  }
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    const error = withoutToken(`network: ${err instanceof Error ? err.message : String(err)}`, pageAccessToken).slice(0, 240)
    console.error('[meta/comments] sendPrivateReply error:', error)
    return { ok: false, error }
  }

  const body = await res.text().catch(() => '')
  if (!res.ok || /^\s*\{\s*"error"/.test(body)) {
    // The length of what we tried to send goes on the record too: the row keeps
    // no copy of an unsent message, and "only the long ones are refused" is one
    // of the things a person reading these lines needs to be able to see.
    const error = `${graphFailureSummary(res.status, body, pageAccessToken)} | text ${message.length} chars`
    console.error('[meta/comments] sendPrivateReply failed:', error)
    return { ok: false, error }
  }

  return { ok: true }
}

/**
 * The two single-comment lookups below sit in front of a send. A read that
 * hangs is given up after this long and counts as "cannot tell".
 */
const LOOKUP_TIMEOUT_MS = 15_000

/**
 * The comment this comment replies to.
 *   a string   it is a reply under that comment
 *   null       it is a top-level comment on the post
 *   undefined  we could not find out (the read failed or timed out)
 *
 * For a comment we no longer have the list row of (the backlog replay).
 */
export async function fetchCommentParentId(
  commentId: string,
  pageAccessToken: string,
): Promise<string | null | undefined> {
  const url = `${GRAPH_BASE}/${commentId}?fields=id,parent&access_token=${encodeURIComponent(pageAccessToken)}`
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[meta/comments] fetchCommentParentId error:', withoutToken(message, pageAccessToken))
    return undefined
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('[meta/comments] fetchCommentParentId failed:', graphFailureSummary(res.status, body, pageAccessToken))
    return undefined
  }
  try {
    const json = (await res.json()) as RawComment & { error?: unknown }
    // An answer that is not this comment (an error body, an empty object) tells us nothing.
    if (json.error || typeof json.id !== 'string') return undefined
    return typeof json.parent?.id === 'string' ? json.parent.id : null
  } catch {
    return undefined
  }
}

/**
 * Has the Page already replied under this comment?
 *
 *   true   a reply written by the Page is there
 *   false  every reply (there may be none) has a known author that is not the Page
 *   null   we cannot tell: the read failed or timed out, there are more replies
 *          than one page, or a reply came back without its author
 *
 * Callers treat null as "do not send".
 */
export async function pageHasReplied(
  commentId: string,
  pageId: string,
  pageAccessToken: string,
): Promise<boolean | null> {
  const params = new URLSearchParams({
    fields: 'id,from',
    filter: 'stream',
    limit: '100',
    access_token: pageAccessToken,
  })
  let res: Response
  try {
    res = await fetch(`${GRAPH_BASE}/${commentId}/comments?${params.toString()}`, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[meta/comments] pageHasReplied error:', withoutToken(message, pageAccessToken))
    return null
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error('[meta/comments] pageHasReplied failed:', graphFailureSummary(res.status, body, pageAccessToken))
    return null
  }

  let json: { data?: RawComment[]; paging?: { next?: string } }
  try {
    json = (await res.json()) as { data?: RawComment[]; paging?: { next?: string } }
  } catch {
    return null
  }
  if (!Array.isArray(json.data)) return null
  if (json.data.some((reply) => reply.from?.id === pageId)) return true
  if (json.paging?.next) return null
  return json.data.every((reply) => typeof reply.from?.id === 'string') ? false : null
}

/**
 * Delete a comment we own (e.g. revert an auto-reply from the audit view).
 * Returns true on success.
 */
export async function deleteComment(
  commentId: string,
  pageAccessToken: string,
): Promise<boolean> {
  const url = `${GRAPH_BASE}/${commentId}?access_token=${encodeURIComponent(pageAccessToken)}`
  let res: Response
  try {
    res = await fetch(url, { method: 'DELETE' })
  } catch (err) {
    console.error('[meta/comments] deleteComment error:', err)
    return false
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[meta/comments] deleteComment HTTP ${res.status}:`, body.slice(0, 300))
    return false
  }

  const json = (await res.json()) as { success?: boolean }
  return json.success === true
}

/**
 * Hide (not delete) a comment — used for spam.
 * Returns true on success.
 */
export async function hideComment(
  commentId: string,
  pageAccessToken: string,
): Promise<boolean> {
  const url = `${GRAPH_BASE}/${commentId}`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ is_hidden: 'true', access_token: pageAccessToken }).toString(),
    })
  } catch (err) {
    console.error('[meta/comments] hideComment error:', err)
    return false
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[meta/comments] hideComment HTTP ${res.status}:`, body.slice(0, 300))
    return false
  }

  const json = (await res.json()) as { success?: boolean }
  return json.success === true
}
