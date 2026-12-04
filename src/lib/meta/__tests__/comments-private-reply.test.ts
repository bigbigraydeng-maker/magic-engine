/**
 * Private replies and the "has the Page already replied" read.
 *
 * Both run the REAL functions over a stubbed network, so the test sees the
 * request that would actually leave the building. The old private-reply call
 * went to /{comment-id}/private_replies and never delivered a message; nothing
 * caught it because every test replaced the function itself.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchCommentParentId, fetchPostCommentsResult, pageHasReplied, sendPrivateReply } from '../comments'

const TOKEN = 'EAAG-secret-page-token/with+odd=chars'
const PAGE = '1616575215312482'
const COMMENT = '1616575215312482_9988776655'

function respond(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return vi.fn().mockResolvedValue(new Response(text, { status }))
}

/** A plain read: the only thing passed along with the URL is the timeout signal. No method, no body. */
function isRead(init: unknown): boolean {
  if (typeof init !== 'object' || init === null) return false
  return Object.keys(init).join(',') === 'signal'
}

function sentRequest(fetchMock: ReturnType<typeof vi.fn>): { url: URL; init: RequestInit; json: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  return { url: new URL(url), init, json: JSON.parse(String(init.body)) as Record<string, unknown> }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('sendPrivateReply', () => {
  it('posts to the Page messages edge with the comment as the recipient', async () => {
    const fetchMock = respond(200, { recipient_id: 'psid-1', message_id: 'm_1' })
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)

    expect(result).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const { url, init, json } = sentRequest(fetchMock)
    expect(url.origin).toBe('https://graph.facebook.com')
    expect(url.pathname.endsWith(`/${PAGE}/messages`)).toBe(true)
    expect(url.pathname).not.toContain('private_replies')
    expect(url.searchParams.get('access_token')).toBe(TOKEN)
    expect(init.method).toBe('POST')
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json')
    expect(json).toEqual({
      recipient: { comment_id: COMMENT },
      message: { text: 'Hello there' },
      messaging_type: 'RESPONSE',
    })
  })

  it('a refusal comes back as a short reason with the Graph codes and without the token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const graphError = {
      error: {
        message: `(#10) This message is sent outside of allowed window. Request: /messages?access_token=${TOKEN}`,
        type: 'OAuthException',
        code: 10,
        error_subcode: 2018278,
      },
    }
    vi.stubGlobal('fetch', respond(400, graphError))

    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('HTTP 400')
    expect(result.error).toContain('code 10')
    expect(result.error).toContain('subcode 2018278')
    expect(result.error).toContain('OAuthException')
    expect(result.error).toContain('outside of allowed window')
    expect(result.error).not.toContain(TOKEN)
    expect(result.error).not.toContain(encodeURIComponent(TOKEN))
    expect(result.error.length).toBeLessThan(320)
    // What reaches the server log is the same scrubbed line.
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN)
    expect(JSON.stringify(log.mock.calls)).not.toContain(encodeURIComponent(TOKEN))
  })

  it('a network failure that quotes the request URL still does not leak the token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failingUrl = `https://graph.facebook.com/v21.0/${PAGE}/messages?access_token=${encodeURIComponent(TOKEN)}`
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`request to ${failingUrl} failed, reason: ECONNRESET`)))

    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('network')
    expect(result.error).toContain('ECONNRESET')
    expect(result.error).not.toContain(TOKEN)
    expect(result.error).not.toContain(encodeURIComponent(TOKEN))
    expect(JSON.stringify(log.mock.calls)).not.toContain(encodeURIComponent(TOKEN))
  })

  it('a body that is not Graph JSON is reported by status and its first characters', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(502, `<html>Bad Gateway ${'x'.repeat(500)}</html>`))
    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.startsWith('HTTP 502: <html>Bad Gateway')).toBe(true)
    expect(result.error.length).toBeLessThan(240)
  })

  it('an error body on a 200 is still a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(200, { error: { message: 'nope', code: 551 } }))
    expect(await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)).toEqual({
      ok: false,
      error: 'HTTP 200 code 551: nope | text 11 chars',
    })
  })

  // 2026-12-01: the first real price message was refused with nothing but
  // "(#100) Invalid parameter" on record, so nobody could tell "this person
  // cannot be messaged" from "this message was not accepted".
  it('keeps whatever else Meta said about a refusal, and how long the refused message was', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const graphError = {
      error: {
        message: '(#100) Invalid parameter',
        type: 'OAuthException',
        code: 100,
        error_subcode: 1893060,
        error_user_title: 'Message not sent',
        error_user_msg: `This message could not be delivered.\n  Request: /messages?access_token=${TOKEN}`,
        error_data: { blame_field_specs: [['message', 'text']], url: `https://graph.facebook.com/x?access_token=${encodeURIComponent(TOKEN)}` },
        is_transient: false,
        fbtrace_id: 'AbC123xyz',
      },
    }
    vi.stubGlobal('fetch', respond(400, graphError))

    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)

    expect(result).toEqual({
      ok: false,
      error: [
        'HTTP 400 code 100 subcode 1893060 OAuthException: (#100) Invalid parameter',
        'user_title: Message not sent',
        'user_msg: This message could not be delivered. Request: /messages?access_token=[token]',
        'data: {"blame_field_specs":[["message","text"]],"url":"https://graph.facebook.com/x?access_token=[token]"}',
        'transient: false',
        'trace: AbC123xyz',
        'text 11 chars',
      ].join(' | '),
    })
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN)
    expect(JSON.stringify(log.mock.calls)).not.toContain(encodeURIComponent(TOKEN))
  })

  it('the length on record is the length of the message that was refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(400, { error: { message: 'Invalid parameter', code: 100 } }))
    const result = await sendPrivateReply(COMMENT, 'x'.repeat(331), PAGE, TOKEN)
    expect(result).toEqual({ ok: false, error: 'HTTP 400 code 100: Invalid parameter | text 331 chars' })
  })

  it('fields Meta left out, sent empty, or sent as null add nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const graphError = {
      error: { message: 'nope', code: 551, error_user_title: '  ', error_user_msg: '', error_data: null, fbtrace_id: '' },
    }
    vi.stubGlobal('fetch', respond(400, graphError))
    expect(await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)).toEqual({
      ok: false,
      error: 'HTTP 400 code 551: nope | text 11 chars',
    })
  })

  it('a long explanation is cut piece by piece, so the record stays bounded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const graphError = {
      error: {
        message: 'm'.repeat(900),
        code: 100,
        error_user_title: 't'.repeat(900),
        error_user_msg: 'u'.repeat(900),
        error_data: { details: 'd'.repeat(900) },
        fbtrace_id: 'f'.repeat(900),
      },
    }
    vi.stubGlobal('fetch', respond(400, graphError))
    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)
    expect(result.ok).toBe(false)
    if (result.ok) return
    const pieces = result.error.split(' | ')
    expect(pieces).toEqual([
      `HTTP 400 code 100: ${'m'.repeat(200)}`,
      `user_title: ${'t'.repeat(120)}`,
      `user_msg: ${'u'.repeat(240)}`,
      `data: ${'{"details":"'}${'d'.repeat(240 - '{"details":"'.length)}`,
      `trace: ${'f'.repeat(40)}`,
      'text 11 chars',
    ])
    expect(result.error.length).toBeLessThan(950)
  })

  it('the token is removed before a piece is cut, so a cut can never leave part of it behind', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const graphError = {
      error: {
        message: 'Invalid parameter',
        type: `OAuthException ${TOKEN}`,
        code: 100,
        // The bare token sits across each piece's cutting point.
        error_user_title: `${'t'.repeat(110)}${TOKEN} after`,
        error_user_msg: `${'u'.repeat(230)}${TOKEN} after`,
        error_data: { note: `${'d'.repeat(225)}${TOKEN}` },
        fbtrace_id: TOKEN,
      },
    }
    vi.stubGlobal('fetch', respond(400, graphError))

    const result = await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)

    expect(result).toEqual({
      ok: false,
      error: [
        'HTTP 400 code 100 OAuthException [token]: Invalid parameter',
        `user_title: ${'t'.repeat(110)}[token] af`,
        `user_msg: ${'u'.repeat(230)}[token] af`,
        `data: {"note":"${'d'.repeat(225)}[token`,
        'trace: [token]',
        'text 11 chars',
      ].join(' | '),
    })
    if (result.ok) return
    for (const leaked of [TOKEN, encodeURIComponent(TOKEN), 'EAAG', 'secret-page-token']) {
      expect(result.error).not.toContain(leaked)
      expect(JSON.stringify(log.mock.calls)).not.toContain(leaked)
    }
  })

  it('an error that is not an object is still reported, without the extra pieces', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(400, { error: 'unsupported' }))
    expect(await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)).toEqual({
      ok: false,
      error: 'HTTP 400: {"error":"unsupported"} | text 11 chars',
    })
  })
})

