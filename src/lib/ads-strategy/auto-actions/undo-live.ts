/**
 * 撤回前读平台：这个对象现在什么样、加回去会不会超每日上限。
 * 只读平台和数据库，不写任何东西。出卡（申请撤回）和真正撤回（内核 apply 步）都用这一份。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAdSetStatus } from '@/lib/meta/adsets'
import { getCampaignDetails } from '@/lib/meta/campaign-management'
import { canonicalAccountDigits } from '@/lib/meta/ad-account-binding'
import { loadMoneyBudgetLive } from '@/lib/ads-budget-card/money-live'
import { raiseQuotaBlock } from '@/lib/ads-budget-card/raise-quota'
import type { LiveTarget, UndoPlan } from './undo-plan'

/** 跟快照同一口径（parseBudgetMinor）：空 / 0 = 没有这项预算。 */
function cents(raw: string | undefined): number | null {
  const text = raw?.trim() ?? ''
  if (!/^\d+$/.test(text)) return null
  const n = Number(text)
  return n > 0 ? n : null
}

/** 读平台上这个对象此刻的日预算和状态。对象不在这个广告账户下 = 读不到（null）。 */
export async function readUndoLive(plan: UndoPlan, token: string): Promise<LiveTarget | null> {
  const digits = canonicalAccountDigits(plan.adAccountId)
  if (plan.level === 'campaign') {
    const c = await getCampaignDetails(plan.entityId, token)
    if (!c || c.id !== plan.entityId || !c.account_id || canonicalAccountDigits(c.account_id) !== digits) return null
    return { dailyBudgetCents: cents(c.daily_budget), lifetimeBudgetCents: cents(c.lifetime_budget), status: c.status ?? null }
  }
  const s = await getAdSetStatus(plan.entityId, token)
  if (!s || s.id !== plan.entityId || !s.account_id || canonicalAccountDigits(s.account_id) !== digits) return null
  return { dailyBudgetCents: cents(s.daily_budget), lifetimeBudgetCents: cents(s.lifetime_budget), status: s.status ?? null }
}

/**
 * 加回去会不会超这个广告账户 / 这位客户的每日上限（同预算卡那一套上限）。
 * 撤回减预算：从现在的数加回到改前的数。撤回暂停：这个组的日预算重新算进在投合计。
 * 对象本身不在投（不算进在投合计）的，加回去当天不多花钱，不拦。读不到上限就不撤。
 */
export async function undoCapBlock(sb: SupabaseClient, clientId: string, plan: UndoPlan): Promise<string | null> {
  const before = plan.kind === 'budget' ? plan.expectedNowCents : 0
  const live = await loadMoneyBudgetLive(sb, clientId, {
    level: plan.level,
    entityId: plan.entityId,
    adAccountId: plan.adAccountId,
    name: null,
    beforeCents: before,
    afterCents: plan.kind === 'budget' ? plan.restoreCents : before + 1,
  })
  if (plan.kind === 'budget' && live.countedInLive === false) return null
  if (plan.kind === 'budget' && live.countedInLive !== true) return '读不到这个对象算不算在投，没有撤。'
  // 撤回暂停：广告组自己没有日预算（预算在系列上）= 重开这个组不改任何日预算合计。
  const after = plan.kind === 'budget' ? plan.restoreCents : live.currentCents ?? 0
  if (after <= before) return null
  if (live.accountLiveCents === null || live.accountCapCents === null) return '这个广告账户的每日上限读不到，没有撤。'
  if (live.otherAccountsLiveCents === null || live.clientCapCents === null) return '这位客户的每日上限读不到，没有撤。'
  return raiseQuotaBlock(before, after, {
    accountLiveCents: live.accountLiveCents,
    accountCapCents: live.accountCapCents,
    clientLiveCents: live.accountLiveCents + live.otherAccountsLiveCents,
    clientCapCents: live.clientCapCents,
    siblingAccountCents: 0,
    siblingClientCents: 0,
  })?.replace('没有改', '没有撤') ?? null
}
