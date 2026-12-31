import React from 'react'
import { NumberInput, type NumberInputProps } from './NumberInput'

export interface BoundedNumberInputProps extends Omit<NumberInputProps, 'value' | 'onChange'> {
  /** The stored value. */
  value: number
  min: number
  max: number
  /** Called with a whole number inside the range, and only when it differs from the stored one. */
  onCommit: (value: number) => void
}

/**
 * A number setting that applies as it is typed. The field owns text that is not a value yet ("1" on
 * the way to "18", or nothing at all), so the owner of the setting only ever sees values it accepts.
 * Leaving the field, removing it or pressing Enter clamps such text; an emptied field shows the
 * stored value again.
 */
export const BoundedNumberInput = React.forwardRef<HTMLInputElement, BoundedNumberInputProps>(
  function BoundedNumberInput(
    { value, min, max, onCommit, onBlur, onKeyDown, ...inputProps },
    ref,
  ) {
    const [draft, setDraft] = React.useState<string | null>(null)
    const commit = (next: number): void => {
      setDraft(null)
      if (next !== value) {
        onCommit(next)
      }
    }
    const settle = (): void => {
      if (draft === null) {
        return
      }
      const typed = parseNumber(draft)
      commit(typed === null ? value : Math.max(min, Math.min(max, Math.round(typed))))
    }
    // React delivers no blur for a focused field it removes, e.g. when Escape closes the page.
    const settleOnUnmount = React.useEffectEvent(settle)
    React.useEffect(() => () => settleOnUnmount(), [])

    return (
      <NumberInput
        {...inputProps}
        ref={ref}
        min={min}
        max={max}
        value={draft ?? String(value)}
        onChange={event => {
          const typed = parseNumber(event.target.value)
          if (typed !== null && Number.isInteger(typed) && typed >= min && typed <= max) {
            commit(typed)
          } else {
            setDraft(event.target.value)
          }
        }}
        onBlur={event => {
          onBlur?.(event)
          settle()
        }}
        onKeyDown={event => {
          onKeyDown?.(event)
          const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
          if (event.key === 'Enter' && !composing) {
            settle()
          }
        }}
      />
    )
  },
)

/** An empty or unfinished number field reports the empty string, which `Number` would read as 0. */
function parseNumber(text: string): number | null {
  const value = Number(text)
  return text.trim() === '' || !Number.isFinite(value) ? null : value
}
