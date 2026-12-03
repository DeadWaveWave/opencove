export interface WorkspaceDirectory {
  id: string
  name: string
  path: string
}

export const CANVAS_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const

export type CanvasImageMimeType = (typeof CANVAS_IMAGE_MIME_TYPES)[number]

export const MAX_CANVAS_IMAGE_BYTES = 20 * 1024 * 1024

export interface WriteCanvasImageInput {
  assetId: string
  bytes: Uint8Array
  mimeType: CanvasImageMimeType
  fileName: string | null
}

export interface ReadCanvasImageInput {
  assetId: string
}

export interface ReadCanvasImageResult {
  bytes: Uint8Array
}

export interface DeleteCanvasImageInput {
  assetId: string
}

export interface EnsureDirectoryInput {
  path: string
}

export interface AllocateProjectPlaceholderInput {
  projectId: string
}

export interface AllocateProjectPlaceholderResult {
  path: string
}

export interface CopyWorkspacePathInput {
  path: string
}

export const WORKSPACE_PATH_OPENER_IDS = [
  'vscode',
  'cursor',
  'windsurf',
  'zed',
  'antigravity',
  'vscode-insiders',
  'vscodium',
  'intellij-idea',
  'fleet',
  'android-studio',
  'xcode',
  'pycharm',
  'webstorm',
  'goland',
  'clion',
  'phpstorm',
  'rubymine',
  'datagrip',
  'rider',
  'sublime-text',
  'nova',
  'bbedit',
  'textmate',
  'coteditor',
  'finder',
  'terminal',
  'iterm',
  'warp',
  'ghostty',
  'wezterm',
] as const

export type WorkspacePathOpenerId = (typeof WORKSPACE_PATH_OPENER_IDS)[number]

/** `custom:<id>` names a target the user added in Settings > Open in; Main resolves it by id. */
export type CustomWorkspacePathOpenerId = `custom:${string}`

export type WorkspacePathOpenerRef = WorkspacePathOpenerId | CustomWorkspacePathOpenerId

export interface WorkspacePathOpener {
  id: WorkspacePathOpenerRef
  label: string
  /** Only custom targets carry it; built-in openers are listed exactly as before. */
  kind?: 'custom'
}

export interface ListWorkspacePathOpenersInput {
  /** The folder the menu is opened for; custom targets are only offered for an approved folder. */
  path?: string
  projectRoot?: string
  /** The Space's mount (`targetMountId`), or null; Main decides whether it is on this computer. */
  mountId?: string | null
}

export interface ListWorkspacePathOpenersResult {
  openers: WorkspacePathOpener[]
}

/** A program the user added to Open in. Stored on this computer only, never synced. */
export interface OpenTarget {
  id: string
  name: string
  program: string
  /** One argv element per entry; empty means the folder. See the placeholders in the domain. */
  args: string[]
  enabled: boolean
}

export type OpenTargetFieldErrorReason =
  | 'required'
  | 'too_long'
  | 'too_many'
  | 'invalid_characters'
  | 'invalid_placeholder'
  | 'relative_program'
  | 'not_an_object'

export interface OpenTargetFieldError {
  /** Index in the written list; -1 for the list itself. */
  index: number
  field: 'name' | 'program' | 'args' | 'targets'
  reason: OpenTargetFieldErrorReason
  /** 1-based line of the argument, for `args`. */
  line?: number
}

export interface ReadOpenTargetsResult {
  targets: OpenTarget[]
  /** True from the moment an unreadable file was set aside until the next successful write. */
  recoveredFromCorruption: boolean
}

export interface WriteOpenTargetsInput {
  targets: OpenTarget[]
}

export type WriteOpenTargetsResult =
  | { ok: true; targets: OpenTarget[] }
  | { ok: false; errors: OpenTargetFieldError[] }

export const OPEN_TARGET_FAILURE_REASONS = [
  'program_not_found',
  'permission_denied',
  'unsupported_program',
  'relative_program',
  'no_match',
  'start_failed',
] as const

export type OpenTargetFailureReason = (typeof OPEN_TARGET_FAILURE_REASONS)[number]

export interface OpenWorkspacePathInput {
  path: string
  openerId: WorkspacePathOpenerRef
  /** The project the folder belongs to; only used to fill `{projectRoot}` of a custom target. */
  projectRoot?: string
  /** The Space's mount (`targetMountId`), or null; only custom targets look at it. */
  mountId?: string | null
}
