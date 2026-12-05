/**
 * 找人台账 · 只读展示（服务端组件，无交互）。数据由 page.tsx 现算后传进来。
 * 读不到的格子一律写「读不到」，不写 0。
 */

import type { AudienceLedger, Breakpoint, LedgerAudience, LedgerAudienceKind } from '@/lib/ads-strategy/audience-ledger/types'

const KIND_LABEL: Record<LedgerAudienceKind, string> = {
  lookalike: '相似人群',
  customer_list: '客户名单',
  exclusion: '排除名单',
  pool: '池子',
}

const MODE_LABEL = { live: '真发', dry_run: '试运行', off: '没开' } as const

const TH = 'text-left text-gray-500 font-normal pr-3 pb-1 whitespace-nowrap'
const TD = 'pr-3 py-1 align-top text-gray-700 whitespace-nowrap'
/** 名字、名单列表这类长文字列：允许换行 */
const TDW = 'pr-3 py-1 align-top text-gray-700'
const CARD = 'rounded-xl border border-gray-200 bg-white p-4 space-y-3'

function accountLabel(id: string): string {
  return `尾号 ${id.replace(/^act_/, '').slice(-4)}`
}

function dash(v: string | number | null): string {
  return v === null ? '读不到' : String(v)
}

function money(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`
}

function nameOf(ledger: AudienceLedger, id: string): string {
  const a = ledger.audiences.find(x => x.id === id)
  return a?.name ?? id
}

function statusText(a: LedgerAudience): string {
  if (a.deliverable === null) return '读不到'
  return a.deliverable ? '能投' : `不能投${a.deliveryNote ? `（${a.deliveryNote}）` : ''}`
}

function seedText(ledger: AudienceLedger, a: LedgerAudience): string {
  if (a.kind !== 'lookalike') return '—'
  if (a.seedIds === null) return '读不到'
  return a.seedIds.length === 0 ? '不是照名单找的' : a.seedIds.map(id => nameOf(ledger, id)).join('、')
}

function BreakpointList({ breakpoints }: { breakpoints: Breakpoint[] }) {
  if (breakpoints.length === 0) return <p className="text-sm text-gray-500">这条线没发现断点。</p>
  return (
    <ul className="space-y-2">
      {breakpoints.map(b => (
        <li key={b.code} className="text-sm text-gray-700">
          <span className="font-semibold text-gray-900">{b.title}</span>
          <span className="block text-gray-600">{b.detail}</span>
        </li>
      ))}
    </ul>
  )
}

function SignalTable({ ledger }: { ledger: AudienceLedger }) {
  const { signals } = ledger
  if (signals.tiers.length === 0) return <p className="text-sm text-gray-500">这个客户没开「客人走到哪一步报回 Facebook」。</p>
  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-500">
        模式：{MODE_LABEL[signals.mode]} · 近 30 天每天回报任务没跑的日子：{signals.jobMissedDays.length} 天
        {signals.jobMissedDays.length > 0 ? `（${signals.jobMissedDays.join('、')}）` : ''}
      </p>
      <table className="min-w-full text-xs">
        <thead><tr><th className={TH}>档</th><th className={TH}>近 30 天几条</th><th className={TH}>最后一天</th></tr></thead>
        <tbody>
          {signals.tiers.map(t => (
            <tr key={t.eventName}><td className={TD}>{t.eventName}</td><td className={TD}>{t.count30d}</td><td className={TD}>{dash(t.lastDay)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AdsetTable({ ledger }: { ledger: AudienceLedger }) {
  if (ledger.adsets.length === 0) return <p className="text-sm text-gray-500">近 30 天没有花钱、也没有开着的广告组。</p>
  const names = (ids: string[]) => (ids.length === 0 ? '没有' : ids.map(id => nameOf(ledger, id)).join('、'))
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead><tr>{['广告组', '账户', '近 30 天花费', '找人目标', '包含哪些名单', '排除哪些名单', '自动扩人群'].map(h => <th key={h} className={TH}>{h}</th>)}</tr></thead>
        <tbody>
          {ledger.adsets.map(s => (
            <tr key={s.id}>
              <td className={`${TDW} min-w-[10rem]`}>{s.name ?? s.id}{s.active ? '' : '（停着）'}</td>
              <td className={TD}>{accountLabel(s.adAccountId)}</td>
              <td className={TD}>{money(s.spend30d)}</td>
              <td className={TD}>{s.findGoal}</td>
              <td className={`${TDW} min-w-[8rem]`}>{names(s.includedAudienceIds)}</td>
              <td className={`${TDW} min-w-[8rem]`}>{names(s.excludedAudienceIds)}</td>
              <td className={TD}>{s.advantageAudience === null ? '读不到' : s.advantageAudience === 1 ? '开' : '关'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AudienceTable({ ledger, account }: { ledger: AudienceLedger; account: string }) {
  const rows = ledger.audiences.filter(a => a.adAccountId === account)
  const spending = ledger.spendingAccounts.includes(account)
  const refs = (list: { id: string; name: string | null }[]) => (list.length === 0 ? '没人' : list.map(x => x.name ?? x.id).join('、'))
  const head = ['名单', '种类', '人数', '状态', '建了几天', '最近更新', '种子', '谁在用', '谁在排除', 'ME 登记']
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-gray-800">
        {accountLabel(account)} 的账户 · {spending ? '近 30 天在花钱' : '近 30 天没花钱'} · {rows.length} 份名单
      </p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead><tr>{head.map(h => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map(a => (
              <tr key={a.id}>
                <td className={`${TDW} min-w-[12rem]`}>{a.name ?? a.id}</td>
                <td className={TD}>{KIND_LABEL[a.kind]}{a.ownerUnverified ? '（分不清是谁的）' : ''}</td>
                <td className={TD}>{a.size === null ? '读不到' : a.size.toLocaleString('en-US')}</td>
                <td className={`${TDW} min-w-[5rem]`}>{statusText(a)}</td>
                <td className={TD}>{dash(a.ageDays)}</td>
                <td className={TD}>{a.updatedDaysAgo === null ? '读不到' : `${a.updatedDaysAgo} 天前`}</td>
                <td className={`${TDW} min-w-[8rem]`}>{seedText(ledger, a)}</td>
                <td className={`${TDW} min-w-[6rem]`}>{refs(a.includedBy)}</td>
                <td className={`${TDW} min-w-[6rem]`}>{refs(a.excludedBy)}</td>
                <td className={TD}>{a.registered ? `登记了${a.registryExclusion ? '（只排除）' : ''}` : '没登记'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function LedgerView({ ledger, breakpoints, capturedLabel }: { ledger: AudienceLedger; breakpoints: Breakpoint[]; capturedLabel: string }) {
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">
        今天 {ledger.asOfDate} · 广告数据截至 {capturedLabel} · ME 名单登记表 {ledger.registryCount} 行 · 只读，这一页不改任何名单和广告
      </p>
      {ledger.caveats.length > 0 && (
        <ul className="text-xs text-amber-800 bg-amber-50 rounded px-3 py-2 space-y-1">
          {ledger.caveats.map(c => <li key={c}>{c}</li>)}
        </ul>
      )}
      <section className={CARD}><h2 className="text-sm font-semibold text-gray-800">断点（{breakpoints.length} 处）</h2><BreakpointList breakpoints={breakpoints} /></section>
      <section className={CARD}><h2 className="text-sm font-semibold text-gray-800">回报：客人走到哪一步，报回 Facebook</h2><SignalTable ledger={ledger} /></section>
      <section className={CARD}><h2 className="text-sm font-semibold text-gray-800">近 30 天花过钱或开着的广告组在找谁</h2><AdsetTable ledger={ledger} /></section>
      <section className={CARD}>
        <h2 className="text-sm font-semibold text-gray-800">名单（按账户）</h2>
        {ledger.accounts.map(acc => <AudienceTable key={acc} ledger={ledger} account={acc} />)}
      </section>
    </div>
  )
}
