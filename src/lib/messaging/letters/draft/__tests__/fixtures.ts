import { buildLetterKey, buildTemplateKey, tourCodeOf } from '../../keys'
import type { MonthsLeft, PlannedLetter } from '../../types'
import type { RegisteredLetter } from '../select'

export const TOUR_A = '11111111-1111-4111-8111-111111111111'
export const TOUR_B = '22222222-2222-4222-8222-222222222222'

export function planned(tourId: string, tourName: string, sendDate: string, departOn: string, monthsLeft: MonthsLeft): PlannedLetter {
  return { letterKey: buildLetterKey({ sendDate, tourId, departOn, monthsLeft }) ?? '', sendDate, tourId, tourName, departOn, monthsLeft, recipients: [] }
}

export function keyOf(tourId: string, sendDate: string, departOn: string, monthsLeft: MonthsLeft): string {
  return buildTemplateKey({ sendDate, tourId, departOn, monthsLeft }) ?? ''
}

export const REFERENCE_BODY = [
  'Kia ora {{first_name}},',
  '',
  'Happy New Year. Your Harbour Lights tour is about two months away, so here is something from the region this month and three things worth doing early.',
  '',
  'This month',
  '',
  'The lantern festival falls on Saturday 6 February. It marks the beginning of the new year.',
  '',
  'Three things worth doing now',
  '',
  '1. Check your passport. We recommend at least six months of validity from the day you arrive.',
  '2. Arrange travel insurance. We strongly recommend it.',
  '3. Register your trip: https://www.example.govt.nz/destinations/region?utm_source=crm&utm_campaign=m2',
  '',
  'If you have any questions at all, just reply to this email or call us on 0800 123 456. We are glad to help.',
  '',
  'Warm regards,',
  'Sam',
].join('\n')

export function registered(tourId: string, sendDate: string, departOn: string, monthsLeft: MonthsLeft, over: Partial<RegisteredLetter> = {}): RegisteredLetter {
  return {
    templateKey: keyOf(tourId, sendDate, departOn, monthsLeft),
    version: 1,
    subject: 'Your tour: the lantern festival, and three things to do early',
    body: REFERENCE_BODY,
    sendDate,
    tourCode: tourCodeOf(tourId),
    departOn,
    monthsLeft,
    machineDraft: false,
    ...over,
  }
}
