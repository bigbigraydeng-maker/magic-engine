import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireBookingAccess } from '@/lib/crm/booking-access'
import {
  internalErrorResponse,
  invalidRequest,
  notFoundResponse,
  prepareBookingWrite,
} from '@/lib/crm/booking-http'
import { parseCreatePassengerBody } from '@/lib/crm/booking-passenger-input'
import { createPassenger, listPassengersForBookings } from '@/lib/crm/booking-passenger-store'
import {
  bookingBelongsToClient,
  noStore,
  passengerWriteResponse,
} from '@/lib/crm/booking-passenger-http'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

interface RouteParams {
  params: Promise<{ id: string; bookingId: string }>
}

/** The travellers on one booking of this client, in entry order. */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id: clientId, bookingId } = await params

  const access = await requireBookingAccess(clientId, 'view')
  if (!access.ok) return access.response

  if (!isUuid(bookingId)) return invalidRequest('invalid_id')

  try {
    if (!(await bookingBelongsToClient(supabaseAdmin, clientId, bookingId))) {
      return notFoundResponse()
    }
    const passengers = await listPassengersForBookings(supabaseAdmin, clientId, [bookingId])
    return noStore(NextResponse.json({ passengers }))
  } catch (err) {
    return internalErrorResponse('passengers_list_failed', err)
  }
}

/** Add one traveller. The booking must belong to this client and still be active. */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id: clientId, bookingId } = await params

  const access = await requireBookingAccess(clientId, 'edit')
  if (!access.ok) return access.response

  const prepared = await prepareBookingWrite(req, supabaseAdmin, clientId, bookingId)
  if (!prepared.ok) return prepared.response

  const parsed = parseCreatePassengerBody(prepared.body)
  if (!parsed.ok) return invalidRequest(parsed.error)

  const result = await createPassenger(supabaseAdmin, clientId, bookingId, parsed.value, access.actor)
  return passengerWriteResponse(result, 201)
}
