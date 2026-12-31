import { createServer, request as httpRequest, type IncomingMessage } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'

function body(stream: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = []
    stream.on('data', chunk => chunks.push(chunk))
    stream.once('end', () => done(Buffer.concat(chunks)))
    stream.once('error', fail)
  })
}

function operationOf(url: string | undefined, sent: Buffer): string | undefined {
  try {
    return url?.startsWith('/invoke')
      ? (JSON.parse(sent.toString('utf8')).id as string | undefined)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * What becomes of an answer: it is delivered, its connection breaks, it never comes, or what comes is
 * not an answer of a Worker.
 */
export type AnswerFate = 'deliver' | 'break' | 'silence' | 'garble'

/**
 * An HTTP proxy in front of a Worker. Every request reaches the Worker and is answered there; `fate`
 * then says what the caller gets of the answer to the `nth` request (from 1) of an operation, so an
 * answer that is lost belongs to work that was done. WebSocket connections pass through.
 */
export async function startAnswerProxy(
  target: string,
  fate: (operation: string, nth: number) => AnswerFate,
) {
  const worker = new URL(target)
  const hostname = worker.hostname.replace(/^\[|\]$/gu, '')
  const seen = new Map<string, number>()
  const lost: string[] = []
  const sockets = new Set<Socket>()
  const track = (socket: Socket) => {
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.once('close', () => sockets.delete(socket))
  }
  const server = createServer(async (incoming, outgoing) => {
    const sent = await body(incoming)
    const operation = operationOf(incoming.url, sent)
    const nth = operation ? (seen.get(operation) ?? 0) + 1 : 0
    if (operation) {
      seen.set(operation, nth)
    }
    const forwarded = httpRequest(
      {
        hostname,
        port: worker.port,
        method: incoming.method,
        path: incoming.url,
        headers: { ...incoming.headers, host: worker.host },
      },
      async answer => {
        const outcome = operation ? fate(operation, nth) : 'deliver'
        if (outcome === 'deliver') {
          outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(outgoing)
          return
        }
        await body(answer)
        lost.push(operation!)
        if (outcome === 'break') {
          incoming.socket.destroy()
        } else if (outcome === 'garble') {
          outgoing.writeHead(502, { 'content-type': 'text/html' })
          outgoing.end('<html>Bad gateway</html>')
        }
      },
    )
    forwarded.once('error', () => incoming.socket.destroy())
    forwarded.end(sent)
  })
  server.on('connection', track)
  server.on('upgrade', (incoming, client: Socket, head) => {
    const upstream = connect(Number(worker.port), hostname, () => {
      const headers: string[] = []
      for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
        headers.push(`${incoming.rawHeaders[index]}: ${incoming.rawHeaders[index + 1]}`)
      }
      upstream.write(
        `${incoming.method} ${incoming.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`,
      )
      upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
    track(upstream)
    upstream.once('close', () => client.destroy())
    client.once('close', () => upstream.destroy())
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    /** How many requests of this operation reached the Worker. */
    requests: (operation: string) => seen.get(operation) ?? 0,
    /** The operations whose answer the Worker gave and the caller never got, in order. */
    lost: () => [...lost],
    close: () =>
      new Promise<void>(done => {
        for (const socket of sockets) {
          socket.destroy()
        }
        server.close(() => done())
      }),
  }
}
