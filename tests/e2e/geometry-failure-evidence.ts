import type { Page } from '@playwright/test'

/** Greppable prefix of the one evidence line a run prints into the job log (#900). */
export const GEOMETRY_EVIDENCE_PREFIX = '[opencove-e2e-geometry-evidence] '
export const RESIZE_LOG_TAG = '[opencove-pty-resize]'
export const RESIZE_LOG_LIMIT = 80

export type GeometryEvidenceHistory = {
  /** Every distinct failure record the coordinator held, with ms since the observer started. */
  failures: Array<{ atMs: number; record: unknown }>
  /** Each change of the "Terminal size could not be confirmed" notice; `text: null` = gone. */
  notice: Array<{ atMs: number; text: string | null }>
}

/** Main's resize log lines (stderr, `OPENCOVE_TERMINAL_DIAGNOSTICS=1`), last `limit` of them. */
export function selectResizeLogLines(output: string, limit = RESIZE_LOG_LIMIT): string[] {
  return output
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.includes(RESIZE_LOG_TAG))
    .slice(-limit)
}

export function buildGeometryEvidenceLine(input: {
  history: GeometryEvidenceHistory | null
  mainOutput: string
}): string {
  const failures = input.history?.failures ?? []
  const failed = input.history ? failures.length > 0 : null
  return `${GEOMETRY_EVIDENCE_PREFIX}${JSON.stringify({
    failed,
    failures,
    notice: input.history?.notice ?? [],
    resizeLines: failed ? selectResizeLogLines(input.mainOutput) : [],
  })}`
}

const HISTORY_KEY = '__opencoveGeometryEvidence'

/**
 * Starts recording, inside the page, every failure record and notice change from now on.
 * A 20 ms interval reads the coordinator's record (which it clears on the next good commit); a
 * MutationObserver catches notice changes between ticks. A failure that heals in under 20 ms
 * without touching the DOM is missed.
 */
export async function startGeometryEvidenceObserver(page: Page): Promise<void> {
  await page.evaluate(key => {
    const w = window as unknown as Record<string, unknown>
    if (w[key]) {
      return
    }
    const startedAt = performance.now()
    const history: GeometryEvidenceHistory = { failures: [], notice: [] }
    w[key] = history
    const seen = new Set<string>()
    let lastNotice: string | null = null
    const sample = (): void => {
      const atMs = Math.round(performance.now() - startedAt)
      const node = document.querySelector('.terminal-node')
      const id =
        node?.closest('.react-flow__node')?.getAttribute('data-id') ??
        node?.closest('[data-id]')?.getAttribute('data-id') ??
        ''
      const api = (
        window as unknown as {
          __opencoveTerminalSelectionTestApi?: { getGeometryFailure?: (id: string) => unknown }
        }
      ).__opencoveTerminalSelectionTestApi
      const record = id ? (api?.getGeometryFailure?.(id) ?? null) : null
      if (record) {
        const signature = JSON.stringify(record)
        if (!seen.has(signature)) {
          seen.add(signature)
          history.failures.push({ atMs, record })
        }
      }
      const notice =
        document.querySelector('[data-testid="terminal-geometry-feedback"]')?.textContent ?? null
      if (notice !== lastNotice) {
        lastNotice = notice
        history.notice.push({ atMs, text: notice })
      }
    }
    setInterval(sample, 20)
    new MutationObserver(sample).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    sample()
  }, HISTORY_KEY)
}

export async function readGeometryEvidenceHistory(
  page: Page,
): Promise<GeometryEvidenceHistory | null> {
  return await page
    .evaluate(
      key =>
        (window as unknown as Record<string, GeometryEvidenceHistory | undefined>)[key] ?? null,
      HISTORY_KEY,
    )
    .catch(() => null)
}
