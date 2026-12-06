import { describe, expect, it } from 'vitest'
import { documentaryEpisodesFrom, matchDocumentary, studioEditUrl, watchUrl, youtubeVideoIdOf } from '../documentary'

const ID_A = 'AAAAAAAAAAA'
const ID_B = 'BBBBBBBBBBB'
const ID_C = 'CCCCCCCCCCC'

describe('youtubeVideoIdOf', () => {
  it.each([
    [`https://youtu.be/${ID_A}`, ID_A],
    [`https://www.youtube.com/watch?v=${ID_A}&t=3`, ID_A],
    [`https://youtube.com/watch?v=${ID_A}`, ID_A],
    [`https://m.youtube.com/watch?v=${ID_A}`, ID_A],
    [`https://www.youtube.com/shorts/${ID_A}`, ID_A],
    [`  https://youtu.be/${ID_A}  `, ID_A],
  ])('%s -> the video id', (url, id) => {
    expect(youtubeVideoIdOf(url)).toBe(id)
  })

  it.each([
    [`http://youtu.be/${ID_A}`],
    [`https://evil.example/watch?v=${ID_A}`],
    [`https://youtube.com.evil.example/watch?v=${ID_A}`],
    ['https://youtu.be/short'],
    [`https://user:pw@youtu.be/${ID_A}`],
    [`https://youtu.be:8443/${ID_A}`],
    [`https://www.youtube.com/embed/${ID_A}`],
    ['not a url'],
    [''],
    [42],
    [null],
  ])('%s -> null', (value) => {
    expect(youtubeVideoIdOf(value)).toBeNull()
  })
})

describe('documentaryEpisodesFrom', () => {
  it('keeps episodes with a usable YouTube link, place from the key prefix, sorted by key', () => {
    const episodes = documentaryEpisodesFrom({
      'valley-mist': { youtube: `https://youtu.be/${ID_B}`, facebook: 'https://facebook.com/x' },
      'harbour-after-dark': { youtube: `https://www.youtube.com/watch?v=${ID_A}` },
      'Canyon-Echo': { youtube: `https://youtu.be/${ID_C}` },
    })
    expect(episodes).toEqual([
      { key: 'Canyon-Echo', place: 'canyon', url: watchUrl(ID_C), videoId: ID_C },
      { key: 'harbour-after-dark', place: 'harbour', url: watchUrl(ID_A), videoId: ID_A },
      { key: 'valley-mist', place: 'valley', url: watchUrl(ID_B), videoId: ID_B },
    ])
  })

  it('drops episodes without a YouTube link, with a bad link, or whose key has no place word', () => {
    expect(documentaryEpisodesFrom({
      'harbour-a': { facebook: 'https://facebook.com/x' },
      'valley-b': { youtube: 'https://vimeo.com/1' },
      'ab-c': { youtube: `https://youtu.be/${ID_A}` },
      '2026-d': { youtube: `https://youtu.be/${ID_B}` },
      'canyon-e': 'https://youtu.be/CCCCCCCCCCC',
    })).toEqual([])
  })

  it.each([[null], [undefined], ['x'], [[]], [42]])('a non-object (%s) means no episodes', (value) => {
    expect(documentaryEpisodesFrom(value)).toEqual([])
  })
})

describe('matchDocumentary', () => {
  const episodes = documentaryEpisodesFrom({
    'harbour-after-dark': { youtube: `https://youtu.be/${ID_A}` },
    'valley-mist': { youtube: `https://youtu.be/${ID_B}` },
  })

  it('the first title word that is an episode place decides, case-insensitive', () => {
    const m = matchDocumentary('Night Walk In HARBOUR, then the Valley', episodes)
    expect(m).toEqual({ kind: 'match', episode: episodes[0] })
  })

  it('only whole words count: a longer word that starts with a place is not that place', () => {
    expect(matchDocumentary('Harbourside dinner', episodes)).toEqual({ kind: 'none', reason: 'no_place_in_title', places: ['harbour', 'valley'] })
  })

  it('no episodes configured -> none, no_documentaries', () => {
    expect(matchDocumentary('Harbour at night', [])).toEqual({ kind: 'none', reason: 'no_documentaries', places: [] })
  })

  it('two linked episodes of the same place -> none, ambiguous_place (nothing is guessed)', () => {
    const twin = documentaryEpisodesFrom({
      'harbour-after-dark': { youtube: `https://youtu.be/${ID_A}` },
      'harbour-at-dawn': { youtube: `https://youtu.be/${ID_C}` },
    })
    expect(matchDocumentary('Harbour lights', twin)).toEqual({ kind: 'none', reason: 'ambiguous_place', places: ['harbour'] })
  })

  it('an empty title matches nothing', () => {
    expect(matchDocumentary('', episodes).kind).toBe('none')
  })
})

describe('studioEditUrl', () => {
  it('is the Studio details page of that video', () => {
    expect(studioEditUrl(ID_A)).toBe(`https://studio.youtube.com/video/${ID_A}/edit`)
  })
})
