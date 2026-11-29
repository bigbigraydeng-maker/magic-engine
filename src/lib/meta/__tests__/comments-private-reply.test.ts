/**
 * Private replies and the "has the Page already replied" read.
 *
 * Both run the REAL functions over a stubbed network, so the test sees the
 * request that would actually leave the building. The old private-reply call
 * went to /{comment-id}/private_replies and never delivered a message; nothing
 * caught it because every test replaced the function itself.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageHasReplied, sendPrivateReply } from '../comments'

const TOKEN = 'EAAG-secret-page-token/with+odd=chars'
const PAGE = '1616575215312482'
const COMMENT = '1616575215312482_9988776655'

function respond(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return vi.fn().mockResolvedValue(new Response(text, { status }))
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
    expect(await sendPrivateReply(COMMENT, 'Hello there', PAGE, TOKEN)).toEqual({ ok: false, error: 'HTTP 200 code 551: nope' })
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
    expect(fetchMock.mock.calls[0][1]).toBeUndefined()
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
