import { EventEmitter } from 'node:events'

/**
 * The client half of a `ws` connection without a network: the test decides when it opens, what
 * arrives and when it closes. Use it as the default export of a `vi.mock('ws')`.
 */
export class InMemoryWebSocket extends EventEmitter {
  public static readonly OPEN = 1
  /** The other end; it receives every socket the code under test creates. */
  public static accept: (socket: InMemoryWebSocket) => void = () => undefined

  public readonly OPEN = 1
  public readyState = 0
  public onSend: (raw: string) => void = () => undefined
  public onLocalClose: () => void = () => undefined

  public constructor() {
    super()
    InMemoryWebSocket.accept(this)
  }

  public open(): void {
    this.readyState = InMemoryWebSocket.OPEN
    this.emit('open')
  }

  /** A message from the other end. */
  public receive(raw: string): void {
    if (this.readyState === InMemoryWebSocket.OPEN) {
      this.emit('message', Buffer.from(raw))
    }
  }

  public send(raw: string): void {
    this.onSend(raw)
  }

  /** The other end sent its close frame; `drop` is the end of the connection under it. */
  public startClosing(): void {
    this.readyState = 2
  }

  /** The connection is gone: the other end closed it, or the network did. */
  public drop(): void {
    if (this.readyState === 3) {
      return
    }
    this.readyState = 3
    this.emit('close')
  }

  public terminate(): void {
    if (this.readyState === 3) {
      return
    }
    this.readyState = 3
    this.onLocalClose()
    queueMicrotask(() => this.emit('close'))
  }

  public close(): void {
    this.terminate()
  }
}
