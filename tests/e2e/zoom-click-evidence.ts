import type { Page } from '@playwright/test'

/** Greppable prefix of the line a failed zoom-out step prints into the job log (#929). */
export const ZOOM_EVIDENCE_PREFIX = '[opencove-e2e-zoom-evidence] '

const EVIDENCE_KEY = '__opencoveZoomClickEvidence'
const EVENT_LIMIT = 60

type ZoomEvidence = { events: string[]; snapshot: () => Record<string, unknown> }

/**
 * Starts recording, inside the page, what the canvas does with each zoom control click: the
 * pointer and click events that reach a control (and whether it was enabled and attached), every
 * transform written to the viewport, and a viewport element that replaces the one seen before.
 * Each entry carries d3's own zoom (`__zoom.k` on the zoom pane), so a click that zoomed d3 but not
 * the viewport, a click that never arrived and a remounted canvas read differently.
 */
export async function startZoomClickEvidence(page: Page): Promise<void> {
  await page.evaluate(
    ({ key, limit }) => {
      const w = window as unknown as Record<string, unknown>
      if (w[key]) {
        return
      }
      const startedAt = performance.now()
      const events: string[] = []
      const push = (entry: string): void => {
        events.push(`${Math.round(performance.now() - startedAt)}ms ${entry}`)
        events.splice(0, Math.max(0, events.length - limit))
      }
      const d3Zoom = (): number | null =>
        (document.querySelector('.react-flow__renderer') as { __zoom?: { k: number } } | null)
          ?.__zoom?.k ?? null
      let sequence = 0
      let viewport: HTMLElement | null = null
      const styleObserver = new MutationObserver(() => {
        push(`transform ${viewport?.style.transform} d3=${d3Zoom()} viewport=${sequence}`)
      })
      const adoptViewport = (): void => {
        const next = document.querySelector<HTMLElement>('.react-flow__viewport')
        if (next === viewport) {
          return
        }
        sequence += 1
        if (viewport) {
          push(`viewport replaced by #${sequence} old-attached=${viewport.isConnected}`)
        }
        viewport = next
        styleObserver.disconnect()
        if (viewport) {
          styleObserver.observe(viewport, { attributes: true, attributeFilter: ['style'] })
        }
      }
      adoptViewport()
      new MutationObserver(adoptViewport).observe(document.body, { subtree: true, childList: true })
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        window.addEventListener(
          type,
          event => {
            const target = event.target instanceof Element ? event.target : null
            const button = target?.closest<HTMLButtonElement>('.react-flow__controls button')
            if (button) {
              push(
                `${type} ${button.className.replace('react-flow__controls-button ', '')} disabled=${button.disabled} attached=${button.isConnected} d3=${d3Zoom()}`,
              )
            }
          },
          true,
        )
      }
      const snapshot = (): Record<string, unknown> => {
        const button = document.querySelector<HTMLButtonElement>('.react-flow__controls-zoomout')
        const rect = button?.getBoundingClientRect()
        const top = rect
          ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          : null
        return {
          transform: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform,
          d3: d3Zoom(),
          viewport: sequence,
          zoomOutDisabled: button?.disabled ?? null,
          zoomOutOnTop: top === button || (top !== null && button?.contains(top) === true),
          overview: document
            .querySelector('.workspace-canvas')
            ?.getAttribute('data-cove-space-overview'),
        }
      }
      w[key] = { events, snapshot } satisfies ZoomEvidence
    },
    { key: EVIDENCE_KEY, limit: EVENT_LIMIT },
  )
}

/** The evidence as one line; `recorder: false` when the page has none (it reloaded or closed). */
export async function readZoomClickEvidenceLine(page: Page): Promise<string> {
  const evidence = await page
    .evaluate(key => {
      const recorder = (window as unknown as Record<string, ZoomEvidence | undefined>)[key]
      return recorder ? { events: recorder.events, now: recorder.snapshot() } : null
    }, EVIDENCE_KEY)
    .catch((error: unknown) => ({ unreadable: String(error) }))
  return `${ZOOM_EVIDENCE_PREFIX}${JSON.stringify(evidence ?? { recorder: false })}`
}
