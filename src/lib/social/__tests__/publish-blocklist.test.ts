import { describe, expect, it } from 'vitest'

import { BLOCKED_ASSET_SETTING, MAX_BLOCKED_ASSETS, hitsBlockedAsset, readBlockedAssetIds } from '../publish-blocklist'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('the client blocked-asset list', () => {
  it('absent or empty means nothing is blocked', () => {
    expect(readBlockedAssetIds(null)).toEqual({ readable: true, ids: new Set() })
    expect(readBlockedAssetIds({})).toEqual({ readable: true, ids: new Set() })
    expect(readBlockedAssetIds({ [BLOCKED_ASSET_SETTING]: [] })).toEqual({ readable: true, ids: new Set() })
  })

  it('reads full asset ids, case-insensitive', () => {
    const list = readBlockedAssetIds({ [BLOCKED_ASSET_SETTING]: [A, B.toUpperCase()] })
    expect(list.readable && [...list.ids]).toEqual([A, B])
  })

  it('🔴 a list that is written wrong is unreadable, never "nothing blocked"', () => {
    for (const bad of [A, [A, 'abc'], [A, 42], { [A]: true }, ['1111111']]) {
      expect(readBlockedAssetIds({ [BLOCKED_ASSET_SETTING]: bad }).readable).toBe(false)
    }
    const tooMany = Array.from({ length: MAX_BLOCKED_ASSETS + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    expect(readBlockedAssetIds({ [BLOCKED_ASSET_SETTING]: tooMany }).readable).toBe(false)
  })

  it('names the first blocked asset among the ones given', () => {
    const list = readBlockedAssetIds({ [BLOCKED_ASSET_SETTING]: [B] })
    if (!list.readable) throw new Error('expected readable')
    expect(hitsBlockedAsset(list.ids, [A, B.toUpperCase()])).toBe(B.toUpperCase())
    expect(hitsBlockedAsset(list.ids, [A, null, undefined])).toBeNull()
  })
})
