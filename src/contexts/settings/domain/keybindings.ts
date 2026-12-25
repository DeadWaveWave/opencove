export const APP_COMMAND_IDS = [
  'commandCenter.toggle',
  'app.openSettings',
  'app.togglePrimarySidebar',
  'app.nextAttention',
  'workspace.addProject',
  'workspace.search',
] as const

export const WORKSPACE_CANVAS_COMMAND_IDS = [
  'workspaceCanvas.createSpace',
  'workspaceCanvas.createNote',
  'workspaceCanvas.createTerminal',
  'workspaceCanvas.createAgent',
  'workspaceCanvas.zoomToFit',
  'workspaceCanvas.zoomToSelection',
  'workspaceCanvas.cameraBack',
  'workspaceCanvas.cameraForward',
  'workspaceCanvas.cycleSpacesForward',
  'workspaceCanvas.cycleSpacesBackward',
  'workspaceCanvas.cycleIdleSpacesForward',
  'workspaceCanvas.cycleIdleSpacesBackward',
  'workspaceCanvas.navigateNodeLeft',
  'workspaceCanvas.navigateNodeRight',
  'workspaceCanvas.navigateNodeUp',
  'workspaceCanvas.navigateNodeDown',
  'workspaceCanvas.navigateSpaceLeft',
  'workspaceCanvas.navigateSpaceRight',
  'workspaceCanvas.navigateSpaceUp',
  'workspaceCanvas.navigateSpaceDown',
] as const

export const COMMAND_IDS = [...APP_COMMAND_IDS, ...WORKSPACE_CANVAS_COMMAND_IDS] as const

export type AppCommandId = (typeof APP_COMMAND_IDS)[number]
export type WorkspaceCanvasCommandId = (typeof WORKSPACE_CANVAS_COMMAND_IDS)[number]
export type CommandId = (typeof COMMAND_IDS)[number]

/**
 * Defaults that came after people had already chosen their own keys. Such a default gives way when
 * another command was assigned the same chord, so an update never takes a key away from someone.
 */
const LATER_DEFAULT_COMMAND_IDS: ReadonlySet<CommandId> = new Set([
  'app.nextAttention',
  'workspaceCanvas.createAgent',
  'workspaceCanvas.zoomToFit',
  'workspaceCanvas.zoomToSelection',
  'workspaceCanvas.cameraBack',
  'workspaceCanvas.cameraForward',
])

