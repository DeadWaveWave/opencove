import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CardNumber } from './CardNumber'

const draw = (text: string): HTMLElement =>
  render(<CardNumber text={text} />).container.querySelector<HTMLElement>('.card-number')!

describe('CardNumber', () => {
  it('reads as the text it was given', () => {
    for (const text of ['128 passed', 'exit 2', ':5173', '0.8', '3 failed, 41 passed']) {
      expect(draw(text).textContent).toBe(text)
    }
  })

  it('draws the number and leaves the words as text', () => {
    const number = draw('128 passed')
    expect(number.querySelectorAll('svg')).toHaveLength(1)
    expect(number.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(number.lastElementChild?.textContent).toBe(' passed')
    expect(number.lastElementChild?.querySelector('svg')).toBeNull()
  })

  it('tells how wide the number is, and how many letters stand beside it', () => {
    const wide = draw('128 passed').style
    const narrow = draw('exit 2').style
    expect(Number(wide.getPropertyValue('--dots'))).toBe(20)
    expect(Number(narrow.getPropertyValue('--dots'))).toBe(6)
    expect(Number(wide.getPropertyValue('--letters'))).toBe(6)
    expect(Number(narrow.getPropertyValue('--letters'))).toBe(4)
  })
})
