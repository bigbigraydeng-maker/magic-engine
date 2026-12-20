'use client'

/**
 * 只看一个出发日期时，订单表上方的一行：几单 · 录了几位客人 · 几单人数对不上，
 * 外加「导出客人名单（CSV）」。只算没取消的订单。
 */

import { useEffect, useState } from 'react'
import { MUTED_TEXT, SECONDARY_BUTTON } from '../../_components/bookings/booking-styles'
import type { GuestListSummary } from '@/lib/crm/booking-passenger-types'
import { fetchGuestSummary, guestListUrl } from './passengers-api'

interface GuestListHeaderProps {
  clientId: string
  departureId: string
  /** Bumped by the page after any traveller write or overview refresh, to re-read the counts. */
  version: number
}

export function GuestListHeader(props: GuestListHeaderProps): JSX.Element {
  const { clientId, departureId, version } = props
  const [summary, setSummary] = useState<GuestListSummary | null | 'loading'>('loading')

  useEffect(() => {
    let live = true
    setSummary('loading')
    void fetchGuestSummary(clientId, departureId).then((s) => {
      if (live) setSummary(s)
    })
    return () => {
      live = false
    }
  }, [clientId, departureId, version])

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-me-charcoal/15 bg-white px-3 py-2">
      <p className="text-sm font-semibold text-me-charcoal" data-testid="guest-list-summary">
        {summary === 'loading' && <span className={MUTED_TEXT}>正在统计客人名单…</span>}
        {summary === null && <span className={MUTED_TEXT}>客人名单暂时统计不出来</span>}
        {summary !== null && summary !== 'loading' && summaryText(summary)}
      </p>
      <a className={SECONDARY_BUTTON} href={guestListUrl(clientId, departureId, true)} download>
        导出客人名单（CSV）
      </a>
    </div>
  )
}

export function summaryText(s: GuestListSummary): string {
  return `${s.orders} 单 · 已录入 ${s.travellersEntered} 位客人 · ${s.mismatchedOrders} 单人数对不上`
}