describe('pageHasReplied', () => {
  const replies = (data: unknown[], next?: string) => ({ data, ...(next ? { paging: { next } } : {}) })

  it('reads the replies under the comment', async () => {
    const fetchMock = respond(200, replies([]))
    vi.stubGlobal('fetch', fetchMock)
    await pageHasReplied(COMMENT, PAGE, TOKEN)
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname.endsWith(`/${COMMENT}/comments`)).toBe(true)
    expect(url.searchParams.get('fields')).toBe('id,from')
    expect(isRead(fetchMock.mock.calls[0][1])).toBe(true)
  })

  it('true when a reply was written by the Page', async () => {
    vi.stubGlobal('fetch', respond(200, replies([{ id: 'r1', from: { id: 'person-1' } }, { id: 'r2', from: { id: PAGE } }])))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBe(true)
  })

  it('false when there are no replies, or every reply has a known author that is not the Page', async () => {
    vi.stubGlobal('fetch', respond(200, replies([])))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBe(false)
    vi.stubGlobal('fetch', respond(200, replies([{ id: 'r1', from: { id: 'person-1' } }])))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBe(false)
  })

  it('null when a reply came back without its author: it may be ours', async () => {
    vi.stubGlobal('fetch', respond(200, replies([{ id: 'r1' }])))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
  })

  it('null when there are more replies than one page and none of ours so far', async () => {
    vi.stubGlobal('fetch', respond(200, replies([{ id: 'r1', from: { id: 'person-1' } }], 'https://graph.facebook.com/next')))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
  })

  it('null when the read fails, and the log line has no token in it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(400, { error: { message: 'Unsupported get request', code: 100, error_subcode: 33 } }))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`ECONNRESET access_token=${TOKEN}`)))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    vi.stubGlobal('fetch', respond(200, 'not json'))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    vi.stubGlobal('fetch', respond(200, { nothing: true }))
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN)
  })
})

