/**
 * 管理（CRM v2 第一阶段，只给 Magic Engine 内部管理员）：平时用不到的入口都收在这一页。
 * 不是内部管理员 → 当作没有这一页（404），不暴露它存在。页头和顶部导航由 CRM 外壳统一给，这里只出卡片。
 * 没有数字角标：现有接口里没有现成的、足够轻的计数，先不做。
 */

import { notFound } from 'next/navigation'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { hasIndustryFeature } from '@/lib/clients/industry-features'
import { canEditSettings } from '@/lib/crm/email-templates/settings-input'
import { supabaseAdmin } from '@/lib/supabase'
import { ManageHub } from '../_components/ManageHub'

export const dynamic = 'force-dynamic'

async function clientShowsAgents(clientId: string): Promise<boolean> {
  try {
    const { data } = await supabaseAdmin.from('clients').select('industry').eq('id', clientId).maybeSingle()
    return hasIndustryFeature((data as { industry?: string | null } | null)?.industry, 'agents')
  } catch {
    // Cannot read the industry: hide the conditional card (same default as the rest of the CRM).
    return false
  }
}

export default async function CrmManagePage({ params }: { params: { id: string } }): Promise<JSX.Element> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok || !canEditSettings(access.user.email, access.allowedClientId)) notFound()
  const showAgents = await clientShowsAgents(params.id)
  return <ManageHub clientId={params.id} showAgents={showAgents} />
}
