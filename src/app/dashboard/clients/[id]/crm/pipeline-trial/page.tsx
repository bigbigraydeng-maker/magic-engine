/**
 * 试用页「客人跟进一览」：所有还没成交的客人分成几栏，每栏有时限，超时的标出来。
 * 只读，不发信、不改状态。不进任何导航，只能从链接进；现有页面一处没动（PM 2026-12-11：给 CTS 一个测试页面先体验）。
 * 分栏规则在 `lib/crm/pipeline-trial/lanes.ts`，底下用的是「跟进进度」同一份分组。
 */

import type { ReactNode } from 'react'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { loadFollowupProgress } from '@/lib/crm/followup-progress/load'
import { loadContactNames } from '@/lib/crm/enquiry-daily-load'
import { localDayStartMs } from '@/lib/crm/day-list'
import { loadClientTimeZone } from '@/lib/crm/email-templates/time-zone'
import { buildPipelineTrial, laneMemberIds, parseLane, type PipelineTrial } from '@/lib/crm/pipeline-trial/lanes'
import { loadSystemSends, type SystemSendDay } from '@/lib/crm/pipeline-trial/system-sends'
import { PipelineTrialView } from '../_components/pipeline-trial/PipelineTrialView'

export const dynamic = 'force-dynamic'

const NO_ACCESS_TEXT = '你的账号没有查看这一页的权限。'
const UNAVAILABLE_TEXT = '这一页暂时打不开，请稍后再试；如果一直这样，请告诉 Magic Engine。'

function Shell({ children }: { children: ReactNode }): JSX.Element {
  return <div className="mx-auto w-full max-w-6xl px-5 py-6 sm:px-8">{children}</div>
}

function Notice({ children }: { children: ReactNode }): JSX.Element {
  return <p className="rounded border border-me-charcoal/20 bg-me-ivory p-4 text-sm text-me-charcoal">{children}</p>
}

export default async function PipelineTrialPage({ params, searchParams }: { params: { id: string }; searchParams?: { lane?: string | string[] } }): Promise<JSX.Element> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) {
    return <Shell><Notice>{access.status === 401 || access.status === 403 ? NO_ACCESS_TEXT : UNAVAILABLE_TEXT}</Notice></Shell>
  }
  const now = new Date()
  const started = Date.now()
  let trial: PipelineTrial
  let systemSends: SystemSendDay[]
  try {
    const [detail, timeZone] = await Promise.all([loadFollowupProgress(supabaseAdmin, params.id, now), loadClientTimeZone(supabaseAdmin, params.id)])
    const [names, sends] = await Promise.all([loadContactNames(supabaseAdmin, params.id, laneMemberIds(detail)), loadSystemSends(supabaseAdmin, params.id, now, timeZone)])
    // PM 2026-12-11: on this page the guest who has waited longest for a first contact comes first.
    trial = buildPipelineTrial(detail, names, now, localDayStartMs(now, timeZone), undefined, 'overdue_first')
    systemSends = sends
  } catch (err) {
    console.error('[crm/pipeline-trial] 读数失败:', err)
    return <Shell><Notice>{UNAVAILABLE_TEXT}</Notice></Shell>
  }
  const lane = parseLane(searchParams?.lane) ?? 'first_contact'
  return <Shell><PipelineTrialView clientId={params.id} trial={trial} lane={lane === 'to_quote' ? 'first_contact' : lane} systemSends={systemSends} loadMs={Date.now() - started} /></Shell>
}