describe('telling a reply under another comment from a top-level comment', () => {
  const listed = {
    data: [
      { id: 'c-top', message: 'How much?', created_time: '2026-11-29T00:00:00Z' },
      { id: 'c-reply', message: 'Thanks!', created_time: '2026-11-29T01:00:00Z', parent: { id: 'c-top' } },
    ],
  }

  it('when asked to, the comment list asks Meta for each comment\'s parent and carries it', async () => {
    const fetchMock = respond(200, listed)
    vi.stubGlobal('fetch', fetchMock)
    const result = await fetchPostCommentsResult(`${PAGE}_post-1`, PAGE, TOKEN, 100, { withParent: true })
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('fields')).toBe('id,message,created_time,from,parent')
    expect(result.ok && result.comments.map((c) => [c.commentId, c.parentId])).toEqual([['c-top', null], ['c-reply', 'c-top']])
  })

  it('when not asked to, the request is the one it has always been: no parent field', async () => {
    for (const call of [
      () => fetchPostCommentsResult(`${PAGE}_post-1`, PAGE, TOKEN),
      () => fetchPostCommentsResult(`${PAGE}_post-1`, PAGE, TOKEN, 100),
      () => fetchPostCommentsResult(`${PAGE}_post-1`, PAGE, TOKEN, 100, { withParent: false }),
    ]) {
      const fetchMock = respond(200, listed)
      vi.stubGlobal('fetch', fetchMock)
      await call()
      const url = new URL(String(fetchMock.mock.calls[0][0]))
      expect(url.searchParams.get('fields')).toBe('id,message,created_time,from')
      expect(url.searchParams.get('filter')).toBe('stream')
      expect(url.searchParams.get('order')).toBe('reverse_chronological')
    }
  })

  it('looks one comment up: the parent id for a reply, null for a top-level comment', async () => {
    const fetchMock = respond(200, { id: COMMENT, parent: { id: 'parent-1' } })
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBe('parent-1')
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname.endsWith(`/${COMMENT}`)).toBe(true)
    expect(url.searchParams.get('fields')).toBe('id,parent')
    expect(isRead(fetchMock.mock.calls[0][1])).toBe(true)

    vi.stubGlobal('fetch', respond(200, { id: COMMENT }))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeNull()
  })

  it('undefined when it cannot tell, and the log line has no token in it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', respond(400, { error: { message: 'Unsupported get request', code: 100, error_subcode: 33 } }))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`ECONNRESET access_token=${TOKEN}`)))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    vi.stubGlobal('fetch', respond(200, 'not json'))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    // An answer that is not this comment must not read as "top-level".
    vi.stubGlobal('fetch', respond(200, {}))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    vi.stubGlobal('fetch', respond(200, { error: { message: 'nope', code: 1 } }))
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN)
  })
})

