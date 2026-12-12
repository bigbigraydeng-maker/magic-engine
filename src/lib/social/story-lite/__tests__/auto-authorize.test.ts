/**
 * Story weekly pack — automatic authorisation pass. In-memory store, fake Telegram; no network, no database.
 */
import { describe, expect, it, vi } from 'vitest'

import { runStoryAutoAuthorize, type AutoAuthorizeClient, type AutoAuthorizeDeps } from '../auto-authorize'
import {
  ASSET_BLOCKED_PROBLEM,
  DROPPED_AT_AUTHORIZE_REASON,
  ERROR_MARKER_PREFIX,
  EXPIRY_MARGIN_MINUTES,
  HOLD_MARKER_PREFIX,
  MISSED_BEFORE_AUTHORIZE_REASON,
  NOTHING_TO_SEND,
  SYSTEM_AUTHORIZER_EMAIL,
  SYSTEM_AUTHORIZER_USER_ID,
} from '../auto-authorize-rules'
import { computeItemFingerprint } from '../fingerprint'
import { InMemoryLiteStore } from '../in-memory-store'
import { authorizeLitePackAsSystem, buildLitePreview, type LiteServicePorts } from '../service'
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
  now?: Date
  blockedItems?: LiteServicePorts['blockedItems']
}

function harness(store: InMemoryLiteStore, setup: Setup = {}) {
  const sendEvent = vi.fn(async () => undefined)
  const notify = vi.fn(async (_text: string) => setup.notifyStatus ?? 'sent')
  const listClients = vi.fn(async () => setup.clients ?? [{ id: 'client-a', name: 'Client A', calendarConfig: ON }])
  const ports: LiteServicePorts = {
    store,
    adminEmails: { has: () => false }, // nobody is an administrator: the system path must not need one
    checkFile: setup.checkFile ?? (async () => 'OK'),
    blockedItems: setup.blockedItems ?? (async () => new Map()),
    sendEvent,
  }
  const deps: AutoAuthorizeDeps = {
    now: setup.now ?? NOW, killed: setup.killed ?? false, listClients, ports, notify,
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

    expect(summary.records).toEqual([
      { client_id: 'client-a', pack_id: 'p1', outcome: 'AUTHORIZED', reason: null, notify: 'sent', basis: BASIS, missed_item_ids: [], dropped_item_ids: [] },
    ])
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

describe('runStoryAutoAuthorize — passed slots', () => {
  it('a passed item is recorded as missed (never sent late) and the rest of the week is authorised', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('past1', -1), makeItem('past2', -0.5), makeItem('i2', 1), makeItem('i3', 2)] }])
    const { deps, notify, sendEvent } = harness(store)

    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records).toEqual([{
      client_id: 'client-a', pack_id: 'p1', outcome: 'AUTHORIZED', reason: 'MISSED_BEFORE_AUTHORIZE:2', notify: 'sent',
      basis: BASIS, missed_item_ids: expect.arrayContaining(['past1', 'past2']), dropped_item_ids: [],
    }])
    expect(store.allPacks()[0].authorized_by_email).toBe(SYSTEM_AUTHORIZER_EMAIL)
    const byId = new Map(store.allItems().map((item) => [item.item_id, item]))
    for (const id of ['past1', 'past2']) {
      expect(byId.get(id)).toMatchObject({ status: 'MISSED', reason_code: MISSED_BEFORE_AUTHORIZE_REASON, sent_at: null, provider_receipt: null })
    }
    for (const id of ['i2', 'i3']) expect(byId.get(id)).toMatchObject({ status: 'PENDING', attempt_count: 0 })
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toContain('2 条')
    expect(notify.mock.calls[0][0]).toContain('另有 2 条授权前已过点，记成「错过」，不补发。')
    expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({
      name: 'story.pack.authorized', data: expect.objectContaining({ item_count: 4, missed_before_authorize: 2 }),
    }))
  })

  it('a passed item next to an item that fails, with nothing else left: the week is held and nothing is marked missed', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('past', -0.5), makeItem('i2', 1, { text_line: 'Only $99' })] }])
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}${NOTHING_TO_SEND}` })
    expect(store.allItems().map((item) => item.status)).toEqual(['PENDING', 'PENDING'])
    expect(notify.mock.calls[0][0]).toContain('有 1 条没过')
    expect(notify.mock.calls[0][0]).not.toContain('计划发布时间已经过了')
  })
})

describe('runStoryAutoAuthorize — the same story is never authorised twice', () => {
  // A replacement pack copies the still-future items of an older draft under new item ids.
  const replaced = () => [makeItem('old-past', -1), makeItem('old-1', 1), makeItem('old-2', 2)]
  const copies = () => [makeItem('new-1', 1), makeItem('new-2', 2)]

  it('newest draft wins; the older draft holding the same stories is skipped and left untouched', async () => {
    const store = await storeWith([{ id: 'old', items: replaced(), createdDaysAgo: 3 }, { id: 'new', items: copies() }])
    const { deps, notify } = harness(store)
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records.map((r) => [r.pack_id, r.outcome, r.reason])).toEqual([
      ['new', 'AUTHORIZED', null],
      ['old', 'SKIPPED', 'DUPLICATE_OF_OTHER_PACK'],
    ])
    expect(store.allPacks().find((pack) => pack.id === 'old')?.authorized_at).toBeNull()
    expect(store.allItems().filter((item) => item.pack_id === 'old').map((item) => item.status)).toEqual(['PENDING', 'PENDING', 'PENDING'])
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('🔴 stopping the replacement pack does not let the older draft authorise (and send) the same stories', async () => {
    const store = await storeWith([{ id: 'old', items: replaced(), createdDaysAgo: 3 }, { id: 'new', items: copies() }])
    const { deps, notify } = harness(store)
    await runStoryAutoAuthorize(deps)
    await store.revokePack({ packId: 'new', clientId: 'client-a', byEmail: 'checker@example.com', reason: 'wrong picture', now: NOW })
    expect((await runStoryAutoAuthorize(deps)).records).toEqual([
      { client_id: 'client-a', pack_id: 'old', outcome: 'SKIPPED', reason: 'DUPLICATE_OF_OTHER_PACK', notify: null },
    ])
    expect(store.allPacks().find((pack) => pack.id === 'old')?.authorized_at).toBeNull()
    expect(store.allItems().filter((item) => item.pack_id === 'old').map((item) => item.status)).toEqual(['PENDING', 'PENDING', 'PENDING'])
    expect(notify).toHaveBeenCalledTimes(1) // only the first authorisation
  })

  it('a newer corrected draft still goes ahead after an older pack was stopped', async () => {
    const store = await storeWith([{ id: 'stopped', items: replaced(), createdDaysAgo: 3 }, { id: 'fixed', items: copies() }])
    await store.revokePack({ packId: 'stopped', clientId: 'client-a', byEmail: 'pm@example.com', reason: 'wrong', now: NOW })
    const { deps } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records.map((r) => [r.pack_id, r.outcome])).toEqual([['fixed', 'AUTHORIZED']])
  })

  it('a draft repeating a story of a live pack (authorised by a person) is skipped', async () => {
    const store = await storeWith([{ id: 'old', items: replaced(), createdDaysAgo: 3 }, { id: 'new', items: copies() }])
    await store.authorizePack({
      packId: 'new', clientId: 'client-a', byEmail: 'pm@example.com', byUserId: '00000000-0000-4000-8000-000000000001', now: NOW,
      expiresAt: new Date(NOW.getTime() + 7 * DAY), contentHash: 'c'.repeat(64),
      fingerprints: Object.fromEntries(copies().map((item) => [item.item_id, computeItemFingerprint(item)])),
    })
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records).toEqual([
      { client_id: 'client-a', pack_id: 'old', outcome: 'SKIPPED', reason: 'DUPLICATE_OF_OTHER_PACK', notify: null },
    ])
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('runStoryAutoAuthorize — the last slot and a slot just passed are still sent', () => {
  it('🔴 a last slot at the same time of day as the authorisation is still inside it when the sweep comes', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1), makeItem('last', 7)] }])
    const { deps } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0].outcome).toBe('AUTHORIZED')
    const expires = Date.parse(store.allPacks()[0].expires_at ?? '')
    expect(expires).toBeGreaterThanOrEqual(Date.parse(at(7)) + EXPIRY_MARGIN_MINUTES * 60 * 1000)
    // The sweep sends up to 20 minutes late: the pack must still be live then.
    const sweepAt = new Date(Date.parse(at(7)) + 19 * 60 * 1000)
    expect((await store.listLivePacks(sweepAt)).map((pack) => pack.id)).toEqual(['p1'])
  })

  it('🔴 an item whose time passed minutes ago is authorised with the rest (the sweep right after sends it), not missed', async () => {
    const justPassed = new Date(NOW.getTime() - 4 * 60 * 1000).toISOString()
    const store = await storeWith([{ id: 'p1', items: [makeItem('now', 0, { slot_at: justPassed }), makeItem('i2', 1)] }])
    const { deps } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'AUTHORIZED', reason: null, missed_item_ids: [] })
    expect(store.allItems().map((item) => item.status)).toEqual(['PENDING', 'PENDING'])
    expect(store.allItems().every((item) => item.authorized_fingerprint !== null)).toBe(true)
  })
})

describe('runStoryAutoAuthorize — errors are reported, once', () => {
  it('🔴 an error on one pack is pushed once and recorded; the next sweep does not push it again', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1), makeItem('i2', 2)] }])
    vi.spyOn(store, 'authorizePack').mockRejectedValue(new Error('write failed'))
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records).toEqual([
      { client_id: 'client-a', pack_id: 'p1', outcome: 'ERROR', reason: 'write failed', notify: 'sent' },
    ])
    expect(notify.mock.calls[0][0]).toContain('自动授权出错了，这一周还没授权，到点一条都不会发')
    expect(store.allItems()[0].last_check_result).toBe(`${ERROR_MARKER_PREFIX}UNEXPECTED`)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'ERROR', notify: null })
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('🔴 a failure while recording a passed item puts it back to pending (never left claimed) and is reported', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('past', -1), makeItem('i2', 1)] }])
    vi.spyOn(store, 'settleItem').mockRejectedValueOnce(new Error('settle failed'))
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'ERROR', reason: 'settle failed', notify: 'sent' })
    expect(store.allItems().map((item) => item.status)).toEqual(['PENDING', 'PENDING'])
    expect(store.allPacks()[0].authorized_at).toBeNull()
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('a pack a person authorised in the meantime is skipped without a message', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const original = store.getItems.bind(store)
    let first = true
    vi.spyOn(store, 'getItems').mockImplementation(async (packId, clientId) => {
      const items = await original(packId, clientId)
      if (first) {
        first = false
        await store.authorizePack({
          packId, clientId, byEmail: 'pm@example.com', byUserId: '00000000-0000-4000-8000-000000000001', now: NOW,
          expiresAt: new Date(NOW.getTime() + 7 * DAY), contentHash: 'c'.repeat(64),
          fingerprints: Object.fromEntries(items.map((item) => [item.item_id, computeItemFingerprint(item)])),
        })
      }
      return items
    })
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records).toEqual([
      { client_id: 'client-a', pack_id: 'p1', outcome: 'SKIPPED', reason: 'PACK_NOT_DRAFT', notify: null },
    ])
    expect(notify).not.toHaveBeenCalled()
    expect(store.allPacks()[0].authorized_by_email).toBe('pm@example.com')
  })

  it('a push that throws after authorising keeps the authorisation and records the failed push', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps } = harness(store)
    deps.notify = async () => { throw new Error('telegram down') }
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'AUTHORIZED', notify: 'notify_failed' })
    expect(store.allPacks()[0].authorized_by_email).toBe(SYSTEM_AUTHORIZER_EMAIL)
  })

  it('🔴 a pass that cannot read the clients is recorded; pushed only on the daily report sweep', async () => {
    const store = await storeWith([])
    for (const [now, pushed] of [[NOW, false], [new Date('2026-12-11T20:00:05Z'), true]] as const) {
      const { deps, notify } = harness(store, { now })
      deps.listClients = async () => { throw new Error('clients unreadable') }
      expect(await runStoryAutoAuthorize(deps)).toEqual({
        killed: false, clients: 0,
        records: [{ client_id: '', pack_id: '', outcome: 'ERROR', reason: 'clients unreadable', notify: pushed ? 'sent' : null }],
      })
      expect(notify).toHaveBeenCalledTimes(pushed ? 1 : 0)
      if (pushed) expect(notify.mock.calls[0][0]).toContain('这条提醒一天最多发一次')
    }
  })

  it('the system path refuses to run with the switch off, whoever calls it', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps } = harness(store)
    const on = { enabled: true, basis: BASIS }
    for (const sw of [{ settings: on, killed: true }, { settings: { enabled: false, basis: null }, killed: false }, { settings: { enabled: true, basis: '  ' }, killed: false }]) {
      expect(await authorizeLitePackAsSystem({ ports: deps.ports, packId: 'p1', clientId: 'client-a', lifetimeDays: 7, switch: sw, now: NOW }))
        .toMatchObject({ ok: false, status: 403, error: 'AUTO_AUTHORIZE_OFF' })
    }
    expect(store.allPacks()[0].authorized_at).toBeNull()
  })
})

describe('runStoryAutoAuthorize — holds', () => {
  it('🔴 a price in one item and a changed picture in another: only those two are left out, the rest is authorised', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1, { text_line: 'Only $99 per person' }), makeItem('i2', 2), makeItem('i3', 3)] }])
    const { deps, notify } = harness(store, { checkFile: async (item) => (item.item_id === 'i2' ? 'CHANGED' : 'OK') })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records[0]).toMatchObject({ outcome: 'AUTHORIZED', reason: 'DROPPED_AT_AUTHORIZE:2', dropped_item_ids: ['i1', 'i2'] })
    expect(store.allPacks()[0].authorized_by_email).toBe(SYSTEM_AUTHORIZER_EMAIL)
    const byId = new Map(store.allItems().map((item) => [item.item_id, item]))
    for (const id of ['i1', 'i2']) expect(byId.get(id)).toMatchObject({ status: 'MISSED', reason_code: DROPPED_AT_AUTHORIZE_REASON, sent_at: null })
    expect(byId.get('i3')).toMatchObject({ status: 'PENDING' })
    expect(notify.mock.calls[0][0]).toContain('另有 2 条检查没过，只扣掉这几条')
    expect(notify.mock.calls[0][0]).toContain('文字里出现了价格')
  })

  it('every item failing holds the week, and nothing is marked missed', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1, { text_line: 'Only $99 per person' }), makeItem('i2', 2)] }])
    const { deps } = harness(store, { checkFile: async (item) => (item.item_id === 'i2' ? 'CHANGED' : 'OK') })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records[0]).toMatchObject({ outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}${NOTHING_TO_SEND}` })
    expect(store.allPacks()[0].authorized_at).toBeNull()
    expect(store.allItems().every((item) => item.status === 'PENDING')).toBe(true)
  })

  it('🔴 a picture on the client blocked list is left out; the rest is authorised', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1), makeItem('i2', 2)] }])
    const { deps } = harness(store, { blockedItems: async () => new Map([['i1', [ASSET_BLOCKED_PROBLEM]]]) })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records[0]).toMatchObject({ outcome: 'AUTHORIZED', dropped_item_ids: ['i1'] })
    expect(store.allItems().find((item) => item.item_id === 'i1')).toMatchObject({ status: 'MISSED', reason_code: DROPPED_AT_AUTHORIZE_REASON })
  })

  it('🔴 a blocked list that cannot be read authorises nothing and holds the week (reported once)', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps, notify } = harness(store, { blockedItems: async () => 'unreadable' })
    const summary = await runStoryAutoAuthorize(deps)
    expect(summary.records[0]).toMatchObject({ outcome: 'HELD', reason: `${HOLD_MARKER_PREFIX}BLOCKED_ASSET_LIST_UNREADABLE` })
    expect(notify.mock.calls[0][0]).toContain('黑名单')
    expect(store.allPacks()[0].authorized_at).toBeNull()
  })

  it('🔴 a lookup that throws counts as unreadable: nothing is authorised', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1)] }])
    const { deps } = harness(store, {
      blockedItems: async () => {
        throw new Error('db down')
      },
    })
    expect((await runStoryAutoAuthorize(deps)).records[0].outcome).toBe('HELD')
    expect(store.allPacks()[0].authorized_at).toBeNull()
  })

  it('a held week is reported once, and not again for the same hold', async () => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1, { text_line: 'From $99' }), makeItem('i2', 2, { text_line: 'From $199' })] }])
    const { deps, notify } = harness(store)
    expect((await runStoryAutoAuthorize(deps)).records[0]).toMatchObject({ outcome: 'HELD', notify: 'sent' })
    expect(notify.mock.calls[0][0]).toContain('没有自动授权')
    expect((await runStoryAutoAuthorize(deps)).records[0].outcome).toBe('HELD_REPORTED_BEFORE')
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it.each(['send_failed', 'telegram_unconfigured', 'no_chat_ids'])('🔴 an undelivered push (%s) is not recorded, so the next sweep tries again', async (status) => {
    const store = await storeWith([{ id: 'p1', items: [makeItem('i1', 1, { text_line: 'From $99' }), makeItem('i2', 2, { text_line: 'From $199' })] }])
    const failing = harness(store, { notifyStatus: status })
    expect((await runStoryAutoAuthorize(failing.deps)).records[0]).toMatchObject({ outcome: 'HELD', notify: status })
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
