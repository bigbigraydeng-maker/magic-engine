'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  GO_LIVE_CONFIRM_HREF,
  GO_LIVE_CONFIRM_LABEL,
  pausedDraftClickUrl,
} from '@/lib/ads-strategy/paused-draft-copy'
import type { CardStatus } from '@/lib/confirmation-card/view'
import { ConfirmationCard } from './ConfirmationCard'
import { FILTER_LABEL, addCreativeChipClass, budgetOutcomeClass, isMutedStatus, visibleStatusChip } from './card-display'
import { readList, type CardPayload } from './card-payload'
import { readMessage, useCardDecisions, type CardDecision } from './use-card-decisions'

export { toCardPayload, type CardPayload } from './card-payload'

/** Ask the list to bring the person to one card. A new nonce means a new request. */
export interface CardFocus {
  readonly runId: string | null
  readonly nonce: number
}

const LIST_UNREADABLE = '确认卡读不出来。请刷新页面。'
const WORKING_POLL_MS = 3_000
const WORKING_POLL_MAX = 50

function cardElementId(runId: string): string {
  return `confirmation-card-${runId}`
}

const NOTE_CLASS: Record<'error' | 'unsure', string> = {
  error: 'bg-red-50 text-red-800',
  unsure: 'bg-amber-100 text-amber-900',
}

/** The list wins once it carries a result, unless it cannot tell and the click already could. */
function shownCard(card: CardPayload, decision: CardDecision | undefined): CardPayload {
  const answered = decision?.answered ?? null
  if (!answered) return card
  const listKnows = card.budgetOutcome?.state === 'done' || card.budgetOutcome?.state === 'failed'
  if (listKnows) return card
  return card.budgetOutcome && !answered.budgetOutcome ? card : answered
}

function CardRow({
  clientId,
  card,
  decision,
  highlight,
  onSend,
}: {
  clientId: string
  card: CardPayload
  decision: CardDecision | undefined
  highlight: boolean
  onSend: (card: CardPayload, resolution: 'confirm' | 'decline') => void
}) {
  const view = shownCard(card, decision)
  const goLive = pausedDraftClickUrl(clientId, view.runId, view.what) === GO_LIVE_CONFIRM_HREF
  // A final result replaces whatever the click said; the two must never disagree on screen.
  const final = view.budgetOutcome?.state === 'done' || view.budgetOutcome?.state === 'failed'
  const note = final ? null : decision?.note ?? null
  const locked = goLive || note?.tone === 'unsure'

  return (
    <div className="mt-4 scroll-mt-24" id={cardElementId(card.runId)}>
      <ConfirmationCard
        what={view.what}
        account={view.account}
        amount={view.amount}
        date={view.date}
        scope={view.scope}
        expiresLabel={view.expiresLabel}
        statusLine={view.statusLine}
        status={view.status}
        confirmEnabled={locked ? false : view.confirmEnabled}
        declineEnabled={locked ? false : view.declineEnabled}
        blockedReason={view.blockedReason}
        pending={decision?.pending ?? null}
        budgetOutcome={view.budgetOutcome}
        highlight={highlight && !decision}
        muted={isMutedStatus(view.status)}
        goLiveHref={goLive ? GO_LIVE_CONFIRM_HREF : undefined}
        goLiveLabel={goLive ? GO_LIVE_CONFIRM_LABEL : undefined}
        addCreativeDetail={view.addCreativeDetail}
        addCreativeStatusChip={view.addCreativeStatusChip}
        videoUploadDetail={view.videoUploadDetail}
        onConfirm={() => { if (!goLive) onSend(view, 'confirm') }}
        onDecline={() => { if (!goLive) onSend(view, 'decline') }}
      />
      {note ? (
        <p role={note.tone === 'error' ? 'alert' : 'status'} className={`mt-2 rounded-xl px-4 py-3 text-base ${NOTE_CLASS[note.tone]}`}>
          {note.text}
        </p>
      ) : null}
    </div>
  )
}

function StatusChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string
  count: number
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? 'rounded-full bg-me-charcoal px-3.5 py-1.5 text-sm font-semibold text-white'
          : 'rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-sm font-medium text-me-charcoal hover:bg-black/[0.03]'
      }
    >
      {label}
      {count > 0 ? ` ${count}` : ''}
    </button>
  )
}

function RecentRow({ card }: { card: CardPayload }) {
  const chip = visibleStatusChip(card)
  const chipClass = card.budgetOutcome
    ? budgetOutcomeClass(card.budgetOutcome.state)
    : card.addCreativeStatusChip
    ? addCreativeChipClass(card.addCreativeStatusChip)
    : card.status === 'confirmed'
      ? 'bg-sky-100 text-sky-900'
      : card.status === 'declined'
        ? 'bg-me-charcoal/10 text-me-charcoal/70'
        : 'bg-me-charcoal/5 text-me-charcoal/60'

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-black/5 py-3 text-sm last:border-0">
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${chipClass}`}>{chip}</span>
      <span className="min-w-0 flex-1 font-medium text-me-charcoal">{card.what}</span>
      <span className="shrink-0 text-xs text-me-charcoal/45">{card.statusLine}</span>
    </div>
  )
}

const FILTER_STATUSES: CardStatus[] = ['waiting', 'confirmed', 'declined', 'expired', 'voided']

function useCardList(clientId: string, refreshKey: number) {
  const [cards, setCards] = useState<CardPayload[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const seq = useRef(0)
  const alive = useRef(true)
  const current = useRef(clientId)
  current.current = clientId

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => { setCards(null) }, [clientId])

  const reload = useCallback(async (): Promise<CardPayload[] | null> => {
    if (current.current !== clientId) return null
    const mine = ++seq.current
    const answer = await fetchCards(clientId)
    if (!alive.current || current.current !== clientId || mine !== seq.current) return answer.cards
    setProblem(answer.problem)
    if (answer.cards) setCards(answer.cards)
    return answer.cards
  }, [clientId])

  useEffect(() => { void reload() }, [reload, refreshKey])

  return { cards, problem, reload }
}

async function fetchCards(clientId: string): Promise<{ cards: CardPayload[] | null; problem: string | null }> {
  try {
    const res = await fetch(`/api/clients/${encodeURIComponent(clientId)}/confirmation-cards`, { cache: 'no-store' })
    if (!res.ok) return { cards: null, problem: await readMessage(res, LIST_UNREADABLE) }
    const cards = readList(await res.json().catch(() => null))
    return { cards, problem: cards ? null : LIST_UNREADABLE }
  } catch {
    return { cards: null, problem: LIST_UNREADABLE }
  }
}

/** A card opened mid-write (say, after a page refresh) keeps asking until the result is in. */
function useWorkingPoll(cards: CardPayload[] | null, reload: () => Promise<CardPayload[] | null>) {
  const working = cards?.some((c) => c.budgetOutcome?.state === 'working') ?? false
  useEffect(() => {
    if (!working) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    // One at a time: a slow list must not be thrown away by the next question.
    const next = () => {
      timer = setTimeout(() => {
        tries += 1
        void reload().finally(() => { if (!stopped && tries < WORKING_POLL_MAX) next() })
      }, WORKING_POLL_MS)
    }
    next()
    return () => { stopped = true; clearTimeout(timer) }
  }, [working, reload])
}

export function HeldCards({
  clientId,
  refreshKey = 0,
  hideWhenEmpty = false,
  focus = null,
  onWaitingCount,
}: {
  clientId: string
  refreshKey?: number
  hideWhenEmpty?: boolean
  focus?: CardFocus | null
  onWaitingCount?: (count: number) => void
}) {
  const { cards, problem, reload } = useCardList(clientId, refreshKey)
  const { decisions, send } = useCardDecisions(clientId, cards, reload)
  const [filter, setFilter] = useState<CardStatus>('waiting')
  const filteredFor = useRef(0)
  const scrolledFor = useRef(0)

  useWorkingPoll(cards, reload)

  const counts = useMemo(() => {
    const tally: Record<CardStatus, number> = {
      waiting: 0,
      confirmed: 0,
      declined: 0,
      expired: 0,
      voided: 0,
    }
    for (const card of cards ?? []) tally[card.status] += 1
    return tally
  }, [cards])

  const processedCount = counts.confirmed + counts.declined + counts.expired + counts.voided

  const primaryCards = useMemo(() => {
    if (!cards) return []
    // A card clicked on this page stays where it is, so its result is seen where it was clicked.
    return cards.filter((c) => c.status === filter || (filter === 'waiting' && decisions[c.runId]))
  }, [cards, filter, decisions])

  const deadCards = useMemo(() => {
    if (!cards || filter !== 'waiting') return []
    return cards.filter((c) => (c.status === 'expired' || c.status === 'voided') && !decisions[c.runId])
  }, [cards, filter, decisions])

  const recentCards = useMemo(() => {
    if (!cards) return []
    return cards
      .filter((c) => c.status === 'confirmed' || c.status === 'declined')
      .filter((c) => filter !== 'waiting' || !decisions[c.runId])
      .slice(0, 8)
  }, [cards, filter, decisions])

  useEffect(() => {
    if (cards) onWaitingCount?.(counts.waiting)
  }, [cards, counts.waiting, onWaitingCount])

  useEffect(() => {
    if (!focus?.runId || !cards || filteredFor.current === focus.nonce) return
    const target = cards.find((c) => c.runId === focus.runId)
    if (!target) return
    filteredFor.current = focus.nonce
    setFilter(target.status === 'confirmed' || target.status === 'declined' ? target.status : 'waiting')
  }, [cards, focus])

  // Runs after the card is really on the page, whichever filter it needed.
  const focusId = focus?.runId ?? null
  const focusShown = focusId !== null && [...primaryCards, ...deadCards].some((c) => c.runId === focusId)
  useEffect(() => {
    if (!focusShown || !focusId || !focus || scrolledFor.current === focus.nonce) return
    scrolledFor.current = focus.nonce
    document.getElementById(cardElementId(focusId))?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [focusShown, focusId, focus])

  const renderRow = (card: CardPayload) => (
    <CardRow
      key={card.runId}
      clientId={clientId}
      card={card}
      decision={decisions[card.runId]}
      highlight={card.runId === focusId && card.status === 'waiting'}
      onSend={send}
    />
  )

  if (problem && !cards) return <p className="mt-6 text-base text-red-700">{problem}</p>
  if (!cards || cards.length === 0) {
    if (hideWhenEmpty) return null
    if (!cards) return <p className="mt-6 text-base text-me-charcoal/70">正在读取确认卡。</p>
    return <p className="mt-6 text-base text-me-charcoal/80">现在没有要你点的确认卡。</p>
  }

  return (
    <div className="mt-6">
      {problem ? <p className="mb-3 text-base text-red-700">{problem}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-me-charcoal/70">
          待确认 {counts.waiting} 张 · 已处理 {processedCount} 张
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {FILTER_STATUSES.map((status) => (
          <StatusChip
            key={status}
            label={FILTER_LABEL[status]}
            count={counts[status]}
            active={filter === status}
            onClick={() => setFilter(status)}
          />
        ))}
      </div>

      <div className="mt-6 space-y-0">
        {primaryCards.length === 0 ? (
          <p className="text-sm text-me-charcoal/60">这一类现在没有卡。</p>
        ) : (
          primaryCards.map(renderRow)
        )}
      </div>

      {deadCards.length > 0 ? (
        <section className="mt-10">
          <h2 className="text-sm font-bold text-me-charcoal/70">过期和作废的卡</h2>
          {deadCards.map(renderRow)}
        </section>
      ) : null}

      {recentCards.length > 0 ? (
        <section className="mt-10 rounded-2xl border border-black/10 bg-white/60 p-4">
          <h2 className="text-sm font-bold text-me-charcoal/70">最近处理过的</h2>
          <div className="mt-2">
            {recentCards.map((card) => <RecentRow key={card.runId} card={card} />)}
          </div>
        </section>
      ) : null}
    </div>
  )
}