describe('a lookup that hangs is given up after 15 seconds and counts as "cannot tell"', () => {
  const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')

  /** The 15-second timer, in the test's hands: `expire()` is the moment it runs out. */
  function timer() {
    const controller = new AbortController()
    const requested = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
    return { requested, signal: controller.signal, expire: () => controller.abort(timedOut()) }
  }

  /**
   * A network that never answers. Like the real fetch, the only way out is the
   * signal it was given; called without one, it fails the test at once.
   */
  function hangingFetch() {
    return vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) throw new Error('fetch was called without a timeout signal')
      signal.addEventListener('abort', () => reject(signal.reason))
    }))
  }

  it('pageHasReplied: null once the 15 seconds are up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const clock = timer()
    const fetchMock = hangingFetch()
    vi.stubGlobal('fetch', fetchMock)

    let settled: boolean | null | 'pending' = 'pending'
    const pending = pageHasReplied(COMMENT, PAGE, TOKEN).then((v) => { settled = v; return v })
    await Promise.resolve()
    expect(settled).toBe('pending')
    clock.expire()

    expect(await pending).toBeNull()
    expect(clock.requested).toHaveBeenCalledTimes(1)
    expect(clock.requested).toHaveBeenCalledWith(15_000)
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(clock.signal)
  })

  it('the parent lookup: undefined once the 15 seconds are up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const clock = timer()
    const fetchMock = hangingFetch()
    vi.stubGlobal('fetch', fetchMock)

    let settled: string | null | undefined = 'pending'
    const pending = fetchCommentParentId(COMMENT, TOKEN).then((v) => { settled = v; return v })
    await Promise.resolve()
    expect(settled).toBe('pending')
    clock.expire()

    expect(await pending).toBeUndefined()
    expect(clock.requested).toHaveBeenCalledTimes(1)
    expect(clock.requested).toHaveBeenCalledWith(15_000)
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(clock.signal)
  })

  it('a fetch that rejects with the timeout error gives the same answers, with no token in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rejecting = () => vi.fn().mockRejectedValue(new DOMException(`timeout access_token=${TOKEN}`, 'TimeoutError'))
    vi.stubGlobal('fetch', rejecting())
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    vi.stubGlobal('fetch', rejecting())
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN)
  })

  it('a timeout while the answer is still being read is "cannot tell" too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const halfRead = () => vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(timedOut()) })
    vi.stubGlobal('fetch', halfRead())
    expect(await pageHasReplied(COMMENT, PAGE, TOKEN)).toBeNull()
    vi.stubGlobal('fetch', halfRead())
    expect(await fetchCommentParentId(COMMENT, TOKEN)).toBeUndefined()
  })

  it('the real timer is asked for: every lookup carries a live AbortSignal', async () => {
    for (const lookup of [() => pageHasReplied(COMMENT, PAGE, TOKEN), () => fetchCommentParentId(COMMENT, TOKEN)]) {
      const fetchMock = respond(200, { id: COMMENT, data: [] })
      vi.stubGlobal('fetch', fetchMock)
      await lookup()
      const signal = fetchMock.mock.calls[0][1]?.signal
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal.aborted).toBe(false)
    }
  })
})
