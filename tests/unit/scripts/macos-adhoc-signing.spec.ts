import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Without a Developer ID the macOS release must still be sealed with an ad-hoc signature:
// an arm64 bundle whose main binary carries only the linker's signature and whose resources
// are not sealed is "damaged" to Gatekeeper once downloaded. electron-builder up to 26.14 added
// the ad-hoc signature on its own for arm64 when it found no identity (`fallBackToAdhoc` in
// app-builder-lib out/macPackager.js); 26.15 removed that fallback, and 0.6.0 shipped unsealed.
// `identity: "-"` asks for it explicitly; release.yml verifies the shipped archives.
const root = resolve(import.meta.dirname, '../../..')
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  build: { mac: { identity?: string | null } }
  scripts: Record<string, string>
}
const release = readFileSync(resolve(root, '.github/workflows/release.yml'), 'utf8')

// Each step of the workflow as its text (from `- name:` to the next step), without comments.
const steps = release.split(/\n(?= {6}- name: )/).map(step => step.replace(/^ *#.*\n/gm, ''))
function stepIndex(name: string): number {
  return steps.findIndex(step => step.trimStart().startsWith(`- name: ${name}\n`))
}

describe('macOS release builds are sealed with an ad-hoc signature', () => {
  it('package.json asks for the ad-hoc identity', () => {
    expect(packageJson.build.mac.identity).toBe('-')
  })

  it('only the explicitly unsigned script overrides it', () => {
    for (const [name, command] of Object.entries(packageJson.scripts)) {
      if (!command.includes('electron-builder') || !command.includes('--mac')) {
        continue
      }
      if (name === 'build:mac:unsigned') {
        expect(command).toContain('-c.mac.identity=null')
      } else {
        expect(command, name).not.toMatch(/mac\.identity/)
      }
    }
  })

  it('release.yml verifies the zip and DMG app after the build and before the upload', () => {
    const verify = stepIndex('Verify macOS app signatures')
    const build = stepIndex('Build release artifacts')
    const upload = stepIndex('Upload release artifacts')
    expect(build).toBeGreaterThanOrEqual(0)
    expect(verify).toBeGreaterThan(build)
    expect(upload).toBeGreaterThan(verify)

    const step = steps[verify]!
    expect(step).toContain("if: startsWith(matrix.artifact_name, 'macos-')")
    expect(step).toContain('codesign --verify --deep --strict')
    expect(step).toContain('Sealed Resources version=')
    expect(step).toMatch(/verify "\$extract\/OpenCove\.app" "\$zip"/)
    expect(step).toMatch(/verify "\$mount\/OpenCove\.app" "\$dmg"/)
  })

  it('the macOS build step does not override the identity', () => {
    const build = steps[stepIndex('Build release artifacts')]!
    expect(build).not.toMatch(/mac\.identity|CSC_NAME|CSC_LINK/)
  })
})
