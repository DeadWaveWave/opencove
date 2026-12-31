import { createServer, connect, type AddressInfo, type Socket } from 'node:net'

/**
 * A TCP proxy in front of a Worker that can hold back what clients send on its PTY streams. What
 * the Worker sends, and every other request, passes at once: a link on which an answer of the
 * Worker overtakes the next message of the client.
 */
export async function createPtyStreamGate(workerPort: number) {
  const sockets = new Set<Socket>()
  const held: Array<() => void> = []
  let isHolding = false
  let received = ''

  const server = createServer(client => {
    const worker = connect(workerPort, '127.0.0.1')
    let isPtyStream: boolean | null = null
    for (const [socket, other] of [
      [client, worker],
      [worker, client],
    ] as const) {
      sockets.add(socket)
      socket.on('error', () => other.destroy())
      socket.on('close', () => {
        sockets.delete(socket)
        other.destroy()
      })
    }
    client.on('data', chunk => {
      isPtyStream ??= chunk.toString('latin1').startsWith('GET /pty')
      if (isPtyStream && isHolding) {
        held.push(() => worker.write(chunk))
      } else {
        worker.write(chunk)
      }
    })
    worker.on('data', chunk => {
      if (isPtyStream) {
        received += chunk.toString('latin1')
      }
      client.write(chunk)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  return {
    port: (server.address() as AddressInfo).port,
    /** How many messages of this type the Worker has sent on its PTY streams. */
    receivedCount: (type: string) => received.split(`"type":"${type}"`).length - 1,
    /** From here on, what clients send on a PTY stream waits. */
    hold: () => {
      isHolding = true
    },
    heldCount: () => held.length,
    release: () => {
      isHolding = false
      held.splice(0).forEach(send => send())
    },
    dispose: async () => {
      sockets.forEach(socket => socket.destroy())
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}
