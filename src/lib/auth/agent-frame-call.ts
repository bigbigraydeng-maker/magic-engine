/**
 * Open one frame-launch agent call: verify the key, decide the action, enforce the per-minute
 * ceiling, and write the audit row before anything else runs. Fail closed when audit is down.
 */
import { supabaseAdmin } from '@/lib/supabase'
import { beginAgentAdsAudit, countRecentAgentAdsCalls } from '@/lib/auth/agent-ads-audit'
import { agentJson } from '@/lib/auth/agent-ads-call'
import { clientBearer, safeResourceId, sourceIpFrom } from '@/lib/auth/agent-ads-guard'
import {
  AGENT_FRAME_CALLS_PER_MINUTE,
  AGENT_FRAME_DENY_TOOL,
  AGENT_FRAME_DRAFT_TOOL,
  AGENT_FRAME_REVOKE_TOOL,
  decideAgentFrameAccess,
  type AgentFrameAction,
} from '@/lib/auth/agent-frame-scope'
import { verifyApiKey } from '@/lib/auth/api-key-access'
import type { NextResponse } from 'next/server'

type HeaderSource = { headers: { get(name: string): string | null } }

const TOOL: Record<AgentFrameAction, string> = {
  frame_draft_issue: AGENT_FRAME_DRAFT_TOOL,
  frame_launch_revoke: AGENT_FRAME_REVOKE_TOOL,
}

export type OpenedFrameCall = { ok: true; keyId: string; auditId: string } | { ok: false; response: NextResponse }

async function logDenial(keyId: string, clientId: string, code: string, resourceId: string | null, sourceIp: string | null): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin.from('mcp_access_log').insert({
      key_kind: 'client',
      client_key_id: keyId,
      client_id: clientId,
      tool: AGENT_FRAME_DENY_TOOL,
      ok: false,
      error_code: code,
      source_ip: sourceIp,
      resource_id: resourceId,
    })
    return !error
  } catch {
    return false
  }
}

export async function openFrameAgentCall(input: {
  request: HeaderSource
  clientId: string
  action: AgentFrameAction
  resourceId: string | null
  nowMs?: number
}): Promise<OpenedFrameCall> {
  const nowMs = input.nowMs ?? Date.now()
  const sourceIp = sourceIpFrom(input.request)
  const resourceId = safeResourceId(input.resourceId)
  const verified = await verifyApiKey(clientBearer(input.request), {
    expectedKind: 'client',
    sourceIp: sourceIp ?? undefined,
  })
  if (!verified.ok) {
    return { ok: false, response: agentJson(verified.reason === 'lookup_error' ? 503 : 403, verified.reason) }
  }
  if (verified.auth.kind !== 'client') return { ok: false, response: agentJson(403, 'wrong_endpoint') }
  const auth = verified.auth
  const decision = decideAgentFrameAccess({
    scopes: auth.scopes,
    keyClientId: auth.clientId,
    expiresAt: auth.expiresAt ?? null,
    requestedClientId: input.clientId,
    action: input.action,
    nowMs,
  })
  if (!decision.ok) {
    const logged = await logDenial(auth.keyId, auth.clientId, decision.code, resourceId, sourceIp)
    return { ok: false, response: agentJson(logged ? 403 : 503, logged ? decision.code : 'audit_unavailable') }
  }
  const rate = await countRecentAgentAdsCalls(auth.keyId, nowMs)
  if (!rate.ok) return { ok: false, response: agentJson(503, 'audit_unavailable') }
  const limited = rate.used >= AGENT_FRAME_CALLS_PER_MINUTE
  const auditId = await beginAgentAdsAudit({
    keyId: auth.keyId,
    clientId: input.clientId,
    tool: TOOL[input.action],
    resourceId,
    sourceIp,
    ...(limited ? { errorCode: 'rate_limited' } : {}),
  })
  if (!auditId) return { ok: false, response: agentJson(503, 'audit_unavailable') }
  if (limited) return { ok: false, response: agentJson(429, 'rate_limited') }
  return { ok: true, keyId: auth.keyId, auditId }
}
