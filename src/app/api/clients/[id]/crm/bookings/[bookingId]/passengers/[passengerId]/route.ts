import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireBookingAccess } from '@/lib/crm/booking-access'
import { invalidRequest, prepareBookingWrite, storeFailureResponse } from '@/lib/crm/booking-http'
import { parseExpectedOnly } from '@/lib/crm/booking-input'
import { parseUpdatePassengerBody } from '@/lib/crm/booking-passenger-input'
import { deletePassenger, updatePassenger } from '@/lib/crm/booking-passenger-store'
import { noStore, passengerWriteResponse } from '@/lib/crm/booking-passenger-http'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

interface RouteParams {
  params: Promise<{ id: string; bookingId: string; passengerId: string }>
}

/** Edit one traveller: { expectedUpdatedAt, patch: { ...fields } }. */
export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { id: clientId, bookingId, passengerId } = await params

  const access = await requireBookingAccess(clientId, 'edit')
  if (!access.ok) return access.response

  if (!isUuid(passengerId)) return invalidRequest('invalid_id')

  const prepared = await prepareBookingWrite(req, supabaseAdmin, clientId, bookingId)
  if (!prepared.ok) return prepared.response

  const parsed = parseUpdatePassengerBody(prepared.body)
  if (!parsed.ok) return invalidRequest(parsed.error)

  const result = await updatePassenger(
    supabaseAdmin,
    clientId,
    bookingId,
    passengerId,
    parsed.value.expectedUpdatedAt,
    parsed.value.patch,
    access.actor,
  )
  return passengerWriteResponse(result, 200)
}

/** Remove one traveller: { expectedUpdatedAt }. Allowed on a cancelled booking too. */
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { id: clientId, bookingId, passengerId } = await params

  const access = await requireBookingAccess(clientId, 'edit')
  if (!access.ok) return access.response

  if (!isUuid(passengerId)) return invalidRequest('invalid_id')

  const prepared = await prepareBookingWrite(req, supabaseAdmin, clientId, bookingId)
  if (!prepared.ok) return prepared.response

  const parsed = parseExpectedOnly(prepared.body)
  if (!parsed.ok) return invalidRequest(parsed.error)

  const result = await deletePassenger(
    supabaseAdmin,
    clientId,
    bookingId,
    passengerId,
    parsed.value.expectedUpdatedAt,
    access.actor,
  )
  if (!result.ok) return storeFailureResponse(result)
  return noStore(NextResponse.json({ ok: true, deleted: passengerId }))
}
