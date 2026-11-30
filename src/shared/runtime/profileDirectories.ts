import path from 'node:path'

export type ProfileChannel = 'stable' | 'dev'

const STABLE_PROFILE_DIRECTORY_NAME = 'opencove'
const DEV_PROFILE_DIRECTORY_NAME = 'opencove-dev'

type ProfileEnvironment = Readonly<Record<string, string | undefined>>

function pathModuleFor(platform: NodeJS.Platform): typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix
}

function isTruthyEnv(rawValue: string | undefined): boolean {
  return rawValue === '1' || rawValue?.toLowerCase() === 'true'
}

/** The platform's per-user application data directory, identical to Electron's `appData`. */
export function resolveAppDataDirectory(
  platform: NodeJS.Platform,
  env: ProfileEnvironment,
  homedir: string,
): string {
  const platformPath = pathModuleFor(platform)

  if (platform === 'darwin') {
    return platformPath.join(homedir, 'Library', 'Application Support')
  }

  if (platform === 'win32') {
    return env.APPDATA || platformPath.join(homedir, 'AppData', 'Roaming')
  }

  return env.XDG_CONFIG_HOME || platformPath.join(homedir, '.config')
}

/**
 * The one rule that decides a channel's default profile; Desktop and the CLI both call it.
 * Stable is always `<appData>/opencove`. Dev is `<appData>/opencove-dev` unless the shared-profile
 * switch selects `opencove`, or `OPENCOVE_DEV_USER_DATA_DIR` names a directory.
 */
export function resolveDefaultProfileDirectory(options: {
  channel: ProfileChannel
  appDataDirectory: string
  env: ProfileEnvironment
  platform?: NodeJS.Platform
}): string {
  const platformPath = pathModuleFor(options.platform ?? process.platform)
  const stable = platformPath.join(options.appDataDirectory, STABLE_PROFILE_DIRECTORY_NAME)

  if (options.channel === 'stable') {
    return stable
  }

  if (isTruthyEnv(options.env.OPENCOVE_DEV_USE_SHARED_USER_DATA)) {
    return stable
  }

  const explicitDevDirectory = options.env.OPENCOVE_DEV_USER_DATA_DIR
  if (explicitDevDirectory) {
    return platformPath.resolve(explicitDevDirectory)
  }

  return platformPath.join(options.appDataDirectory, DEV_PROFILE_DIRECTORY_NAME)
}

/** Every profile a CLI may report on, stable first. */
export function knownProfileDirectories(
  appDataDirectory: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const platformPath = pathModuleFor(platform)
  return [STABLE_PROFILE_DIRECTORY_NAME, DEV_PROFILE_DIRECTORY_NAME].map(name =>
    platformPath.join(appDataDirectory, name),
  )
}
