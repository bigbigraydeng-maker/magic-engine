/**
 * Story weekly pack — automatic authorisation, one pass (called at the start of every Story sweep).
 *
 * For each client that switched it on: look at its newest draft packs, run the same checks a person's preview runs,
 * authorise when nothing blocks, otherwise report once what is stuck. Rules live in auto-authorize-rules.ts; every
 * dependency is injected. Authorising sends nothing: the sweep after it publishes only due items, as before.
 * A draft holding a story that a live, newer or stopped pack already holds is skipped, so nothing is published twice
 * and a stopped story never comes back through an older copy. Errors are pushed once (per pack and error), and an
 * error that stops a whole pass at most once a day; every error also counts as a failure in the sweep's run log.
 */
import {
  authorizedText,
  duplicatesTakenStory,
  errorMarker,
  errorText,
  holdMarker,
  holdText,
  isDailyReportSweep,
  passErrorText,
  planAutoAuthorize,
  readStoryAutoAuthorize,
  shouldReportHold,
  storyKey,
  type StoryAutoAuthorizeSettings,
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
  /** AUTHORIZED only: the instruction the authorisation rests on (kept in the run log). */
  basis?: string
  /** AUTHORIZED only: items recorded as missed because their time passed before the week was authorised. */
  missed_item_ids?: string[]
  /** AUTHORIZED only: items left out because a check failed on them (the rest of the week was authorised). */
  dropped_item_ids?: string[]
}

export interface AutoAuthorizeSummary {
  killed: boolean
  clients: number
  records: AutoAuthorizeRecord[]
}

/** Only a delivered push counts as reported; anything else (not configured, failed) is tried again next sweep. */
const DELIVERED = new Set(['sent', 'partial_sent'])
/** The pack moved on under us (authorised, stopped or gone): nothing to do, nothing to report. */
const MOVED_ON = new Set(['ALREADY_AUTHORIZED', 'PACK_NOT_DRAFT', 'PACK_REVOKED', 'PACK_NOT_FOUND'])

interface ClientSwitch {
  client: AutoAuthorizeClient
  settings: StoryAutoAuthorizeSettings
}

function record(client: AutoAuthorizeClient, pack: LitePack, outcome: AutoAuthorizeOutcome, reason: string | null, notify: string | null = null): AutoAuthorizeRecord {
  return { client_id: client.id, pack_id: pack.id, outcome, reason, notify }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : 'UNKNOWN_ERROR'
}

