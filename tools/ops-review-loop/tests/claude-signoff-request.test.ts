import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildGateMarker } from '../src/gate-marker.mjs'
import {
  claudeSignoffRequestBody,
  decideClaudeSignoffRequest,
  decideRayAutoMergedNotice,
  decideRayMergeNotice,
  findGateComment,
  rayHoldEvidence,
} from '../src/claude-signoff-request.mjs'

const SHA = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)

function gateComment(head: string, risk: 'A' | 'B' | 'C', extra = '') {
  const marker = buildGateMarker({ base: OTHER, head, risk, reasons: ['example'] })
  return {
    user: { login: 'github-actions[bot]' },
    body: `## 合并闸\n${extra}\n${marker}`,
  }
}

describe('A-level Claude sign-off request', () => {
  it('uses the hand-written sentence and the full head sha', () => {
    const body = claudeSignoffRequestBody(SHA)
    expect(body.startsWith('@claude 请按 CLAUDE.md 做 A 级审查，当前 head ')).toBe(true)
    expect(body).toContain(`当前 head ${SHA}`)
    expect(body).toContain(`SIGNED-OFF: ${SHA}`)
    expect(body).toContain('不要加粗、不要放进引用或代码格式')
    expect(body).toContain(`me-claude-signoff-request:${SHA}`)
  })

  it('posts only for a ready A-level head, once', () => {
    const posted = decideClaudeSignoffRequest({ draft: false, risk: 'A', sha: SHA, bodies: [] })
    expect(posted.action).toBe('post')
    expect(decideClaudeSignoffRequest({ draft: true, risk: 'A', sha: SHA, bodies: [] }).action).toBe('skip')
    expect(decideClaudeSignoffRequest({ draft: false, risk: 'B', sha: SHA, bodies: [] }).action).toBe('post')
    expect(decideClaudeSignoffRequest({ draft: false, risk: 'C', sha: SHA, bodies: [] }).action).toBe('post')
    expect(
      decideClaudeSignoffRequest({ draft: false, risk: 'A', sha: SHA, bodies: [claudeSignoffRequestBody(SHA)] }).action,
    ).toBe('skip')
  })

  it('reads the level from the risk gate comment, not from a forged one', () => {
    const trusted = gateComment(SHA, 'A', '- 留给 Ray 亲手合：file.sql:2（会删数据库数据：DROP COLUMN）')
    const forged = {
      user: { login: 'someone' },
      body: buildGateMarker({ base: OTHER, head: SHA, risk: 'C', reasons: [] }),
    }
    const gate = findGateComment([forged, trusted], SHA)
    expect(gate?.risk).toBe('A')
    expect(rayHoldEvidence(gate?.body ?? '')).toContain('会删数据库数据')
    expect(findGateComment([forged], SHA)).toBeNull()
  })
})

describe('the comment workflows only comment', () => {
  const files = ['auto-request-claude-signoff.yml', 'notify-ray-merge.yml']

  it('posts with OPS_REVIEW_PAT, skips drafts, and never merges', () => {
    for (const name of files) {
      const text = readFileSync(join(process.cwd(), '.github/workflows', name), 'utf8')
      expect(text, name).toContain('github.event.pull_request.draft == false')
      expect(text, name).toContain('REVIEW_REQUEST_TOKEN: ${{ secrets.OPS_REVIEW_PAT }}')
      expect(text, name).toContain('contents: read')
      expect(text, name).not.toContain('contents: write')
      expect(text, name).not.toContain('gh pr merge')
      expect(text, name).not.toContain('@codex')
    }
  })
})

describe('Ray hand-merge notice', () => {
  it('mentions Ray once, with the gate evidence, and skips when the gate did not hold', () => {
    const notice = decideRayMergeNotice({
      draft: false,
      sha: SHA,
      evidence: 'supabase/rollbacks/x.sql:1（会删数据库数据：DROP COLUMN）',
      bodies: [],
      number: 12,
      url: 'https://github.com/bigbigraydeng-maker/magic-engine/pull/12',
      title: '删一列',
    })
    expect(notice.action).toBe('post')
    expect(notice.body).toContain('@bigbigraydeng-maker')
    expect(notice.body).toContain('#12')
    expect(notice.body).toContain('DROP COLUMN')
    expect(notice.body).toContain(`me-ray-merge-notice:${SHA}`)
    expect(
      decideRayMergeNotice({
        draft: false,
        sha: SHA,
        evidence: 'x',
        bodies: [notice.body],
        number: 12,
        url: 'https://example.com/12',
        title: 'x',
      }).action,
    ).toBe('skip')
    expect(decideRayMergeNotice({ draft: false, sha: SHA, evidence: null, bodies: [] }).action).toBe('skip')
    expect(decideRayMergeNotice({ draft: true, sha: SHA, evidence: 'x', bodies: [] }).action).toBe('skip')
  })
})

describe('Ray is told after an automatic merge', () => {
  it('mentions him once, and skips a merge he did himself', () => {
    const notice = decideRayAutoMergedNotice({
      merged: true,
      mergedBy: 'github-actions[bot]',
      labels: [],
      sha: SHA,
      bodies: [],
      number: 20,
      url: 'https://github.com/bigbigraydeng-maker/magic-engine/pull/20',
      title: '加一列',
    })
    expect(notice.action).toBe('post')
    expect(notice.body).toContain('已经自动合上')
    expect(notice.body).toContain(`me-ray-auto-merged:${SHA}`)
    expect(
      decideRayAutoMergedNotice({
        merged: true,
        mergedBy: 'bigbigraydeng-maker',
        labels: [],
        sha: SHA,
        bodies: [],
      }).action,
    ).toBe('skip')
    expect(
      decideRayAutoMergedNotice({
        merged: true,
        mergedBy: 'github-actions[bot]',
        labels: ['needs-ray-merge'],
        sha: SHA,
        bodies: [],
      }).action,
    ).toBe('skip')
  })

  it('the after-merge workflow only comments', () => {
    const text = readFileSync(join(process.cwd(), '.github/workflows/notify-ray-auto-merged.yml'), 'utf8')
    expect(text).toContain('github.event.pull_request.merged == true')
    expect(text).toContain('REVIEW_REQUEST_TOKEN: ${{ secrets.OPS_REVIEW_PAT }}')
    expect(text).toContain('contents: read')
    expect(text).not.toContain('contents: write')
    expect(text).not.toContain('gh pr merge')
  })
})
