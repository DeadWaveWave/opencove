import { describe, expect, it } from 'vitest'
import {
  describeKeyChord,
  normalizeKeybindingOverrides,
  isUnusedByTerminals,
  resolveCommandCenterChord,
  resolveCommandKeybinding,
  resolveDefaultKeybindings,
  type KeyChord,
} from '../../../src/contexts/settings/domain/keybindings'

const keyChord = (code: string, modifiers: Partial<KeyChord> = {}): KeyChord => ({
  code,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
})

describe('settings keybindings', () => {
  it('uses a single default shortcut for command center and workspace canvas commands', () => {
    const bindings = resolveDefaultKeybindings('darwin')

    expect(bindings['commandCenter.toggle']).toMatchObject({
      code: 'KeyP',
      metaKey: true,
      shiftKey: false,
    })
    expect(bindings['workspaceCanvas.createAgent']).toEqual({
      code: 'KeyA',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    })
    expect(bindings['workspaceCanvas.cycleSpacesForward']).toMatchObject({
      code: 'BracketRight',
      metaKey: true,
      shiftKey: false,
    })
    expect(bindings['workspaceCanvas.cycleSpacesBackward']).toMatchObject({
      code: 'BracketLeft',
      metaKey: true,
      shiftKey: false,
    })
    expect(bindings['workspaceCanvas.cycleIdleSpacesForward']).toMatchObject({
      code: 'BracketRight',
      metaKey: true,
      shiftKey: true,
    })
    expect(bindings['workspaceCanvas.cycleIdleSpacesBackward']).toMatchObject({
      code: 'BracketLeft',
      metaKey: true,
      shiftKey: true,
    })
    expect(bindings['workspaceCanvas.navigateNodeRight']).toMatchObject({
      code: 'ArrowRight',
      altKey: true,
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
    })
    expect(bindings['workspaceCanvas.navigateSpaceRight']).toMatchObject({
      code: 'ArrowRight',
      altKey: true,
      metaKey: true,
      ctrlKey: false,
      shiftKey: true,
    })
  })

  it('allows overriding a command to be unassigned', () => {
    expect(
      resolveCommandKeybinding({
        commandId: 'commandCenter.toggle',
        overrides: {
          'commandCenter.toggle': null,
        },
        platform: 'darwin',
      }),
    ).toBeNull()
  })

  it.each([
    'workspaceCanvas.createAgent',
    'app.nextAttention',
    'workspaceCanvas.zoomToFit',
    'workspaceCanvas.zoomToSelection',
    'workspaceCanvas.cameraBack',
    'workspaceCanvas.cameraForward',
  ] as const)('leaves a chord to the command that was given it before %s existed', commandId => {
    const chord = resolveDefaultKeybindings('darwin')[commandId]
    const overrides = { 'commandCenter.toggle': chord }
    expect(chord).not.toBeNull()
    expect(resolveCommandKeybinding({ commandId, overrides, platform: 'darwin' })).toBeNull()
    expect(
      resolveCommandKeybinding({
        commandId: 'commandCenter.toggle',
        overrides,
        platform: 'darwin',
      }),
    ).toEqual(chord)
  })

  it('gives every command a default chord of its own', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      const chords = Object.values(resolveDefaultKeybindings(platform))
        .filter(chord => chord !== null)
        .map(chord => JSON.stringify(chord))
      expect(new Set(chords).size).toBe(chords.length)
    }
  })

  it('does not read legacy primary/secondary keybinding shape', () => {
    expect(
      normalizeKeybindingOverrides({
        'commandCenter.toggle': {
          primary: {
            code: 'KeyK',
            altKey: false,
            ctrlKey: false,
            metaKey: true,
            shiftKey: false,
          },
        },
      }),
    ).toEqual({})
  })

  it('describes a chord as menus show it and as aria-keyshortcuts names it', () => {
    expect(describeKeyChord('darwin', keyChord('KeyT', { metaKey: true }))).toEqual({
      label: '⌘T',
      ariaKeyShortcuts: 'Meta+T',
    })
    expect(
      describeKeyChord('win32', keyChord('BracketRight', { ctrlKey: true, shiftKey: true })),
    ).toEqual({ label: 'Ctrl Shift ]', ariaKeyShortcuts: 'Control+Shift+]' })
    expect(
      describeKeyChord('linux', keyChord('ArrowLeft', { ctrlKey: true, altKey: true })),
    ).toEqual({ label: 'Ctrl Alt ←', ariaKeyShortcuts: 'Control+Alt+ArrowLeft' })
    expect(describeKeyChord('darwin', keyChord('Space', { ctrlKey: true }))?.ariaKeyShortcuts).toBe(
      'Control+Space',
    )
    expect(describeKeyChord('darwin', keyChord('Escape'))?.ariaKeyShortcuts).toBe('Escape')
    expect(
      describeKeyChord('darwin', keyChord('Digit1', { metaKey: true }))?.ariaKeyShortcuts,
    ).toBe('Meta+1')
    expect(describeKeyChord('darwin', keyChord('Backslash', { metaKey: true }))).toEqual({
      label: '⌘\\',
      ariaKeyShortcuts: 'Meta+\\',
    })
    expect(describeKeyChord('darwin', null)).toBeNull()
  })
})

describe('the chord that opens the Command Center from anywhere', () => {
  const ctrlP = keyChord('KeyP', { ctrlKey: true })
  const ctrlShiftP = keyChord('KeyP', { ctrlKey: true, shiftKey: true })

  it('is Cmd+P on macOS, which no program in a terminal sees', () => {
    expect(resolveCommandCenterChord({ overrides: {}, platform: 'darwin' })).toEqual(
      keyChord('KeyP', { metaKey: true }),
    )
  })

  it.each(['win32', 'linux'])('is Ctrl+Shift+P on %s, where a shell has Ctrl+P', platform => {
    expect(resolveCommandCenterChord({ overrides: {}, platform })).toEqual(ctrlShiftP)
  })

  it("is the person's own key, or none, once they chose", () => {
    const own = keyChord('KeyK', { ctrlKey: true })
    expect(
      resolveCommandCenterChord({
        overrides: { 'commandCenter.toggle': own },
        platform: 'linux',
      }),
    ).toEqual(own)
    expect(
      resolveCommandCenterChord({ overrides: { 'commandCenter.toggle': null }, platform: 'linux' }),
    ).toBeNull()
  })

  it('gives Ctrl+Shift+P up when another command was given that key', () => {
    expect(
      resolveCommandCenterChord({
        overrides: { 'workspaceCanvas.createNote': ctrlShiftP },
        platform: 'linux',
      }),
    ).toEqual(ctrlP)
  })

  it.each([
    [keyChord('KeyP', { metaKey: true }), true],
    [ctrlShiftP, true],
    [ctrlP, false],
    [keyChord('KeyP', { altKey: true }), false],
    [keyChord('Digit1', { ctrlKey: true, shiftKey: true }), false],
    // Copy and paste in a terminal on Windows and Linux.
    [keyChord('KeyC', { ctrlKey: true, shiftKey: true }), false],
    [keyChord('KeyV', { ctrlKey: true, shiftKey: true }), false],
  ])('knows whether a terminal has a use for %o', (chord, unused) => {
    expect(isUnusedByTerminals(chord)).toBe(unused)
  })
})
