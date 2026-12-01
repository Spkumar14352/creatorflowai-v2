import { expect, it } from 'vitest'
import { daysFor, localParts, toInstant } from './dates'

it('preserves chosen local times and rejects nonexistent daylight-saving times', () => {
  expect(toInstant('2026-12-01T11:30','Asia/Kolkata')).toBe('2026-12-01T06:00:00.000Z')
  expect(localParts(new Date('2026-12-01T06:00:00Z'),'Asia/Kolkata')).toBe('2026-12-01T11:30')
  expect(() => toInstant('2026-03-08T02:30','America/New_York')).toThrow('does not exist')
  expect(toInstant('2026-11-01T01:30','America/New_York')).toBe('2026-11-01T05:30:00.000Z')
})
it('starts weeks on Monday without depending on machine time zone', () => {
  expect(daysFor('2026-12-01','week')).toEqual(['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06'])
  expect(daysFor('2026-12-01','month')).toHaveLength(42)
})
