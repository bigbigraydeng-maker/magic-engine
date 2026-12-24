/**
 * How a letter would leave. The only transport that exists is the dry run: it sends nothing
 * and says so. A live transport is deliberately NOT part of this package yet — which mailbox
 * these enquiries go out from is the PM's decision, and adding it is its own reviewed change.
 * Do not import a mail SDK or another module's send function here (a test enforces this).
 */

export interface OutboundLetter {
  sendId: string
  to: string
  subject: string
  body: string
}

export type TransportOutcome =
  | { kind: 'sent'; messageId: string }
  | { kind: 'dry_run' }
  /** Certain that nothing left (refused before any connection). */
  | { kind: 'not_sent'; error: string }
  /** The provider may or may not have accepted it. Never retried automatically. */
  | { kind: 'unknown'; error: string }

export interface FactoryMailTransport {
  readonly mode: 'dry_run' | 'live'
  send(letter: OutboundLetter): Promise<TransportOutcome>
}

export function createDryRunTransport(): FactoryMailTransport {
  return {
    mode: 'dry_run',
    async send() {
      return { kind: 'dry_run' }
    },
  }
}

/** The transport the app uses. Always the dry run in this version, whatever the environment says. */
export function resolveFactoryTransport(): FactoryMailTransport {
  return createDryRunTransport()
}
