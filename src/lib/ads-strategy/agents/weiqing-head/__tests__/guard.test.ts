/**
 * 卫青 · 主脑的两道机器守卫：
 *   ① 平台化红线：共享代码里不点名任何客户（客户只住在 client-config.ts）；
 *   ② 主脑自己不碰东西：主脑目录里没有任何写库、发事件、调内核 / 广告能力 / Meta 的口子
 *      （决定记录只经运行记录工具写进 cron_run_logs）。PM 2026-12-08「开工」后，客户框里的停组 / 减预算
 *      只经 Inngest 外壳注入的**一个**口子（`submitFrameAct`）交给内核——外壳里只许出现这一个，别的照旧不许。
 *   ③ 客户框信封认「AI 提交 + 停组 / 减组预算」：全仓库只许 ads-frame-act.ts 以 AI 身份交这两种单，
 *      也只许 Inngest 外壳调它——别处以 AI 身份交这两种单，会悄悄借到框的放行。
 * 禁用清单是拼出来的，免得守卫把自己扫红。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../../../../../..')
const HEAD_DIR = path.join(ROOT, 'src/lib/ads-strategy/agents/weiqing-head')
const j = (...parts: string[]) => parts.join('')

/** 主脑目录下所有 .ts（含以后加的子目录，测试目录除外）+ Inngest 外壳 */
function headFiles(dir = HEAD_DIR): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== '__tests__') out.push(...headFiles(full))
      continue
    }
    if (name.endsWith('.ts')) out.push(full)
  }
  return dir === HEAD_DIR ? [...out, path.join(ROOT, 'src/lib/inngest/functions/ads-weiqing-head.ts')] : out
}

const rel = (f: string) => path.relative(ROOT, f)

describe('① 共享代码不点名任何客户', () => {
  const shared = headFiles().filter(f => !f.endsWith('client-config.ts'))

  it('确实扫到了东西', () => {
    expect(shared.length).toBeGreaterThanOrEqual(10)
  })

  it('没有客户编号：配置里的每一家都查，另外任何长得像编号的串都不许有', async () => {
    const { WEIQING_HEAD_CLIENTS } = await import('../client-config')
    const ids = [j('c0000000-0000-0000-0000', '-000000000000'), ...WEIQING_HEAD_CLIENTS.map(c => c.clientId)]
    expect(shared.filter(f => ids.some(id => readFileSync(f, 'utf8').includes(id))).map(rel)).toEqual([])
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    expect(shared.filter(f => uuid.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([])
  })

  it('没有把客户称呼当成独立的词写出来（配置里的每一家都查）', async () => {
    const { WEIQING_HEAD_CLIENTS } = await import('../client-config')
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const words = [j('C', 'TS'), ...WEIQING_HEAD_CLIENTS.map(c => c.label)].map(w => new RegExp(`\\b${esc(w)}\\b`))
    expect(shared.filter(f => words.some(w => w.test(readFileSync(f, 'utf8')))).map(rel)).toEqual([])
  })

  it('客户名单里每一家只有编号和称呼——钱数（框）在库里的客户配置，不进代码', async () => {
    const { WEIQING_HEAD_CLIENTS } = await import('../client-config')
    expect(WEIQING_HEAD_CLIENTS.length).toBeGreaterThan(0)
    for (const c of WEIQING_HEAD_CLIENTS) {
      expect(Object.keys(c).sort()).toEqual(['clientId', 'label'])
      expect(c.label.length).toBeGreaterThan(0)
    }
  })

  it('客户名单文件里没有任何金额（三位以上的数）', () => {
    const text = readFileSync(path.join(HEAD_DIR, 'client-config.ts'), 'utf8').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')
    expect(text.match(/\b\d{3,}\b/g) ?? []).toEqual([])
  })
})

const SHELL = path.join(ROOT, 'src/lib/inngest/functions/ads-weiqing-head.ts')
const coreFiles = () => headFiles().filter(f => f !== SHELL)

describe('② 主脑自己不碰东西：没有写库、发事件、调内核 / 广告能力 / Meta 的口子', () => {
  const FORBIDDEN: Array<[string, RegExp]> = [
    ['写库', /\.(insert|update|upsert|delete)\s*\(/],
    ['调库里的函数', /\.rpc\s*\(/],
    ['发事件', /inngest\.send\(|sendEvent\(|sendInngestEvent|step\.invoke/],
    ['叫醒自动暂停', new RegExp(j('fireAdsDiagnostics', 'CompletedEvent'))],
    ['调内核', /from '[^']*\bkernel\//],
    ['调广告能力', /capabilities\//],
    ['提交动作 / 改预算', /action-submission|budget-change/],
    ['调 Meta', /from '[^']*\bmeta\/|graph\.facebook\.com/],
    ['读 Meta 令牌', /getMetaToken/],
  ]
  for (const [what, re] of FORBIDDEN) {
    it(`没有「${what}」`, () => {
      expect(coreFiles().filter(f => re.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([])
    })
  }

  it('Inngest 外壳：除了交给内核的那一个口子，别的照旧不许', () => {
    const text = readFileSync(SHELL, 'utf8')
    const imports = [...text.matchAll(/^import [^\n]*from '([^']+)'/gm)].map(m => m[1])
    const touching = imports.filter(m => /action-submission|kernel|capabilities\/|budget-change|\bmeta\//.test(m))
    expect(touching.sort()).toEqual(['@/lib/action-submission/ads-frame-act', '@/lib/kernel'])
    expect(text).toMatch(new RegExp(j('import \\{ submit', 'FrameAct \\} from')))
    expect(text).toMatch(/import \{ createKernel \} from '@\/lib\/kernel'/)
    for (const [what, re] of FORBIDDEN.filter(([w]) => w !== '提交动作 / 改预算')) {
      expect([what, re.test(text)]).toEqual([what, false])
    }
  })
})

describe('③ 以 AI 身份交停组 / 减组预算的单，全仓库只有一处', () => {
  const SRC = path.join(ROOT, 'src')
  function allSource(dir = SRC): string[] {
    const out: string[] = []
    for (const name of readdirSync(dir)) {
      if (name === '__tests__' || name === 'node_modules') continue
      const full = path.join(dir, name)
      if (statSync(full).isDirectory()) out.push(...allSource(full))
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
    }
    return out
  }
  const files = allSource()
  const FRAME_ACT = path.join(ROOT, 'src/lib/action-submission/ads-frame-act.ts')
  const asAgent = new RegExp(j('triggeredBy:', "[^\\n]*'agent'"))
  const frameKeys = new RegExp(j("'ads\\.pause", "_unit'|'ads\\.cut_unit", "_budget'"))

  it('确实扫到了整个 src', () => {
    expect(files.length).toBeGreaterThan(500)
    expect(files).toContain(FRAME_ACT)
  })

  it('只有 ads-frame-act.ts 既以 AI 身份提交、又点名这两种动作', () => {
    const hits = files.filter(f => { const t = readFileSync(f, 'utf8'); return asAgent.test(t) && frameKeys.test(t) })
    expect(hits.map(rel)).toEqual([rel(FRAME_ACT)])
  })

  it('交单的口子只有卫青的 Inngest 外壳在用', () => {
    const callers = files.filter(f => f !== FRAME_ACT && readFileSync(f, 'utf8').includes(j('submit', 'FrameAct')))
    expect(callers.map(rel)).toEqual([rel(SHELL)])
  })
})
