'use client'

/**
 * 一位客人的录入 / 修改表单。只把改过的字段交给上层；不自动填任何东西。
 */

import { useState } from 'react'
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
} from '../../_components/bookings/booking-styles'
import {
  BED_PREFS,
  BED_PREF_LABELS,
  GENDERS,
  GENDER_LABELS,
  PASSPORT_STATUSES,
  PASSPORT_STATUS_LABELS,
  type BedPref,
  type Gender,
  type PassengerFields,
  type PassengerView,
  type PassportStatus,
} from '@/lib/crm/booking-passenger-types'

export interface PassengerDraft {
  passportName: string
  gender: Gender | ''
  roomLabel: string
  bedPref: BedPref
  dietary: string
  passportStatus: PassportStatus
  passportExpiry: string
  note: string
  sourceNote: string
}

function draftOf(p: PassengerView | null): PassengerDraft {
  return {
    passportName: p?.passportName ?? '',
    gender: p?.gender ?? '',
    roomLabel: p?.roomLabel ?? '',
    bedPref: p?.bedPref ?? 'tbc',
    dietary: p?.dietary ?? '',
    passportStatus: p?.passportStatus ?? 'pending',
    passportExpiry: p?.passportExpiry ?? '',
    note: p?.note ?? '',
    sourceNote: p?.sourceNote ?? '',
  }
}

function toFields(d: PassengerDraft): Required<PassengerFields> {
  const blank = (s: string): string | null => (s.trim() === '' ? null : s.trim())
  return {
    passportName: d.passportName.trim(),
    gender: d.gender === '' ? null : d.gender,
    roomLabel: blank(d.roomLabel),
    bedPref: d.bedPref,
    dietary: blank(d.dietary),
    passportStatus: d.passportStatus,
    passportExpiry: blank(d.passportExpiry),
    note: blank(d.note),
    sourceNote: blank(d.sourceNote),
  }
}

/** Only the fields that differ from the saved traveller (all fields for a new one). */
export function changedFields(original: PassengerView | null, d: PassengerDraft): PassengerFields {
  const next = toFields(d)
  if (original === null) return next
  const before = toFields(draftOf(original))
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(next) as Array<keyof PassengerFields>) {
    if (next[key] !== before[key]) out[key] = next[key]
  }
  return out as PassengerFields
}

interface PassengerFormProps {
  passenger: PassengerView | null
  busy: boolean
  onSave: (fields: PassengerFields) => void
  onCancel: () => void
}

export function PassengerForm(props: PassengerFormProps): JSX.Element {
  const [d, setD] = useState<PassengerDraft>(() => draftOf(props.passenger))
  const set = <K extends keyof PassengerDraft>(key: K, value: PassengerDraft[K]) => setD((prev) => ({ ...prev, [key]: value }))
  const idp = props.passenger?.id ?? 'new'
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault()
        props.onSave(changedFields(props.passenger, d))
      }}
    >
      <TextField id={`${idp}-name`} label="护照姓名" value={d.passportName} max={120} required onChange={(v) => set('passportName', v)} />
      <SelectField id={`${idp}-gender`} label="性别" value={d.gender} options={[['', '不填'], ...GENDERS.map((g) => [g, GENDER_LABELS[g]] as [string, string])]} onChange={(v) => set('gender', v as Gender | '')} />
      <TextField id={`${idp}-room`} label="房间（如 R3）" value={d.roomLabel} max={20} onChange={(v) => set('roomLabel', v)} />
      <SelectField id={`${idp}-bed`} label="床型" value={d.bedPref} options={BED_PREFS.map((b) => [b, BED_PREF_LABELS[b]] as [string, string])} onChange={(v) => set('bedPref', v as BedPref)} />
      <TextField id={`${idp}-diet`} label="饮食" value={d.dietary} max={200} onChange={(v) => set('dietary', v)} />
      <SelectField id={`${idp}-pp`} label="护照状态" value={d.passportStatus} options={PASSPORT_STATUSES.map((s) => [s, PASSPORT_STATUS_LABELS[s]] as [string, string])} onChange={(v) => set('passportStatus', v as PassportStatus)} />
      <TextField id={`${idp}-exp`} label="护照到期" type="date" value={d.passportExpiry} onChange={(v) => set('passportExpiry', v)} />
      <TextField id={`${idp}-note`} label="备注" value={d.note} max={500} onChange={(v) => set('note', v)} />
      <TextField id={`${idp}-src`} label="信息来源（空着 = 未确认）" placeholder="如：客人邮件 12-12、员工已确认" value={d.sourceNote} max={200} onChange={(v) => set('sourceNote', v)} />
      <div className="flex flex-wrap gap-2 sm:col-span-3">
        <button type="submit" className={PRIMARY_BUTTON} disabled={props.busy || d.passportName.trim() === ''}>
          {props.busy ? '保存中…' : '保存'}
        </button>
        <button type="button" className={SECONDARY_BUTTON} disabled={props.busy} onClick={props.onCancel}>
          取消
        </button>
      </div>
    </form>
  )
}

interface TextFieldProps {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  max?: number
  type?: 'text' | 'date'
  required?: boolean
  placeholder?: string
}

function TextField(props: TextFieldProps): JSX.Element {
  return (
    <div>
      <label htmlFor={props.id} className={LABEL_CLASS}>
        {props.label}
      </label>
      <input
        id={props.id}
        type={props.type ?? 'text'}
        className={INPUT_CLASS}
        value={props.value}
        maxLength={props.max}
        required={props.required}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  )
}

interface SelectFieldProps {
  id: string
  label: string
  value: string
  options: Array<[string, string]>
  onChange: (v: string) => void
}

function SelectField(props: SelectFieldProps): JSX.Element {
  return (
    <div>
      <label htmlFor={props.id} className={LABEL_CLASS}>
        {props.label}
      </label>
      <select id={props.id} className={INPUT_CLASS} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  )
}
