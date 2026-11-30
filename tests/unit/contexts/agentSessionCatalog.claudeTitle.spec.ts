import fs, { appendFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  readClaudeFirstPrompt,
  readClaudeSessionTitle,
} from '../../../src/contexts/agent/infrastructure/cli/AgentSessionCatalog.claudeTitle'

const SESSION_ID = '8a686d4b-edbf-4f87-bf69-1f5e0e8eb0ef'
const PARENT_ID = '600db7b0-ce2e-4a4a-a147-ffd540e49661'

const line = (record: object): string => `${JSON.stringify(record)}\n`
const customTitle = (title: string, sessionId = SESSION_ID): string =>
  line({ type: 'custom-title', customTitle: title, sessionId })
const aiTitle = (title: string, sessionId = SESSION_ID): string =>
  line({ type: 'ai-title', aiTitle: title, sessionId })
const filler = (bytes: number): string => {
  const record = line({ type: 'assistant', message: { content: 'x'.repeat(200) } })
  return record.repeat(Math.ceil(bytes / record.length))
}

describe('readClaudeSessionTitle', () => {
  const directories: string[] = []

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })),
    )
  })

  async function transcript(contents: string) {
    const directory = await mkdtemp(path.join(tmpdir(), 'opencove-claude-title-'))
    directories.push(directory)
    const filePath = path.join(directory, `${SESSION_ID}.jsonl`)
    await writeFile(filePath, contents, 'utf8')
    return {
      filePath,
      append: (more: string) => appendFile(filePath, more, 'utf8'),
      rewrite: (next: string) => writeFile(filePath, next, 'utf8'),
      title: async () =>
        await readClaudeSessionTitle(filePath, (await stat(filePath)).size, SESSION_ID),
    }
  }

  async function readTitle(contents: string): Promise<string | null> {
    return await (await transcript(contents)).title()
  }

  it('ranks the user rename over the generated title, as Claude Code does', async () => {
    // Claude Code re-appends both records together; either order must give the rename.
    await expect(
      readTitle(`${filler(4_000)}${customTitle('Renamed')}${aiTitle('Generated')}`),
    ).resolves.toBe('Renamed')
    await expect(
      readTitle(`${filler(4_000)}${aiTitle('Generated')}${customTitle('Renamed')}`),
    ).resolves.toBe('Renamed')
  })

  it('uses the latest record of each kind', async () => {
    await expect(
      readTitle(`${aiTitle('First guess')}${filler(4_000)}${aiTitle('Refined title')}`),
    ).resolves.toBe('Refined title')
    await expect(
      readTitle(`${customTitle('Old name')}${filler(4_000)}${customTitle('New name')}`),
    ).resolves.toBe('New name')
  })

  it("ignores a forked session's copies of its parent's titles", async () => {
    const parentRecords = `${customTitle('Parent session', PARENT_ID)}${aiTitle('Parent AI', PARENT_ID)}`
    await expect(readTitle(`${parentRecords}${customTitle('btw: fork question')}`)).resolves.toBe(
      'btw: fork question',
    )
    await expect(readTitle(`${aiTitle('Fork AI')}${filler(2_000)}${parentRecords}`)).resolves.toBe(
      'Fork AI',
    )
    await expect(readTitle(parentRecords)).resolves.toBeNull()
  })

  it('accepts records written before Claude Code tagged them with a session id', async () => {
    await expect(readTitle(line({ type: 'ai-title', aiTitle: 'Untagged' }))).resolves.toBe(
      'Untagged',
    )
  })

  it('finds a title behind a trailing record larger than one read chunk', async () => {
    const pastedImage = line({
      type: 'user',
      message: { content: [{ type: 'image', data: 'A'.repeat(300_000) }] },
    })
    await expect(
      readTitle(`${filler(4_000)}${customTitle('Before the image')}${pastedImage}`),
    ).resolves.toBe('Before the image')
  })

  it('reads a title record that straddles a chunk boundary', async () => {
    const title = customTitle(`Straddling ${'y'.repeat(400)}`)
    const tail = filler(64 * 1024 - 200)
    const contents = `${filler(100_000)}${title}${tail}`
    const boundary = Buffer.byteLength(contents) - 64 * 1024
    const titleStart = Buffer.byteLength(`${filler(100_000)}`)
    expect(titleStart).toBeLessThan(boundary)
    expect(titleStart + Buffer.byteLength(title)).toBeGreaterThan(boundary)

    await expect(readTitle(contents)).resolves.toBe(
      `Straddling ${'y'.repeat(400)}`.slice(0, 157) + '...',
    )
  })

  it('tolerates a final record that is still being written', async () => {
    await expect(
      readTitle(`${aiTitle('Settled title')}{"type":"custom-title","customTitle":"Half`),
    ).resolves.toBe('Settled title')
  })

  describe('as the session grows', () => {
    it('picks up a rename appended after the last read', async () => {
      const file = await transcript(`${filler(4_000)}${aiTitle('Generated')}`)
      await expect(file.title()).resolves.toBe('Generated')
      await file.append(`${filler(1_000)}${customTitle('Renamed')}${filler(1_000)}`)
      await expect(file.title()).resolves.toBe('Renamed')
      await file.append(`${aiTitle('Regenerated')}${filler(1_000)}`)
      await expect(file.title()).resolves.toBe('Renamed')
    })

    it('gives an untitled session its first title, reading only the appended bytes', async () => {
      const file = await transcript(filler(2 * 1024 * 1024))
      const sizeBefore = (await stat(file.filePath)).size
      await expect(file.title()).resolves.toBeNull()

      const positions: number[] = []
      const open = fs.open.bind(fs)
      vi.spyOn(fs, 'open').mockImplementation(async (...args: Parameters<typeof fs.open>) => {
        const handle = await open(...args)
        const read = handle.read.bind(handle) as (
          ...readArgs: unknown[]
        ) => ReturnType<typeof handle.read>
        handle.read = ((...readArgs: unknown[]) => {
          positions.push(readArgs[3] as number)
          return read(...readArgs)
        }) as typeof handle.read
        return handle
      })
      await file.append(`${aiTitle('First title')}${filler(500)}`)
      await expect(file.title()).resolves.toBe('First title')
      expect(positions.length).toBeGreaterThan(0)
      expect(Math.min(...positions)).toBeGreaterThanOrEqual(sizeBefore - 1_000)
    })

    it('reads a record that was still being written at the last read', async () => {
      const record = customTitle('Finished rename')
      const file = await transcript(`${aiTitle('Generated')}${record.slice(0, 20)}`)
      await expect(file.title()).resolves.toBe('Generated')
      await file.append(record.slice(20))
      await expect(file.title()).resolves.toBe('Finished rename')
    })

    it('reads a rewritten, shorter transcript from scratch', async () => {
      const file = await transcript(`${filler(8_000)}${customTitle('Before rewrite')}`)
      await expect(file.title()).resolves.toBe('Before rewrite')
      await file.rewrite(aiTitle('After rewrite'))
      await expect(file.title()).resolves.toBe('After rewrite')
    })
  })

  it('remembers the first prompt once found; the head of a transcript never changes', async () => {
    const file = await transcript(
      line({ type: 'user', promptSource: 'typed', message: { content: 'First question' } }),
    )
    const size = (await stat(file.filePath)).size
    await expect(readClaudeFirstPrompt(file.filePath, size)).resolves.toBe('First question')
    const open = vi.spyOn(fs, 'open')
    await expect(readClaudeFirstPrompt(file.filePath, size + 100)).resolves.toBe('First question')
    expect(open).not.toHaveBeenCalled()
  })

  it('returns null when the transcript has no title records', async () => {
    await expect(readTitle(filler(200_000))).resolves.toBeNull()
    await expect(readTitle('')).resolves.toBeNull()
  })
})
