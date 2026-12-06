// Opener card: the gate that matches declared wording to the picture, and its wiring in the Remotion branch.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertOpenerCardMatches, compareCardText } from './opener-card-gate.mjs'
import { loadRemotionEngine, processRemotionOrder, withOpenerSrt } from './remotion-branch.mjs'

const roots = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

const LINES = ['example freight', 'FROM X$9/KG', '20 kg and over · 25–40 days', 'Freight only. Extra charges apply.']
const seen = (text, heightRatio = 0.03) => ({ text, heightRatio, confidence: 1 })
const READ = [seen('G exámple freight'), seen('FROM'), seen('X$9/KG', 0.09), seen('20 kg and over • 25-40 days'), seen('Freight only. Extra charges apply.')]

describe('compareCardText', () => {
  it('accepts a card whose wording is exactly what was declared', () => {
    expect(compareCardText(LINES, READ)).toEqual({ undeclared: [], notOnCard: [] })
  })

  it('reports readable wording that was not declared', () => {
    expect(compareCardText(LINES, [...READ, seen('CHEAPEST IN TOWN')]).undeclared).toEqual(['CHEAPEST IN TOWN'])
  })

  it('reports a changed figure', () => {
    const changed = READ.map((o) => (o.text === 'X$9/KG' ? seen('X$1/KG', 0.09) : o))
    const result = compareCardText(LINES, changed)
    expect(result.undeclared).toEqual(['X$1/KG'])
    expect(result.notOnCard).toEqual(['FROM X$9/KG'])
  })

  it('reports a declared condition that is not on the picture', () => {
    expect(compareCardText(LINES, READ.slice(0, -1)).notOnCard).toEqual(['Freight only. Extra charges apply.'])
  })

  it.each([
    ['Tours from $2,999 per person', 'Tours from $29.99 per person'],
    ['Save 10-20%', 'Save 1020%'],
    ['From $2.50', 'From $2'],
    ['Only 299 spots', 'Only 29 spots'],
  ])('refuses a card whose figure differs: %s / %s', (declared, painted) => {
    const result = compareCardText([declared], [seen(painted)])
    expect(result.undeclared.length + result.notOnCard.length).toBeGreaterThan(0)
  })

  it('does not count a condition too small to read, and reports small undeclared wording that is still readable', () => {
    expect(compareCardText(LINES, [...READ.slice(0, -1), seen(LINES[3], 0.004)]).notOnCard).toEqual([LINES[3]])
    expect(compareCardText(LINES, [...READ, seen('X$99 deposit', 0.0115)]).undeclared).toEqual(['X$99 deposit'])
  })

  it('ignores unreadably small background detail', () => {
    expect(compareCardText(LINES, [...READ, seen('NO FISHING', 0.006)]).undeclared).toEqual([])
  })
})

describe('assertOpenerCardMatches', () => {
  const read = (over = {}) => () => ({ width: 1080, height: 1920, observations: READ, ...over })

  it('fails closed when the picture cannot be read', () => {
    const readFn = () => { throw new Error('swift: not found') }
    expect(() => assertOpenerCardMatches({ imagePath: 'x', lines: LINES, readFn })).toThrow(/读不出/)
  })

  it('refuses a card that is not 1080x1920', () => {
    expect(() => assertOpenerCardMatches({ imagePath: 'x', lines: LINES, readFn: read({ height: 1350 }) })).toThrow(/1080×1920/)
  })

  it('refuses a mismatch and passes a match', () => {
    expect(() => assertOpenerCardMatches({ imagePath: 'x', lines: ['example freight'], readFn: read() })).toThrow(/工单里没写/)
    expect(assertOpenerCardMatches({ imagePath: 'x', lines: LINES, readFn: read() }).verdict).toBe('pass')
  })
})

const PROPS = {
  brandColor: '#7fd0ff', bgColor: '#101418', textColor: '#ffffff', logoFile: 'logo.png', musicFile: 'song.m4a', musicStartSec: 10,
  hook: { lines: ['BOX MATH'] }, hookSec: 2,
  rows: [1, 2, 3].map((n) => ({ label: `ROW ${n}`, value: `${n} kg`, bar: null, sublabel: null })),
  rowSec: 1.5, holdSec: 3, barMode: 'none', disclaimer: 'Example only.',
}
const OPENER = { image: 'cards/offer.png', seconds: 1.5, lines: LINES }

