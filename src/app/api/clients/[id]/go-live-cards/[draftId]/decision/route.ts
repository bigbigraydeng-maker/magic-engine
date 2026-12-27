import { NextResponse } from 'next/server'
import { decideGoLive, loadGoLive, parseGoLiveDecision } from '@/lib/ads-go-live'
import { fetchLandingText } from '@/lib/ads-strategy/frame-launch/review'
import { ConfirmationCardError, type CardClicker } from '@/lib/confirmation-card'
import { publicError } from '@/lib/confirmation-card/http'
import { confirmGoLiveByAgent, STANDING_CONFIRMER } from '@/lib/confirmation-card/standing-confirm'
import { createKernel } from '@/lib/kernel'
import { supabaseAdmin } from '@/lib/supabase'
import { openReader } from '../../access'
import { executeConfirmedGoLive } from '../../execute'
import { blockStaleReusedSpend } from '../../recheck-existing-spend'

function emailOf(clicker: CardClicker): string {
  if (clicker.kind === 'opc' || clicker.kind === 'fde') return clicker.email
  // No person is credited with an AI launch.
  return clicker.kind === 'agent' ? STANDING_CONFIRMER : ''
}

/** The agent header drops the session's role, so the role is checked here before AI may confirm. */
function agentNoteFor(clicker: CardClicker, role: string, resolution: string, note: string | null): string | null {
  if (clicker.kind !== 'agent' || resolution !== 'confirm') return null
  if (role !== 'admin') throw new ConfirmationCardError('forbidden', '客户账号不能让 AI 开投。')
  if (!note) throw new ConfirmationCardError('invalid', 'AI 开投要写明依据，没有开。')
  return note
}

export async function POST(req: Request, { params }: { params: { id: string; draftId: string } }) {
  const gate = await openReader(req, params.id)
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: '请求内容读不懂，没有收下。' }, { status: 400 })
  }
  try {
    const parsed = parseGoLiveDecision(raw)
    const agentNote = agentNoteFor(gate.clicker, gate.access.role, parsed.resolution, parsed.agentNote)
    const loaded = await loadGoLive(supabaseAdmin, params.id, params.draftId, new Date())
    if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status })
    if (loaded.reusedSpend) {
      const stale = await blockStaleReusedSpend(supabaseAdmin, params.id, loaded.reusedSpend)
      if (stale) return NextResponse.json({ error: stale }, { status: 409 })
    }
    const kernel = createKernel(supabaseAdmin)
    const body = await decideGoLive({
      kernel,
      clientId: params.id,
      clicker: gate.clicker,
      draftId: params.draftId,
      facts: loaded.facts,
      resolution: parsed.resolution,
      expectedDecisionId: parsed.expectedDecisionId,
      fingerprint: parsed.fingerprint,
      runId: parsed.runId,
      agentConfirm: agentNote ? () => confirmGoLiveByAgent(kernel, {
        clientId: params.id,
        runId: parsed.runId,
        expectedDecisionId: parsed.expectedDecisionId,
        fingerprint: parsed.fingerprint,
        draftActionId: params.draftId,
        note: agentNote,
        fetchPage: fetchLandingText,
      }) : undefined,
      settle: () => executeConfirmedGoLive({
        supabase: supabaseAdmin,
        clientId: params.id,
        draftId: params.draftId,
        ids: loaded.ids,
        authority: {
          actorUserId: gate.access.user.id,
          actorEmail: emailOf(gate.clicker),
          basis: agentNote ? 'agent_go_live' : 'go_live_card',
          cardRunId: parsed.runId,
        },
      }),
    })
    return NextResponse.json(body)
  } catch (error) {
    const mapped = publicError(error)
    if (mapped.status === 500) console.error('[go-live-card] decision failed')
    return NextResponse.json({ error: mapped.message }, { status: mapped.status })
  }
}
