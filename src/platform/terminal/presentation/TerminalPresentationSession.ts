import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import { serializeTerminalState } from './serializeTerminalState'
import type { PresentationSnapshotTerminalResult } from '../../../shared/contracts/dto'
import type {
  TerminalCanonicalPtyGeometry,
  TerminalWindowsPty,
} from '../../../shared/contracts/dto'
import {
  activateTerminalParserAddons,
  createTerminalParserOptions,
  syncTerminalWindowsPty,
} from '../../../shared/terminal/xtermParser'
import { resolveRuntimeWindowsPty } from './runtimeWindowsPty'

const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24

function normalizePositiveInt(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback
  }

  const normalized = Math.floor(value)
  return normalized > 0 ? normalized : fallback
}

export type TerminalPresentationGeometryCommitResult = {
  status: 'accepted' | 'superseded'
  changed: boolean
  geometry: TerminalCanonicalPtyGeometry
}

export class TerminalPresentationSession {
  private readonly sessionId: string
  private readonly terminal: Terminal
  private readonly serializeAddon: SerializeAddon
  private operationChain: Promise<void> = Promise.resolve()
  private presentationRevision = 0
  private appliedSeq = 0
  private epoch = 1
  private title: string | null = null
  private disposed = false
  private cols: number
  private rows: number
  private geometryRevision: number | null = null
  private windowsPty: TerminalWindowsPty | null

  public constructor(options: {
    sessionId: string
    cols?: number
    rows?: number
    /** Defaults to this machine's ConPTY, so the mirror parses as the renderer on the same PTY does. */
    windowsPty?: TerminalWindowsPty | null
  }) {
    this.sessionId = options.sessionId
    this.windowsPty =
      options.windowsPty === undefined ? resolveRuntimeWindowsPty() : options.windowsPty

    this.terminal = new Terminal({
      ...createTerminalParserOptions({ windowsPty: this.windowsPty }),
      cols: normalizePositiveInt(options.cols ?? DEFAULT_COLS, DEFAULT_COLS),
      rows: normalizePositiveInt(options.rows ?? DEFAULT_ROWS, DEFAULT_ROWS),
    })
    activateTerminalParserAddons(this.terminal)
    this.cols = this.terminal.cols
    this.rows = this.terminal.rows

    this.serializeAddon = new SerializeAddon()
    this.terminal.loadAddon(this.serializeAddon)
    this.terminal.onTitleChange(title => {
      this.title = title.length > 0 ? title : null
      this.presentationRevision += 1
    })
  }

  public getWindowsPty(): TerminalWindowsPty | null {
    return this.windowsPty
  }

  /** For a PTY whose host is another machine, once that machine has said which ConPTY it runs. */
  public setWindowsPty(windowsPty: TerminalWindowsPty | null): void {
    this.windowsPty = windowsPty
    syncTerminalWindowsPty(this.terminal, windowsPty)
  }

  private enqueue(operation: () => void | Promise<void>): Promise<void> {
    const nextOperation = this.operationChain.then(async () => {
      if (this.disposed) {
        return
      }

      await operation()
    })

    this.operationChain = nextOperation.catch(() => undefined)
    return nextOperation
  }

  public async applyOutput(seq: number, data: string): Promise<void> {
    if (data.length === 0) {
      return
    }

    const normalizedSeq =
      Number.isFinite(seq) && seq > 0 ? Math.max(0, Math.floor(seq)) : this.appliedSeq

    await this.enqueue(
      async () =>
        await new Promise<void>(resolve => {
          this.terminal.write(data, () => {
            this.appliedSeq = Math.max(this.appliedSeq, normalizedSeq)
            this.presentationRevision += 1
            resolve()
          })
        }),
    )
  }