/** A push that throws must not turn a done authorisation into an error: report the status instead. */
async function notifySafely(deps: AutoAuthorizeDeps, text: string): Promise<string> {
  try {
    return await deps.notify(text)
  } catch {
    return 'notify_failed'
  }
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

/** Push a message about one pack once: the marker on its first item says it was delivered already. */
async function reportOnce(deps: AutoAuthorizeDeps, items: LiteItem[], marker: string, text: () => string): Promise<string | null> {
  const first = items[0]
  if (!shouldReportHold(first.last_check_result, marker)) return null
  const status = await notifySafely(deps, text())
  if (DELIVERED.has(status)) await deps.ports.store.recordCheck(first.item_id, marker, deps.now)
  return status
}

async function handleHeld(
  deps: AutoAuthorizeDeps,
  client: AutoAuthorizeClient,
  pack: LitePack,
  items: LiteItem[],
  preview: Parameters<typeof holdText>[0],
): Promise<AutoAuthorizeRecord> {
  const marker = holdMarker(preview.blocking)
  const status = await reportOnce(deps, items, marker, () => holdText(preview, wordsFor(deps, client, pack)))
  return record(client, pack, status === null ? 'HELD_REPORTED_BEFORE' : 'HELD', marker, status)
}

async function handleError(
  deps: AutoAuthorizeDeps,
  client: AutoAuthorizeClient,
  pack: LitePack,
  items: LiteItem[],
  failure: { code: string; reason: string },
): Promise<AutoAuthorizeRecord> {
  const status = await reportOnce(deps, items, errorMarker(failure.code), () => errorText({ reason: failure.reason }, wordsFor(deps, client, pack)))
  return record(client, pack, 'ERROR', failure.reason, status)
}

async function handlePack(
  deps: AutoAuthorizeDeps,
  sw: ClientSwitch,
  pack: LitePack,
  items: LiteItem[],
): Promise<AutoAuthorizeRecord> {
  const { client, settings } = sw
  if (items.length === 0) return record(client, pack, 'SKIPPED', 'NO_ITEMS')
  const plan = planAutoAuthorize({ packState: packState(pack, deps.now), slots: items.map((item) => item.slot_at), now: deps.now })
  if (plan.kind === 'skip') return record(client, pack, 'SKIPPED', plan.reason)

  const result = await authorizeLitePackAsSystem({
    ports: deps.ports, packId: pack.id, clientId: client.id, lifetimeDays: plan.lifetimeDays,
    switch: { settings, killed: deps.killed }, now: deps.now,
  })
  if (!result.ok) {
    if (MOVED_ON.has(result.error)) return record(client, pack, 'SKIPPED', result.error)
    return handleError(deps, client, pack, items, { code: result.error, reason: result.error })
  }
  if (result.value.mode === 'HELD') return handleHeld(deps, client, pack, items, result.value.preview)

  const { item_count, missed_count, missed_item_ids, dropped, first_slot, last_slot, expires_at } = result.value
  const basis = settings.basis ?? ''
  const text = authorizedText(
    { itemCount: item_count, missedCount: missed_count, firstSlot: first_slot, lastSlot: last_slot, expiresAt: expires_at, basis, dropped },
    wordsFor(deps, client, pack),
  )
  const reasons = [
    ...(missed_count > 0 ? [`MISSED_BEFORE_AUTHORIZE:${missed_count}`] : []),
    ...(dropped.length > 0 ? [`DROPPED_AT_AUTHORIZE:${dropped.length}`] : []),
  ]
  const reason = reasons.length > 0 ? reasons.join(' ') : null
  const dropped_item_ids = dropped.map((item) => item.item_id)
  return { ...record(client, pack, 'AUTHORIZED', reason, await notifySafely(deps, text)), basis, missed_item_ids, dropped_item_ids }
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

async function decideDraft(
  deps: AutoAuthorizeDeps,
  sw: ClientSwitch,
  pack: LitePack,
  items: LiteItem[],
  taken: ReadonlySet<string>,
): Promise<AutoAuthorizeRecord> {
  if (duplicatesTakenStory(items, taken, deps.now)) return record(sw.client, pack, 'SKIPPED', 'DUPLICATE_OF_OTHER_PACK')
  try {
    return await handlePack(deps, sw, pack, items)
  } catch (error: unknown) {
    return handleError(deps, sw.client, pack, items, { code: 'UNEXPECTED', reason: messageOf(error) })
  }
}

/**
 * Newest first. Every pack's stories are taken once looked at, whatever its state: a newer draft wins over an older
 * copy, and a stopped pack's stories stay stopped. A pack whose items cannot be read stops this client's pass
 * (thrown to the caller): without them, an older copy could not be told apart.
 */
async function handleClient(deps: AutoAuthorizeDeps, sw: ClientSwitch): Promise<AutoAuthorizeRecord[]> {
  const taken = await liveStoryKeys(deps, sw.client.id)
  const listed = await deps.ports.store.listPacksForClient(sw.client.id, PACKS_PER_CLIENT)
  const out: AutoAuthorizeRecord[] = []
  for (const { pack } of listed) {
    const items = await deps.ports.store.getItems(pack.id, sw.client.id)
    if (packState(pack, deps.now) === 'DRAFT') out.push(await decideDraft(deps, sw, pack, items, taken))
    for (const item of items) taken.add(storyKey(item))
  }
  return out
}

/** An error that stopped the pass for one client (or all of them): pushed only on the daily report sweep. */
async function passError(deps: AutoAuthorizeDeps, client: AutoAuthorizeClient | null, error: unknown): Promise<AutoAuthorizeRecord> {
  const reason = messageOf(error)
  const text = passErrorText({
    clientName: client === null ? null : client.name?.trim() || '这个客户',
    reason,
    href: client === null ? null : deps.storyPageHref(client.id),
  })
  const notify = isDailyReportSweep(deps.now) ? await notifySafely(deps, text) : null
  return { client_id: client?.id ?? '', pack_id: '', outcome: 'ERROR', reason, notify }
}

/** One pass. Never throws for one client's trouble: each pack gets a record, the sweep goes on. */
export async function runStoryAutoAuthorize(deps: AutoAuthorizeDeps): Promise<AutoAuthorizeSummary> {
  if (deps.killed) return { killed: true, clients: 0, records: [] }
  let clients: AutoAuthorizeClient[]
  try {
    clients = await deps.listClients()
  } catch (error: unknown) {
    return { killed: false, clients: 0, records: [await passError(deps, null, error)] }
  }
  const optedIn = clients.flatMap((client) => {
    const settings = readStoryAutoAuthorize(client.calendarConfig)
    return settings.enabled && settings.basis !== null ? [{ client, settings }] : []
  })
  const records: AutoAuthorizeRecord[] = []
  for (const sw of optedIn) {
    try {
      records.push(...(await handleClient(deps, sw)))
    } catch (error: unknown) {
      records.push(await passError(deps, sw.client, error))
    }
  }
  return { killed: false, clients: optedIn.length, records }
}

/** How many failures the pass adds to the sweep's run log: every error record. */
export function countAutoAuthorizeErrors(summary: AutoAuthorizeSummary): number {
  return summary.records.filter((entry) => entry.outcome === 'ERROR').length
}
