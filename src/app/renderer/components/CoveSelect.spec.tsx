import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CoveSelect } from './CoveSelect'
import { SettingRow } from './ui/SettingRow'

describe('CoveSelect', () => {
  it('takes its name from a setting row and still says the current value', () => {
    render(
      <SettingRow
        label="Language"
        description="Display language of the app."
        control={
          <CoveSelect
            ariaLabel="Language"
            value="en"
            options={[
              { value: 'en', label: 'English' },
              { value: 'zh-CN', label: '简体中文' },
            ]}
            onChange={vi.fn()}
          />
        }
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Language English' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox')
    expect(
      document.getElementById(trigger.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Display language of the app.')
  })

  it('keeps its own label when used alone', () => {
    render(
      <CoveSelect
        ariaLabel="Engine"
        value="a"
        options={[{ value: 'a', label: 'Alpha' }]}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Engine' })).not.toBeNull()
  })

  it('opens a menu as wide as its longest option, shifted left to stay on screen', () => {
    const menuWidth = 160
    const offsetWidth = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'listbox' ? menuWidth : 0
      })

    try {
      render(
        <CoveSelect
          ariaLabel="Status"
          value="todo"
          options={[
            { value: 'todo', label: 'To do' },
            { value: 'review', label: 'Waiting for review' },
          ]}
          onChange={vi.fn()}
        />,
      )
      const trigger = screen.getByRole('button', { name: 'Status' })
      // A narrow trigger near the window's right edge.
      const triggerLeft = window.innerWidth - 60
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: triggerLeft, y: 100, width: 48, height: 24 }),
      )
      fireEvent.click(trigger)

      const menu = screen.getByRole('listbox')
      expect(menu.style.minWidth).toBe('48px')
      expect(menu.style.width).toBe('')
      expect(menu.style.maxWidth).toBe(`${window.innerWidth - 16}px`)
      expect(menu.style.left).toBe(`${window.innerWidth - menuWidth - 8}px`)
    } finally {
      offsetWidth.mockRestore()
    }
  })
})
