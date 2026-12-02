// A minimal GitHub REST client: JSON in and out, an error class that carries the status and the
// error codes, and a retry for a 5xx, a 429 or a network error.
const MAX_ATTEMPTS = 3
const RETRY_DELAYS_MS = [1000, 4000]

export class ApiError extends Error {
  constructor(message, status, codes = []) {
    super(message)
    this.status = status
    this.codes = codes
  }
}

export const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createApi({ fetchImpl, apiUrl, token, sleep }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  async function attempt(method, path, body) {
    const response = await fetchImpl(`${apiUrl}${path}`, {
      method,
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) {
      let detail = {}
      try {
        detail = (await response.json()) ?? {}
      } catch {
        // The status is enough.
      }
      const codes = (detail.errors ?? []).map(error => error?.code).filter(Boolean)
      throw new ApiError(
        `${method} ${path} failed with ${response.status} ${detail.message ?? ''}`.trim(),
        response.status,
        codes,
      )
    }
    try {
      return await response.json()
    } catch (error) {
      // A write that succeeded may answer with an empty body (rerun-failed-jobs does). It must not
      // be taken for a network error and sent again.
      if (method !== 'GET') {
        return {}
      }
      throw error
    }
  }

  // A 5xx, a 429 or a network error on a GET is tried again, up to three attempts in all. A write
  // is sent once: when it took effect and the answer was lost, a second one would be refused or
  // would do the thing twice (a second issue, a second re-run).
  return async (method, path, body) => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await attempt(method, path, body)
      } catch (error) {
        const transient =
          method === 'GET' &&
          (!(error instanceof ApiError) || error.status >= 500 || error.status === 429)
        if (!transient || tries >= MAX_ATTEMPTS) {
          throw error
        }
        await sleep(RETRY_DELAYS_MS[tries - 1] ?? 4000)
      }
    }
  }
}
