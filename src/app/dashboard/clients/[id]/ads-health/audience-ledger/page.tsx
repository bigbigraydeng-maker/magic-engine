/**
 * 找人台账（只读）：一个客户在 Facebook 上「找什么人」这条链，今天哪里通、哪里断。
 * 每次打开现算（读每日快照 + 只读补查 Facebook 名单细节），不存库、不改任何名单和广告。
 * 🔴 只给内部员工看（不限客户的管理员）：跟广告组明细（/api/clients/[id]/ad-health/entities）同一道门。
 *    台账里是 ME 内部的断点判断，打开一次还会用客户的 Facebook 授权读一轮名单细节，客户账号不该看到、也不该能触发。
 * 图纸：docs/specs/2026-12-05-ads-audience-ledger-v1.md。
 */

import Link from 'next/link'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { readAudienceLedger } from '@/lib/ads-strategy/audience-ledger/read'
import { LedgerView } from './ledger-view'

export const dynamic = 'force-dynamic'

function capturedLabel(iso: string | null, tz: string | null): string {
  if (!iso) return '读不到'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: tz ?? 'UTC', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso))
}

export default async function AudienceLedgerPage({ params }: { params: { id: string } }) {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return <Notice title="无权访问" body={access.error} />
  if (access.tier !== 'admin' || access.allowedClientId !== null) {
    return <Notice title="无权访问" body="找人台账暂只对内部员工开放" />
  }

  const read = await readAudienceLedger(params.id, { nowMs: Date.now(), fetchDetails: true })

  return (
    <div className="mx-auto w-full max-w-[1500px] px-5 py-6 sm:px-8">
      <div className="mb-6">
        <Link href={`/dashboard/clients/${params.id}/ads-health`} className="text-xs font-bold text-me-charcoal/45 hover:text-me-ochre">
          ← 返回广告
        </Link>
        <h1 className="mt-1 font-display text-2xl font-black text-me-charcoal">找人台账</h1>
        <p className="mt-1 text-sm font-semibold text-me-charcoal/55">
          回报 → 种子 → 相似人群 → 排除 → 谁在用，五样摆在一张表里，断在哪一段一眼看出来。
        </p>
      </div>
      {'error' in read
        ? <Notice title="这次读不出台账" body={read.error} />
        : <LedgerView ledger={read.ledger} breakpoints={read.breakpoints} capturedLabel={capturedLabel(read.ledger.snapshotCapturedAt, read.timezone)} />}
    </div>
  )
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="mx-auto max-w-xl px-5 py-16 text-center">
      <p className="font-black text-me-charcoal">{title}</p>
      <p className="mt-2 text-sm font-semibold text-me-charcoal/55">{body}</p>
    </div>
  )
}
