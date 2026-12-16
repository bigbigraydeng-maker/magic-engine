import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { createKernel } from '@/lib/kernel'
import { isUuid } from '@/lib/validation-utils'
import {
  assertMayClick,
  clickerFromSession,
  issueConfirmationCard,
  listConfirmationCards,
} from '@/lib/confirmation-card'
import { parseIssueBody, publicError } from '@/lib/confirmation-card/http'
import { addCreativeListExtrasByRunId } from '@/lib/ads-creative-card/hold-display'
import { pausedDraftResultLines } from '@/lib/ads-strategy/paused-draft-submit'
import { budgetOutcomes, type BudgetCardOutcome } from '@/lib/ads-budget-card/outcome'
import { videoUploadDetailsByRunId, type VideoUploadCardDetail } from '@/lib/ads-strategy/video-upload-card'
import type { AddCreativeCardDetail } from '@/lib/ads-creative-card/display'
import type { ConfirmationCardView } from '@/lib/confirmation-card'
import { loadShadowMatchRates } from '@/lib/confirmation-card/agent-shadow/stats'

type ShownCard = ConfirmationCardView & {
  addCreativeDetail?: AddCreativeCardDetail
  addCreativeStatusChip?: string
  videoUploadDetail?: VideoUploadCardDetail
  budgetOutcome?: BudgetCardOutcome
}

function clickerOf(req: Request, email: string, role: 'admin' | 'client-viewer', allowedClientId: string | null, clientId: string) {
  return clickerFromSession({
    email,
    role,
    allowedClientId,
    clientId,
    agentMarked: req.headers.get('x-me-actor') === 'agent',
  })
}

function refused(status: number, error: string) {
  return NextResponse.json({ error }, { status })
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!isUuid(params.id)) return refused(400, '这个地址不对。')
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) {
    return refused(access.status, access.status === 401 ? '请先登录。' : '你不能看这位客户的确认卡。')
  }
  const clicker = clickerOf(req, access.user.email ?? '', access.role, access.allowedClientId, params.id)
  try {
    const kernel = createKernel(supabaseAdmin)
    const cards = await listConfirmationCards(kernel, params.id, clicker)
    const [draftLines, creativeExtras, videoDetails, outcomes] = await Promise.all([
      pausedDraftResultLines(kernel.supabase, params.id),
      addCreativeListExtrasByRunId(kernel.supabase, params.id),
      videoUploadDetailsByRunId(kernel.supabase, params.id),
      budgetOutcomes(kernel.supabase, params.id, cards),
    ])
    const shown = cards.map((card) => {
      const extra = creativeExtras.get(card.runId)
      const draftLine = draftLines.get(card.runId)
      let merged: ShownCard = draftLine ? { ...card, statusLine: draftLine } : card
      const video = videoDetails.get(card.runId)
      if (video) merged = { ...merged, videoUploadDetail: video }
      if (extra) {
        merged = { ...merged, addCreativeDetail: extra.detail }
        if (extra.statusChip) {
          merged = {
            ...merged,
            addCreativeStatusChip: extra.statusChip,
            statusLine: extra.statusLine ?? merged.statusLine,
          }
        }
      }
      const outcome = outcomes.get(card.runId)
      if (outcome) merged = { ...merged, budgetOutcome: outcome, statusLine: outcome.line }
      return merged
    })
    const agentShadowStats = await loadShadowMatchRates(kernel.supabase, params.id)
    return NextResponse.json({ cards: shown, agentShadowStats })
  } catch (error) {
    const mapped = publicError(error)
    if (mapped.status === 500) console.error('[confirmation-card] list failed')
    return refused(mapped.status, mapped.message)
  }
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  if (!isUuid(params.id)) return refused(400, '这个地址不对。')
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) {
    return refused(access.status, access.status === 401 ? '请先登录。' : '你不能看这位客户的确认卡。')
  }
  const clicker = clickerOf(req, access.user.email ?? '', access.role, access.allowedClientId, params.id)
  try {
    assertMayClick(clicker, params.id)
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      return refused(400, '请求内容读不懂，没有收下。')
    }
    const facts = parseIssueBody(raw)
    const card = await issueConfirmationCard(createKernel(supabaseAdmin), {
      clientId: params.id,
      clicker,
      facts,
    })
    return NextResponse.json(card)
  } catch (error) {
    const mapped = publicError(error)
    if (mapped.status === 500) console.error('[confirmation-card] issue failed')
    return refused(mapped.status, mapped.message)
  }
}