export type KeyChord = {
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export type KeybindingOverrides = Partial<Record<CommandId, KeyChord | null>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function createCommandModifierChord(
  platform: string | undefined,
  code: KeyChord['code'],
  options?: Pick<KeyChord, 'shiftKey'>,
): KeyChord {
  const isMac = platform === 'darwin'

  return {
    code,
    altKey: false,
    ctrlKey: !isMac,
    metaKey: isMac,
    shiftKey: options?.shiftKey === true,
  }
}

function createCommandModifierAltChord(
  platform: string | undefined,
  code: KeyChord['code'],
  options?: Pick<KeyChord, 'shiftKey'>,
): KeyChord {
  const isMac = platform === 'darwin'

  return {
    code,
    altKey: true,
    ctrlKey: !isMac,
    metaKey: isMac,
    shiftKey: options?.shiftKey === true,
  }
}

export function isModifierCode(code: string): boolean {
  return (
    code === 'ShiftLeft' ||
    code === 'ShiftRight' ||
    code === 'ControlLeft' ||
    code === 'ControlRight' ||
    code === 'MetaLeft' ||
    code === 'MetaRight' ||
    code === 'AltLeft' ||
    code === 'AltRight'
  )
}

export function hasNonShiftModifier(chord: KeyChord): boolean {
  return chord.metaKey || chord.ctrlKey || chord.altKey
}

export function isSupportedKeybindingChord(chord: KeyChord | null): chord is KeyChord {
  if (!chord) {
    return false
  }

  if (hasNonShiftModifier(chord)) {
    return true
  }

  return /^F\d+$/.test(chord.code)
}

export function toKeyChord(
  event: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): KeyChord | null {
  if (typeof event.code !== 'string' || event.code.trim().length === 0) {
    return null
  }

  if (isModifierCode(event.code)) {
    return null
  }

  return {
    code: event.code,
    altKey: event.altKey === true,
    ctrlKey: event.ctrlKey === true,
    metaKey: event.metaKey === true,
    shiftKey: event.shiftKey === true,
  }
}

export function serializeKeyChord(chord: KeyChord): string {
  const mods = [
    chord.ctrlKey ? 'ctrl' : '',
    chord.altKey ? 'alt' : '',
    chord.shiftKey ? 'shift' : '',
    chord.metaKey ? 'meta' : '',
  ].filter(Boolean)

  return `${mods.join('+')}|${chord.code}`
}

export function isKeyChordEqual(a: KeyChord | null, b: KeyChord | null): boolean {
  if (!a || !b) {
    return a === b
  }

  return (
    a.code === b.code &&
    a.altKey === b.altKey &&
    a.ctrlKey === b.ctrlKey &&
    a.metaKey === b.metaKey &&
    a.shiftKey === b.shiftKey
  )
}

export function resolveDefaultKeybindings(
  platform: string | undefined,
): Record<CommandId, KeyChord | null> {
  return {
    'commandCenter.toggle': createCommandModifierChord(platform, 'KeyP'),
    'app.openSettings': createCommandModifierChord(platform, 'Comma'),
    'app.togglePrimarySidebar': createCommandModifierChord(platform, 'KeyB'),
    'app.nextAttention': createCommandModifierChord(platform, 'KeyJ', { shiftKey: true }),
    'workspace.addProject': createCommandModifierChord(platform, 'KeyO'),
    'workspace.search': createCommandModifierChord(platform, 'KeyF'),
    'workspaceCanvas.createSpace': createCommandModifierChord(platform, 'KeyG'),
    'workspaceCanvas.createNote': createCommandModifierChord(platform, 'KeyN'),
    'workspaceCanvas.createTerminal': createCommandModifierChord(platform, 'KeyT'),
    'workspaceCanvas.createAgent': createCommandModifierChord(platform, 'KeyA'),
    'workspaceCanvas.zoomToFit': createCommandModifierChord(platform, 'Digit1', { shiftKey: true }),
    'workspaceCanvas.zoomToSelection': createCommandModifierChord(platform, 'Digit2', {
      shiftKey: true,
    }),
    'workspaceCanvas.cameraBack': createCommandModifierChord(platform, 'Comma', { shiftKey: true }),
    'workspaceCanvas.cameraForward': createCommandModifierChord(platform, 'Period', {
      shiftKey: true,
    }),
    'workspaceCanvas.cycleSpacesForward': createCommandModifierChord(platform, 'BracketRight'),
    'workspaceCanvas.cycleSpacesBackward': createCommandModifierChord(platform, 'BracketLeft'),
    'workspaceCanvas.cycleIdleSpacesForward': createCommandModifierChord(platform, 'BracketRight', {
      shiftKey: true,
    }),
    'workspaceCanvas.cycleIdleSpacesBackward': createCommandModifierChord(platform, 'BracketLeft', {
      shiftKey: true,
    }),
    'workspaceCanvas.navigateNodeLeft': createCommandModifierAltChord(platform, 'ArrowLeft'),
    'workspaceCanvas.navigateNodeRight': createCommandModifierAltChord(platform, 'ArrowRight'),
    'workspaceCanvas.navigateNodeUp': createCommandModifierAltChord(platform, 'ArrowUp'),
    'workspaceCanvas.navigateNodeDown': createCommandModifierAltChord(platform, 'ArrowDown'),
    'workspaceCanvas.navigateSpaceLeft': createCommandModifierAltChord(platform, 'ArrowLeft', {
      shiftKey: true,
    }),
    'workspaceCanvas.navigateSpaceRight': createCommandModifierAltChord(platform, 'ArrowRight', {
      shiftKey: true,
    }),
    'workspaceCanvas.navigateSpaceUp': createCommandModifierAltChord(platform, 'ArrowUp', {
      shiftKey: true,
    }),
    'workspaceCanvas.navigateSpaceDown': createCommandModifierAltChord(platform, 'ArrowDown', {
      shiftKey: true,
    }),
  }
}

export function resolveCommandKeybinding({
  commandId,
  overrides,
  platform,
}: {
  commandId: CommandId
  overrides: KeybindingOverrides | null | undefined
  platform: string | undefined
}): KeyChord | null {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, commandId)) {
    return overrides[commandId] ?? null
  }

  const defaultBinding = resolveDefaultKeybindings(platform)[commandId]
  // A chord the user assigns to one of these commands itself still goes through the normal
  // conflict resolution in Settings.
  if (
    LATER_DEFAULT_COMMAND_IDS.has(commandId) &&
    COMMAND_IDS.some(
      id => id !== commandId && isKeyChordEqual(overrides?.[id] ?? null, defaultBinding),
    )
  ) {
    return null
  }
  return defaultBinding
}

