/**
 * Story weekly pack — automatic authorisation, one pass (called at the start of every Story sweep).
 *
 * For each client that switched it on: look at its newest draft packs, run the same checks a person's preview runs,
 * authorise when nothing blocks, otherwise report once what is stuck. Rules live in auto-authorize-rules.ts; every
 * dependency is injected. Authorising sends nothing: the sweep after it publishes only due items, as before.
 * A draft holding a story that a live or newer pack already holds is skipped, so nothing is published twice.
 */
import {
  authorizedText,
  duplicatesTakenStory,
  holdMarker,
  holdText,
  planAutoAuthorize,
  readStoryAutoAuthorize,
  shouldReportHold,
  storyKey,
} from './auto-authorize-rules'
import { describeProblem, formatSlot } from './page-text'
import { authorizeLitePackAsSystem, packState, type LiteServicePorts } from './service'
import type { LiteItem, LitePack } from './types'

/** Newest packs looked at per client: a week is one pack, so this covers a late or duplicated draft. */
const PACKS_PER_CLIENT = 5

export interface AutoAuthorizeClient {
  id: string
  name: string | null
  calendarConfig: unknown
}

export interface AutoAuthorizeDeps {
  now: Date
  killed: boolean
  listClients(): Promise<AutoAuthorizeClient[]>
  ports: LiteServicePorts
  /** Push one line to the people who look after the line; returns the delivery status. */
  notify(text: string): Promise<string>
  storyPageHref(clientId: string): string
}

export type AutoAuthorizeOutcome = 'AUTHORIZED' | 'HELD' | 'HELD_REPORTED_BEFORE' | 'SKIPPED' | 'ERROR'

export interface AutoAuthorizeRecord {
  client_id: string
  pack_id: string
  outcome: AutoAuthorizeOutcome
  reason: string | null
  notify: string | null
}

export interface AutoAuthorizeSummary {
  killed: boolean
  clients: number
  records: AutoAuthorizeRecord[]
}

/** Delivery statuses after which the same hold must not be pushed again (a failed send is retried next sweep). */
const SETTLED_DELIVERY = new Set(['sent', 'partial_sent', 'no_chat_ids', 'telegram_unconfigured'])

function record(client: AutoAuthorizeClient, pack: LitePack, outcome: AutoAuthorizeOutcome, reason: string | null, notify: string | null = null): AutoAuthorizeRecord {
  return { client_id: client.id, pack_id: pack.id, outcome, reason, notify }
}

function wordsFor(deps: AutoAuthorizeDeps, client: AutoAuthorizeClient, pack: LitePack) {
  return {
    clientName: client.name?.trim() || '这个客户',
    packTitle: pack.title,
    href: deps.storyPageHref(client.id),
    describeProblem,
    formatSlot,
  }
}

async function handleHeld(
  deps: AutoAuthorizeDeps,
  client: AutoAuthorizeClient,
  pack: LitePack,
  items: LiteItem[],
  preview: Parameters<typeof holdText>[0],
): Promise<AutoAuthorizeRecord> {
  const marker = holdMarker(preview.blocking)
  const first = items[0]
  if (!shouldReportHold(first.last_check_result, marker)) return record(client, pack, 'HELD_REPORTED_BEFORE', marker)
  const status = await deps.notify(holdText(preview, wordsFor(deps, client, pack)))
  if (SETTLED_DELIVERY.has(status)) await deps.ports.store.recordCheck(first.item_id, marker, deps.now)
  return record(client, pack, 'HELD', marker, status)
}

async function handlePack(
  deps: AutoAuthorizeDeps,
  client: AutoAuthorizeClient,
  pack: LitePack,
  items: LiteItem[],
  basis: string,
): Promise<AutoAuthorizeRecord> {
  if (items.length === 0) return record(client, pack, 'SKIPPED', 'NO_ITEMS')
  const plan = planAutoAuthorize({ packState: packState(pack, deps.now), slots: items.map((item) => item.slot_at), now: deps.now })
  if (plan.kind === 'skip') return record(client, pack, 'SKIPPED', plan.reason)

  const result = await authorizeLitePackAsSystem({
    ports: deps.ports, packId: pack.id, clientId: client.id, lifetimeDays: plan.lifetimeDays, basis, now: deps.now,
  })
  if (!result.ok) return record(client, pack, 'ERROR', result.error)
  if (result.value.mode === 'HELD') return handleHeld(deps, client, pack, items, result.value.preview)

  const { item_count, missed_count, first_slot, last_slot, expires_at } = result.value
  const text = authorizedText(
    { itemCount: item_count, missedCount: missed_count, firstSlot: first_slot, lastSlot: last_slot, expiresAt: expires_at, basis },
    wordsFor(deps, client, pack),
  )
  return record(client, pack, 'AUTHORIZED', missed_count > 0 ? `MISSED_BEFORE_AUTHORIZE:${missed_count}` : null, await deps.notify(text))
}

/** Stories already held by this client's live packs: a draft repeating one of them must not be authorised. */
async function liveStoryKeys(deps: AutoAuthorizeDeps, clientId: string): Promise<Set<string>> {
  const live = (await deps.ports.store.listLivePacks(deps.now)).filter((pack) => pack.client_id === clientId)
  const taken = new Set<string>()
  for (const pack of live) {
    for (const item of await deps.ports.store.getItems(pack.id, clientId)) taken.add(storyKey(item))
  }
  return taken
}

async function handleClient(deps: AutoAuthorizeDeps, client: AutoAuthorizeClient, basis: string): Promise<AutoAuthorizeRecord[]> {
  const taken = await liveStoryKeys(deps, client.id)
  const listed = await deps.ports.store.listPacksForClient(client.id, PACKS_PER_CLIENT)
  const out: AutoAuthorizeRecord[] = []
  // Newest first: the newest draft holding a story is the one that may send it; older copies are skipped.
  for (const { pack } of listed) {
    if (packState(pack, deps.now) !== 'DRAFT') continue
    try {
      const items = await deps.ports.store.getItems(pack.id, client.id)
      if (duplicatesTakenStory(items, taken, deps.now)) {
        out.push(record(client, pack, 'SKIPPED', 'DUPLICATE_OF_OTHER_PACK'))
      } else {
        out.push(await handlePack(deps, client, pack, items, basis))
      }
      for (const item of items) taken.add(storyKey(item))
    } catch (error: unknown) {
      out.push(record(client, pack, 'ERROR', error instanceof Error ? error.message.slice(0, 200) : 'UNKNOWN_ERROR'))
    }
  }
  return out
}

/** One pass. Never throws for one client's trouble: each pack gets a record, the sweep goes on. */
export async function runStoryAutoAuthorize(deps: AutoAuthorizeDeps): Promise<AutoAuthorizeSummary> {
  if (deps.killed) return { killed: true, clients: 0, records: [] }
  const optedIn = (await deps.listClients()).flatMap((client) => {
    const settings = readStoryAutoAuthorize(client.calendarConfig)
    return settings.enabled && settings.basis !== null ? [{ client, basis: settings.basis }] : []
  })
  const records: AutoAuthorizeRecord[] = []
  for (const { client, basis } of optedIn) {
    try {
      records.push(...(await handleClient(deps, client, basis)))
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'UNKNOWN_ERROR'
      records.push({ client_id: client.id, pack_id: '', outcome: 'ERROR', reason, notify: null })
    }
  }
  return { killed: false, clients: optedIn.length, records }
}
