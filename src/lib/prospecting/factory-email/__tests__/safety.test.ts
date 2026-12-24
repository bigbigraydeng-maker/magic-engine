// @vitest-environment node
import { readFileSync, readdirSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { sendRecordsCsv } from '../export'
import { createDryRunTransport, resolveFactoryTransport } from '../transport'
import type { SendRecord } from '../types'

const ROOT = process.cwd()
const PACKAGE_DIR = path.join(ROOT, 'src/lib/prospecting/factory-email')
const API_DIR = path.join(ROOT, 'src/app/api/admin/prospecting/factory-email')
const SQL = readFileSync(path.join(ROOT, 'supabase/migrations/20261224090000_factory_email_outreach.sql'), 'utf8')
const SQL_CODE = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe('no real send is possible from this feature', () => {
  it('the app transport is the dry run, whatever the environment says', async () => {
    const before = { ...process.env }
    Object.assign(process.env, { FACTORY_OUTREACH_SEND_ENABLED: 'true', RESEND_API_KEY: 're_test', NODE_ENV: 'production' })
    try {
      const transport = resolveFactoryTransport()
      expect(transport.mode).toBe('dry_run')
      expect(await transport.send({ sendId: 's', to: 'a@b.cn', subject: 'x', body: 'y' })).toEqual({ kind: 'dry_run' })
    } finally {
      process.env = before
    }
    expect(await createDryRunTransport().send({ sendId: 's', to: 'a@b.cn', subject: 'x', body: 'y' })).toEqual({ kind: 'dry_run' })
  })

  it('no file in the package or its routes imports a mail SDK, another send path, or calls the network', () => {
    const files = [...sourceFiles(PACKAGE_DIR), ...sourceFiles(API_DIR)]
    expect(files.length).toBeGreaterThanOrEqual(11)
    const banned = /from ['"](resend|nodemailer|@sendgrid[^'"]*|mailgun[^'"]*|googleapis|@\/lib\/email[^'"]*|@\/lib\/mailchimp[^'"]*|@\/lib\/crm\/email-templates[^'"]*|@\/lib\/gmail[^'"]*|inngest[^'"]*)['"]|\bfetch\(|RESEND_API_KEY|smtp/i
    for (const file of files) expect({ file: path.relative(ROOT, file), hit: banned.test(readFileSync(file, 'utf8')) }).toEqual({ file: path.relative(ROOT, file), hit: false })
  })

  it('every route checks for a global admin before anything else', () => {
    const routes = sourceFiles(API_DIR)
    expect(routes).toHaveLength(4)
    for (const file of routes) {
      const src = readFileSync(file, 'utf8')
      const guard = src.indexOf('await requireGlobalAdmin()')
      expect(guard).toBeGreaterThan(-1)
      for (const later of ['req.json()', 'createFactoryEmailStore(', 'resolveFactoryTransport()']) {
        const at = src.indexOf(later, src.indexOf('export async function'))
        if (at > -1) expect(at).toBeGreaterThan(guard)
      }
    }
  })

  it('only the service calls confirmBatch on the store, and only the confirm route calls the service confirm', () => {
    for (const file of [...sourceFiles(PACKAGE_DIR), ...sourceFiles(API_DIR)]) {
      const name = path.relative(ROOT, file)
      const src = readFileSync(file, 'utf8')
      if (/store\.confirmBatch\(/.test(src)) expect(name).toBe('src/lib/prospecting/factory-email/service.ts')
      if (/from ['"]@\/lib\/prospecting\/factory-email\/service['"]/.test(src) && /\bconfirmBatch\b/.test(src)) {
        expect(name).toMatch(/confirm\/route\.ts$/)
      }
    }
  })
})

describe('database change (text check; it has not been applied to any database)', () => {
  it('every policy is locked to service_role and row security is on for both tables', () => {
    const policies = SQL.split(/create policy/i).slice(1)
    expect(policies).toHaveLength(2)
    for (const p of policies) expect(p).toMatch(/for all to service_role using \(true\) with check \(true\)/i)
    for (const t of ['factory_email_batches', 'factory_email_sends']) {
      expect(SQL).toMatch(new RegExp(`alter table ${t} enable row level security`, 'i'))
    }
  })

  it('is additive only and carries no client id', () => {
    expect(SQL_CODE).not.toMatch(/\bdrop table\b|\bdrop column\b|\balter column\b|\brename\b|\bdelete from\b|\btruncate\b/i)
    expect(SQL_CODE).not.toMatch(/client_id/i)
  })

  it('the database itself refuses a confirmed batch with no person, an oversized batch, and a second live letter to one mailbox', () => {
    expect(SQL).toMatch(/factory_email_batches_confirmed_has_person/)
    expect(SQL).toMatch(/item_count between 1 and 60/)
    expect(SQL).toMatch(/min_interval_seconds between 30 and 3600/)
    expect(SQL).toMatch(/unique index if not exists idx_factory_email_sends_one_live_per_email[\s\S]*where status in \('queued', 'sending', 'sent', 'unknown'\)/)
    expect(SQL).toMatch(/unique index if not exists idx_factory_email_sends_one_live_per_company[\s\S]*contact_domain is not null and status in \('queued', 'sending', 'sent', 'unknown'\)/)
    expect(SQL).toMatch(/on delete restrict/i)
  })
})

describe('send-record export', () => {
  const base: SendRecord = {
    id: 'i', batchId: 'b', rowIndex: 0, factoryName: '=HYPERLINK("http://x")', category: 'hats', website: null,
    email: 'a@a.cn', emailDomain: 'a.cn', contactDomain: 'a.cn', sourceChannel: '1688', airtableRecordId: 'rec1',
    subject: 's', body: 'b', bodySha256: 'h', status: 'dry_run', note: 'say "hi"', providerMessageId: null, attemptedAt: null,
  }

  it('keeps the workspace record id, labels a dry run as not sent, and defuses spreadsheet formulas', () => {
    const csv = sendRecordsCsv([{ ...base, rowIndex: 1, airtableRecordId: 'rec2', status: 'sent' }, base])
    const lines = csv.trim().split('\n')
    expect(lines[0]).toBe('record_id,factory,category,email,website,source,status,status_label,note,attempted_at,message_id')
    expect(lines[1]).toContain('"rec1"')
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`)
    expect(lines[1]).toContain('"演练，没有真发"')
    expect(lines[1]).toContain('"say ""hi"""')
    expect(lines[2]).toContain('"已发出"')
  })
})
