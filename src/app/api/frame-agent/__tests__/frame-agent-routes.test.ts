/**
 * The frame agent key may build PAUSED drafts and pause what this line launched. It must never
 * reach any path that turns spend on: launching is decided only by the independent review receipt.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decideAgentFrameAccess, isExactAgentFrameScope } from '@/lib/auth/agent-frame-scope'
import { AGENT_ADS_SCOPE, decideAgentAdsAccess } from '@/lib/auth/agent-ads-scope'

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === '__tests__') return []
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? listFiles(full) : full.endsWith('.ts') ? [full] : []
  })
}

describe('frame agent routes', () => {
  it('never import a spend-on path (activate, approve, go-live, budget, status)', () => {
    const files = [
      ...listFiles(path.join(process.cwd(), 'src/app/api/frame-agent')),
      path.join(process.cwd(), 'src/lib/auth/agent-frame-call.ts'),
      path.join(process.cwd(), 'src/lib/ads-strategy/frame-launch/revoke.ts'),
      path.join(process.cwd(), 'src/lib/ads-strategy/frame-launch/entry.ts'),
    ]
    expect(files.length).toBeGreaterThanOrEqual(5)
    const banned = ['activatePublished', 'approveDraft', 'executeConfirmedGoLive', 'go-live-cards', 'setCampaignStatus', 'ads-campaign-budget', 'runFrameLaunch', 'confirmGoLiveByReviewReceipt']
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const word of banned) expect(source, `${file} → ${word}`).not.toContain(word)
    }
  })
})

describe('frame agent key scope', () => {
  const base = { scopes: ['ads:frame-launch'], keyClientId: 'c1', expiresAt: '2027-01-01T00:00:00Z', requestedClientId: 'c1', nowMs: Date.parse('2026-12-11T00:00:00Z') }

  it('allows only drafting a paused draft and revoking', () => {
    expect(decideAgentFrameAccess({ ...base, action: 'frame_draft_issue' }).ok).toBe(true)
    expect(decideAgentFrameAccess({ ...base, action: 'frame_launch_revoke' }).ok).toBe(true)
    for (const action of ['launch', 'approve', 'change_budget', 'change_cap', 'write_meta', 'plan_draft_save']) {
      expect(decideAgentFrameAccess({ ...base, action })).toEqual({ ok: false, code: 'outside_allowlist' })
    }
  })

  it('refuses mixed scopes, another client, no expiry, and an expired key', () => {
    expect(decideAgentFrameAccess({ ...base, scopes: ['ads:frame-launch', 'ads:plan-draft'], action: 'frame_draft_issue' }).ok).toBe(false)
    expect(decideAgentFrameAccess({ ...base, requestedClientId: 'c2', action: 'frame_draft_issue' }).ok).toBe(false)
    expect(decideAgentFrameAccess({ ...base, expiresAt: null, action: 'frame_draft_issue' }).ok).toBe(false)
    expect(decideAgentFrameAccess({ ...base, expiresAt: '2026-12-01T00:00:00Z', action: 'frame_draft_issue' }).ok).toBe(false)
    expect(isExactAgentFrameScope(['ads:frame-launch'])).toBe(true)
  })

  it('a frame key does not open the plan-draft routes, and a plan-draft key does not open these', () => {
    const asPlan = decideAgentAdsAccess({
      identity: { keyId: 'k', clientId: 'c1', scopes: ['ads:frame-launch'], expiresAt: base.expiresAt },
      requestedClientId: 'c1', action: 'plan_draft_save', nowMs: base.nowMs,
    })
    expect(asPlan.ok).toBe(false)
    expect(decideAgentFrameAccess({ ...base, scopes: [AGENT_ADS_SCOPE], action: 'frame_draft_issue' }).ok).toBe(false)
  })
})
