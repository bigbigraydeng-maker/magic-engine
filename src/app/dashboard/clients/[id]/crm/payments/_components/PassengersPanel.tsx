'use client'

/**
 * 订单展开后的「客人名单」：一行一位客人，可加、可改、可删。
 *
 * 资料全靠员工手填，系统不会从邮件里自动填。没写「信息来源」的客人，
 * 房间、床型、饮食、护照这些值一律灰色显示，并标「未确认」。
 * 已取消的订单只能删客人（清掉个人资料），不能再加或改。
 */

import { useCallback, useEffect, useState } from 'react'
import {
  CARD_CLASS,
  DANGER_BUTTON,
  ERROR_TEXT,
  MUTED_TEXT,
  SECONDARY_BUTTON,
} from '../../_components/bookings/booking-styles'
import {
  BED_PREF_LABELS,
  GENDER_LABELS,
  PASSPORT_STATUS_LABELS,
  type PassengerFields,
  type PassengerView,
} from '@/lib/crm/booking-passenger-types'
import { PassengerForm } from './PassengerForm'
import {
  createPassenger,
  deletePassenger,
  fetchPassengers,
  updatePassenger,
  type PassengerWriteResult,
} from './passengers-api'

interface PassengersPanelProps {
  clientId: string
  bookingId: string
  partySize: number | null
  cancelled: boolean
  onChanged: () => void
}

type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; id: string }

export function PassengersPanel(props: PassengersPanelProps): JSX.Element {
  const { clientId, bookingId, onChanged } = props
  const [list, setList] = useState<PassengerView[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [editing, setEditing] = useState<Editing>({ kind: 'none' })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const res = await fetchPassengers(clientId, bookingId)
    if (res.kind === 'ok') {
      setList(res.passengers)
      setLoadFailed(false)
    } else {
      setLoadFailed(true)
    }
  }, [clientId, bookingId])

  useEffect(() => {
    void reload()
  }, [reload])

  const run = async (write: () => Promise<PassengerWriteResult>) => {
    setBusy(true)
    setMessage(null)
    const res = await write()
    setBusy(false)
    if (res.ok) setEditing({ kind: 'none' })
    else setMessage(res.message)
    await reload()
    if (res.ok) onChanged()
  }

  if (loadFailed && list === null) {
    return (
      <div role="alert" className="space-y-2">
        <p className={ERROR_TEXT}>客人名单读不出来，请稍后再试。</p>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => void reload()}>
          重试
        </button>
      </div>
    )
  }
  if (list === null) return <p className={MUTED_TEXT}>正在读取客人名单…</p>

  const save = (p: PassengerView | null) => (fields: PassengerFields) => {
    if (p !== null && Object.keys(fields).length === 0) {
      setEditing({ kind: 'none' })
      return
    }
    void run(() => (p === null ? createPassenger(clientId, bookingId, fields) : updatePassenger(clientId, p, fields)))
  }

  return (
    <div className="space-y-3">
      <PanelHeading count={list.length} partySize={props.partySize} />
      {message !== null && (
        <p role="alert" className={ERROR_TEXT}>
          {message}
        </p>
      )}
      {list.length === 0 && <p className={MUTED_TEXT}>这张订单还没录入客人。</p>}
      <ul className="space-y-2">
        {list.map((p) => (
          <li key={p.id} className={CARD_CLASS}>
            {editing.kind === 'edit' && editing.id === p.id ? (
              <PassengerForm passenger={p} busy={busy} onSave={save(p)} onCancel={() => setEditing({ kind: 'none' })} />
            ) : (
              <PassengerLine
                passenger={p}
                cancelled={props.cancelled}
                busy={busy}
                onEdit={() => setEditing({ kind: 'edit', id: p.id })}
                onDelete={() => {
                  if (window.confirm(`删掉客人「${p.passportName}」？删掉后资料就没有了。`)) {
                    void run(() => deletePassenger(clientId, p))
                  }
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {!props.cancelled &&
        (editing.kind === 'new' ? (
          <div className={CARD_CLASS}>
            <PassengerForm passenger={null} busy={busy} onSave={save(null)} onCancel={() => setEditing({ kind: 'none' })} />
          </div>
        ) : (
          <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => setEditing({ kind: 'new' })}>
            ＋ 加一位客人
          </button>
        ))}
    </div>
  )
}

function PanelHeading(props: { count: number; partySize: number | null }): JSX.Element {
  const mismatch = props.partySize === null || props.partySize !== props.count
  const sizeText = props.partySize === null ? '订单人数未填' : `订单人数 ${props.partySize}`
  return (
    <p className="text-sm font-semibold text-me-charcoal">
      客人名单：已录入 {props.count} 位 · {sizeText}
      {mismatch && <span className="ml-2 text-xs font-semibold text-[#7C3A06]">人数对不上，请核对</span>}
    </p>
  )
}

interface PassengerLineProps {
  passenger: PassengerView
  cancelled: boolean
  busy: boolean
  onEdit: () => void
  onDelete: () => void
}

/** 只显示有值的项；没写信息来源时，这些值灰色并标「未确认」。 */
function PassengerLine(props: PassengerLineProps): JSX.Element {
  const p = props.passenger
  const confirmed = p.sourceNote !== null
  const facts = [
    p.gender === null ? null : GENDER_LABELS[p.gender],
    p.roomLabel === null ? null : `房间 ${p.roomLabel}`,
    `床型 ${BED_PREF_LABELS[p.bedPref]}`,
    p.dietary === null ? null : `饮食 ${p.dietary}`,
    `护照${PASSPORT_STATUS_LABELS[p.passportStatus]}`,
    p.passportExpiry === null ? null : `护照到期 ${p.passportExpiry}`,
  ].filter((f): f is string => f !== null)
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="space-y-1 text-sm text-me-charcoal">
        <div className="font-bold">
          {p.sortOrder}. {p.passportName}
        </div>
        <div className={confirmed ? '' : 'text-me-charcoal/50'} data-confirmed={confirmed ? 'yes' : 'no'}>
          {facts.join(' · ')}
          {!confirmed && (
            <span className="ml-2 rounded bg-me-charcoal/10 px-1.5 py-0.5 text-xs font-semibold text-me-charcoal/60">
              未确认
            </span>
          )}
        </div>
        {confirmed && <div className={MUTED_TEXT}>来源：{p.sourceNote}</div>}
        {p.note !== null && <div className={MUTED_TEXT}>备注：{p.note}</div>}
      </div>
      <div className="flex gap-2">
        {!props.cancelled && (
          <button type="button" className={SECONDARY_BUTTON} disabled={props.busy} onClick={props.onEdit}>
            修改
          </button>
        )}
        <button type="button" className={DANGER_BUTTON} disabled={props.busy} onClick={props.onDelete}>
          删除
        </button>
      </div>
    </div>
  )
}
