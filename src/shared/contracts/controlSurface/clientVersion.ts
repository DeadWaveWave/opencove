import { version } from '../../../../package.json'

/**
 * The version of this program. Every client of a Worker sends it: in a header, in the query of a
 * browser event stream, which has no headers, or in the `hello` of a PTY stream. No Worker acts on
 * it yet; it lets one refuse a client that is too old from 0.10.0 on.
 */
export const OWN_VERSION: string = version
export const CLIENT_VERSION_QUERY = 'clientVersion'

export const CLIENT_VERSION_HEADERS: Readonly<Record<string, string>> = {
  'x-opencove-client-version': OWN_VERSION,
}

/** The `client` of a PTY stream `hello`. */
export function ptyStreamClient<Kind extends 'cli' | 'desktop' | 'web' | 'worker'>(kind: Kind) {
  return { kind, version: OWN_VERSION }
}
