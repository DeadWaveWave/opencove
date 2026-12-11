export interface CanvasArrangeFrame {
  x: number
  y: number
  width: number
  height: number
}

export interface CanvasArrangeInput {
  /** The project whose root canvas is arranged; implied by `spaceId` when only that is given. */
  projectId?: string
  /** Arrange the windows inside this Space instead of the root canvas. */
  spaceId?: string
  /** Plan the layout and report it without writing anything. */
  dryRun?: boolean
  /** The canvas size to plan for; defaults to 1440 x 900, the GUI's default window size. */
  viewport?: { width: number; height: number }
}

export interface CanvasArrangeResult {
  /** True only when the layout was written; always false for a dry run. */
  changed: boolean
  revision: number
  projectId: string
  spaceId: string | null
  dryRun: boolean
  /** Windows whose position or size the arrange changes, with their frames before and after. */
  moved: Array<{ nodeId: string; from: CanvasArrangeFrame; to: CanvasArrangeFrame }>
  /** Spaces whose boundary the arrange changes, with the new boundary. */
  spaces: Array<{ spaceId: string; rect: CanvasArrangeFrame }>
  /** `space_no_room` or `space_missing_rect` when a Space could not be arranged. */
  warnings: string[]
}
