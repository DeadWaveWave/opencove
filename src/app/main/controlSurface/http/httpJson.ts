import type { IncomingMessage, ServerResponse } from 'node:http'

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return await new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []

    req.on('data', chunk => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })

    req.once('error', reject)
    req.once('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim().length === 0) {
        resolveBody(null)
        return
      }

      try {
        resolveBody(JSON.parse(raw))
      } catch (error) {
        reject(error)
      }
    })
  })
}

/** An answer that reported progress has begun already: its status stays as it was sent. */
export function beginJson(res: ServerResponse, status: number): void {
  if (res.headersSent) {
    return
  }
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  beginJson(res, status)
  res.end(`${JSON.stringify(body)}\n`)
}
