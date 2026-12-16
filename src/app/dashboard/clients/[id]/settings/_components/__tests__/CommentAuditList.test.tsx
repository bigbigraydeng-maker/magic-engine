/**
 * 审计列表里的「演练」行。
 *
 * 演练只是把机器打算怎么回记在这一行上，什么都没发。列表原来只要这一行有公开回复的
 * 文字就画成「已经回了」的样子 —— 演练行那样画，运营会以为客人已经收到，就不去回了。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { CommentAuditList } from '../CommentAuditList'

const CLIENT_ID = 'c0000000-0000-0000-0000-00000000test'

function row(over: Record<string, unknown>) {
  return {
    id: 'row-1',
    category: 'question',
    comment_text: 'How much is this tour?',
    author_name: null,
    public_reply_text: null,
    private_reply_text: null,
    private_reply_sent: false,
    hidden: false,
    reply_status: 'pending',
    needs_human: true,
    guardrail_flags: [],
    reply_source: 'fallback',
    created_at: '2026-11-29T00:00:00Z',
    ...over,
  }
}

function mockRows(rows: Array<Record<string, unknown>>) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ engagements: rows }) }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('CommentAuditList 演练行', () => {
  it('写明还没发出去，公开回复和私信两段都看得到', async () => {
    mockRows([row({
      public_reply_text: 'PUBLIC-PLAN',
      private_reply_text: 'PRIVATE-PLAN',
      guardrail_flags: ['not_greeting_or_faq', 'auto_answer_dry_run'],
    })])
    render(<CommentAuditList clientId={CLIENT_ID} />)

    expect(await screen.findByText('演练：机器打算这样回，还没发出去')).toBeInTheDocument()
    expect(screen.getByText('公开回复：PUBLIC-PLAN')).toBeInTheDocument()
    expect(screen.getByText('私信：PRIVATE-PLAN')).toBeInTheDocument()
    // 不能再画成「↳ 已回复」的样子，也不能出现「已私信」。
    expect(screen.queryByText(/↳/)).not.toBeInTheDocument()
    expect(screen.queryByText(/已私信/)).not.toBeInTheDocument()
  })

  it('演练行带着按团目录起的草稿时，草稿照旧可以由人发，私信那段单独列出', async () => {
    mockRows([row({
      public_reply_text: 'CATALOG-DRAFT',
      private_reply_text: 'PRIVATE-PLAN',
      reply_source: 'catalog_draft',
      guardrail_flags: ['tour_draft', 'tour:Example Tour', 'auto_answer_dry_run'],
    })])
    render(<CommentAuditList clientId={CLIENT_ID} />)

    expect(await screen.findByRole('button', { name: '发到 Facebook' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('CATALOG-DRAFT')).toBeInTheDocument()
    expect(screen.getByText('私信：PRIVATE-PLAN')).toBeInTheDocument()
    expect(screen.queryByText('公开回复：CATALOG-DRAFT')).not.toBeInTheDocument()
  })

  it('真发出去的行照旧显示成已回复', async () => {
    mockRows([row({
      public_reply_text: 'SENT-REPLY',
      private_reply_text: 'SENT-DM',
      private_reply_sent: true,
      reply_status: 'replied',
      needs_human: false,
      guardrail_flags: ['auto_answer'],
    })])
    render(<CommentAuditList clientId={CLIENT_ID} />)

    expect(await screen.findByText(/↳ SENT-REPLY/)).toBeInTheDocument()
    expect(screen.getByText(/· 已私信/)).toBeInTheDocument()
    expect(screen.queryByText('演练：机器打算这样回，还没发出去')).not.toBeInTheDocument()
  })
})