/**
 * Whether a terminal has no use for the chord, so that taking it there takes nothing from a shell:
 * Cmd chords stay in the app, and Ctrl+Shift with a letter has no code. C and V copy and paste.
 */
export function isUnusedByTerminals(chord: KeyChord): boolean {
  const isCopyOrPaste = chord.code === 'KeyC' || chord.code === 'KeyV'
  const isControlShiftLetter = chord.ctrlKey && chord.shiftKey && /^Key[A-Z]$/.test(chord.code)
  return !isCopyOrPaste && (chord.metaKey || isControlShiftLetter)
}

/**
 * The chord that opens the Command Center from anywhere, a focused terminal included. On Windows and
 * Linux its default, Ctrl+P, recalls the last command in a shell, so there Ctrl+Shift+P opens it as
 * well, until the user picks a key of their own or gives that one to another command.
 */
export function resolveCommandCenterChord({
  overrides,
  platform,
}: {
  overrides: KeybindingOverrides | null | undefined
  platform: string | undefined
}): KeyChord | null {
  const commandId = 'commandCenter.toggle'
  const chord = resolveCommandKeybinding({ commandId, overrides, platform })
  if (
    !chord ||
    isUnusedByTerminals(chord) ||
    Object.prototype.hasOwnProperty.call(overrides ?? {}, commandId)
  ) {
    return chord
  }
  const withShift = { ...chord, shiftKey: true }
  const bindings = resolveEffectiveKeybindings({ overrides, platform })
  return COMMAND_IDS.some(id => isKeyChordEqual(bindings[id], withShift)) ? chord : withShift
}

export function resolveEffectiveKeybindings({
  overrides,
  platform,
}: {
  overrides: KeybindingOverrides | null | undefined
  platform: string | undefined
}): Record<CommandId, KeyChord | null> {
  return COMMAND_IDS.reduce(
    (acc, commandId) => {
      acc[commandId] = resolveCommandKeybinding({ commandId, overrides, platform })
      return acc
    },
    {} as Record<CommandId, KeyChord | null>,
  )
}

export function createChordToCommandMap({
  platform,
  overrides,
  commandIds = COMMAND_IDS,
}: {
  platform: string | undefined
  overrides: KeybindingOverrides | null | undefined
  commandIds?: readonly CommandId[]
}): Map<string, CommandId> {
  const bindings = resolveEffectiveKeybindings({ platform, overrides })
  const map = new Map<string, CommandId>()

  for (const commandId of commandIds) {
    const chord = bindings[commandId]
    if (!chord) {
      continue
    }

    const serialized = serializeKeyChord(chord)
    if (!map.has(serialized)) {
      map.set(serialized, commandId)
    }
  }

  return map
}

// KeyboardEvent.code to the character the key types, shared by labels and aria-keyshortcuts.
const PUNCTUATION_KEYS: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
}

function formatPrintableCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice('Key'.length)
  }

  if (/^Digit[0-9]$/.test(code)) {
    return code.slice('Digit'.length)
  }

  return PUNCTUATION_KEYS[code] ?? null
}

