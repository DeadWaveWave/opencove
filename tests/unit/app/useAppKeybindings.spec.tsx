import { fireEvent, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeybindingOverrides } from '../../../src/contexts/settings/domain/keybindings'
import { useAppKeybindings } from '../../../src/app/renderer/shell/hooks/useAppKeybindings'

function renderAppKeybindings(options?: {
  workspaceIds?: readonly string[]
  onSelectWorkspace?: (workspaceId: string) => void
  onNextAttention?: () => void
  onToggleCommandCenter?: () => void
  disableAppShortcutsWhenTerminalFocused?: boolean
  keybindings?: KeybindingOverrides
}) {
  return renderHook(() =>
    useAppKeybindings({
      enabled: true,
      settings: {
        disableAppShortcutsWhenTerminalFocused:
          options?.disableAppShortcutsWhenTerminalFocused ?? false,
        keybindings: options?.keybindings ?? {},
      },
      onToggleCommandCenter: options?.onToggleCommandCenter ?? vi.fn(),
      onOpenSettings: vi.fn(),
      onTogglePrimarySidebar: vi.fn(),
      onAddProject: vi.fn(),
      onOpenWorkspaceSearch: vi.fn(),
      workspaceIds: options?.workspaceIds ?? ['project-a', 'project-b', 'project-c'],
      onSelectWorkspace: options?.onSelectWorkspace ?? vi.fn(),
      onNextAttention: options?.onNextAttention ?? vi.fn(),
    }),
  )
}

/** A focused terminal, and whether its program would get a key. */
function focusTerminal() {
  const terminal = document.createElement('div')
  terminal.dataset.coveFocusScope = 'terminal'
  const input = document.createElement('textarea')
  input.className = 'xterm-helper-textarea'
  terminal.append(input)
  document.body.append(terminal)
  input.focus()
  const reachedTerminal = vi.fn()
  input.addEventListener('keydown', reachedTerminal)
  return { terminal, input, reachedTerminal }
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('useAppKeybindings project shortcuts', () => {
  it('switches to projects in sidebar order with Cmd/Ctrl plus a number', () => {
    const onSelectWorkspace = vi.fn()
    renderAppKeybindings({ onSelectWorkspace })

    fireEvent.keyDown(document.body, { code: 'Digit2', key: '2', metaKey: true })
    fireEvent.keyDown(document.body, { code: 'Digit3', key: '#', ctrlKey: true })

    expect(onSelectWorkspace).toHaveBeenNthCalledWith(1, 'project-b')
    expect(onSelectWorkspace).toHaveBeenNthCalledWith(2, 'project-c')
  })

  it('ignores project shortcuts while editing text', () => {
    const onSelectWorkspace = vi.fn()
    renderAppKeybindings({ onSelectWorkspace })

    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    fireEvent.keyDown(input, { code: 'Digit1', key: '1', metaKey: true })

    const editor = document.createElement('div')
    editor.contentEditable = 'true'
    document.body.append(editor)
    editor.focus()
    fireEvent.keyDown(editor, { code: 'Digit1', key: '1', ctrlKey: true })

    expect(onSelectWorkspace).not.toHaveBeenCalled()
    input.remove()
    editor.remove()
  })

  it('does not handle unavailable projects or shifted number keys', () => {
    const onSelectWorkspace = vi.fn()
    renderAppKeybindings({ workspaceIds: ['project-a'], onSelectWorkspace })

    fireEvent.keyDown(document.body, { code: 'Digit2', key: '@', metaKey: true })
    fireEvent.keyDown(document.body, { code: 'Digit1', key: '!', metaKey: true, shiftKey: true })

    expect(onSelectWorkspace).not.toHaveBeenCalled()
  })
})

describe('useAppKeybindings next agent that needs you', () => {
  it('works from inside a terminal, which never sees the keys', () => {
    const onNextAttention = vi.fn()
    renderAppKeybindings({ onNextAttention, disableAppShortcutsWhenTerminalFocused: true })

    const { input, reachedTerminal } = focusTerminal()
    const platform = window.opencoveApi?.meta?.platform
    const modifier = platform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
    fireEvent.keyDown(input, { code: 'KeyJ', key: 'J', shiftKey: true, ...modifier })
    expect(onNextAttention).toHaveBeenCalledOnce()
    expect(reachedTerminal).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { code: 'KeyJ', key: 'j', ...modifier })
    expect(onNextAttention).toHaveBeenCalledOnce()
  })
})

describe('useAppKeybindings Command Center', () => {
  const press = (platform: string, target: Element, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(target, {
      code: 'KeyP',
      key: 'p',
      ...(platform === 'darwin' ? { metaKey: true } : { ctrlKey: true }),
      ...init,
    })
  function mount(platform: string, keybindings: KeybindingOverrides = {}) {
    vi.stubGlobal('opencoveApi', { meta: { platform } })
    const onToggleCommandCenter = vi.fn()
    renderAppKeybindings({
      onToggleCommandCenter,
      keybindings,
      disableAppShortcutsWhenTerminalFocused: true,
    })
    return onToggleCommandCenter
  }

  it('opens with Cmd+P from a terminal on macOS', () => {
    const onToggle = mount('darwin')
    const { input, reachedTerminal } = focusTerminal()
    press('darwin', input)
    expect(onToggle).toHaveBeenCalledOnce()
    expect(reachedTerminal).not.toHaveBeenCalled()
  })

  it.each(['win32', 'linux'])('leaves Ctrl+P to the shell on %s, not Ctrl+Shift+P', platform => {
    const onToggle = mount(platform)
    const { input, reachedTerminal } = focusTerminal()
    press(platform, input)
    expect(onToggle).not.toHaveBeenCalled()
    expect(reachedTerminal).toHaveBeenCalledOnce()
    press(platform, input, { shiftKey: true, key: 'P' })
    expect(onToggle).toHaveBeenCalledOnce()
    expect(reachedTerminal).toHaveBeenCalledOnce()
    input.blur()
    press(platform, document.body)
    press(platform, document.body, { shiftKey: true, key: 'P' })
    expect(onToggle).toHaveBeenCalledTimes(3)
  })

  it("keeps to the person's own key, which a terminal gives up only if it has no use for it", () => {
    const own = { code: 'KeyK', altKey: false, ctrlKey: true, metaKey: false, shiftKey: false }
    const onToggle = mount('linux', { 'commandCenter.toggle': own })
    const { input, reachedTerminal } = focusTerminal()
    press('linux', input, { shiftKey: true, key: 'P' })
    press('linux', input, { code: 'KeyK', key: 'k' })
    expect(reachedTerminal).toHaveBeenCalledTimes(2)
    expect(onToggle).not.toHaveBeenCalled()
    press('linux', document.body, { shiftKey: true, key: 'P' })
    expect(onToggle).not.toHaveBeenCalled()
    input.blur()
    press('linux', document.body, { code: 'KeyK', key: 'k' })
    expect(onToggle).toHaveBeenCalledOnce()
  })
})
