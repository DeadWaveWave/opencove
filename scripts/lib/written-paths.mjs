// Finds the tests that depend on a file because they write its path down: they read it, list the
// directory it is in, or start it as a process. No import shows that, so `vitest related` is blind
// to it.
//
// The text decides, not the call around it. A path that is only sample data therefore selects its
// test too; that costs seconds, while a missed test costs a red pull request.
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const COMMENT_LINES = /^\s*(?:\/\/|\/?\*).*$/gm
// A path at the start of a string or behind a `${directory}` in it: the import in front of the
// string, the leading `../`, the path, a closing slash, and what follows.
const WRITTEN_PATH =
  /(from |[mM]ock\(|import\(|importActual\(|import )?['"`}]\/?((?:\.{1,2}\/)*)([\w@.-]+(?:\/[\w@.-]+)*)(\/?)(['"`]|\$\{)?/g

const isCode = file => /\.[cm]?[jt]sx?$/.test(file)

function readWrittenPaths(file, source) {
  const imports = []
  const names = []
  const directories = []
  for (const match of source.replace(COMMENT_LINES, '').matchAll(WRITTEN_PATH)) {
    const [, imported, up, path, slash, end] = match
    // `../` starts at the file itself or, behind a root constant, at a place the text does not say.
    const spellings = up ? [posix.join(posix.dirname(file), up, path), path] : [path]
    if (imported) {
      // Scripts write the extension, configurations leave out `.ts`.
      imports.push(posix.extname(spellings[0]) ? spellings[0] : `${spellings[0]}.ts`)
      continue
    }
    for (const spelling of spellings) {
      names.push(spelling)
      // `fixtures/case-${id}.json` stands for the files in `fixtures`.
      const directory = end === '${' && !slash ? posix.dirname(spelling) : spelling
      // One word (`src`, `docs`) is too often no path at all: FILE_READ_DEPENDENTS holds those.
      if (end && directory.includes('/')) {
        directories.push(directory)
      }
    }
  }
  return { imports, names, directories }
}

/**
 * Returns `(changedFiles) => files`, the files of `isReader` that write down the path of a changed
 * file or of a directory above it, whole or from any folder on (`scripts/lib/a.mjs`, `lib/a.mjs`).
 *
 * The files of `isCarrier` are scripts and configurations. They pass a change on to whatever
 * imports or starts them: a spec that runs a script names the script, not the modules it loads.
 */
export function createWrittenPathIndex(root, repositoryFiles, { isReader, isCarrier }) {
  const byImport = new Map()
  const byName = new Map()
  const byDirectory = new Map()
  const baseNames = new Map()
  const add = (index, key, file) => index.set(key, (index.get(key) ?? new Set()).add(file))

  for (const file of repositoryFiles) {
    add(baseNames, posix.basename(file), file)
    if (isCode(file) && (isReader(file) || isCarrier(file)) && existsSync(join(root, file))) {
      const written = readWrittenPaths(file, readFileSync(join(root, file), 'utf8'))
      written.imports.forEach(path => add(byImport, path, file))
      written.names.forEach(path => add(byName, path, file))
      written.directories.forEach(path => add(byDirectory, path, file))
    }
  }

  return changedFiles => {
    const found = new Set()
    const pending = new Set(changedFiles)
    for (const changed of pending) {
      const parts = changed.split('/')
      const naming = []
      const listing = []
      parts.forEach((part, start) => {
        const name = parts.slice(start).join('/')
        // `index.ts` alone does not say which one it is.
        if (name === changed || name.includes('/') || baseNames.get(part)?.size === 1) {
          naming.push(...(byName.get(name) ?? []))
        }
        for (let end = start + 2; end < parts.length; end += 1) {
          listing.push(...(byDirectory.get(parts.slice(start, end).join('/')) ?? []))
        }
      })
      for (const file of [...naming, ...listing].filter(isReader)) {
        found.add(file)
      }
      const starting = isCarrier(changed) ? naming : []
      for (const file of [...(byImport.get(changed) ?? []), ...starting].filter(isCarrier)) {
        pending.add(file)
      }
    }
    return [...found]
  }
}
