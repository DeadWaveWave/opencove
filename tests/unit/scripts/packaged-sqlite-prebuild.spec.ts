import { readFileSync, readdirSync } from 'node:fs'
import { matchesGlob, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// better-sqlite3 13 ships one prebuilt binding per platform and arch, and loads exactly
// `prebuilds/<process.platform>-<process.arch>.node` (lib/binding.js, getPrebuildPath). The
// installer needs the binding of its own target only. electron-builder expands `${platform}`
// (the host's process.platform) and `${arch}` (the target arch) in `build.files`
// (app-builder-lib out/util/macroExpander.js); node_modules honour the `!` patterns of `files`.
const root = resolve(import.meta.dirname, '../../..')
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  build: { files: string[] }
  scripts: Record<string, string>
}
const prebuildsDir = resolve(root, 'node_modules/better-sqlite3/prebuilds')

// The release builds each of these on a native runner (.github/workflows/release.yml).
const RELEASE_TARGETS = [
  { platform: 'darwin', arch: 'arm64' },
  { platform: 'darwin', arch: 'x64' },
  { platform: 'win32', arch: 'x64' },
  { platform: 'linux', arch: 'x64' },
]

function excludePatterns(platform: string, arch: string): string[] {
  return packageJson.build.files
    .filter(pattern => pattern.startsWith('!'))
    .map(pattern =>
      pattern.slice(1).replaceAll('${platform}', platform).replaceAll('${arch}', arch),
    )
}

function packaged(platform: string, arch: string): string[] {
  const patterns = excludePatterns(platform, arch)
  return readdirSync(prebuildsDir).filter(name => {
    const file = `node_modules/better-sqlite3/prebuilds/${name}`
    return !patterns.some(pattern => matchesGlob(file, pattern))
  })
}

describe('the installer packs only the better-sqlite3 prebuild of its target', () => {
  it('ships all eight prebuilds in the package, so the filter has something to do', () => {
    expect(readdirSync(prebuildsDir)).toHaveLength(8)
  })

  for (const { platform, arch } of RELEASE_TARGETS) {
    it(`${platform}-${arch} keeps ${platform}-${arch}.node and nothing else`, () => {
      expect(packaged(platform, arch)).toEqual([`${platform}-${arch}.node`])
    })
  }

  it('uses the electron-builder macros, not a fixed target', () => {
    const filter = packageJson.build.files.find(pattern => pattern.includes('better-sqlite3'))
    expect(filter).toContain('${platform}')
    expect(filter).toContain('${arch}')
  })

  it('the release builds one arch per macOS installer (no universal binary)', () => {
    const mac = Object.entries(packageJson.scripts).filter(([name]) => name.startsWith('build:mac'))
    expect(mac.length).toBeGreaterThan(0)
    for (const [name, command] of mac) {
      expect(command, name).not.toMatch(/--universal|--arch/)
    }
    expect(packageJson.scripts['build:mac:arm64']).toContain('--arm64')
    expect(packageJson.scripts['build:mac:x64']).toContain('--x64')
  })
})
