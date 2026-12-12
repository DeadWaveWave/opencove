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

/** A Space the arrange grew that now overlaps a sibling Space or a node it does not hold. */
export interface CanvasArrangeOverlap {
  spaceId: string
  spaceName: string
  /** The Space whose arrange separates them; null for the root canvas. */
  parentSpaceId: string | null
  with:
    | { kind: 'space'; id: string; name: string }
    | { kind: 'node'; id: string; name: string; nodeKind: string }
}

export interface CanvasArrangeResult {
  /** True when the layout changes; in a dry run, true when it would change (nothing is written). */
  changed: boolean
  revision: number
  projectId: string
  spaceId: string | null
  dryRun: boolean
  /**
   * Windows whose position or size the arrange changes, with their frames before and after.
   * Every listed window changes (or, in a dry run, would change), so each `changed` is true.
   */
  nodes: Array<{
    id: string
    kind: string
    title: string
    from: CanvasArrangeFrame
    to: CanvasArrangeFrame
    changed: boolean
  }>
  /** How many windows and Spaces change (or would change): the lengths of `nodes` and `spaces`. */
  moved: { nodes: number; spaces: number }
  /**
   * Spaces whose boundary the arrange changes: arrange fits each arranged Space around its content
   * (room added with `space update --grow` is given back). `rect` and `to` are the new boundary,
   * `from` the one before (null when none was saved).
   */
  spaces: Array<{
    spaceId: string
    name: string
    rect: CanvasArrangeFrame
    from: CanvasArrangeFrame | null
    to: CanvasArrangeFrame
  }>
  /**
   * `space_no_room` or `space_missing_rect` when a Space could not be arranged; `space_overlap`
   * or `space_covers_node` when a Space the arrange grew newly overlaps something (`overlaps`).
   */
  warnings: string[]
  /** What grown Spaces newly overlap; omitted when nothing does. The arrange is not refused. */
  overlaps?: CanvasArrangeOverlap[]
}
