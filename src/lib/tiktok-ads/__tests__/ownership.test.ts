import { describe, expect, it } from 'vitest'
import { clientOwnsTikTokAdvertiser } from '../ownership'

describe('clientOwnsTikTokAdvertiser', () => {
  it('fails closed while no client↔advertiser registry exists', async () => {
    await expect(clientOwnsTikTokAdvertiser('client-abc', '7000000001')).resolves.toBe(false)
  })

  it.each([undefined, null, '', '   ', 7000000001])('refuses a missing or malformed advertiser id (%s)', async (id) => {
    await expect(clientOwnsTikTokAdvertiser('client-abc', id)).resolves.toBe(false)
  })
})
