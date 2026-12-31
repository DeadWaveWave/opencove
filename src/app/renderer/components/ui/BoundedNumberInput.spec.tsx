import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BoundedNumberInput } from './BoundedNumberInput'

/** The owner stores what it is given, as a settings store does. */
function setup({ initial = 16, min = 14, max = 24 } = {}) {
  const onCommit = vi.fn()
  function Owner() {
    const [value, setValue] = useState(initial)
    return (
      <>
        <BoundedNumberInput
          aria-label="Size"
          value={value}
          min={min}
          max={max}
          onCommit={next => {
            onCommit(next)
            setValue(next)
          }}
        />
        <button type="button" onClick={() => setValue(20)}>
          Change elsewhere
        </button>
      </>
    )
  }
  const { unmount } = render(<Owner />)
  const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size' })
  const type = (text: string) => {
    fireEvent.change(input, { target: { value: text } })
  }
  return { input, type, onCommit, unmount }
}

describe('BoundedNumberInput', () => {
  it('commits an in-range value live and never the digits on the way to it', () => {
    const { input, type, onCommit } = setup()
    type('')
    type('1')
    expect(input.value).toBe('1')
    expect(onCommit).not.toHaveBeenCalled()
    type('18')
    expect(onCommit.mock.calls).toEqual([[18]])
    fireEvent.blur(input)
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('18')
  })

  it.each([
    ['above the limit', '99', 24],
    ['below the limit', '3', 14],
    ['negative', '-5', 14],
    ['not a whole number', '17.6', 18],
  ])('clamps a value %s when the field is left', (_label, text, expected) => {
    const { input, type, onCommit } = setup()
    type(text)
    expect(onCommit).not.toHaveBeenCalled()
    expect(input.value).toBe(text)
    fireEvent.blur(input)
    expect(onCommit.mock.calls).toEqual([[expected]])
    expect(input.value).toBe(String(expected))
  })

  it('clamps on Enter, but not on the Enter that ends a composition', () => {
    const { input, type, onCommit } = setup()
    type('99')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommit.mock.calls).toEqual([[24]])
    expect(input.value).toBe('24')
  })

  it('restores the previous value when the field is left empty', () => {
    const { input, type, onCommit } = setup()
    type('')
    expect(input.value).toBe('')
    fireEvent.blur(input)
    expect(input.value).toBe('16')
    expect(onCommit).not.toHaveBeenCalled()
  })

  // Escape closes the settings page from a document listener: React removes the focused field and
  // delivers no blur for it.
  it.each([
    ['above the limit, against the last value it applied', ['1', '18', '180'], [[18], [24]]],
    ['below the limit', ['3'], [[14]]],
  ])('clamps a value %s when the field is removed', (_label, texts, expected) => {
    const { type, onCommit, unmount } = setup()
    texts.forEach(type)
    unmount()
    expect(onCommit.mock.calls).toEqual(expected)
  })

  it.each([
    ['is empty', ['']],
    ['was only visited', []],
    ['already applied its value', ['18']],
  ])('commits nothing more when a field that %s is removed', (_label, texts) => {
    const { input, type, onCommit, unmount } = setup()
    fireEvent.focus(input)
    texts.forEach(type)
    onCommit.mockClear()
    unmount()
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('does not commit again when the text is the stored value or the field was only visited', () => {
    const { input, type, onCommit } = setup()
    fireEvent.focus(input)
    fireEvent.blur(input)
    type('1')
    type('16')
    fireEvent.blur(input)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('follows a value that changes elsewhere, also after its own live commit', () => {
    const { input, type, onCommit } = setup()
    type('18')
    fireEvent.click(screen.getByRole('button', { name: 'Change elsewhere' }))
    expect(input.value).toBe('20')
    fireEvent.blur(input)
    expect(onCommit.mock.calls).toEqual([[18]])
  })

  it('offers its limits to the browser and keeps the unit and the caller’s handlers', () => {
    const onBlur = vi.fn()
    render(
      <BoundedNumberInput
        aria-label="Minutes"
        value={20}
        min={1}
        max={240}
        unit="min"
        onCommit={vi.fn()}
        onBlur={onBlur}
      />,
    )
    const input = screen.getByRole('spinbutton', { name: 'Minutes' })
    expect(input).toHaveAttribute('min', '1')
    expect(input).toHaveAttribute('max', '240')
    expect(input).toHaveAccessibleDescription('min')
    fireEvent.blur(input)
    expect(onBlur).toHaveBeenCalledTimes(1)
  })
})
