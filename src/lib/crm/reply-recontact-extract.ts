/**
 * Haiku "quote finder" for reply-recontact. The model only locates the customer's own words and
 * names the month; every date and every safety decision is made by deterministic code in
 * `reply-recontact.ts`. A malformed answer is treated as "found nothing".
 */

import { callClaudeChat, parseJsonResponse } from '@/lib/anthropic/client'
import { ExtractionSchema, type Extraction } from './reply-recontact'

/** Haiku 5.5 per PM 2026-11-01 model tiering (online judgement = Haiku). */
export const REPLY_RECONTACT_MODEL = 'claude-haiku-5-5'

const SYSTEM_PROMPT = `You read ONE inbound email reply from a customer of a travel / service business.
Decide whether the customer's OWN words defer contact or state a travel time. Output JSON only:
{"kind":"recontact"|"travel_window"|"none","quote":"<verbatim>","month":<1-12 or null>,"year":<4-digit or null>}

Rules:
- "recontact": the customer asks to be contacted again at a later time (e.g. "touch base with me in February").
- "travel_window": the customer only says WHEN they want to travel (e.g. "keen for October 2027").
- "none": anything else. If unsure, answer none.
- "quote" must be copied character-for-character from the customer's message, as short as possible while holding the time words. Never paraphrase. Never quote text that is not in the message.
- "month" and "year" must be the ones written in the quote. Use null for a year the customer did not write. Never guess.
- A message that asks a question or asks for something now is "none".
- Dates of other trips the customer rejects (e.g. "we preferred Japan in August") are NOT the answer; pick only the time that applies to the future contact or the future trip with us.`

export type ModelCall = (system: string, user: string) => Promise<string>

/** Default model call. The Anthropic client is created inside callClaudeChat, never at module level. */
export const callReplyRecontactModel: ModelCall = async (system, user) => {
  const res = await callClaudeChat({
    systemPrompt: system,
    messages: [{ role: 'user', content: user }],
    model: REPLY_RECONTACT_MODEL,
    singleAttempt: true,
    // 300 was too small: dry run showed Haiku 5.5 sometimes spends the whole budget before any text (empty reply).
    maxOutputTokens: 1500,
  })
  return res.text
}

export type ExtractOutcome = { ok: true; extraction: Extraction } | { ok: false; error: string }

/** Never throws: a model/network failure becomes `{ ok: false }` so the caller records it and does nothing. */
export async function extractReplyRecontact(
  cleanedBody: string,
  now: Date,
  call: ModelCall = callReplyRecontactModel,
): Promise<ExtractOutcome> {
  const user = `Today is ${now.toISOString().slice(0, 10)}.\n\nCustomer message:\n"""\n${cleanedBody.slice(0, 1500)}\n"""`
  let raw: string
  try {
    raw = await call(SYSTEM_PROMPT, user)
  } catch (err) {
    return { ok: false, error: `model_call_failed:${err instanceof Error ? err.message.slice(0, 120) : 'unknown'}` }
  }
  try {
    const parsed = ExtractionSchema.safeParse(parseJsonResponse<unknown>(raw))
    if (!parsed.success) return { ok: false, error: 'model_output_invalid' }
    return { ok: true, extraction: parsed.data }
  } catch {
    return { ok: false, error: 'model_output_not_json' }
  }
}
