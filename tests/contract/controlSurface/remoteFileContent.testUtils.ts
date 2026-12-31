import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, connect, type AddressInfo, type Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import type { MountDto } from '../../../src/shared/contracts/dto'
import { startServer } from './mountSymlinkedRoot.testUtils'

/** The line between two Workers: counts what the remote one sends, and can slow it down or cut it. */
async function startLine(target: number) {
  const state = { received: 0, bytesPerSecond: 0, silent: false }
  const sockets = new Set<Socket>()
  const line = createServer(client => {
    const upstream = connect(target, '127.0.0.1')
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on('error', () => undefined)
      socket.on('close', () => sockets.delete(socket))
    }
    client.on('data', chunk => upstream.write(chunk))
    client.on('close', () => upstream.destroy())
    upstream.on('close', () => client.end())
    upstream.on('data', async (chunk: Buffer) => {
      if (state.silent) {
        return
      }
      upstream.pause()
      // A slow line hands on 50 ms of data at a time: an answer trickles in, as on a real one.
      const size = Math.ceil(state.bytesPerSecond / 20) || chunk.length
      for (let start = 0; start < chunk.length && !client.destroyed; start += size) {
        const piece = chunk.subarray(start, start + size)
        if (state.bytesPerSecond) {
          // The pieces cross the line one after the other.
          // eslint-disable-next-line no-await-in-loop
          await delay((piece.length / state.bytesPerSecond) * 1000)
        }
        state.received += piece.length
        client.write(piece)
      }
      upstream.resume()
    })
  })
  await new Promise<void>(resolve => line.listen(0, '127.0.0.1', resolve))
  return {
    port: (line.address() as AddressInfo).port,
    state,
    close: () => {
      sockets.forEach(socket => socket.destroy())
      line.close()
    },
  }
}

/** A Home Worker, a remote Worker behind a line, and a folder mounted on each of them. */
export async function startRemoteFileContentFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-file-content-')))
  const files = join(root, 'files')
  await mkdir(files)
  const home = await startServer('home')
  const remote = await startServer('remote')
  const line = await startLine(remote.port)
  const command = (id: string, payload: unknown) => ({ kind: 'command' as const, id, payload })
  for (const server of [home, remote]) {
    // eslint-disable-next-line no-await-in-loop
    await server.invoke(command('workspace.approveRoot', { path: files }))
  }
  const registered = (await home.invoke(
    command('endpoint.register', { hostname: '127.0.0.1', port: line.port, token: remote.token }),
  )) as { value: { endpoint: { endpointId: string } } }
  const mountOn = async (endpointId: string): Promise<string> => {
    const created = (await home.invoke(
      command('mount.create', { projectId: randomUUID(), endpointId, rootPath: files, name: 'P' }),
    )) as { value: { mount: MountDto } }
    return created.value.mount.mountId
  }

  return {
    home,
    remote,
    line,
    localMountId: await mountOn('local'),
    remoteMountId: await mountOn(registered.value.endpoint.endpointId),
    write: async (name: string, content: Uint8Array | string): Promise<string> => {
      await writeFile(join(files, name), content)
      return toFileUri(join(files, name))
    },
    /** One request as another program sends it: the answer is its exact text. */
    post: async (
      server: { port: number; token: string },
      request: Record<string, unknown>,
      init: { signal?: AbortSignal } = {},
    ) => {
      const response = await fetch(`http://127.0.0.1:${server.port}/invoke`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${server.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ kind: 'query', ...request }),
        signal: init.signal,
      })
      return { status: response.status, headers: response.headers, text: await response.text() }
    },
    dispose: async () => {
      line.close()
      await home.dispose()
      await remote.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}

export type RemoteFileContentFixture = Awaited<ReturnType<typeof startRemoteFileContentFixture>>
