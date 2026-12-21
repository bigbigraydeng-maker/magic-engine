import { pickRecipient } from '@/lib/crm/email-compose/validate'
import type { ImportDraft } from './parse'
import { fixedCopyRequestId } from './request-id'

export interface ContactRecord {
  id: string
  displayName: string | null
  primaryEmail: string | null
  identityEmails: string[]
}

export interface ContactLookup {
  byId(clientId: string, contactId: string): Promise<ContactRecord | null>
  byEmail(clientId: string, email: string): Promise<ContactRecord[]>
}

export interface PreviewRow {
  index: number
  ok: boolean
  error: string | null
  contactId: string | null
  name: string | null
  recipient: string | null
  subject: string | null
  body: string | null
  requestId: string | null
}

function fail(draft: ImportDraft, error: string): PreviewRow {
  return {
    index: draft.index,
    ok: false,
    error,
    contactId: draft.contactId,
    name: null,
    recipient: draft.email,
    subject: draft.subject,
    body: draft.body,
    requestId: null,
  }
}

async function loadMatch(lookup: ContactLookup, clientId: string, draft: ImportDraft): Promise<ContactRecord | string> {
  if (draft.contactId !== null) {
    const found = await lookup.byId(clientId, draft.contactId)
    if (found === null) return '这位联系人不属于当前客户，或不存在。'
    if (draft.email !== null) {
      const emails = [found.primaryEmail, ...found.identityEmails].map((e) => e?.trim().toLowerCase() ?? '')
      if (!emails.includes(draft.email)) return '编号和邮箱对不上同一位联系人。'
    }
    return found
  }
  if (draft.email === null) return '这一行没有可匹配的联系人。'
  const hits = await lookup.byEmail(clientId, draft.email)
  if (hits.length === 0) return '当前客户下找不到这个邮箱。'
  if (hits.length > 1) return '这个邮箱对应多位联系人，请改用联系人编号。'
  return hits[0]
}

export async function resolveFixedCopyRows(
  lookup: ContactLookup,
  clientId: string,
  drafts: readonly ImportDraft[],
): Promise<PreviewRow[]> {
  const out: PreviewRow[] = []
  for (const draft of drafts) {
    if (draft.error !== null) {
      out.push(fail(draft, draft.error))
      continue
    }
    const match = await loadMatch(lookup, clientId, draft)
    if (typeof match === 'string') {
      out.push(fail(draft, match))
      continue
    }
    const picked = pickRecipient(match.primaryEmail, match.identityEmails)
    if (!picked.ok) {
      out.push(fail(draft, picked.reason === 'ambiguous' ? '这位联系人有多个邮箱，没法确定发给谁。' : '这位联系人没有有效邮箱。'))
      continue
    }
    if (draft.email !== null && draft.email !== picked.email) {
      const owned = [match.primaryEmail, ...match.identityEmails].map((e) => e?.trim().toLowerCase() ?? '')
      if (!owned.includes(draft.email)) {
        out.push(fail(draft, '邮箱和这位联系人对不上。'))
        continue
      }
    }
    const subject = draft.subject as string
    const body = draft.body as string
    out.push({
      index: draft.index,
      ok: true,
      error: null,
      contactId: match.id,
      name: match.displayName,
      recipient: picked.email,
      subject,
      body,
      requestId: fixedCopyRequestId(clientId, match.id, subject, body),
    })
  }
  return out
}
