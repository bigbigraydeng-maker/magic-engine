'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BUDGET_CARD_WHAT_PREFIX } from '@/lib/ads-budget-card/copy'
import { pausedDraftClickUrl } from '@/lib/ads-strategy/paused-draft-copy'
import type { PendingAction } from './CardProgress'
import { toCardPayload, type CardPayload } from './card-payload'

type Resolution = 'confirm' | 'decline'
type Reload = () => Promise<CardPayload[] | null>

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
const REFUSED_FALLBACK = '没有点成。请刷新后再看。'
const STILL_WAITING = '没收到结果，这张卡还在等你点。可以再点一次。'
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
  if (resolution !== 'confirm' || !card.what.startsWith(BUDGET_CARD_WHAT_PREFIX) || typeof wrote !== 'boolean') return merged
  return {
    ...merged,
    budgetOutcome: wrote
      ? { state: 'done', line: `已改好：${card.amount}。` }
      : { state: 'failed', line: `没有确认改成：${card.statusLine}` },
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
    if (!res.ok || message) return { kind: 'refused', message: message ?? REFUSED_FALLBACK }
    const answer = toCardPayload(body)
    return answer ? { kind: 'card', card: withWriteResult(answer, card, body, resolution) } : { kind: 'lost' }
  } catch {
    return { kind: 'lost' }
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Ask the list until the card has a real answer. The list is the same source a refresh reads. */
async function findOut(runId: string, reload: Reload, stopped: () => boolean): Promise<CardNote | null> {
  let last: CardPayload | null = null
  for (let i = 0; i < CHECK_TRIES && !stopped(); i += 1) {
    const list = await reload()
    last = list?.find((c) => c.runId === runId) ?? null
    if (last && last.status !== 'waiting' && last.budgetOutcome?.state !== 'working') break
    await wait(CHECK_EVERY_MS)
  }
  if (!last) return { tone: 'unsure', text: CANNOT_TELL }
  return last.status === 'waiting' ? { tone: 'error', text: STILL_WAITING } : null
}

export function useCardDecisions(clientId: string, reload: Reload) {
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

  const send = useCallback((card: CardPayload, resolution: Resolution) => {
    // A ref, not state: two clicks in one frame must still be one request.
    if (inFlight.current.has(card.runId)) return
    inFlight.current.add(card.runId)
    patch(card.runId, { pending: resolution, note: null })
    void (async () => {
      const reply = await postDecision(clientId, card, resolution)
      let note: CardNote | null = null
      if (reply.kind === 'lost') {
        patch(card.runId, { pending: 'check' })
        note = await findOut(card.runId, reload, () => gone.current)
      } else {
        if (reply.kind === 'refused') note = { tone: 'error', text: reply.message }
        else patch(card.runId, { answered: reply.card })
        await reload()
      }
      inFlight.current.delete(card.runId)
      patch(card.runId, { pending: null, note })
    })()
  }, [clientId, patch, reload])

  return { decisions, send }
}
