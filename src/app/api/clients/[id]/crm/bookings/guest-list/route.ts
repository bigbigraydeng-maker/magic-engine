import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireBookingAccess } from '@/lib/crm/booking-access'
import { internalErrorResponse, invalidRequest, notEnabledResponse } from '@/lib/crm/booking-http'
import { loadDepartureGuestList } from '@/lib/crm/booking-guest-list'
import { guestListCsv } from '@/lib/crm/booking-guest-list-csv'
import { noStore } from '@/lib/crm/booking-passenger-http'
import { nzTodayIso } from '@/lib/crm/booking-view'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

interface RouteParams {
  params: Promise<{ id: string }>
}

/**
 * One departure's guest list.
 *   ?departureId=<uuid>             → counts only: { orders, travellersEntered, mismatchedOrders }
 *   ?departureId=<uuid>&format=csv  → the full list as a CSV download (one row per traveller)
 * Active orders only. Read-only; if any read fails the answer is a 500, never half a list.
 */
export async function GET(req: NextRequest, { params }: RouteParams) {
  const { id: clientId } = await params

  const access = await requireBookingAccess(clientId, 'view')
  if (!access.ok) return access.response

  if (access.rule === null) return notEnabledResponse()

  const departureId = req.nextUrl.searchParams.get('departureId')
  const format = req.nextUrl.searchParams.get('format') ?? 'json'
  if (!isUuid(departureId)) return invalidRequest('invalid_id')
  if (format !== 'json' && format !== 'csv') return invalidRequest('invalid_format')

  try {
    const list = await loadDepartureGuestList(supabaseAdmin, clientId, access.rule, nzTodayIso(), departureId)
    if (format === 'json') {
      const { orders, travellersEntered, mismatchedOrders } = list
      return noStore(NextResponse.json({ orders, travellersEntered, mismatchedOrders }))
    }
    const departOn = list.bookings[0]?.row.departOn ?? null
    const name = `guest-list-${departOn !== null && /^\d{4}-\d{2}-\d{2}$/.test(departOn) ? departOn : 'departure'}.csv`
    return noStore(
      new NextResponse(guestListCsv(list), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}"`,
        },
      }),
    )
  } catch (err) {
    return internalErrorResponse('guest_list_failed', err)
  }
}
