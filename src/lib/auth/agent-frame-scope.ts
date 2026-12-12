/**
 * Frame-launch agent identity policy (PM 2026-12-10「直接投」).
 *
 * A client API key whose scopes are exactly `ads:frame-launch` may only:
 *  - frame_draft_issue: ask for a brand-new PAUSED draft inside the client's frame (zero spend);
 *  - frame_launch_revoke: pause one ad that this line launched (only lowers spend).
 * It can never approve, launch, change budgets or caps, or write Meta directly. Launching is decided
 * by the independent review receipt, not by this key. The key must carry its own expiry.
 * Separate from `ads:plan-draft` on purpose: that scope stays exactly as narrow as before.
 */

export const AGENT_FRAME_SCOPE = 'ads:frame-launch'

export const AGENT_FRAME_DRAFT_TOOL = 'ads_frame_draft_issue'
export const AGENT_FRAME_REVOKE_TOOL = 'ads_frame_launch_revoke'
export const AGENT_FRAME_DENY_TOOL = 'ads_frame_agent_deny'

export const AGENT_FRAME_ALLOWED_ACTIONS = ['frame_draft_issue', 'frame_launch_revoke'] as const
export type AgentFrameAction = (typeof AGENT_FRAME_ALLOWED_ACTIONS)[number]

export const AGENT_FRAME_CALLS_PER_MINUTE = 10

const ALLOWED = new Set<string>(AGENT_FRAME_ALLOWED_ACTIONS)

export function isExactAgentFrameScope(scopes: readonly string[]): boolean {
  const unique = new Set(scopes)
  return unique.size === 1 && unique.has(AGENT_FRAME_SCOPE)
}

export type AgentFrameDecision =
  | { ok: true }
  | { ok: false; code: 'wrong_scope' | 'client_mismatch' | 'expired' | 'missing_expiry' | 'outside_allowlist' }

/** Pure. */
export function decideAgentFrameAccess(input: {
  scopes: readonly string[]
  keyClientId: string
  expiresAt: string | null
  requestedClientId: string
  action: string
  nowMs: number
}): AgentFrameDecision {
  if (!isExactAgentFrameScope(input.scopes)) return { ok: false, code: 'wrong_scope' }
  if (input.keyClientId !== input.requestedClientId) return { ok: false, code: 'client_mismatch' }
  if (!input.expiresAt) return { ok: false, code: 'missing_expiry' }
  const exp = Date.parse(input.expiresAt)
  if (!Number.isFinite(exp) || exp <= input.nowMs) return { ok: false, code: 'expired' }
  if (!ALLOWED.has(input.action)) return { ok: false, code: 'outside_allowlist' }
  return { ok: true }
}
