import { describe, expect, it } from 'vitest'
import { formatElapsed } from './elapsed'

describe('formatElapsed', () => {
  it.each([
    [0, '0:00'],
    [7, '0:07'],
    [72, '1:12'],
    [725, '12:05'],
    [3753, '1:02:33'],
    [36_000, '10:00:00'],
  ])('shows %i seconds as %s', (seconds, text) => {
    expect(formatElapsed(seconds)).toBe(text)
  })
})
