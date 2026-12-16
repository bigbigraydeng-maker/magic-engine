// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PostCallLetterBoard, type PostCallLetter } from '../PostCallLetterBoard'

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))

const CLIENT = 'c1'
const letter = (over: Partial<PostCallLetter> = {}): PostCallLetter => ({
  id: 'l1', contactId: 'g1', contactName: 'Sample Guest', recipient: 'guest@example.com', callStartedAt: '2026-12-08T01:00:00.000Z', draftedAt: '2026-12-08T01:05:00.000Z',
  subject: 'The itinerary we talked about', body: 'Kia ora,\n\nThank you for the call today.\n\nNgā mihi', blocked: null,
  checks: [{ id: 'length', status: 'pass', label: '长度', detail: '' }],
  points: [{ key: 'next_step', value: 'Email the itinerary', quote: 'can you send me the itinerary' }],
  ...over,
})

type Reply = { status: number; json: unknown }
let replies: Record<string, Reply>
let posts: Array<{ url: string; body: Record<string, unknown> }>

beforeEach(() => {
  posts = []
  replies = {}
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> })
    const key = Object.keys(replies).find((k) => url.endsWith(k)) ?? ''
    const r = replies[key] ?? { status: 500, json: {} }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const list = (letters: PostCallLetter[], enabled = true) => { replies['/post-call-letters'] = { status: 200, json: { enabled, letters } } }

describe('PostCallLetterBoard', () => {
  it('shows the stored letter with what was said on the call, and releases it as it stands', async () => {
    list([letter()])
    replies['/release'] = { status: 200, json: { ok: true } }
    render(<PostCallLetterBoard clientId={CLIENT} />)
    expect(await screen.findByText('Sample Guest')).toBeTruthy()
    expect(screen.getByText(/约定的下一步/)).toBeTruthy()
    expect(screen.getByText(/can you send me the itinerary/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '放行这封' }))
    expect(await screen.findByText('已发出。')).toBeTruthy()
    expect(posts).toEqual([{ url: `/api/clients/${CLIENT}/crm/post-call-letters/release`, body: { letterId: 'l1', subject: 'The itinerary we talked about', body: letter().body, expectedRecipient: 'guest@example.com' } }])
    expect(screen.queryByRole('button', { name: '放行这封' })).toBeNull()
  })

  it('an edited letter cannot be released until it is checked again; a failed check keeps it locked', async () => {
    list([letter()])
    replies['/email/compose/check'] = { status: 200, json: { checks: [{ id: 'prices', status: 'fail', label: '价格', detail: '对不上' }] } }
    render(<PostCallLetterBoard clientId={CLIENT} />)
    fireEvent.change(await screen.findByLabelText('正文'), { target: { value: 'New text NZ$1' } })
    const release = screen.getByRole('button', { name: '放行这封' }) as HTMLButtonElement
    expect(release.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }))
    expect(await screen.findByText(/价格：对不上/)).toBeTruthy()
    // Checked as the letter after a call, as its release will be: never as the follow-up to a staff mail.
    expect(posts.find((p) => p.url.endsWith('/email/compose/check'))?.body).toMatchObject({ body: 'New text NZ$1', postCall: true })
    expect(release.disabled).toBe(true)
    expect(posts.every((p) => !p.url.endsWith('/release'))).toBe(true)
  })

  it('a letter the guest no longer qualifies for says why and can only be discarded', async () => {
    list([letter({ blocked: '客人已经订团' })])
    replies['/discard'] = { status: 200, json: { ok: true } }
    render(<PostCallLetterBoard clientId={CLIENT} />)
    expect(await screen.findByText(/现在放行不了：客人已经订团/)).toBeTruthy()
    expect((screen.getByRole('button', { name: '放行这封' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '不发了' }))
    expect(await screen.findByText('已记下：这封不发。')).toBeTruthy()
    expect(posts[0]).toEqual({ url: `/api/clients/${CLIENT}/crm/post-call-letters/discard`, body: { letterId: 'l1' } })
  })

  it('an unknown outcome never invites a second send', async () => {
    list([letter()])
    replies['/release'] = { status: 503, json: { error: '不确定有没有发出去。' } }
    render(<PostCallLetterBoard clientId={CLIENT} />)
    fireEvent.click(await screen.findByRole('button', { name: '放行这封' }))
    expect(await screen.findByText(/先别重发/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '放行这封' })).toBeNull()
  })

  it('says so when there is nothing waiting, and when the switch is off', async () => {
    list([], false)
    render(<PostCallLetterBoard clientId={CLIENT} />)
    expect(await screen.findByText(/现在没有等着放行的信/)).toBeTruthy()
    expect(screen.getByText(/现在是关着的/)).toBeTruthy()
  })

})
