/**
 * 读一个客户的找人台账 + 断点：台账页、每周提议、以后卫青主脑共用这一个入口。
 *
 * 🔴 只读：读库（每日快照、花费、回报、登记表、成绩单同一份诊断输入）+ 可选向 Facebook 只读补查名单细节。
 *    不建、不改、不删任何名单，不改广告、预算、开关，不写库。
 * 🔴 只算这个客户自己的广告组（scope.ts，跟成绩单同一套按主页切法）；核实不了的不算，台账标 partial。
 * 永不抛：读不出或拼不出返回 `{ error }`（大白话，可直接给人看）。
 */

import { loadDiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/loader'
import type { DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import { buildLedger } from './build'
import { detectBreakpoints, shiftDay } from './breakpoints'
import { loadLedgerInput, type LedgerLoad } from './loader'
import { applyLedgerScope, ledgerScopeFrom } from './scope'
import type { AudienceLedger, Breakpoint } from './types'

export interface AudienceLedgerRead {
  ledger: AudienceLedger
  /** 按编号排好的断点 B1–B8（只含命中的） */
  breakpoints: Breakpoint[]
  clientLabel: string
  /** 第一个广告账户的时区，读不到为 null */
  timezone: string | null
  /** 原始读库结果（切归属之前）；每周提议算上周花费要用，别的调用方一般用不上 */
  load: LedgerLoad
  /** 成绩单同一份诊断输入（截至昨天）；每周提议算各组成绩要用。读不出为 null */
  diagnosis: DiagnosisInput | null
}

async function loadDiagnosisForScope(clientId: string, asOf: string, nowMs: number): Promise<DiagnosisInput | null> {
  try {
    // 不读 Facebook 每小时花费：台账和每周成绩都用不上，白加限流和时长（子牙、魏征第二轮）
    return await loadDiagnosisInput(clientId, shiftDay(asOf, -1), new Date(nowMs).toISOString(), undefined, { allowMetaReads: false })
  } catch (e) {
    console.error('[audience-ledger] diagnosis load failed', { clientId, message: e instanceof Error ? e.message : String(e) })
    return null
  }
}

export async function readAudienceLedger(
  clientId: string,
  opts: { nowMs: number; fetchDetails?: boolean },
): Promise<AudienceLedgerRead | { error: string }> {
  const load = await loadLedgerInput(clientId, { nowMs: opts.nowMs, fetchDetails: opts.fetchDetails ?? true })
  if ('error' in load) return { error: load.error }
  const diagnosis = await loadDiagnosisForScope(clientId, load.input.asOfDate, opts.nowMs)
  try {
    const scoped = applyLedgerScope(load.input, diagnosis === null ? null : ledgerScopeFrom(diagnosis))
    const ledger = buildLedger(scoped)
    return {
      ledger, breakpoints: detectBreakpoints(ledger), clientLabel: load.clientLabel, timezone: load.timezone, load, diagnosis,
    }
  } catch (e) {
    console.error('[audience-ledger] build failed', { clientId, message: e instanceof Error ? e.message : String(e) })
    return { error: '台账拼不出来' }
  }
}
