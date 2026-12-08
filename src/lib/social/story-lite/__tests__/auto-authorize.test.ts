/**
 * Story weekly pack — automatic authorisation pass. In-memory store, fake Telegram; no network, no database.
 */
import { describe, expect, it, vi } from 'vitest'

import { runStoryAutoAuthorize, type AutoAuthorizeClient, type AutoAuthorizeDeps } from '../auto-authorize'
import { HOLD_MARKER_PREFIX, SYSTEM_AUTHORIZER_EMAIL, SYSTEM_AUTHORIZER_USER_ID } from '../auto-authorize-rules'
import { computeItemFingerprint } from '../fingerprint'
import { InMemoryLiteStore } from '../in-memory-store'
import { buildLitePreview, type LiteServicePorts } from '../service'
import type { NewLiteItem } from '../types'

const NOW = new Date('2026-12-12T00:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
const PAGE_ID = '1234567890'
const BASIS = 'PM 2026-12-08: Story 不再等人工授权，事后另派人核结果'
const ON = { story_auto_authorize: { enabled: true, basis: BASIS } }

function makeItem(id: string, days: number, overrides: Partial<NewLiteItem> = {}): NewLiteItem {
  return {
    item_id: id, channel: 'facebook_story', slot_at: at(days), media_kind: 'image',
    media_url: `https://cdn.example.com/${id}.jpg`, media_sha256: 'a'.repeat(64), text_line: `Story ${id}`,
    account_id: PAGE_ID, source_ref: 'https://example.com/source', ...overrides,
  }
}

interface Setup {
  clients?: AutoAuthorizeClient[]
  killed?: boolean
  notifyStatus?: string
  checkFile?: LiteServicePorts['checkFile']
}

function harness(store: InMemoryLiteStore, setup: Setup = {}) {
  const sendEvent = vi.fn(async () => undefined)
  const notify = vi.fn(async (_text: string) => setup.notifyStatus ?? 'sent')
  const listClients = vi.fn(async () => setup.clients ?? [{ id: 'client-a', name: 'Client A', calendarConfig: ON }])
  const ports: LiteServicePorts = {
    store,
    adminEmails: { has: () => false }, // nobody is an administrator: the system path must not need one
    checkFile: setup.checkFile ?? (async () => 'OK'),
    sendEvent,
  }
  const deps: AutoAuthorizeDeps = {
    now: NOW, killed: setup.killed ?? false, listClients, ports, notify,
    storyPageHref: (id) => `https://app.example.com/clients/${id}/story`,
  }
  return { deps, sendEvent, notify, listClients }
}

async function storeWith(packs: Array<{ id: string; client?: string; items: NewLiteItem[]; createdDaysAgo?: number }>) {
  const store = new InMemoryLiteStore()
  for (const client of ['client-a', 'client-b']) store.seedClient(client, { facebook_page_id: PAGE_ID, client_status: 'active' })
  for (const pack of packs) {
    await store.insertPack(
      { id: pack.id, client_id: pack.client ?? 'client-a', title: `Pack ${pack.id}`, now: new Date(NOW.getTime() - (pack.createdDaysAgo ?? 0) * DAY) },
      pack.items,
    )
  }
  return store
}

describe('runStoryAutoAuthorize — authorises a clean week', () => {
  it('records the system as authoriser, stamps every fingerprint, announces it with the basis, and says so once', async () => {
    const items = [makeItem('i1', 1), makeItem('i2', 3), makeItem('i3', 6.5)]
    const store = await storeWith([{ id: 'p1', items }])
    const { deps, sendEvent, notify } = harness(store)

    const summary = await runStoryAutoAuthorize(deps)

    expect(summary.records).toEqual([{ client_id: 'client-a', pack_id: 'p1', outcome: 'AUTHORIZED', reason: null, notify: 'sent' }])
    const pack = store.allPacks()[0]
    expect(pack.authorized_by_email).toBe(SYSTEM_AUTHORIZER_EMAIL)
    expect(pack.authorized_by_user_id).toBe(SYSTEM_AUTHORIZER_USER_ID)
    expect(pack.expires_at).toBe(new Date(NOW.getTime() + 7 * DAY).toISOString())
    for (const item of store.allItems()) expect(item.authorized_fingerprint).toBe(computeItemFingerprint(item))
    expect(store.allItems().every((item) => item.status === 'PENDING')).toBe(true) // authorising sends nothing
    expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({
      name: 'story.pack.authorized',
      data: expect.objectContaining({ authorized_by: 'system', authorization_basis: BASIS, authorized_by_email: SYSTEM_AUTHORIZER_EMAIL }),
    }))
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toContain('已自动授权')

    const again = await runStoryAutoAuthorize(deps)
    expect(again.records).toEqual([])
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('a person still needs to be an administrator on the manual path', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps } = harness(store)
    const res = await buildLitePreview({ ports: deps.ports, packId: 'p1', clientId: 'client-a', actor: { id: 'u', email: 'x@example.com', allowedClientId: null }, now: NOW })
    expect(res).toMatchObject({ ok: false, status: 403 })
  })
})