function setup(opener = OPENER) {
  const root = mkdtempSync(join(tmpdir(), 'opener-test-'))
  roots.push(root)
  const acme = join(root, 'studio', 'ACME')
  mkdirSync(join(acme, 'brandkit', 'assets'), { recursive: true })
  writeFileSync(join(acme, 'brandkit', 'assets', 'watermark.png'), 'LOGO')
  mkdirSync(join(acme, 'remotion-assets', 'cards'), { recursive: true })
  writeFileSync(join(acme, 'remotion-assets', 'cards', 'offer.png'), 'CARD')
  writeFileSync(join(acme, 'remotion-assets', 'song.m4a'), 'SONG')
  const tmp = join(root, 'tmp')
  mkdirSync(tmp)
  const seenArgs = {}
  const deps = {
    allowedClientIds: ['client-a'], clientStudio: { 'client-a': 'ACME' }, studioRoot: join(root, 'studio'),
    workerId: 'w', log: () => {}, brandkitFor: () => join(acme, 'brandkit'),
    healthFn: () => [],
    loadEngineFn: async () => ({ ...(await loadRemotionEngine()), musicSourceFor: () => null }),
    heartbeatFn: async () => ({}),
    openerCardGateFn: vi.fn(() => ({ verdict: 'pass', observed: [] })),
    musicVocalGateFn: vi.fn(async () => ({ verdict: 'clear' })),
    renderFn: vi.fn(async ({ outFile, publicDir, openerFile }) => {
      seenArgs.card = readFileSync(join(publicDir, OPENER.image), 'utf8')
      seenArgs.opener = openerFile ? JSON.parse(readFileSync(openerFile, 'utf8')) : null
      writeFileSync(outFile, 'MP4')
      return { code: 0, stderrTail: '' }
    }),
    probeMediaEvidenceFn: (_path, srt) => {
      seenArgs.srt = srt
      return { width: 1080, height: 1920, duration_seconds: 11, audio_stream_present: true }
    },
    uploadSignedFn: async () => {},
    completeFn: vi.fn(async (body) => { seenArgs.complete = body; return { ok: true } }),
  }
  const wo = {
    work_order_id: 'wo-1', client_id: 'client-a',
    brief: { engine: 'remotion', remotion: { template: 'datacard', props: PROPS, ...(opener ? { opener } : {}) } },
    uploads: {
      video: { signed_url: 'v', path: 'r/final.mp4' },
      segments_json: { signed_url: 's', path: 'r/segments.json' },
      srt: { signed_url: 't', path: 'r/captions.srt' },
    },
  }
  return { deps, seenArgs, run: (over = {}) => processRemotionOrder({ wo: { ...wo, ...over }, tmp, deps }), wo }
}

describe('Remotion branch with an opener card', () => {
  it('stages the card, renders it, and puts its wording first in caption and subtitles', async () => {
    const { deps, seenArgs, run } = setup()
    await run()
    expect(seenArgs.card).toBe('CARD')
    expect(seenArgs.opener).toEqual(OPENER)
    expect(seenArgs.complete.caption.startsWith('example freight · FROM X$9/KG')).toBe(true)
    expect(seenArgs.complete.caption).toContain('BOX MATH')
    expect(seenArgs.srt).toMatch(/^1\n00:00:00,000 --> 00:00:01,500\nexample freight/)
    expect(seenArgs.srt).toContain('2\n00:00:01,500 --> 00:00:03,500\nBOX MATH')
    expect(deps.openerCardGateFn.mock.calls[0][0].lines).toEqual(LINES)
    // The vocal gate checks the music that is really played, including the card.
    const music = deps.musicVocalGateFn.mock.calls[0][0]
    expect(music.props.musicStartSec).toBe(8.5)
  })

  it('does not render when the card wording does not match', async () => {
    const { deps, run } = setup()
    deps.openerCardGateFn = () => { throw new Error('mismatch') }
    await expect(run()).rejects.toThrow(/开场卡文字核对没过/)
    expect(deps.renderFn).not.toHaveBeenCalled()
  })

  it.each([
    ['no declared wording', { image: 'cards/offer.png', seconds: 1.5 }],
    ['invisible characters', { ...OPENER, lines: ['exam​ple'] }],
    ['card reusing the logo file', { ...OPENER, image: 'logo.png' }],
  ])('refuses %s before rendering', async (_name, opener) => {
    const { deps, run } = setup(opener)
    await expect(run()).rejects.toThrow()
    expect(deps.renderFn).not.toHaveBeenCalled()
  })

  it('refuses extra aspects together with a card', async () => {
    const { wo, run } = setup()
    const brief = { engine: 'remotion', remotion: { ...wo.brief.remotion, aspects: ['9:16', '1:1'] } }
    const aspect_uploads = [{ aspect: '1:1', path: 'r/final-1x1.mp4', signed_url: 'x' }]
    await expect(run({ brief, aspect_uploads })).rejects.toThrow(/只出 9:16/)
  })

  it('leaves an order without a card as before', async () => {
    const { deps, seenArgs, run } = setup(null)
    deps.renderFn = vi.fn(async ({ outFile, openerFile }) => { expect(openerFile).toBeUndefined(); writeFileSync(outFile, 'MP4'); return { code: 0 } })
    deps.probeMediaEvidenceFn = () => ({ width: 1080, height: 1920, duration_seconds: 9.5, audio_stream_present: true })
    await run()
    expect(deps.openerCardGateFn).not.toHaveBeenCalled()
    expect(seenArgs.complete.caption.startsWith('BOX MATH')).toBe(true)
  })

  it('shifts every subtitle cue', () => {
    const out = withOpenerSrt({ lines: ['A'] }, 1.5, '1\n00:00:00,000 --> 00:00:59,000\nX\nY\n\n')
    expect(out).toBe('1\n00:00:00,000 --> 00:00:01,500\nA\n\n2\n00:00:01,500 --> 00:01:00,500\nX\nY\n\n')
  })
})