function formatCodeLabel(code: string): string {
  const printable = formatPrintableCode(code)
  if (printable !== null) {
    return printable
  }

  switch (code) {
    case 'Space':
      return 'Space'
    case 'Escape':
      return 'Esc'
    case 'Enter':
      return 'Enter'
    case 'Tab':
      return 'Tab'
    case 'ArrowUp':
      return '↑'
    case 'ArrowDown':
      return '↓'
    case 'ArrowLeft':
      return '←'
    case 'ArrowRight':
      return '→'
    default:
      return code
  }
}

export type FormattedKeyChordParts = {
  modifiers: string[]
  key: string
}

export function formatKeyChordParts(
  platform: string | undefined,
  chord: KeyChord | null,
): FormattedKeyChordParts | null {
  if (!chord) {
    return null
  }

  const isMac = platform === 'darwin'
  const key = formatCodeLabel(chord.code)

  if (isMac) {
    return {
      modifiers: [
        chord.ctrlKey ? '⌃' : '',
        chord.altKey ? '⌥' : '',
        chord.shiftKey ? '⇧' : '',
        chord.metaKey ? '⌘' : '',
      ].filter(Boolean),
      key,
    }
  }

  return {
    modifiers: [
      chord.ctrlKey ? 'Ctrl' : '',
      chord.altKey ? 'Alt' : '',
      chord.shiftKey ? 'Shift' : '',
      chord.metaKey ? 'Meta' : '',
    ].filter(Boolean),
    key,
  }
}

export function formatKeyChord(platform: string | undefined, chord: KeyChord | null): string {
  const parts = formatKeyChordParts(platform, chord)
  if (!parts) {
    return ''
  }

  const isMac = platform === 'darwin'
  if (isMac) {
    return `${parts.modifiers.join('')}${parts.key}`
  }

  return `${[...parts.modifiers, parts.key].join(' ')}`
}

/** The chord as an aria-keyshortcuts value: modifiers, then the KeyboardEvent.key name. */
function formatAriaKeyShortcuts(chord: KeyChord): string {
  // Named keys (Enter, Escape, ArrowLeft, F1) share their code and key names; Space is spelled out.
  const key = formatPrintableCode(chord.code) ?? chord.code
  return [
    chord.ctrlKey ? 'Control' : '',
    chord.altKey ? 'Alt' : '',
    chord.shiftKey ? 'Shift' : '',
    chord.metaKey ? 'Meta' : '',
    key,
  ]
    .filter(Boolean)
    .join('+')
}

export type KeyChordDescription = {
  /** What a menu row shows, in the same format as the rest of the app (⌘T, Ctrl T). */
  label: string
  /** The same chord for assistive technology (Meta+T, Control+T). */
  ariaKeyShortcuts: string
}

export function describeKeyChord(
  platform: string | undefined,
  chord: KeyChord | null,
): KeyChordDescription | null {
  if (!chord) {
    return null
  }

  return { label: formatKeyChord(platform, chord), ariaKeyShortcuts: formatAriaKeyShortcuts(chord) }
}

function normalizeKeyChord(value: unknown): KeyChord | null {
  if (value === null) {
    return null
  }

  if (!isRecord(value)) {
    return null
  }

  const code = typeof value.code === 'string' ? value.code.trim() : ''
  if (code.length === 0 || isModifierCode(code)) {
    return null
  }

  return {
    code,
    altKey: value.altKey === true,
    ctrlKey: value.ctrlKey === true,
    metaKey: value.metaKey === true,
    shiftKey: value.shiftKey === true,
  }
}

export function normalizeKeybindingOverrides(value: unknown): KeybindingOverrides {
  if (!isRecord(value)) {
    return {}
  }

  const overrides: KeybindingOverrides = {}

  for (const commandId of COMMAND_IDS) {
    if (!Object.prototype.hasOwnProperty.call(value, commandId)) {
      continue
    }

    const raw = value[commandId]
    if (raw === null) {
      overrides[commandId] = null
      continue
    }

    const chord = normalizeKeyChord(raw)
    if (chord) {
      overrides[commandId] = chord
    }
  }

  return overrides
}
