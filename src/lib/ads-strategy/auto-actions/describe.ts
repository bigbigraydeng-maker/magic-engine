/**
 * 把一条「自动处理记录」翻译成人话（FDE 后台用）。纯函数，没有平台真名以外的内部词。
 */
import type { AutoActionRecord, WindowResult } from './records'

const STATUS_WORDS: Record<string, string> = {
  ACTIVE: '在投',
  PAUSED: '已暂停',
  CAMPAIGN_PAUSED: '系列已暂停',
  ADSET_PAUSED: '广告组已暂停',
}

export const PLATFORM_WORDS: Record<AutoActionRecord['platform'], string> = {
  meta: 'Facebook / Instagram',
  google: 'Google',
}

function money(major: number): string {
  return `$${major.toLocaleString('en-NZ', { maximumFractionDigits: major >= 100 ? 0 : 2 })}`
}

function budget(minor: number | null): string {
  return minor === null ? '读不到' : `${money(minor / 100)}/天`
}

function statusWord(status: string | null): string {
  if (!status) return '读不到'
  return STATUS_WORDS[status] ?? status
}

export function changeLine(r: AutoActionRecord): string {
  if (r.outcome === 'failed') return r.kind === 'pause' ? '想暂停，没改成' : `想改成 ${budget(r.afterBudgetMinor)}，没改成`
  if (r.kind === 'pause') return `${statusWord(r.beforeStatus)} → ${statusWord(r.afterStatus)}`
  return `${budget(r.beforeBudgetMinor)} → ${budget(r.afterBudgetMinor)}`
}

export function readbackLine(r: AutoActionRecord): { tone: 'ok' | 'bad' | 'none'; text: string } {
  if (r.outcome === 'failed') return { tone: 'bad', text: `没改成${r.failure ? `：${r.failure}` : ''}` }
  if (r.outcome === 'in_progress') return { tone: 'none', text: '还在执行，没到核对那一步' }
  if (r.readback === 'match') return { tone: 'ok', text: '改完回平台核对过，一致' }
  if (r.readback === 'mismatch') return { tone: 'bad', text: `改完回平台核对，对不上${r.readbackDetail ? `：${r.readbackDetail}` : ''}` }
  return { tone: 'none', text: '没有核对记录' }
}

export function initiatorLine(r: AutoActionRecord): string {
  if (r.initiator === 'ads_health_button') return '健康页止损按钮（分不出是定时任务还是人点的）'
  if (r.initiator === 'person') return '内部人员手动发起'
  return '系统自动发起'
}

export function windowLine(w: WindowResult | null): string {
  if (!w) return '没有数据（没测成，不是 0）'
  const partial = w.days < 7 ? `（只有 ${w.days} 天有数据）` : ''
  return `花了 ${money(w.spend)}，来了 ${w.results} 个结果${partial}`
}

function perDay(w: WindowResult): { spend: number; results: number } {
  return { spend: w.spend / w.days, results: w.results / w.days }
}

/** 改后效果：满 7 天才下结论；按日均比，因为前后有数据的天数可能不一样。 */
export function effectLine(r: Pick<AutoActionRecord, 'outcome' | 'before7d' | 'after7d'>): string {
  const { before7d: before, after7d: after } = r
  if (r.outcome === 'failed') return '没改成，不看效果'
  if (after.state === 'waiting') {
    const sofar = after.window ? `；目前 ${after.window.days} 天花了 ${money(after.window.spend)}，来了 ${after.window.results} 个结果` : ''
    const age = after.daysElapsed === 0 ? '改完还不满 1 天' : `改完才 ${after.daysElapsed} 天`
    return `${age}，满 7 天再下结论${sofar}`
  }
  if (!after.window || !before) return `7 天到了，但${!before ? '改前' : '改后'}没有数据，判断不了`
  const b = perDay(before)
  const a = perDay(after.window)
  return `7 天后：日均花费 ${money(b.spend)} → ${money(a.spend)}，日均结果 ${b.results.toFixed(1)} → ${a.results.toFixed(1)}`
}

export function rollbackLine(r: AutoActionRecord): string {
  if (r.rollback === 'rolled_back') return '已撤回'
  if (r.rollback === 'rollback_failed') return '尝试撤回过，没撤成'
  return '没撤回'
}

export function formatNzTime(iso: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Pacific/Auckland', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso))
}
