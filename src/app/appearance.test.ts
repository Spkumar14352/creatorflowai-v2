import { describe, expect, it } from 'vitest'
import tokens from '../../design/design-tokens.json'
import { defaultAppearance, readAppearance, resolveAppearance } from './appearance'

describe('appearance', () => {
  it('defaults to System with no saved choice or an invalid value', () => {
    expect(defaultAppearance).toBe(tokens.themeDefault)
    expect(readAppearance(null)).toBe('system')
    expect(readAppearance('invalid')).toBe('system')
  })

  it('follows the system preference in System mode', () => {
    expect(resolveAppearance('system', true)).toBe('dark')
    expect(resolveAppearance('system', false)).toBe('light')
  })

  it('honors a saved explicit choice regardless of the system preference', () => {
    expect(resolveAppearance(readAppearance('light'), true)).toBe('light')
    expect(resolveAppearance(readAppearance('dark'), false)).toBe('dark')
  })
})
