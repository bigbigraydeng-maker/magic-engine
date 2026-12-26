import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ALLOW_MARKER, parseAddedLines, scanAddedLines } from './check-me-guardrails.mjs'

// Every banned sample is built at run time from fragments. No real production
// value, and nothing that would match the rules when this file itself is scanned.
const OLD_IVORY = '#FBF8' + 'F3'
const OLD_OCHRE = '#c491' + '2e'
const OLD_GOLD = '#EBCB' + '8B'
const OLD_LINE = '#EAE6' + 'DF'
const REAL_LOOKING = (alphabet: string, length: number, seed: number) => {
  let out = ''
  let x = seed
  for (let i = 0; i < length; i += 1) {
    x = (x * 1103515245 + 12345) % 2147483648
    out += alphabet[x % alphabet.length]
  }
  return out
}
const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789'
const MIXED = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

function added(file: string, ...texts: string[]) {
  return texts.map((text, i) => ({ file, line: i + 1, text }))
}
const rules = (items: ReturnType<typeof added>) => scanAddedLines(items).map((f) => f.rule)

describe('parseAddedLines', () => {
  it('returns only added lines with new-file line numbers and skips deletions', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 111..222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -3,2 +10,2 @@',
      '-old one',
      '+new one',
      '+new two',
      '@@ -40 +50 @@',
      '+later',
      'diff --git a/src/gone.ts b/src/gone.ts',
      '--- a/src/gone.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bye',
    ].join('\n')
    expect(parseAddedLines(diff)).toEqual([
      { file: 'src/a.ts', line: 10, text: 'new one' },
      { file: 'src/a.ts', line: 11, text: 'new two' },
      { file: 'src/a.ts', line: 50, text: 'later' },
    ])
  })
})

describe('rule 1: old ME VI colours', () => {
  it('blocks each retired colour, any case, in frontend code', () => {
    for (const hex of [OLD_IVORY, OLD_OCHRE, OLD_GOLD, OLD_LINE]) {
      expect(rules(added('src/app/x/page.tsx', `const c = '${hex}'`)), hex).toEqual(['old-vi-color'])
      expect(rules(added('src/styles/a.css', `a { color: ${hex.toLowerCase()}; }`)), hex).toEqual(['old-vi-color'])
    }
  })

  it('lets the current VI, longer hex values, docs, tests, the palette file and marked lines through', () => {
    expect(rules(added('src/a.tsx', "const c = '#F9BE00'", "const d = '#F5F6F7'", "const e = '#000000'"))).toEqual([])
    expect(rules(added('src/a.tsx', `const c = '${OLD_OCHRE}0f'`))).toEqual([])
    expect(rules(added('docs/DESIGN_SYSTEM.md', `| me-ochre | ${OLD_OCHRE} |`))).toEqual([])
    expect(rules(added('src/__tests__/a.test.tsx', `expect(c).toBe('${OLD_OCHRE}')`))).toEqual([])
    expect(rules(added('tailwind.config.ts', `ochre: '${OLD_OCHRE}',`))).toEqual([])
    expect(rules(added('src/a.tsx', `const c = '${OLD_OCHRE}' // ${ALLOW_MARKER}: legacy export`))).toEqual([])
  })

  it('does not flag the theme token class names themselves', () => {
    expect(rules(added('src/a.tsx', '<div className="bg-me-ivory text-me-ochre" />'))).toEqual([])
  })
})

describe('rule 2: hidden SEO / GEO blocks', () => {
  it('blocks a hidden block named as geo / seo text, on one line or within a few lines', () => {
    expect(rules(added('src/a.tsx', '<div className="geo-block" style={{ display: "none" }}>best nz plumber auckland</div>'))).toEqual(['hidden-geo'])
    expect(rules(added('src/a.html', '<div id="seo-text" hidden>keywords keywords</div>'))).toEqual(['hidden-geo'])
    expect(rules(added('src/a.css', '.seo-keywords {', '  position: absolute;', '  left: -9999px;', '}'))).toEqual(['hidden-geo'])
    expect(rules(added('src/a.tsx', '<section data-geo="faq">', '  <p className="opacity-0">stuffed text</p>'))).toEqual(['hidden-geo'])
    expect(rules(added('src/a.tsx', '<span className="geoBlock sr-only">x</span>'))).toEqual(['hidden-geo'])
  })

  it('leaves normal collapsing, screen-reader labels and unrelated SEO words alone', () => {
    expect(rules(added('src/a.tsx', '<div className="hidden md:block">menu</div>'))).toEqual([])
    expect(rules(added('src/a.tsx', '<span className="sr-only">Close dialog</span>'))).toEqual([])
    expect(rules(added('src/a.tsx', '<span className="sr-only">SEO audit score</span>'))).toEqual([])
    expect(rules(added('src/a.tsx', '<div style={{ display: "none" }} aria-hidden="true" />'))).toEqual([])
    expect(rules(added('src/a.tsx', '<h2>GEO and SEO report</h2>'))).toEqual([])
    expect(rules(added('src/a.tsx', 'const seoScore = 3', ...Array(10).fill('const x = 1'), 'if (open) { el.style.display = "none" }'))).toEqual([])
  })

  it('ignores tests and docs, and honours the allow marker', () => {
    expect(rules(added('src/__tests__/a.test.tsx', '<div className="geo-block" style="display:none">'))).toEqual([])
    expect(rules(added('docs/x.md', '<div class="seo-text" hidden>'))).toEqual([])
    expect(rules(added('src/a.tsx', `<div className="geo-block" hidden /> {/* ${ALLOW_MARKER}: print only */}`))).toEqual([])
  })
})

