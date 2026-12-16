/**
 * Auto-draft of countdown letters: what the writer model is told. Pure.
 *
 * The writer adapts letters a person already registered to another tour group. It is given nothing else to draw on,
 * and told to add nothing; checks.ts then refuses a draft that carries a link or a number the references do not.
 */

import { z } from 'zod'
import type { MonthsLeft } from '../types'
import type { Reference, ReferenceRole } from './select'

export const LetterDraftSchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
})
export type LetterDraft = z.infer<typeof LetterDraftSchema>

export const LETTER_DRAFT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'body'],
  properties: {
    subject: { type: 'string', description: 'Email subject line, plain text, no placeholder.' },
    body: { type: 'string', description: 'Plain-text email body. Starts with the greeting line of the references.' },
  },
}

export interface PromptTarget {
  /** The name a letter uses for the tour ("Best of China"). */
  tourName: string
  /** e.g. "11 March 2027". */
  departLabel: string
  /** e.g. "6 January 2027". */
  sendLabel: string
  monthsLeft: MonthsLeft
}

const ROLE_LABEL: Record<ReferenceRole, string> = {
  same_batch_same_months: 'SAME LETTER FOR ANOTHER TOUR (same send day, same stage). Follow it most closely.',
  same_batch: 'SAME SEND DAY, DIFFERENT STAGE. Use its opening and its section about this month; its stage tips are for another stage.',
  same_tour_earlier: 'EARLIER LETTER TO THIS SAME GROUP. Do not repeat its tips; you may keep its facts about their route.',
  same_months_earlier: 'EARLIER LETTER AT THE SAME STAGE, ANOTHER MONTH. Its stage tips may be reused; its news of that month and its weather for other dates may not.',
}

export function stageLabel(monthsLeft: MonthsLeft): string {
  if (monthsLeft === 'weekly') return 'the last month before departure (weekly letters)'
  return monthsLeft === 1 ? 'about one month before departure' : `about ${monthsLeft} months before departure`
}

export function buildLetterSystemPrompt(): string {
  return [
    'You adapt pre-departure letters of a tour company for another tour group. The reference letters were written and checked by a person.',
    'Write ONE letter for the target group, in the same voice, layout, greeting and sign-off as the references.',
    'Hard rules:',
    '1. Use only what the references and the target facts say. Add no fact, date, number, place, advice, link, phone number, price or promise of your own.',
    '2. Change only what must change for the target group: the tour name, the departure date, how far away the trip is, and sentences that only fit another tour or another stage.',
    '3. A sentence about weather, flights, cities or dates of another tour or other travel dates must be left out, not rewritten, unless a reference states it for this very group.',
    '4. Keep links exactly as written in the references, including everything after the question mark. Use no other link.',
    '5. The only placeholder is {{first_name}}, used once in the greeting. No brackets, no notes to the reader, nothing to fill in.',
    '6. Plain text. No markdown, no bold marks. A shorter letter that is fully supported is better than a longer one.',
    'Return the subject and the body.',
  ].join('\n')
}

export function buildLetterUserPrompt(target: PromptTarget, references: readonly Reference[]): string {
  const lines = [
    'TARGET GROUP',
    `Tour name: ${target.tourName}`,
    `Departure date: ${target.departLabel}`,
    `This letter is sent on: ${target.sendLabel}`,
    `Stage: ${stageLabel(target.monthsLeft)}`,
    '',
    'REFERENCE LETTERS (most important first)',
  ]
  references.forEach((ref, index) => {
    lines.push('', `--- Reference ${index + 1}: ${ROLE_LABEL[ref.role]}`, `Subject: ${ref.letter.subject}`, 'Body:', ref.letter.body)
  })
  return lines.join('\n')
}
