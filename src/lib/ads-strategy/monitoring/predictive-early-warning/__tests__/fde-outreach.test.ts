import { describe, expect, it, vi } from 'vitest'
import type { EarlyWarningChannels, EarlyWarningEmailFacts } from '../notify-email'
import { deliverEarlyWarning, readOpsChatIds } from '../fde-outreach'

const FACTS: EarlyWarningEmailFacts = {
  kind: 'under_delivery', clientName: 'Demo', clientId: '00000000-0000-0000-0000-000000000099',
  accountDay: '2026-11-15', currency: 'NZD', spendMajor: 10, usualMajor: 60,
}
const FDE = [{ portalUserId: '11111111-1111-1111-1111-111111111111', email: 'fde@example.test' }]
const sb = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { leads_config: {} }, error: null }) }) }) }),
} as never
function channels(over: Partial<EarlyWarningChannels> = {}): EarlyWarningChannels {
  return { email: vi.fn(async () => 'sent' as const), telegram: vi.fn(async () => 'sent' as const), ...over }
}

describe('deliverEarlyWarning', () => {
  it('reaches ME operators by Telegram when the client has no FDE', async () => {
    const ch = channels()
    const r = await deliverEarlyWarning(sb, ch, { fde: [], opsChatIds: ['42'] }, FACTS)
    expect(ch.email).not.toHaveBeenCalled()
    expect(ch.telegram).toHaveBeenCalledWith(['42'], expect.stringContaining('Demo'))
    expect(r).toEqual({ email: 'skipped', telegram: 'sent', delivered: true })
  })

  it('one working channel is enough; both failing is not delivered', async () => {
    const boom = vi.fn(async () => { throw new Error('down') })
    expect(await deliverEarlyWarning(sb, channels({ telegram: boom }), { fde: FDE, opsChatIds: ['42'] }, FACTS))
      .toEqual({ email: 'sent', telegram: 'send_failed', delivered: true })
    expect(await deliverEarlyWarning(sb, channels({ telegram: boom, email: boom }), { fde: FDE, opsChatIds: ['42'] }, FACTS))
      .toEqual({ email: 'send_failed', telegram: 'send_failed', delivered: false })
  })

  it('nobody to tell = not delivered', async () => {
    expect(await deliverEarlyWarning(sb, channels(), { fde: [], opsChatIds: [] }, FACTS))
      .toEqual({ email: 'skipped', telegram: 'no_chat_ids', delivered: false })
  })
})

describe('readOpsChatIds', () => {
  it('keeps numeric ids only, once each', () => {
    expect(readOpsChatIds(' 12, -100345 ,12,@name,')).toEqual(['12', '-100345'])
    expect(readOpsChatIds('')).toEqual([])
  })
})
