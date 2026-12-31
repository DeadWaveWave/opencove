import { readBoundedText, readBoundedDirectory } from './boundedFileReads'
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toFileUri } from '../domain/fileUri'
import type { FileSystemEntryKind, FileSystemPort } from '../application/ports'
import { createAppError } from '../../../shared/errors/appError'

function assertFileUri(uri: string): URL {
  let parsed: URL
  try {
    parsed = new URL(uri)
  } catch {
    throw new Error('Invalid uri')
  }

  if (parsed.protocol !== 'file:') {
    throw new Error(`Unsupported uri scheme: ${parsed.protocol}`)
  }

  return parsed
}

function fileUriToPath(uri: string): string {
  const parsed = assertFileUri(uri)
  return fileURLToPath(parsed)
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
      return false
    }

    throw error
  }
}

function isDescendantPath(parentPath: string, candidatePath: string): boolean {
  const resolvedParent = resolve(parentPath)
  const resolvedCandidate = resolve(candidatePath)
  const rel = relative(resolvedParent, resolvedCandidate)
  return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${sep}`)
}

async function assertMoveTargetAllowed(sourcePath: string, targetPath: string): Promise<void> {
  if (resolve(sourcePath) === resolve(targetPath)) {
    return
  }

  if (await pathExists(targetPath)) {
    throw Object.assign(new Error('The destination already exists.'), { code: 'EEXIST' })
  }

  const sourceStats = await stat(sourcePath)
  if (sourceStats.isDirectory() && isDescendantPath(sourcePath, targetPath)) {
    throw new Error('A folder cannot be moved or copied into itself.')
  }
}

async function movePath(sourcePath: string, targetPath: string): Promise<void> {
  await assertMoveTargetAllowed(sourcePath, targetPath)
  if (resolve(sourcePath) === resolve(targetPath)) {
    return
  }

  try {
    await rename(sourcePath, targetPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== 'EXDEV') {
      throw error
    }

    await cp(sourcePath, targetPath, {
      recursive: true,
      errorOnExist: true,
      force: false,
    })
    await rm(sourcePath, { recursive: true, force: false })
  }
}

function toEntryKind(dirent: {
  isFile: () => boolean
  isDirectory: () => boolean
}): FileSystemEntryKind {
  if (dirent.isDirectory()) {
    return 'directory'
  }

  if (dirent.isFile()) {
    return 'file'
  }

  return 'unknown'
}

export function createLocalFileSystemPort(): FileSystemPort {
  return {
    copyEntry: async ({ sourceUri, targetUri }) => {
      const sourcePath = fileUriToPath(sourceUri)
      const targetPath = fileUriToPath(targetUri)
      await assertMoveTargetAllowed(sourcePath, targetPath)
      if (resolve(sourcePath) === resolve(targetPath)) {
        throw Object.assign(new Error('The destination already exists.'), { code: 'EEXIST' })
      }

      await cp(sourcePath, targetPath, {
        recursive: true,
        errorOnExist: true,
        force: false,
      })
    },
    createDirectory: async ({ uri }) => {
      const path = fileUriToPath(uri)
      await mkdir(path, { recursive: false })
    },
    deleteEntry: async ({ uri, recursive = true }) => {
      const path = fileUriToPath(uri)
      if (!recursive) {
        const info = await lstat(path)
        if (info.isDirectory()) {
          await rmdir(path)
        } else {
          await unlink(path)
        }
        return
      }
      await rm(path, { recursive, force: false })
    },
    moveEntry: async ({ sourceUri, targetUri }) => {
      await movePath(fileUriToPath(sourceUri), fileUriToPath(targetUri))
    },
    readFileBytes: async ({ uri }) => {
      const path = fileUriToPath(uri)
      const bytes = await readFile(path)
      // Copied only when other data lies in the same memory: a message to a window carries all of it.
      const owned = bytes.byteLength === bytes.buffer.byteLength
      return { bytes: new Uint8Array(owned ? bytes.buffer : bytes) }
    },
    readFileText: async ({ uri, maxBytes }) => {
      const path = fileUriToPath(uri)
      if (maxBytes !== undefined) {
        return readBoundedText(path, maxBytes)
      }
      const content = await readFile(path, 'utf8')
      return { content }
    },
    renameEntry: async ({ sourceUri, targetUri }) => {
      await movePath(fileUriToPath(sourceUri), fileUriToPath(targetUri))
    },
    writeFileText: async ({ uri, content, overwrite = true }) => {
      const path = fileUriToPath(uri)
      await writeFile(path, content, { encoding: 'utf8', flag: overwrite ? 'w' : 'wx' })
    },
    stat: async ({ uri }) => {
      const path = fileUriToPath(uri)
      const stats = await stat(path).catch((error: unknown) => {
        const code =
          error !== null && typeof error === 'object' && 'code' in error ? error.code : undefined
        const reason =
          code === 'ENOENT' || code === 'ENOTDIR'
            ? 'not_found'
            : code === 'EACCES' || code === 'EPERM'
              ? 'forbidden'
              : 'unavailable'
        throw createAppError('filesystem.stat_failed', {
          params: { reason },
          debugMessage: error instanceof Error ? error.message : 'Filesystem stat failed',
        })
      })
      const kind: FileSystemEntryKind = stats.isDirectory()
        ? 'directory'
        : stats.isFile()
          ? 'file'
          : 'unknown'

      return {
        uri,
        kind,
        sizeBytes: Number.isFinite(stats.size) ? stats.size : null,
        mtimeMs: Number.isFinite(stats.mtimeMs) ? stats.mtimeMs : null,
      }
    },
    readDirectory: async ({ uri, maxEntries }) => {
      const path = fileUriToPath(uri)
      if (maxEntries !== undefined) {
        return readBoundedDirectory(path, maxEntries)
      }
      const dirents = await readdir(path, { withFileTypes: true })

      return {
        entries: dirents.map(dirent => {
          const nextPath = join(path, dirent.name)
          return {
            name: dirent.name,
            uri: toFileUri(nextPath),
            kind: toEntryKind(dirent),
          }
        }),
      }
    },
  }
}
