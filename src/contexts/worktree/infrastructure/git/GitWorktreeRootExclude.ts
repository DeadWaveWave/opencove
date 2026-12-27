import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  normalizeOptionalText,
  runGit,
  toCanonicalPathEvenIfMissing,
} from './GitWorktreeService.shared'

/**
 * The `info/exclude` line that hides a worktrees root from the repository's own status, or null
 * when the root is not inside the repository's working tree (nothing to hide there).
 */
export function worktreesRootExcludePattern(
  repoTopLevel: string,
  worktreesRoot: string,
): string | null {
  const relativeRoot = relative(repoTopLevel, worktreesRoot)
  if (
    relativeRoot.length === 0 ||
    relativeRoot === '..' ||
    relativeRoot.startsWith(`..${sep}`) ||
    isAbsolute(relativeRoot)
  ) {
    return null
  }
  return `/${relativeRoot.split(sep).join('/')}/`
}

function hasExcludeLine(content: string, pattern: string): boolean {
  const bare = pattern.replace(/\/$/, '')
  return content
    .split(/\r?\n/)
    .map(line => line.trim())
    .some(line => line === pattern || line === bare)
}

/**
 * Keeps a worktrees root that lies inside the main working tree out of `git status`: the nested
 * worktrees would otherwise show as untracked and `git add -A` would record them as embedded
 * repositories. Writes the repository-local `info/exclude` (never a tracked `.gitignore`), once.
 * Best effort: a repository whose Git directory cannot be read or written keeps working.
 */
export async function excludeWorktreesRootFromRepo(
  repoPath: string,
  worktreesRoot: string,
): Promise<void> {
  try {
    const topLevel = await runGit(['rev-parse', '--show-toplevel'], repoPath, {
      intent: 'observation',
    })
    const commonDir = await runGit(['rev-parse', '--git-common-dir'], repoPath, {
      intent: 'observation',
    })
    const top = topLevel.exitCode === 0 ? normalizeOptionalText(topLevel.stdout) : null
    const common = commonDir.exitCode === 0 ? normalizeOptionalText(commonDir.stdout) : null
    if (!top || !common) {
      return
    }
    const pattern = worktreesRootExcludePattern(
      await toCanonicalPathEvenIfMissing(top),
      await toCanonicalPathEvenIfMissing(worktreesRoot),
    )
    if (!pattern) {
      return
    }
    const excludeFile = resolve(repoPath, common, 'info', 'exclude')
    const existing = await readFile(excludeFile, 'utf8').catch(() => '')
    if (hasExcludeLine(existing, pattern)) {
      return
    }
    await mkdir(dirname(excludeFile), { recursive: true })
    const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    await appendFile(
      excludeFile,
      `${separator}# OpenCove worktrees (added by OpenCove)\n${pattern}\n`,
      'utf8',
    )
  } catch {
    // The worktree itself was created; hiding its directory is a convenience.
  }
}
