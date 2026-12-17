/**
 * Guest list → CSV text. Pure: no I/O, no clock.
 *
 * One row per traveller; an order with nobody entered yet still gets one row so it cannot
 * be missed. Cells are RFC 4180 quoted (commas, quotes, line breaks), and a cell that a
 * spreadsheet would run as a formula (= + - @, tab, carriage return) gets a leading
 * apostrophe. The text starts with a UTF-8 byte-order mark so Excel reads Chinese correctly.
 */

import type { OverviewMilestoneCell } from './booking-overview-types'
import {
  BED_PREF_LABELS,
  GENDER_LABELS,
  PASSPORT_STATUS_LABELS,
  type PassengerView,
} from './booking-passenger-types'
import type { GuestList, GuestListBooking } from './booking-guest-list'

/** Shown when nobody wrote down where a traveller's values came from. */
export const UNCONFIRMED_LABEL = '未确认'

const FORMULA_START = /^[=+\-@\t\r]/
const NEEDS_QUOTES = /[",\r\n]/

/** One CSV cell: formula-guarded, then quoted when it holds a comma, quote or line break. */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows of cells → CSV text with CRLF line ends and a leading byte-order mark. */
export function toCsv(rows: string[][]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export const GUEST_LIST_HEADER = [
  '订单客人',
  '序号',
  '护照姓名',
  '性别',
  '房间',
  '床型',
  '饮食',
  '护照状态',
  '护照到期',
  '客人备注',
  '信息来源',
  '订单人数',
  '已录入人数',
  '定金',
  '尾款',
] as const

/** Plain wording for one payment item; dates stay ISO so the file sorts and filters well. */
export function milestoneCsvText(cell: OverviewMilestoneCell | null): string {
  if (cell === null) return ''
  if (cell.state === 'paid') return cell.paidOn === null ? '已收' : `已收 ${cell.paidOn}`
  if (cell.quiet) return '未收（线下已处理）'
  if (cell.dueOn === null) return '未收'
  return cell.overdue ? `未收，已过期（应收 ${cell.dueOn}）` : `未收（应收 ${cell.dueOn}）`
}

function travellerCells(p: PassengerView | null): string[] {
  if (p === null) return ['', '（还没录入客人）', '', '', '', '', '', '', '', '']
  return [
    String(p.sortOrder),
    p.passportName,
    p.gender === null ? '' : GENDER_LABELS[p.gender],
    p.roomLabel ?? '',
    BED_PREF_LABELS[p.bedPref],
    p.dietary ?? '',
    PASSPORT_STATUS_LABELS[p.passportStatus],
    p.passportExpiry ?? '',
    p.note ?? '',
    p.sourceNote ?? UNCONFIRMED_LABEL,
  ]
}

function bookingRows(b: GuestListBooking): string[][] {
  const order = [b.row.contactName ?? '（没有姓名）']
  const tail = [
    b.row.partySize === null ? '未填' : String(b.row.partySize),
    String(b.passengers.length),
    milestoneCsvText(b.row.deposit),
    milestoneCsvText(b.row.balance),
  ]
  const people: Array<PassengerView | null> = b.passengers.length > 0 ? b.passengers : [null]
  return people.map((p) => [...order, ...travellerCells(p), ...tail])
}

export function guestListCsv(list: GuestList): string {
  return toCsv([[...GUEST_LIST_HEADER], ...list.bookings.flatMap(bookingRows)])
}
