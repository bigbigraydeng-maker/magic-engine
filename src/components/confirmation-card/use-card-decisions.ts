'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BUDGET_CARD_WHAT_PREFIX } from '@/lib/ads-budget-card/copy'
import { pausedDraftClickUrl } from '@/lib/ads-strategy/paused-draft-copy'
import type { PendingAction } from './CardProgress'
import { clearClick, clickedRecently, markClick } from './click-marks'
import { toCardPayload, type CardPayload } from './card-payload'

type Resolution = 'confirm' | 'decline'
type Reload = () => Promise<CardPayload[] | null>

/** `unsure` also locks the buttons until a refresh: the write may still be on its way. */
export interface CardNote {
  readonly tone: 'error' | 'unsure'
  readonly text: string
}

export interface CardDecision {
  readonly pending: PendingAction | null
  /** The card as the click returned it. Null until a click is answered. */
  readonly answered: CardPayload | null
  readonly note: CardNote | null
}

/** `lost` = no readable answer. The server may or may not have done it. */
type Reply =
  | { readonly kind: 'card'; readonly card: CardPayload }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'lost' }

const CHECK_EVERY_MS = 3_000
const CHECK_TRIES = 15
/** A confirm normally takes 20 seconds. After this the page stops waiting for the reply and asks the list. */
const GIVE_UP_MS = 60_000
const STILL_WAITING = '没收到结果，这张卡现在还没点成。请刷新页面，还在等你点再点一次。'
const CANNOT_TELL = '暂时查不到有没有改成。请刷新页面看这张卡的状态，先别重复点。'

function errorText(body: unknown): string | null {
  if (!body || typeof body !== 'object' || !('error' in body)) return null
  const message = (body as { error: unknown }).error
  return typeof message === 'string' && message.trim() ? message : null
}

export async function readMessage(res: Response, fallback: string): Promise<string> {
  return errorText(await res.json().catch(() => null)) ?? fallback
}

function withWriteResult(card: CardPayload, before: CardPayload, body: unknown, resolution: Resolution): CardPayload {
  const merged: CardPayload = {
    ...card,
    addCreativeDetail: card.addCreativeDetail ?? before.addCreativeDetail,
    addCreativeStatusChip: card.addCreativeStatusChip ?? before.addCreativeStatusChip,
    videoUploadDetail: card.videoUploadDetail ?? before.videoUploadDetail,
  }
  const wrote = (body as { wroteMeta?: unknown } | null)?.wroteMeta
  if (resolution !== 'confirm' || card.status !== 'confirmed' || !card.what.startsWith(BUDGET_CARD_WHAT_PREFIX) || typeof wrote !== 'boolean') return merged
  return {
    ...merged,
    budgetOutcome: wrote
      ? { state: 'done', line: `${card.amount}。` }
      : { state: 'failed', line: `原因：${card.statusLine}` },
  }
}

async function postDecision(clientId: string, card: CardPayload, resolution: Resolution): Promise<Reply> {
  try {
    const res = await fetch(pausedDraftClickUrl(clientId, card.runId, card.what), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        resolution,
        expectedDecisionId: card.expectedDecisionId,
        fingerprint: card.fingerprint,
      }),
    })
    if (!res.ok && res.status >= 500) return { kind: 'lost' }
    const body: unknown = await res.json().catch(() => null)
    const message = errorText(body)
    if (message) return { kind: 'refused', message }
    const answer = toCardPayload(body)
    return res.ok && answer ? { kind: 'card', card: withWriteResult(answer, card, body, resolution) } : { kind: 'lost' }
  } catch {
    return { kind: 'lost' }
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function settledIn(list: CardPayload[] | null, runId: string): CardPayload | null {
  const found = list?.find((c) => c.runId === runId)
  return found && found.status !== 'waiting' && found.budgetOutcome?.state !== 'working' ? found : null
}

type Found = { readonly card: CardPayload } | { readonly note: CardNote }

/** Ask the list until the card has a real answer. The list is the same source a refresh reads. */
async function findOut(runId: string, reload: Reload, stopped: () => boolean): Promise<Found> {
  let seen: CardPayload | null = null
  for (let i = 0; i < CHECK_TRIES && !stopped(); i += 1) {
    const list = await reload()
    const answer = settledIn(list, runId)
    if (answer) return { card: answer }
    seen = list?.find((c) => c.runId === runId) ?? null
    await wait(CHECK_EVERY_MS)
  }
  return { note: { tone: 'unsure', text: seen?.status === 'waiting' ? STILL_WAITING : CANNOT_TELL } }
}

export function useCardDecisions(clientId: string, cards: CardPayload[] | null, reload: Reload) {
  const [decisions, setDecisions] = useState<Readonly<Record<string, CardDecision>>>({})
  const inFlight = useRef(new Set<string>())
  const gone = useRef(false)

  useEffect(() => {
    gone.current = false
    return () => { gone.current = true }
  }, [])

  const patch = useCallback((runId: string, next: Partial<CardDecision>) => {
    if (gone.current) return
    setDecisions((prev) => ({
      ...prev,
      [runId]: { ...(prev[runId] ?? { pending: null, answered: null, note: null }), ...next },
    }))
  }, [])

  const check = useCallback(async (runId: string) => {
    patch(runId, { pending: 'check', note: null })
    const found = await findOut(runId, reload, () => gone.current)
    if (!gone.current) clearClick(clientId, runId)
    if ('card' in found) patch(runId, { pending: null, answered: found.card })
    else patch(runId, { pending: null, note: found.note })
  }, [clientId, patch, reload])

  const send = useCallback((card: CardPayload, resolution: Resolution) => {
    // A ref, not state: two clicks in one frame must still be one request.
    if (inFlight.current.has(card.runId)) return
    inFlight.current.add(card.runId)
    markClick(clientId, card.runId)
    patch(card.runId, { pending: resolution, note: null })
    void (async () => {
      const reply = await Promise.race([
        postDecision(clientId, card, resolution),
        wait(GIVE_UP_MS).then((): Reply => ({ kind: 'lost' })),
      ])
      if (reply.kind === 'lost') await check(card.runId)
      else {
        clearClick(clientId, card.runId)
        if (reply.kind === 'card') patch(card.runId, { answered: reply.card })
        await reload()
        patch(card.runId, {
          pending: null,
          note: reply.kind === 'refused' ? { tone: 'error', text: reply.message } : null,
        })
      }
      inFlight.current.delete(card.runId)
    })()
  }, [check, clientId, patch, reload])

  // After a refresh: a card clicked moments ago is still being worked on, so wait for it.
  useEffect(() => {
    for (const card of cards ?? []) {
      if (card.status !== 'waiting' || inFlight.current.has(card.runId)) continue
      if (!clickedRecently(clientId, card.runId)) continue
      inFlight.current.add(card.runId)
      void check(card.runId).finally(() => inFlight.current.delete(card.runId))
    }
  }, [cards, check, clientId])

  return { decisions, send }
}