describe('runStoryAutoAuthorize — switches', () => {
  it('kill switch: reads nothing, writes nothing', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps, listClients, notify } = harness(store, { killed: true })
    expect(await runStoryAutoAuthorize(deps)).toEqual({ killed: true, clients: 0, records: [] })
    expect(listClients).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(store.allPacks()[0].authorized_at).toBeNull()
  })

  it('clients without the switch (or without a basis) are left to a person', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }, { id: 'p2', client: 'client-b', items: [makeItem('i2', 1)] }])
    const { deps, notify } = harness(store, {
      clients: [
        { id: 'client-a', name: 'A', calendarConfig: null },
        { id: 'client-b', name: 'B', calendarConfig: { story_auto_authorize: { enabled: true } } },
      ],
    })
    expect(await runStoryAutoAuthorize(deps)).toEqual({ killed: false, clients: 0, records: [] })
    expect(store.allPacks().every((pack) => pack.authorized_at === null)).toBe(true)
    expect(notify).not.toHaveBeenCalled()
  })

  it('only the opted-in client is touched', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }, { id: 'p2', client: 'client-b', items: [makeItem('i2', 1)] }])
    const { deps } = harness(store, {
      clients: [
        { id: 'client-a', name: 'A', calendarConfig: ON },
        { id: 'client-b', name: 'B', calendarConfig: {} },
      ],
    })
    await runStoryAutoAuthorize(deps)
    const byId = Object.fromEntries(store.allPacks().map((pack) => [pack.id, pack.authorized_at !== null]))
    expect(byId).toEqual({ p1: true, p2: false })
  })
})

describe('runStoryAutoAuthorize — holds', () => {
  it('a past slot holds the whole week, reports it once, and does not re-report the same hold', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('past', -0.5), makeItem('i2', 1), makeItem('i3', 2)] }])
    const { deps, notify } = harness(store)

    const first = await runStoryAutoAuthorize(deps)
    expect(first.records).toEqual([{ client_id: 'client-a', pack_id: 'p1', outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}SLOT_IN_PAST`, notify: 'sent' }])
    expect(store.allPacks()[0].authorized_at).toBeNull()
    expect(notify.mock.calls[0][0]).toContain('没有自动授权')
    expect(notify.mock.calls[0][0]).toContain('计划发布时间已经过了')

    const second = await runStoryAutoAuthorize(deps)
    expect(second.records[0].outcome).toBe('HELD_REPORTED_BEFORE')
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('a price in the text or a changed picture holds the week', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1, { text_line: 'Only $99 per person' }), makeItem('i2', 2)] }])
    const { deps } = harness(store, { checkFile: async (item) => (item.item_id === 'i2' ? 'CHANGED' : 'OK') })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records[0]).toMatchObject({ outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}FILE_CHANGED,PRICE_IN_TEXT` })
    expect(store.allPacks()[0].authorized_at).toBeNull()
  })

  it('a failed Telegram send is not recorded, so the next sweep tries again', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('past', -0.5), makeItem('i2', 1)] }])
    const failing = harness(store, { notifyStatus: 'send_failed' })
    expect((await runStoryAutoAuthorize(failing.deps)).records[0]).toMatchObject({ outcome: 'HELD', notify: 'send_failed' })
    const working = harness(store)
    expect((await runStoryAutoAuthorize(working.deps)).records[0]).toMatchObject({ outcome: 'HELD', notify: 'sent' })
    expect((await runStoryAutoAuthorize(working.deps)).records[0].outcome).toBe('HELD_REPORTED_BEFORE')
  })

  it('a stale draft (everything already past) is skipped without a message', async () => {
    const store = await storeWith([{ id: 'old', items: [makeItem('a', -9), makeItem('b', -8)], createdDaysAgo: 12 }])
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records).toEqual([
      { client_id: 'client-a', pack_id: 'old', outcome: 'SKIPPED', reason: 'NO_FUTURE_SLOT', notify: null },
    ])
    expect(notify).not.toHaveBeenCalled()
  })

  it('a client that is not active is held, not authorised', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    store.seedClient('client-a', { facebook_page_id: PAGE_ID, client_status: 'paused' })
    const { deps } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}CLIENT_NOT_ACTIVE` })
  })

  it('revoked and already-authorised packs are left alone', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }, { id: 'p2', items: [makeItem('i2', 2)] }])
    await store.revokePack({ packId: 'p1', clientId: 'client-a', byEmail: 'pm@example.com', reason: 'stop', now: NOW })
    const { deps } = harness(store)
    const first = await runStoryAutoAuthorize(deps)
    expect(first.records.map((r) => [r.pack_id, r.outcome])).toEqual([['p2', 'AUTHORIZED']])
    expect(store.allPacks().find((pack) => pack.id === 'p1')?.authorized_at).toBeNull()
  })

  it('one client failing does not stop the next', async () => {
    const store = await storeWith([{ id: 'p2', client: 'client-b', items: [makeItem('i2', 1)] }])
    const { deps } = harness(store, {
      clients: [
        { id: 'client-a', name: 'A', calendarConfig: ON },
        { id: 'client-b', name: 'B', calendarConfig: ON },
      ],
    })
    const original = store.listPacksForClient.bind(store)
    vi.spyOn(store, 'listPacksForClient').mockImplementation(async (clientId, limit) => {
      if (clientId === 'client-a') throw new Error('database down')
      return original(clientId, limit)
    })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records).toEqual([
      { client_id: 'client-a', pack_id: '', outcome: 'ERROR', reason: 'database down', notify: null },
      expect.objectContaining({ client_id: 'client-b', pack_id: 'p2', outcome: 'AUTHORIZED' }),
    ])
  })
})
