import { expect, it } from 'vitest'
import { dimensions } from './render'

it('keeps thumbnail exports at 1280 × 720 regardless of carousel presets', () => {
  expect(dimensions('thumbnail', 'portrait')).toEqual({ width: 1280, height: 720 })
})

it('supports both approved carousel canvas sizes', () => {
  expect(dimensions('carousel', 'square')).toEqual({ width: 1080, height: 1080 })
  expect(dimensions('carousel', 'portrait')).toEqual({ width: 1080, height: 1350 })
})
