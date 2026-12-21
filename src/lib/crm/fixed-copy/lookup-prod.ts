import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContactLookup, ContactRecord } from './resolve'

interface ContactRow {
  id: string
  display_name: string | null
  primary_email: string | null
}

function escapeIlike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

async function identitiesOf(db: SupabaseClient, clientId: string, contactId: string): Promise<string[]> {
  const { data, error } = await db
    .from('contact_identities')
    .select('value')
    .eq('client_id', clientId)
    .eq('contact_id', contactId)
    .eq('kind', 'email')
  if (error) throw new Error(error.message)
  return ((data as Array<{ value: string }> | null) ?? []).map((r) => r.value)
}

async function toRecord(db: SupabaseClient, clientId: string, row: ContactRow): Promise<ContactRecord> {
  return {
    id: row.id,
    displayName: row.display_name,
    primaryEmail: row.primary_email,
    identityEmails: await identitiesOf(db, clientId, row.id),
  }
}

async function loadContactsByIds(db: SupabaseClient, clientId: string, ids: string[]): Promise<ContactRow[]> {
  if (ids.length === 0) return []
  const { data, error } = await db
    .from('contacts')
    .select('id, display_name, primary_email')
    .eq('client_id', clientId)
    .in('id', ids)
  if (error) throw new Error(error.message)
  return (data as ContactRow[] | null) ?? []
}

export function createFixedCopyLookup(db: SupabaseClient): ContactLookup {
  return {
    async byId(clientId, contactId) {
      const { data, error } = await db
        .from('contacts')
        .select('id, display_name, primary_email')
        .eq('client_id', clientId)
        .eq('id', contactId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      const row = data as ContactRow | null
      return row ? toRecord(db, clientId, row) : null
    },
    async byEmail(clientId, email) {
      const pattern = escapeIlike(email)
      const { data: primary, error: primaryError } = await db
        .from('contacts')
        .select('id, display_name, primary_email')
        .eq('client_id', clientId)
        .ilike('primary_email', pattern)
      if (primaryError) throw new Error(primaryError.message)
      const { data: idents, error: identError } = await db
        .from('contact_identities')
        .select('contact_id')
        .eq('client_id', clientId)
        .eq('kind', 'email')
        .ilike('value', pattern)
      if (identError) throw new Error(identError.message)
      const ids = new Set<string>()
      for (const row of (primary as ContactRow[] | null) ?? []) ids.add(row.id)
      for (const row of (idents as Array<{ contact_id: string }> | null) ?? []) ids.add(row.contact_id)
      const rows = await loadContactsByIds(db, clientId, Array.from(ids))
      const out: ContactRecord[] = []
      for (const row of rows) out.push(await toRecord(db, clientId, row))
      return out
    },
  }
}
