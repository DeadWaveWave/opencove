import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const rootDir = resolve(import.meta.dirname, '../..')
const oxlintCli = resolve(rootDir, 'node_modules/oxlint/bin/oxlint')

export interface OxlintDiagnostic {
  code: string
  severity: string
  filename: string
}

/** Lints the given files with the repository's `.oxlintrc.json`, in a directory of their own. */
export async function lintProbes(
  files: ReadonlyArray<{ file: string; source: string }>,
  flags: readonly string[] = [],
): Promise<OxlintDiagnostic[]> {
  const cwd = await mkdtemp(join(tmpdir(), 'opencove-lint-'))
  try {
    await copyFile(resolve(rootDir, '.oxlintrc.json'), join(cwd, '.oxlintrc.json'))
    // Both the type-aware linter and the types that a TypeScript project names are found here.
    await symlink(resolve(rootDir, 'node_modules'), join(cwd, 'node_modules'), 'junction')
    await Promise.all(
      files.map(async ({ file, source }) => {
        await mkdir(dirname(join(cwd, file)), { recursive: true })
        await writeFile(join(cwd, file), source)
      }),
    )
    const report = JSON.parse(await runOxlint(cwd, flags)) as { diagnostics: OxlintDiagnostic[] }
    return report.diagnostics.map(entry => ({
      ...entry,
      filename: entry.filename.replaceAll('\\', '/'),
    }))
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

function runOxlint(cwd: string, flags: readonly string[]): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    execFile(
      process.execPath,
      [oxlintCli, ...flags, '-c', '.oxlintrc.json', '--format', 'json', '.'],
      { cwd },
      (error, stdout) => {
        // oxlint exits with 1 when it reports an error, which is what most probes are for.
        if (error && !stdout.trim().startsWith('{')) {
          reject(error)
          return
        }
        resolveOutput(stdout)
      },
    )
  })
}
