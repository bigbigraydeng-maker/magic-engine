import { describe, expect, it } from 'vitest'
import {
  RECOVERY_PREFIX,
  decideRecovery,
  describeMetaError,
  judgeFinishReadback,
  judgeStartedVideo,
  localMetaError,
  metaErrorFrom,
  redactSecrets,
  reelStateFrom,
} from './reel-readback'

// The give-up text the recovery wrote before 2026-12-08 (publish-worker LEGACY_INTERRUPTED_REASON; same string asserted there).
const LEGACY_INTERRUPTED_REASON = '上次发布中途中断,平台侧未确认是否已发出,请人工核对 Facebook 主页'

const FAKE_TOKEN = 'EAAG' + 'x'.repeat(60)

describe('Meta error kept as code / subcode / words, never a key', () => {
  it('reads code, subcode, type and message from a Graph error body', () => {
    const e = metaErrorFrom(400, { error: { message: '(#10) Application does not have permission for this action', type: 'OAuthException', code: 10, error_subcode: 2069007, fbtrace_id: 'AbCdEf' } })
    expect(e).toEqual({ http: 400, code: 10, subcode: 2069007, type: 'OAuthException', message: '(#10) Application does not have permission for this action' })
    expect(describeMetaError(e)).toBe('Meta code 10 / subcode 2069007 (HTTP 400 OAuthException): (#10) Application does not have permission for this action')
  })

  it('a body without an error object still says what came back', () => {
    const e = metaErrorFrom(502, '<html>bad gateway</html>')
    expect(e.code).toBeNull()
    expect(describeMetaError(e)).toContain('HTTP 502')
  })

  it('🔴 strips tokens, access_token values and links from Meta words and local failures', () => {
    const e = metaErrorFrom(400, { error: { code: 190, message: `Invalid token ${FAKE_TOKEN} at https://graph.facebook.com/v25.0/1?access_token=${FAKE_TOKEN}` } })
    expect(e.message).not.toContain(FAKE_TOKEN)
    expect(e.message).not.toContain('graph.facebook.com')
    const local = localMetaError('no response from Meta', new Error(`fetch failed access_token=${FAKE_TOKEN}`))
    expect(local.message).not.toContain(FAKE_TOKEN)
    expect(describeMetaError(local)).toBe(local.message)
    expect(redactSecrets(`x access_token=${FAKE_TOKEN}&y`)).not.toContain(FAKE_TOKEN)
  })
})

describe('state comes only from the video\'s own published field', () => {
  it('true / false / anything else', () => {
    expect(reelStateFrom({ published: true })).toBe('PUBLISHED')
    expect(reelStateFrom({ published: false })).toBe('DRAFT')
    expect(reelStateFrom({ published: 'true' })).toBeNull()
    expect(reelStateFrom({})).toBeNull()
  })
})

describe('judgeFinishReadback', () => {
  const err = metaErrorFrom(400, { error: { code: 100, error_subcode: 33, message: 'Unsupported get request.' } })

  it('draft request: DRAFT or PUBLISHED confirm; live request: only PUBLISHED', () => {
    expect(judgeFinishReadback({ published: false }, true, null, 3)).toEqual({ kind: 'confirmed', state: 'DRAFT', permalink: undefined })
    expect(judgeFinishReadback({ published: true, permalink_url: 'p' }, true, null, 3)).toEqual({ kind: 'confirmed', state: 'PUBLISHED', permalink: 'p' })
    expect(judgeFinishReadback({ published: false }, false, null, 3).kind).toBe('unconfirmed')
  })

  it('🔴 every read failed: the reason carries Meta code and subcode, not just the status number', () => {
    const v = judgeFinishReadback(null, true, err, 3)
    expect(v.kind).toBe('unconfirmed')
    if (v.kind === 'unconfirmed') expect(v.reason).toMatch(/未确认.*3 次.*code 100 \/ subcode 33 \(HTTP 400\)/)
  })
})

describe('judgeStartedVideo (recovery reads the anchored video by its id)', () => {
  const tag = '⁣​‌'
  const base = { videoId: 'v1', pageId: 'page-1', tag }

  it('belongs to the page and carries the tag → Meta\'s state', () => {
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-1' }, description: `hi${tag}`, published: false, updated_time: 't' } }))
      .toEqual({ kind: 'confirmed', state: 'DRAFT', permalink: undefined, updatedTime: 't' })
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-1' }, description: `hi${tag}`, published: true, permalink_url: 'p' } }))
      .toMatchObject({ kind: 'confirmed', state: 'PUBLISHED', permalink: 'p' })
  })

  it('🔴 another page, or no tag → mismatch (never treated as ours)', () => {
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-2' }, description: `hi${tag}`, published: false } }).kind).toBe('mismatch')
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-1' }, description: 'hi', published: false } }).kind).toBe('mismatch')
  })

  it('missing from / description / published → unconfirmed (look again), not mismatch', () => {
    expect(judgeStartedVideo({ ...base, fields: { description: `hi${tag}`, published: false } }).kind).toBe('unconfirmed')
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-1' }, published: false } }).kind).toBe('unconfirmed')
    expect(judgeStartedVideo({ ...base, fields: { from: { id: 'page-1' }, description: `hi${tag}` } }).kind).toBe('unconfirmed')
  })
})

describe('decideRecovery never asks for an upload', () => {
  it('confirmed → settle; mismatch → person at once', () => {
    expect(decideRecovery({ kind: 'confirmed' }, 0, 3)).toEqual({ kind: 'settle' })
    const m = decideRecovery({ kind: 'mismatch', reason: '视频 v1 属于主页 x' }, 0, 3)
    expect(m.kind).toBe('hand_to_person')
  })

  it('🔴 lookup failed → look again while tries remain, then a person; the reason keeps Meta\'s words', () => {
    const first = decideRecovery({ kind: 'lookup_failed', reason: 'Meta code 10 / subcode 2069007 (HTTP 400): (#10) no permission' }, 0, 3)
    expect(first.kind).toBe('look_again')
    if (first.kind === 'look_again') expect(first.reason).toContain('code 10 / subcode 2069007')
    const last = decideRecovery({ kind: 'lookup_failed', reason: 'Meta code 10 / subcode 2069007 (HTTP 400)' }, 2, 3)
    expect(last.kind).toBe('hand_to_person')
    if (last.kind === 'hand_to_person') expect(last.reason).toContain('查了 3 次')
  })

  it('🔴 every reason it writes differs from the old give-up reason, so a legacy order is picked up only once', () => {
    const kinds = ['mismatch', 'unconfirmed', 'lookup_failed'] as const
    for (const kind of kinds) {
      for (const attempts of [0, 1, 2]) {
        const d = decideRecovery({ kind, reason: 'x' }, attempts, 3)
        if (d.kind === 'settle') throw new Error('unexpected settle')
        expect(d.reason).not.toBe(LEGACY_INTERRUPTED_REASON)
        expect(d.reason.startsWith(RECOVERY_PREFIX)).toBe(true)
      }
    }
  })
})
