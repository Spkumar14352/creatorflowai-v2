import { expect, it } from 'vitest'
import { overlap, splitClip, type Clip } from './timeline'

const clip: Clip = { id: 'a', track: 'video', assetVersionId: 'asset', text: null, startMs: 1000,
  sourceMs: 500, durationMs: 2000, volume: 100, transition: 'fade' }

it('splits both timeline and source ranges without changing the source version', () => {
  const result = splitClip(clip, 700, 'b')!
  expect(result.map((piece) => [piece.id, piece.startMs, piece.sourceMs, piece.durationMs, piece.assetVersionId]))
    .toEqual([['a', 1000, 500, 700, 'asset'], ['b', 1700, 1200, 1300, 'asset']])
  expect(overlap(result)).toBe(false)
  expect(splitClip(clip, 1950, 'b')).toBeNull()
})

it('rejects overlap on the same track while allowing separate audio layers', () => {
  expect(overlap([clip, { ...clip, startMs: 1250 }])).toBe(true)
  expect(overlap([clip, { ...clip, startMs: 1250, track: 'music' }])).toBe(false)
})
