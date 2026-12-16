import { describe, expect, it } from 'vitest'
import { droppedScopes, missingScopes } from '../scope-drop'

describe('droppedScopes', () => {
  it('lists what the connection had and this consent did not give, in the old order', () => {
    expect(droppedScopes(['a', 'b', 'c', 'b'], ['c', 'x'])).toEqual(['a', 'b'])
  })
  it('a first connect has nothing to lose', () => {
    expect(droppedScopes(null, [])).toEqual([])
  })
  it('adding scopes is never a drop', () => {
    expect(droppedScopes(['a'], ['a', 'instagram_basic'])).toEqual([])
  })
})

describe('missingScopes', () => {
  it('lists the required scopes the record lacks', () => {
    expect(missingScopes(['a'], ['a', 'b'])).toEqual(['b'])
  })
  it('returns null — not "nothing missing" — for a record it cannot read', () => {
    expect(missingScopes('a', ['a'])).toBeNull()
    expect(missingScopes(['a', 1], [])).toBeNull()
    expect(missingScopes(null, [])).toBeNull()
  })
})
