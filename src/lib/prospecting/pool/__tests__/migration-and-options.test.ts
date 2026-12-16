import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { resolveRunOptions } from '../run'
import { POOL_EVENT_REQUESTED } from '../types'

const SQL = readFileSync(path.join(process.cwd(), 'supabase/migrations/20261203090000_prospect_pool.sql'), 'utf8')
const SQL_CODE = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

describe('migration text (static check; a real isolated-database run is a separate step)', () => {
  it('every policy is locked to service_role — a policy without TO service_role is open to anonymous visitors', () => {
    const policies = SQL.split(/create policy/i).slice(1)
    expect(policies).toHaveLength(3)
    for (const p of policies) expect(p).toMatch(/for all to service_role using \(true\) with check \(true\)/i)
  })
  it('row security is enabled on all three tables', () => {
    for (const t of ['prospect_pool', 'prospect_pool_spend', 'prospect_do_not_contact']) {
      expect(SQL).toMatch(new RegExp(`alter table ${t} enable row level security`, 'i'))
    }
  })
  it('the do-not-contact list is append-only at the database: update, delete and truncate all raise', () => {
    expect(SQL).toMatch(/before update or delete on prospect_do_not_contact/i)
    expect(SQL).toMatch(/before truncate on prospect_do_not_contact/i)
    expect(SQL).toMatch(/raise exception/i)
  })
  it('a row that records a refusal statement cannot carry a mailbox', () => {
    expect(SQL).toMatch(/check \(not \(refusal_found and business_email is not null\)\)/i)
  })
  it('the pool never enters the outbound conveyor: it is a separate table with no client_id', () => {
    expect(SQL_CODE).not.toMatch(/client_id/i)
    expect(SQL_CODE).not.toMatch(/outbound_prospects/i)
  })
})

describe('run options', () => {
  it('a scheduled run is never a dry run, even if its payload says so', () => {
    expect(resolveRunOptions('inngest/scheduled.timer', { dry_run: true }, 'true', 'e1').dryRun).toBe(false)
  })
  it('only the manual event with dry_run exactly true is a dry run', () => {
    expect(resolveRunOptions(POOL_EVENT_REQUESTED, { dry_run: true }, undefined, 'e1').dryRun).toBe(true)
    expect(resolveRunOptions(POOL_EVENT_REQUESTED, { dry_run: 'true' }, undefined, 'e1').dryRun).toBe(false)
    expect(resolveRunOptions(POOL_EVENT_REQUESTED, undefined, undefined, 'e1').dryRun).toBe(false)
  })
  it('the switch counts only when it is exactly "true"', () => {
    for (const v of [undefined, '', '1', 'TRUE', 'yes', 'false']) {
      expect(resolveRunOptions(POOL_EVENT_REQUESTED, {}, v, 'e1').enabled).toBe(false)
    }
    expect(resolveRunOptions(POOL_EVENT_REQUESTED, {}, 'true', 'e1').enabled).toBe(true)
  })
})
