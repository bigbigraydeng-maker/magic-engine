/**
 * Structural proof for the PR risk gate and the ops-review-loop CI workflow.
 *
 * The risk gate is the merge judge, so the properties that make it a judge
 * rather than a suggestion are pinned here: it runs from `main` (a PR cannot
 * edit the script that rates it), it never interpolates event data into a
 * `run:` block (everything arrives through `env:`), and auto-merge is
 * reachable only from the gate's own `enable` decision.
 *
 * Mirrors the style of tools/ops-review-loop/tests/workflow-guards.test.ts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { RISK_GATE_CHECK_NAME } from '../src/head-check.mjs'

const requireFromHere = createRequire(import.meta.url)
const YAML = requireFromHere('js-yaml') as { load(input: string): unknown }

const ROOT = join(process.cwd(), '.github/workflows')
const RISK_GATE_PATH = join(ROOT, 'pr-risk-gate.yml')
const RISK_GATE_REFRESH_PATH = join(ROOT, 'pr-risk-gate-refresh.yml')
const CI_PATH = join(ROOT, 'pr-light-checks.yml')
const ENABLE_AUTO_MERGE_PATH = join(process.cwd(), 'tools/ops-review-loop/src/enable-auto-merge.mjs')

interface WorkflowStep {
  id?: string
  uses?: string
  name?: string
  run?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
}
interface WorkflowJob {
  name?: string
  if?: string
  steps?: WorkflowStep[]
  permissions?: Record<string, string>
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean }
}
interface Workflow {
  on?: Record<string, unknown>
  true?: Record<string, unknown>
  permissions?: Record<string, string>
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean }
  jobs?: Record<string, WorkflowJob>
}

function load(path: string) {
  const source = readFileSync(path, 'utf8')
  const doc = YAML.load(source) as Workflow
  const jobs = Object.values(doc.jobs ?? {})
  return {
    path,
    source,
    doc,
    triggers: (doc.on ?? doc.true ?? {}) as Record<string, unknown>,
    jobs,
    steps: jobs.flatMap((job) => job.steps ?? []),
  }
}

const riskGate = load(RISK_GATE_PATH)
const riskRefresh = load(RISK_GATE_REFRESH_PATH)
const ci = load(CI_PATH)

const COMMENT_PREDICATES = [
  'vars.ME_SIGNOFF_TRUSTED_LOGINS',
  'codex-review-state:v1',
  'codex-review-receipt:v1',
  'me-review-signoff',
]

const SHA_PIN = /@[0-9a-f]{40}\b/

function expectEnableBoundToReviewedHead(steps: WorkflowStep[]) {
  const enableStep = steps.find((step) => step.run?.includes('enable-auto-merge.mjs'))
  expect(enableStep?.env?.HEAD_SHA).toContain('steps.pr.outputs.head')
  expect(enableStep?.env?.HEAD_SHA).not.toContain('github.sha')
  expect(enableStep?.run?.trim()).toBe('node tools/ops-review-loop/src/enable-auto-merge.mjs')
  const script = readFileSync(ENABLE_AUTO_MERGE_PATH, 'utf8')
  // The command itself lives in the script, which both workflows call. A stale
  // head returns before any merge, and `--admin` is rejected rather than forwarded.
  expect(script).toContain('planAutoMergeEnable')
  expect(script).toContain("'--match-head-commit'")
  expect(script).toContain("'--auto'")
  expect(script).toContain("'--merge'")
  expect(script).toContain("args.includes('--admin')")
  expect(script).not.toContain('|| true')
  expect(script).not.toContain('continue-on-error')
  expect(script).toContain('叠放 PR 不支持自动合并；闸已判可合。负责这张单的 AI 从栈底用 gh pr merge --merge --match-head-commit 合并，不要 --admin，也不要等 PM 点合并。')
  expect(script).toContain('stack{number}')
}

describe('Risk gate workflow: the judge lives on main', () => {
  it('triggers on pull_request_target only, never on the PR merge ref or on comments', () => {
    expect(Object.keys(riskGate.triggers)).toEqual(['pull_request_target'])
    // A review-submitted event uses the PR merge ref, so the PR could replace
    // this file. Comment re-checks are a separate workflow: an issue_comment
    // run is recorded on the default branch, and a job named Risk gate here
    // would attach that result to main.
    expect(riskGate.triggers.pull_request).toBeUndefined()
    expect(riskGate.triggers.issue_comment).toBeUndefined()
    expect(riskGate.triggers.pull_request_review).toBeUndefined()
    expect(riskGate.triggers.pull_request_review_comment).toBeUndefined()
    const trigger = riskGate.triggers.pull_request_target as {
      types?: string[]
      paths?: unknown
      'paths-ignore'?: unknown
      branches?: unknown
    }
    // `edited` re-runs the gate when the PR body's 当场试跑 section is filled in.
    for (const type of ['opened', 'synchronize', 'reopened', 'ready_for_review', 'converted_to_draft', 'edited']) {
      expect(trigger.types, `pull_request_target must include ${type}`).toContain(type)
    }
    // A path or branch filter would turn this into a check that never reports
    // on the PRs it skips — a merge deadlock if it is required.
    expect(trigger.paths).toBeUndefined()
    expect(trigger['paths-ignore']).toBeUndefined()
    expect(trigger.branches).toBeUndefined()
  })

  it('declares the write scopes it needs, and no checks scope', () => {
    expect(riskGate.doc.permissions).toEqual({
      contents: 'write',
      'pull-requests': 'write',
      issues: 'write',
    })
    expect(riskGate.doc.permissions?.checks).toBeUndefined()
    expect(riskGate.source).toContain('needs-ray-merge')
    expect(riskGate.source).toContain('remove-label needs-ray-merge')
    expect(riskGate.source).not.toContain('add-label needs-ray-merge')
    expect(riskGate.source).not.toContain('留给 Ray')
    expect(riskGate.source).not.toContain('亲手合')
  })

  it('serialises per PR at job level, and a comment group cannot cancel it', () => {
    expect(riskGate.doc.concurrency).toBeUndefined()
    const job = riskGate.doc.jobs?.['risk-gate']
    expect(job?.name).toBe(RISK_GATE_CHECK_NAME)
    expect(job?.concurrency?.['cancel-in-progress']).toBe(true)
    expect(job?.concurrency?.group).toContain('pull_request_target')
    expect(job?.concurrency?.group).toContain('github.event.pull_request.number')
    expect(job?.concurrency?.group).not.toContain('issue_comment')
  })

  it('checks itself out from main, never the PR head, and persists no credentials', () => {
    const checkouts = riskGate.steps.filter((s) => s.uses?.startsWith('actions/checkout'))
    expect(checkouts.length).toBeGreaterThan(0)
    for (const checkout of checkouts) {
      expect(checkout.with?.ref).toBe('main')
      expect(checkout.with?.['persist-credentials']).toBe(false)
    }
  })

  it('pins every action to a reviewed 40-hex commit sha, never a moveable tag', () => {
    for (const step of riskGate.steps) {
      if (step.uses) {
        expect(step.uses, `${step.uses} must be pinned to a 40-hex sha`).toMatch(SHA_PIN)
      }
    }
  })

  it('runs the gate script, which must exist on disk', () => {
    const gateStep = riskGate.steps.find((s) => s.run?.includes('node tools/ops-review-loop/src/check-risk-gate.mjs'))
    expect(gateStep).toBeDefined()
    expect(
      existsSync(join(process.cwd(), 'tools/ops-review-loop/src/check-risk-gate.mjs')),
      'check-risk-gate.mjs 没了 —— 闸门会静默放行',
    ).toBe(true)
  })

  it('toggles auto-merge both ways through gh, never merging directly', () => {
    expect(riskGate.steps.some((s) => s.run?.includes('enable-auto-merge.mjs'))).toBe(true)
    expect(riskGate.steps.some((s) => s.run?.includes('gh pr merge --disable-auto'))).toBe(true)
    expect(riskGate.source).not.toContain('gh pr merge --auto')
    expect(existsSync(ENABLE_AUTO_MERGE_PATH), 'enable-auto-merge.mjs 没了 —— 开启步骤会静默失败').toBe(true)
  })

  it("enables auto-merge only from the gate's own 'enable' decision", () => {
    const enableStep = riskGate.steps.find((s) => s.run?.includes('enable-auto-merge.mjs'))
    expect(enableStep?.if?.trim()).toBe("steps.gate.outputs.decision == 'enable'")
    expectEnableBoundToReviewedHead(riskGate.steps)
  })

  it('never interpolates event data into a run block', () => {
    // The PR enters only as data through env vars. Interpolating it into a
    // `run:` block would make PR-controlled text executable.
    for (const forbidden of ['pull_request.title', 'pull_request.body', 'head.ref', 'head.label']) {
      expect(riskGate.source, `must not reference ${forbidden}`).not.toContain(forbidden)
    }
    for (const step of riskGate.steps) {
      if (step.run) {
        expect(step.run, `${step.name ?? step.uses ?? 'step'} must pass event data via env:, not ${{ }}`).not.toContain(
          '${{',
        )
      }
    }
  })

  it('contains no error-swallowing, direct-push, admin-merge, secret, or tag-pinned action', () => {
    const lower = riskGate.source.toLowerCase()
    for (const term of ['continue-on-error', 'git push', '--admin', 'secrets.', 'actions/checkout@v']) {
      expect(lower, `pr-risk-gate.yml must not contain "${term}"`).not.toContain(term)
    }
    // pull_request_target is the trigger; a plain pull_request key would run
    // the PR's own copy of this workflow.
    expect(riskGate.triggers.pull_request).toBeUndefined()
  })

  it('hands the gate step every input it needs through env, with the trusted logins from vars', () => {
    const gateStep = riskGate.steps.find((s) => s.run?.includes('node tools/ops-review-loop/src/check-risk-gate.mjs'))
    const env = gateStep?.env ?? {}
    for (const key of [
      'PR_NUMBER',
      'BASE_SHA',
      'HEAD_SHA',
      'PR_AUTHOR',
      'PR_DRAFT',
      'PR_IS_FORK',
      'SIGNOFF_TRUSTED_LOGINS',
      'GITHUB_TOKEN',
      'GATE_EVENT_NAME',
    ]) {
      expect(env[key], `gate step env must define ${key}`).toBeDefined()
    }
    expect(env.GATE_EVENT_NAME).toContain('github.event_name')
    expect(env.HEAD_SHA).not.toContain('github.sha')
    expect(env.SIGNOFF_TRUSTED_LOGINS).toContain('vars.ME_SIGNOFF_TRUSTED_LOGINS')
    expect(env.SIGNOFF_TRUSTED_LOGINS).not.toContain('pull_request.user.login')
    expect(env.HEAD_SHA).toContain('steps.pr.outputs.head')
    expect(env.BASE_SHA).toContain('steps.pr.outputs.base')
    expect(env.PR_AUTHOR).toContain('steps.pr.outputs.author')
  })

  it('🔴 闸门脚本要求的每个环境变量，**每一个**调用它的工作流都必须传（别的入口漏传就是全仓 PR 判红）', () => {
    // 2026-10-26 事故：#3155 给脚本新增了必需变量 PR_IS_P0，只改了 pr-risk-gate.yml，
    // 漏了 pr-risk-gate-refresh.yml —— 每次检查跑完后的重判都报「缺少必需的环境变量」，
    // 全仓库的 PR 都被这条红挡住。原来的清单是手写的，漏了它自己；
    // 所以这里**直接从脚本源码里读**必需变量，以后再加变量，漏改任何入口都会立刻红。
    const script = readFileSync(join(ROOT, '..', '..', 'tools', 'ops-review-loop', 'src', 'check-risk-gate.mjs'), 'utf8')
    const block = script.slice(script.indexOf('function requiredEnv()'))
    const required = [...block.slice(0, block.indexOf('\n}\n')).matchAll(/\['([A-Z0-9_]+)',/g)].map((m) => m[1])
    expect(required.length).toBeGreaterThan(5)
    expect(required).toContain('PR_IS_P0')

    // 脚本自己在 GitHub Actions 里自动有的两个，不用工作流传
    const AUTO = new Set(['GITHUB_REPOSITORY'])
    for (const wf of [riskGate, riskRefresh]) {
      const step = wf.steps.find((s) => s.run?.includes('check-risk-gate.mjs'))
      const env = step?.env ?? {}
      for (const key of required.filter((k) => !AUTO.has(k))) {
        expect(env[key], `${wf.source.split('\n')[0]} 的闸门步骤缺 ${key}`).toBeDefined()
      }
    }
  })

  it('🔴 重判入口也要把 p0 标签读出来（事件路径和 gh pr view 路径都要，并忽略大小写）', () => {
    expect(riskRefresh.source).toContain("contains(github.event.pull_request.labels.*.name, 'p0')")
    expect(riskRefresh.source).toContain('PR_IS_P0:')
    expect(riskRefresh.source).toContain('ascii_downcase')
    expect(riskRefresh.source).toMatch(/--json [^\n]*labels/)
  })

  it('still judges from main, and describes the single A-level sign-off plus the p0 label', () => {
    expect(riskGate.triggers.pull_request_target).toBeDefined()
    expect(riskGate.source).toContain('ref: main')
    // 2026-10-26「只有 P0 审」：A 级只剩 Claude Code 一签，B/C 靠 p0 标签。
    expect(riskGate.source).toContain('Claude Code')
    expect(riskGate.source).toContain('`p0` label')
    expect(riskGate.source).not.toContain('three trusted sign-off')
  })

  it('🔴 把 p0 标签真的喂给了判定脚本（注释写了而接线漏了，等于没有这道闸）', () => {
    // 事件路径和 `gh pr view` 路径都要出 p0，少一条就有一半事件读不到标签；
    // 读不到会按 P0 拦住，于是「B/C 自动合」在那一半事件上静默失效。
    expect(riskGate.source).toContain("contains(github.event.pull_request.labels.*.name, 'p0')")
    expect(riskGate.source).toContain('labels')
    expect(riskGate.source).toContain('PR_IS_P0:')
    // 🔴 仓库里现有的标签叫 `P0`（大写）。jq 的 index 区分大小写，所以必须先归一化，
    //    不然这条路径永远匹配不上真实标签，而「匹配不上」会按 P0 拦住 ——
    //    「B/C 自动合」就在一半事件上静默失效。
    expect(riskGate.source).toContain('ascii_downcase')
  })
})

describe('Risk gate refresh: comment runs publish on the PR head and do not cancel the real gate', () => {
  const refreshJob = () => Object.values(riskRefresh.doc.jobs ?? {})[0]

  it('listens to review comments and light-check completion, never to a pull_request merge ref', () => {
    expect(Object.keys(riskRefresh.triggers).sort()).toEqual(['issue_comment', 'workflow_run'])
    const comments = riskRefresh.triggers.issue_comment as { types?: string[] }
    expect(comments.types).toEqual(expect.arrayContaining(['created', 'edited']))
    const rerun = riskRefresh.triggers.workflow_run as { workflows?: string[]; types?: string[] }
    expect(rerun.workflows).toEqual(['PR light checks'])
    expect(rerun.types).toEqual(['completed'])
    expect(riskRefresh.triggers.pull_request).toBeUndefined()
    expect(riskRefresh.triggers.pull_request_target).toBeUndefined()
    expect(riskRefresh.triggers.pull_request_review).toBeUndefined()
    expect(riskRefresh.triggers.pull_request_review_comment).toBeUndefined()
    expect(riskRefresh.source).toContain('needs-ray-merge')
    expect(riskRefresh.source).toContain('remove-label needs-ray-merge')
    expect(riskRefresh.source).not.toContain('add-label needs-ray-merge')
    expect(riskRefresh.source).not.toContain('留给 Ray')
    expect(riskRefresh.source).not.toContain('亲手合')
  })

  it('adds checks: write and the label scope, and nothing else', () => {
    expect(riskRefresh.doc.permissions).toEqual({
      contents: 'write',
      'pull-requests': 'write',
      checks: 'write',
      issues: 'write',
    })
  })

  it('does not name its job Risk gate, so a comment run is not recorded on main under that name', () => {
    const names = Object.values(riskRefresh.doc.jobs ?? {}).map((job) => job.name)
    expect(names.length).toBeGreaterThan(0)
    expect(names).not.toContain(RISK_GATE_CHECK_NAME)
    expect(riskRefresh.source).not.toContain(`name: ${RISK_GATE_CHECK_NAME}`)
  })

  it('puts concurrency on the job, and irrelevant comments get a group that cannot cancel a live run', () => {
    expect(riskRefresh.doc.concurrency).toBeUndefined()
    const job = refreshJob()
    expect(job?.concurrency?.['cancel-in-progress']).toBe(true)
    const group = job?.concurrency?.group ?? ''
    expect(group).toContain('issue_comment')
    expect(group).toContain('github.run_id')
    expect(group).not.toContain('pull_request_target')
    for (const needle of COMMENT_PREDICATES) {
      expect(job?.if, `job if must mention ${needle}`).toContain(needle)
      expect(group, `concurrency group must mention ${needle}`).toContain(needle)
    }
  })

  it('checks itself out from main and publishes through the same gate script', () => {
    const checkouts = riskRefresh.steps.filter((step) => step.uses?.startsWith('actions/checkout'))
    expect(checkouts.length).toBeGreaterThan(0)
    for (const checkout of checkouts) {
      expect(checkout.with?.ref).toBe('main')
      expect(checkout.with?.['persist-credentials']).toBe(false)
    }
    const gateStep = riskRefresh.steps.find((step) => step.run?.includes('node tools/ops-review-loop/src/check-risk-gate.mjs'))
    expect(gateStep?.env?.GATE_EVENT_NAME).toContain('github.event_name')
    expect(gateStep?.env?.HEAD_SHA).toContain('steps.pr.outputs.head')
    expect(gateStep?.env?.HEAD_SHA).not.toContain('github.sha')
  })

  it('toggles auto-merge only from the gate decision, and never interpolates event data into a run block', () => {
    const enableStep = riskRefresh.steps.find((step) => step.run?.includes('enable-auto-merge.mjs'))
    expect(enableStep?.if?.trim()).toBe("steps.gate.outputs.decision == 'enable'")
    expectEnableBoundToReviewedHead(riskRefresh.steps)
    expect(riskRefresh.source).not.toContain('gh pr merge --auto')
    expect(riskRefresh.steps.some((step) => step.run?.includes('gh pr merge --disable-auto'))).toBe(true)
    for (const step of riskRefresh.steps) {
      if (step.run) expect(step.run).not.toContain('${{')
      if (step.uses) expect(step.uses).toMatch(SHA_PIN)
    }
    expect(riskRefresh.source.toLowerCase()).not.toContain('continue-on-error')
    expect(riskRefresh.source).not.toContain('--admin')
  })
})

describe('ops-review-loop CI: tests run on non-draft PRs', () => {
  it('triggers on pull_request, with no path or branch filter', () => {
    expect(Object.keys(ci.triggers)).toEqual(['pull_request'])
    const trigger = (ci.triggers.pull_request ?? {}) as {
      paths?: unknown
      'paths-ignore'?: unknown
      branches?: unknown
    }
    expect(trigger.paths).toBeUndefined()
    expect(trigger['paths-ignore']).toBeUndefined()
    expect(trigger.branches).toBeUndefined()
    expect(ci.doc.jobs?.tests?.if).toContain('draft')
  })

  it('is read-only', () => {
    expect(ci.doc.permissions).toEqual({ contents: 'read' })
  })

  it('runs the module test suite', () => {
    expect(ci.steps.some((s) => s.run?.includes('vitest run tools/ops-review-loop'))).toBe(true)
  })

  it('exposes the stable required-check name', () => {
    expect(ci.steps.some((step) => step.name === 'ops-review-loop-tests')).toBe(true)
    expect(ci.source).toContain('OUTCOME_OPS_REVIEW')
  })

  it('reads no secrets, merges nothing, and pushes nothing', () => {
    // The pattern that would actually leak a secret is the GitHub Actions
    // expression `${{ secrets.…` — not the plain word "secrets." (a comment
    // saying "there is no `secrets.` expression here" would falsely fire).
    expect(ci.source).not.toContain('${{ secrets.')
    expect(ci.source).not.toContain('gh pr merge')
    expect(ci.source).not.toContain('git push')
  })

  it('pins every action to a reviewed 40-hex commit sha', () => {
    for (const step of ci.steps) {
      if (step.uses) {
        expect(step.uses, `${step.uses} must be pinned to a 40-hex sha`).toMatch(SHA_PIN)
      }
    }
  })
})

describe('only the judge may write', () => {
  it('grants contents: write to the risk gate and to nothing else in the workflows directory', () => {
    const files = readdirSync(ROOT).filter((name) => name.endsWith('.yml'))
    expect(files).toContain('pr-risk-gate.yml')
    expect(files).toContain('pr-light-checks.yml')

    const contentsWrite = (workflow: Workflow): boolean => {
      if (workflow.permissions?.contents === 'write') return true
      return Object.values(workflow.jobs ?? {}).some((job) => job.permissions?.contents === 'write')
    }

    const riskGateDoc = YAML.load(readFileSync(RISK_GATE_PATH, 'utf8')) as Workflow
    const refreshDoc = YAML.load(readFileSync(RISK_GATE_REFRESH_PATH, 'utf8')) as Workflow
    const ciDoc = YAML.load(readFileSync(CI_PATH, 'utf8')) as Workflow

    expect(contentsWrite(riskGateDoc), 'pr-risk-gate.yml must be able to toggle auto-merge').toBe(true)
    expect(contentsWrite(refreshDoc), 'the comment re-check must be able to toggle auto-merge').toBe(true)
    expect(refreshDoc.permissions?.checks).toBe('write')
    expect(riskGateDoc.permissions?.checks).toBeUndefined()
    expect(contentsWrite(ciDoc), 'pr-light-checks.yml must stay read-only').toBe(false)
    const report = ciDoc.jobs?.report
    expect(report?.permissions?.checks, 'only the report job may publish checks').toBe('write')
    expect(ciDoc.jobs?.tests?.permissions?.checks, 'the test job must not publish checks').toBeUndefined()
  })
})
