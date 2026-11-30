import type { ProfileChannel } from '../../shared/runtime/profileDirectories'
import { createNodeCliIo } from './core/io'
import type { CliIo } from './core/io'

/** A source checkout is the development channel; installed and standalone CLIs are stable. */
export function channelForRuntimeKind(kind: string): ProfileChannel {
  return kind === 'source' ? 'dev' : 'stable'
}

/**
 * The runtime is resolved only when a command needs the default profile, so help and commands that
 * never need one keep working in a directory layout the runtime resolver rejects.
 */
export function createCliIoForRuntime(resolveRuntime: () => { kind: string }): CliIo {
  return createNodeCliIo({ channel: () => channelForRuntimeKind(resolveRuntime().kind) })
}
