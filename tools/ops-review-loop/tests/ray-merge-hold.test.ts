import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { FILE_READ_FAILED } from '../src/ray-file-read.mjs'
import { assessRayMergeHold } from '../src/ray-merge-hold.mjs'

const campaignWrites = ['@/lib/meta/', 'campaign-writes'].join('')

function quotedImport(names: string, spec: string): string {
  return ['import { ', names, " } from '", spec, "'"].join('')
}

const sql = (body: string) => ({
  filename: 'supabase/migrations/20261210_one.sql',
  patch: body.split('\n').map((line) => `+${line}`).join('\n'),
})

describe('Ray merges only three kinds, judged from the change', () => {
  it('holds a budget write, a Meta credential assignment, and each way of deleting rows', () => {
    const budget = assessRayMergeHold([
      {
        filename: 'src/lib/meta/campaign-writes.ts',
        patch: '+    response = await setCampaignDailyBudget(id, token, 100)\n',
      },
    ])
    expect(budget.hold).toBe(true)
    expect(budget.reason).toContain('会新建或改动广告系列、预算或出价')

    const bid = assessRayMergeHold([
      {
        filename: 'src/lib/meta/ad-publisher.ts',
        patch: "+    bid_strategy: 'LOWEST_COST_WITHOUT_CAP',\n",
      },
    ])
    expect(bid.hold).toBe(true)
    expect(bid.reason).toContain('会新建或改动广告系列、预算或出价')

    const credential = assessRayMergeHold([
      { filename: '.env', patch: '+META_ACCESS_TOKEN=replace-me\n' },
    ])
    expect(credential.hold).toBe(true)
    expect(credential.reason).toContain('动 Meta 凭证')

    for (const statement of [
      'ALTER TABLE memory DROP COLUMN note;',
      'DROP TABLE memory;',
      'TRUNCATE memory;',
      'DELETE FROM memory WHERE id = 1;',
    ]) {
      const result = assessRayMergeHold([sql(statement)])
      expect(result.hold, statement).toBe(true)
      expect(result.reason).toContain('会删数据库数据')
    }

    const rollback = assessRayMergeHold([
      {
        filename: 'supabase/rollbacks/20261210_one.sql',
        patch: '+ALTER TABLE memory DROP COLUMN note;\n',
      },
    ])
    expect(rollback.hold).toBe(true)
    expect(rollback.reason).toContain('会删数据库数据')
  })

  it('holds a rename, a type change, an ad status write, and an outbound send', () => {
    const rename = assessRayMergeHold([sql('ALTER TABLE memory RENAME COLUMN note TO body;')])
    expect(rename.hold).toBe(true)
    expect(rename.reason).toContain('撤不回的数据库结构改动')

    const typed = assessRayMergeHold([sql('ALTER TABLE memory ALTER COLUMN note TYPE text;')])
    expect(typed.hold).toBe(true)

    const status = assessRayMergeHold([
      { filename: 'src/lib/meta/campaign-writes.ts', patch: '+await setCampaignStatus(id, token, "PAUSED")\n' },
    ])
    expect(status.hold).toBe(true)

    const mail = assessRayMergeHold([
      { filename: 'src/lib/microsoft/mail-send.ts', patch: '+await sendMailReply(input)\n' },
    ])
    expect(mail.hold).toBe(true)
    expect(mail.reason).toContain('花钱、对外发布或发邮件')

    const outbound = assessRayMergeHold([
      { filename: 'src/lib/conversions/payment-match-run.ts', patch: '+await sendApprovedOutcome(id, deps)\n' },
    ])
    expect(outbound.hold).toBe(true)
  })

  it('does not hold an added table or column, a rebuilt constraint, or ON DELETE', () => {
    for (const statement of [
      'CREATE TABLE memory (id uuid primary key);',
      'ALTER TABLE memory ADD COLUMN note text;',
      'CREATE INDEX memory_note ON memory (note);',
      'ALTER TABLE memory DROP CONSTRAINT memory_status_check;',
      'ALTER TABLE memory ADD CONSTRAINT memory_status_check CHECK (status <> \'\');',
      'account_id uuid REFERENCES accounts(id) ON DELETE CASCADE',
    ]) {
      const result = assessRayMergeHold([sql(statement)])
      expect(result.hold, statement).toBe(false)
    }
  })

  it('does not hold a confirmation card, an example env file, a migration-named doc, or a read-only runbook', () => {
    const card = assessRayMergeHold([
      {
        filename: 'src/lib/meta-ads/budget-cards.ts',
        patch: '+export const hint = "确认后才会改日预算"\n',
      },
    ])
    expect(card.hold).toBe(false)

    const example = assessRayMergeHold([
      { filename: '.env.example', patch: '+META_ACCESS_TOKEN=\n' },
    ])
    expect(example.hold).toBe(false)

    const namedDoc = assessRayMergeHold([
      {
        filename: 'docs/playbooks/social/MIGRATION-MAP.md',
        patch: '+token refresh is documented here\n',
      },
    ])
    expect(namedDoc.hold).toBe(false)

    const runbook = assessRayMergeHold([
      {
        filename: 'docs/runbooks/meta-token-check.sql',
        patch: '+SELECT id FROM meta_tokens;\n',
      },
    ])
    expect(runbook.hold).toBe(false)

    const prose = assessRayMergeHold([
      {
        filename: 'docs/runbooks/system-user-token.md',
        patch: '+Fill the system user token in the Meta UI.\n',
      },
    ])
    expect(prose.hold).toBe(false)

    const testImport = assessRayMergeHold([
      {
        filename: 'tools/ops-review-loop/tests/a-level-auto-merge.test.ts',
        patch: `+${quotedImport('setCampaignDailyBudget', campaignWrites)}\n`,
      },
    ])
    expect(testImport.hold).toBe(false)
  })

  it('fails closed when SQL or a real env file cannot be read, and says so', () => {
    const sqlUnread = assessRayMergeHold(
      [{ filename: 'supabase/migrations/20261210_one.sql' }],
      { 'supabase/migrations/20261210_one.sql': FILE_READ_FAILED },
    )
    expect(sqlUnread.hold).toBe(true)
    expect(sqlUnread.reason).toContain('判断不了')

    const envUnread = assessRayMergeHold([{ filename: '.env.local' }])
    expect(envUnread.hold).toBe(true)
    expect(envUnread.reason).toContain('判断不了')
  })

  it('does not hold an ordinary source file just because the read failed', () => {
    const path = 'src/lib/not-on-the-list/bridge.ts'
    const unread = assessRayMergeHold(
      [{ filename: path, patch: '+export const n = 1\n' }],
      { [path]: FILE_READ_FAILED },
    )
    expect(unread.hold).toBe(false)

    const noDiff = assessRayMergeHold([{ filename: path }], { [path]: null })
    expect(noDiff.hold).toBe(false)
  })

  it('does not treat its own source as a budget write or a deleting statement', () => {
    const path = 'tools/ops-review-loop/src/ray-merge-hold.mjs'
    const source = readFileSync(join(process.cwd(), path), 'utf8')
    const result = assessRayMergeHold([{ filename: path, status: 'added' }], { [path]: source })
    expect(result.hold).toBe(false)
  })
})
