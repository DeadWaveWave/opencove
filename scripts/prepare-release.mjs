#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { readChangelogFragments, unnumberedFragments } from './lib/changelog-fragments.mjs'
import { updateChangelog } from './lib/release-changelog.mjs'

const rootDir = resolve(import.meta.dirname, '..')
const packageJsonPath = resolve(rootDir, 'package.json')
const changelogPath = resolve(rootDir, 'CHANGELOG.md')

const [, , rawTarget, ...rawFlags] = process.argv
const dryRun = rawFlags.includes('--dry-run')

function parseVersion(value) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)
  if (!match) {
    return null
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  }
}

function formatVersion(version) {
  return `${version.major}.${version.minor}.${version.patch}`
}

function isMinorOrMajorRelease(currentVersion, nextVersion) {
  return (
    nextVersion.major > currentVersion.major ||
    (nextVersion.major === currentVersion.major && nextVersion.minor > currentVersion.minor)
  )
}

function bumpVersion(currentVersion, releaseType) {
  if (releaseType === 'patch') {
    return {
      major: currentVersion.major,
      minor: currentVersion.minor,
      patch: currentVersion.patch + 1,
    }
  }

  if (releaseType === 'minor') {
    return {
      major: currentVersion.major,
      minor: currentVersion.minor + 1,
      patch: 0,
    }
  }

  if (releaseType === 'major') {
    return {
      major: currentVersion.major + 1,
      minor: 0,
      patch: 0,
    }
  }

  return parseVersion(releaseType)
}

function printUsage() {
  process.stderr.write(
    'Usage: node scripts/prepare-release.mjs <patch|minor|major|x.y.z> [--dry-run]\n',
  )
}

if (!rawTarget) {
  printUsage()
  process.exitCode = 1
} else {
  const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'))
  const currentVersion = parseVersion(packageJson.version)

  if (!currentVersion) {
    throw new Error(`Unsupported current version: ${packageJson.version}`)
  }

  const nextVersionParts = bumpVersion(currentVersion, rawTarget)
  if (!nextVersionParts) {
    printUsage()
    process.exitCode = 1
  } else {
    const nextVersion = formatVersion(nextVersionParts)
    const currentVersionString = formatVersion(currentVersion)

    if (nextVersion === currentVersionString) {
      throw new Error(`Target version ${nextVersion} matches the current version.`)
    }

    // A release is stopped here, not in the release PR's CI run: entries that expire at the target
    // version must be deleted or renewed in the registry first.
    const compatPreflight = spawnSync(
      process.execPath,
      [resolve(rootDir, 'scripts/check-compat-expiry.mjs'), '--at', nextVersion],
      { cwd: rootDir, encoding: 'utf8' },
    )
    if (compatPreflight.status !== 0) {
      process.stderr.write(
        [
          `Release ${nextVersion} is blocked by the compatibility registry (src/shared/compat/compatRegistry.json).`,
          'Delete each expired compatibility path or renew its entry (see docs/development/COMPATIBILITY_EXPIRY.md), then run this again.',
          '',
          compatPreflight.stdout,
          compatPreflight.stderr,
        ].join('\n'),
      )
      process.exitCode = 1
    } else {
      const releaseDate = new Date().toISOString().slice(0, 10)
      const includeHighlights = isMinorOrMajorRelease(currentVersion, nextVersionParts)
      const nextPackageJson = {
        ...packageJson,
        version: nextVersion,
      }
      const currentChangelog = await readFile(changelogPath, 'utf8')
      const fragments = readChangelogFragments(rootDir)
      const nextChangelog = updateChangelog(currentChangelog, {
        version: nextVersion,
        date: releaseDate,
        includeHighlights,
        fragments,
      })
      // An unchanged changelog already had this version: the fragments belong to a later one.
      const released = nextChangelog === currentChangelog ? [] : fragments

      if (!dryRun) {
        await writeFile(packageJsonPath, `${JSON.stringify(nextPackageJson, null, 2)}\n`)
        await writeFile(changelogPath, nextChangelog)
        await Promise.all(released.map(({ file }) => rm(resolve(rootDir, file))))
      }
      const unnumbered = unnumberedFragments(released)

      const actionLabel = dryRun ? 'Dry run' : 'Prepared'
      process.stdout.write(
        [
          `${actionLabel} release ${currentVersionString} -> ${nextVersion}`,
          `- package.json version: ${nextVersion}`,
          `- changelog section: ## [${nextVersion}] - ${releaseDate}`,
          `- highlights template: ${includeHighlights ? 'included' : 'not required'}`,
          `- changelog fragments: ${released.length} moved into the section`,
          ...(unnumbered.length > 0
            ? [`- without a pull request number, add it by hand: ${unnumbered.join(', ')}`]
            : []),
          '',
          'Next steps:',
          `1. Replace every TBD in the ${nextVersion} changelog section (the Unreleased entries moved there), then add the curated user-facing What's New manifest and the README announcement.`,
          ...(nextVersionParts.patch === 0
            ? [
                `   Write what its Worker accepts, for the CLIs after it: OPENCOVE_WIRE_RELEASE=${nextVersion} pnpm exec vitest run tests/unit/app/wireInputRelease.spec.ts, then format the new file.`,
              ]
            : []),
          '2. Run `pnpm pre-commit`, commit, and merge the release prep.',
          '3. Run the Release workflow dry-run against the exact accepted main SHA.',
          `4. Create an annotated tag with \`git tag -a v${nextVersion} -m "OpenCove v${nextVersion}"\`.`,
          `5. Push \`v${nextVersion}\`, then verify the published assets and standalone Worker smoke.`,
          '',
        ].join('\n'),
      )
    }
  }
}
