import { createHash } from 'node:crypto'

/**
 * Stable UUID for one imported letter. Same client + guest + text → same id, so a retry cannot send twice.
 * Changing the text makes a new id, which is a new send.
 */
export function fixedCopyRequestId(clientId: string, contactId: string, subject: string, body: string): string {
  const hex = createHash('sha256').update(`fixed-copy\n${clientId}\n${contactId}\n${subject}\n${body}`).digest('hex')
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`
}