describe('rule 3: production identifiers and secrets', () => {
  const ref = REAL_LOOKING(ALNUM, 20, 7)
  const digits = REAL_LOOKING('0123456789', 16, 11)

  it('blocks a realistic Supabase project ref in a URL or a project_ref setting', () => {
    expect(rules(added('src/a.ts', `const u = 'https://${ref}.supabase.co'`))).toEqual(['prod-identifier'])
    expect(rules(added('docs/x.md', `host db.${ref}.supabase.co`))).toEqual(['prod-identifier'])
    expect(rules(added('.env.example', `SUPABASE_PROJECT_REF=${ref}`))).toEqual(['prod-identifier'])
  })

  it('blocks a realistic Meta ad account id', () => {
    expect(rules(added('src/a.ts', `const a = 'act_${digits}'`))).toEqual(['prod-identifier'])
    expect(rules(added('docs/x.md', `账户 act_${digits}`))).toEqual(['prod-identifier'])
  })

  it('blocks plaintext secret prefixes', () => {
    const cases = [
      `me_live_${REAL_LOOKING(MIXED, 24, 3)}`,
      `ghp_${REAL_LOOKING(MIXED, 36, 5)}`,
      `sbp_${REAL_LOOKING(ALNUM, 40, 9)}`,
      `sk-${REAL_LOOKING(MIXED, 40, 13)}`,
      `sk-proj-${REAL_LOOKING(MIXED, 48, 17)}`,
    ]
    for (const secret of cases) {
      expect(rules(added('src/a.ts', `const k = '${secret}'`)), secret.slice(0, 6)).toEqual(['prod-identifier'])
      expect(rules(added('src/__tests__/a.test.ts', `const k = '${secret}'`)), `test ${secret.slice(0, 6)}`).toEqual(['prod-identifier'])
    }
  })

  it('lets placeholders, masked samples and normal words through', () => {
    const fine = [
      'https://xxxxxxxxxxxxxxxxxxxx.supabase.co',
      'https://your-project-ref.supabase.co',
      'https://abcdefghijklmnopqrst.supabase.co',
      'https://localhost:54321',
      'act_1234567890',
      'act_0000000000',
      'act_XXXX',
      'me_live_xxxxxxxxxxxx',
      `ghp_${'x'.repeat(36)}`,
      `sbp_${'0'.repeat(40)}`,
      'sk-your-api-key-goes-here-123',
      'sk-test-aaaaaaaaaaaaaaaaaaaa',
      'the risk-assessment-framework-for-everyone',
      'task-force-assessment-framework-document',
      'class="sk-circle-bounce-animation-long"',
    ]
    for (const text of fine) expect(rules(added('src/a.ts', text)), text).toEqual([])
  })

  it('honours the allow marker and skips lockfiles and binaries', () => {
    expect(rules(added('src/a.ts', `const a = 'act_${digits}' // ${ALLOW_MARKER}: public demo`))).toEqual([])
    expect(rules(added('package-lock.json', `"resolved": "https://${ref}.supabase.co"`))).toEqual([])
  })
})

describe('the cli on a real git diff', () => {
  function run(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'guardrails-'))
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci@example.test')
    git('config', 'user.name', 'ci')
    writeFileSync(join(dir, 'keep.md'), 'start\n')
    git('add', '.')
    git('commit', '-q', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true })
      writeFileSync(join(dir, name), body)
    }
    git('add', '.')
    git('commit', '-q', '-m', 'change')
    const head = git('rev-parse', 'HEAD')
    const script = join(process.cwd(), 'scripts/ci/check-me-guardrails.mjs')
    try {
      const stdout = execFileSync('node', [script], { cwd: dir, encoding: 'utf8', env: { ...process.env, BASE_SHA: base, HEAD_SHA: head, GITHUB_STEP_SUMMARY: '' } })
      return { code: 0, stdout }
    } catch (error) {
      const e = error as { status: number; stdout: string }
      return { code: e.status, stdout: e.stdout }
    }
  }

  it('exits 0 on clean added lines and 1 when a rule fires', () => {
    expect(run({ 'src/ok.tsx': "export const c = '#F9BE00'\n" }).code).toBe(0)
    const bad = run({ 'src/bad.tsx': `export const c = '${OLD_OCHRE}'\n` })
    expect(bad.code).toBe(1)
    expect(bad.stdout).toContain('old-vi-color')
    expect(bad.stdout).toContain('file=src/bad.tsx,line=1')
  })

  it('only judges added lines: an untouched legacy colour in a changed file passes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guardrails-legacy-'))
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci@example.test')
    git('config', 'user.name', 'ci')
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/old.tsx'), `const legacy = '${OLD_OCHRE}'\nconst n = 1\n`)
    git('add', '.')
    git('commit', '-q', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    writeFileSync(join(dir, 'src/old.tsx'), `const legacy = '${OLD_OCHRE}'\nconst n = 2\n`)
    git('commit', '-q', '-am', 'edit other line')
    const head = git('rev-parse', 'HEAD')
    const out = execFileSync('node', [join(process.cwd(), 'scripts/ci/check-me-guardrails.mjs')], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, BASE_SHA: base, HEAD_SHA: head, GITHUB_STEP_SUMMARY: '' },
    })
    expect(out).toContain('0 finding(s)')
  })
})

describe('wiring in the light PR workflow', () => {
  const workflow = readFileSync(join(process.cwd(), '.github/workflows/pr-light-checks.yml'), 'utf8')
  it('runs the guardrails offline, on the PR diff, without install-time network calls of its own', () => {
    expect(workflow).toContain('name: ME guardrails')
    expect(workflow).toContain('node scripts/ci/check-me-guardrails.mjs')
    expect(workflow).toContain('OUTCOME_ME_GUARDRAILS')
  })
})
