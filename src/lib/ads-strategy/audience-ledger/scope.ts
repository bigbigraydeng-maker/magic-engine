/**
 * 找人台账只算这个客户自己的广告组：跟成绩单「近 30 天带来的客人质量」同一套切法
 * （qualified-leads-loader.unitsForQualified → 共用账户跳过、按创意主页切、分不清的整户不算）。
 *
 * 🔴 拿不准一律不算客户的（fail-closed）：核实不了的账户，它的广告组不进台账，台账标 partial，
 *    「没有一个组……」这类断点（B1、B3、B7）不判，页头写明原因。
 * 🔴 名单是账户级的，没法按主页切：账户里有别家的组时，页头提醒名单表里可能混着别家的名单。
 * 纯函数（ledgerScopeFrom 只调同样是纯函数的 scopeAccountToClient）。
 */

import { scopeAccountToClient } from '@/lib/ads-strategy/portfolio/diagnostics/ownership'
import type { DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import { normalizeAccountId } from './details'
import type { LedgerBuildInput } from './types'

export type AccountScope =
  /** 归属核实得了：只留这些广告组；droppedOther = 切掉的别家（或核实不了是谁家）的组数 */
  | { kind: 'own'; adsetIds: string[]; droppedOther: number }
  /** 登记在不止一个客户名下：整个账户不读 */
  | { kind: 'shared' }
  /** 分不清哪些组是这个客户的（没登记主页又多主页 / 广告快照太旧）：组不算进来 */
  | { kind: 'unknown'; detail: string }

/** 键是带 `act_` 的账户编号。用普通对象，能直接过 Inngest 的步骤返回值。 */
export type LedgerScope = Record<string, AccountScope>

const accountLabel = (id: string) => `尾号 ${id.replace(/^act_/, '').slice(-4)} 的账户`

export function ledgerScopeFrom(input: DiagnosisInput): LedgerScope {
  const out: LedgerScope = {}
  for (const raw of input.accounts) {
    const key = normalizeAccountId(raw.adAccountId)
    if (raw.shared) {
      out[key] = { kind: 'shared' }
      continue
    }
    const scoped = scopeAccountToClient(raw, input.clientPageId, input.date, input.evaluatedAt)
    if (scoped.accountLevelOnly) {
      out[key] = { kind: 'unknown', detail: scoped.excluded[0]?.detail ?? '分不清哪些广告组是这个客户的' }
      continue
    }
    const ids = new Set<string>()
    for (const s of scoped.account.snapshots) if (s.level === 'adset') ids.add(s.entity_id)
    for (const r of scoped.account.daily) if (r.level === 'adset') ids.add(r.entity_id)
    out[key] = { kind: 'own', adsetIds: [...ids].sort(), droppedOther: scoped.droppedAdsetIds.size }
  }
  return out
}

/** 按归属切台账输入。scope = null：这次核实不了任何账户的归属（读成绩单数据出错）。 */
export function applyLedgerScope(input: LedgerBuildInput, scope: LedgerScope | null): LedgerBuildInput {
  const notes = [...(input.notes ?? [])]
  if (scope === null) {
    notes.push('这次核实不了哪些广告组是这个客户的（读成绩单数据出错），广告组都没算进来；「没有一个组……」这类断点（B1、B3、B7）这次不判。')
    return { ...input, adsets: [], notes, adsetScope: 'partial' }
  }
  const shared = new Set<string>()
  const own = new Map<string, Set<string>>()
  const mixed: string[] = []
  let partial = false
  for (const acct of input.accounts) {
    const s = scope[acct]
    if (s === undefined) {
      partial = true
      notes.push(`${accountLabel(acct)}这次核实不了哪些广告组是这个客户的，它的广告组没算进来。`)
    } else if (s.kind === 'shared') {
      shared.add(acct)
      notes.push(`${accountLabel(acct)}登记在不止一个客户名下，台账不读这个账户。`)
    } else if (s.kind === 'unknown') {
      partial = true
      notes.push(`${accountLabel(acct)}：${s.detail}；它的广告组没算进来。`)
    } else {
      own.set(acct, new Set(s.adsetIds))
      if (s.droppedOther > 0) {
        mixed.push(acct)
        notes.push(`${accountLabel(acct)}里有 ${s.droppedOther} 个广告组不是（或核实不了是）这个客户的，已排除；名单是整个账户共有的，没有证据是这个客户的名单标「分不清是谁的」，不算进 B3、也不给模型。`)
      }
    }
  }
  if (partial) notes.push('有账户的广告组没算进来，「没有一个组……」这类断点（B1、B3、B7）这次不判。')
  return {
    ...input,
    accounts: input.accounts.filter(a => !shared.has(a)),
    audiences: input.audiences.filter(a => !shared.has(normalizeAccountId(a.adAccountId))),
    adsets: input.adsets.filter(a => own.get(normalizeAccountId(a.adAccountId))?.has(a.id) === true),
    notes,
    adsetScope: partial ? 'partial' : (input.adsetScope ?? 'complete'),
    mixedAccounts: mixed,
  }
}