  public resize(
    cols: number,
    rows: number,
    revision?: number | null,
  ): { cols: number; rows: number; changed: boolean; revision: number | null } {
    const nextRevision =
      typeof revision === 'number' && Number.isFinite(revision) && revision > 0
        ? Math.floor(revision)
        : null
    if (
      nextRevision !== null &&
      this.geometryRevision !== null &&
      nextRevision < this.geometryRevision
    ) {
      return {
        cols: this.cols,
        rows: this.rows,
        changed: false,
        revision: this.geometryRevision,
      }
    }

    const nextCols = normalizePositiveInt(cols, this.cols || DEFAULT_COLS)
    const nextRows = normalizePositiveInt(rows, this.rows || DEFAULT_ROWS)

    if (nextCols === this.cols && nextRows === this.rows) {
      if (nextRevision !== null) {
        this.geometryRevision = nextRevision
      }
      return {
        cols: this.cols,
        rows: this.rows,
        changed: false,
        revision: this.geometryRevision,
      }
    }

    this.cols = nextCols
    this.rows = nextRows
    if (nextRevision !== null) {
      this.geometryRevision = nextRevision
    }

    void this.enqueue(() => {
      if (nextCols === this.terminal.cols && nextRows === this.terminal.rows) {
        return
      }

      this.terminal.resize(nextCols, nextRows)
      this.presentationRevision += 1
    })

    return {
      cols: nextCols,
      rows: nextRows,
      changed: true,
      revision: this.geometryRevision,
    }
  }

  public planGeometryCommit(options: {
    cols: number
    rows: number
    baseGeometryRevision?: number | null
  }): TerminalPresentationGeometryCommitResult {
    const hasBaseGeometryRevision = options.baseGeometryRevision !== undefined
    const baseGeometryRevision =
      options.baseGeometryRevision === null
        ? null
        : typeof options.baseGeometryRevision === 'number' &&
            Number.isFinite(options.baseGeometryRevision) &&
            options.baseGeometryRevision > 0
          ? Math.floor(options.baseGeometryRevision)
          : undefined

    if (hasBaseGeometryRevision && baseGeometryRevision !== this.geometryRevision) {
      return {
        status: 'superseded',
        changed: false,
        geometry: {
          cols: this.cols,
          rows: this.rows,
          revision: this.geometryRevision,
        },
      }
    }

    const cols = normalizePositiveInt(options.cols, this.cols || DEFAULT_COLS)
    const rows = normalizePositiveInt(options.rows, this.rows || DEFAULT_ROWS)
    return {
      status: 'accepted',
      changed: cols !== this.cols || rows !== this.rows,
      geometry: {
        cols,
        rows,
        revision: this.geometryRevision,
      },
    }
  }

  public getGeometry(): TerminalCanonicalPtyGeometry {
    return {
      cols: this.cols,
      rows: this.rows,
      revision: this.geometryRevision,
    }
  }

  public commitGeometry(options: {
    cols: number
    rows: number
    baseGeometryRevision?: number | null
  }): TerminalPresentationGeometryCommitResult {
    const plan = this.planGeometryCommit(options)
    if (plan.status === 'superseded' || !plan.changed) {
      return plan
    }

    this.cols = plan.geometry.cols
    this.rows = plan.geometry.rows
    this.geometryRevision = (this.geometryRevision ?? 0) + 1
    const revision = this.geometryRevision
    const cols = this.cols
    const rows = this.rows

    void this.enqueue(() => {
      if (cols === this.terminal.cols && rows === this.terminal.rows) {
        return
      }

      this.terminal.resize(cols, rows)
      this.presentationRevision += 1
    })

    return {
      status: 'accepted',
      changed: true,
      geometry: { cols, rows, revision },
    }
  }

  public async flush(): Promise<void> {
    await this.operationChain
  }

  public async snapshot(): Promise<PresentationSnapshotTerminalResult> {
    const geometry = this.getGeometry()
    let snapshot: PresentationSnapshotTerminalResult | undefined
    await this.enqueue(() => {
      const serializedScreen = serializeTerminalState(this.terminal, this.serializeAddon)
      snapshot = {
        sessionId: this.sessionId,
        epoch: this.epoch,
        appliedSeq: this.appliedSeq,
        presentationRevision: this.presentationRevision,
        cols: geometry.cols,
        rows: geometry.rows,
        geometryRevision: geometry.revision,
        bufferKind: this.terminal.buffer.active.type ?? 'unknown',
        cursor: {
          x: this.terminal.buffer.active.cursorX,
          y: this.terminal.buffer.active.cursorY,
        },
        title: this.title,
        serializedScreen,
        windowsPty: this.windowsPty,
      }
    })
    if (!snapshot) {
      throw new Error('Terminal presentation was disposed')
    }
    return snapshot
  }

  public dispose(): void {
    this.disposed = true
    this.terminal.dispose()
  }
}
