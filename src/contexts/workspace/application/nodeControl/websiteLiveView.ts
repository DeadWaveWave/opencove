import type {
  WebsiteLiveViewAction,
  WebsiteControlInput,
  WebsiteLiveViewResult,
  WebsiteNavigateInput,
} from '../../../../shared/contracts/dto'
import type { WindowIntentReport } from '../../../../shared/contracts/dto/windowIntent'
import { createAppError } from '../../../../shared/errors/appError'
import { resolveWebsiteNavigationUrl } from '../../../../shared/utils/websiteUrl'
import { requireNodeControlState, type NodeControlAppStateStore } from './nodeControlState'
import { findNodeForNodeControl } from './nodeDtos'
import { updateNodeForNodeControl } from './nodeControlUpdate'

const NO_LIVE_VIEW_WARNING = 'no_live_view'
const LIVE_VIEW_FAILED_WARNING = 'live_view_failed'
const SAVED_ADDRESS_NOTE =
  'No OpenCove window shows this page now; the saved address loads when the node is next shown in an OpenCove window.'

/** A live-view intent for the connected windows; the Worker adds the request id. */
export interface WebsiteLiveViewIntent {
  revision: number
  nodeId: string
  action: WebsiteLiveViewAction
  url: string | null
  createdAt: string
}

interface WebsiteLiveViewDeps {
  store: NodeControlAppStateStore
  /**
   * Sends the intent to every connected window and resolves with what the windows that hold a
   * live page for the node reported doing, within a bounded wait.
   */
  dispatch: (intent: WebsiteLiveViewIntent) => Promise<WindowIntentReport>
  now: Date
  assertActive?: () => void
}

function summarize(report: WindowIntentReport): {
  applied: number
  failures: string[]
} {
  return {
    applied: report.outcomes.filter(outcome => outcome.ok).length,
    failures: report.outcomes.flatMap(outcome => (outcome.ok ? [] : [outcome.message])),
  }
}

async function readWebsiteNode(store: NodeControlAppStateStore, nodeId: string) {
  const revision = await store.readAppStateRevision()
  const state = requireNodeControlState(await store.readAppState())
  const matched = findNodeForNodeControl(state.workspaces, nodeId)
  if (!matched) {
    throw createAppError('node.not_found')
  }
  if (matched.node.kind !== 'website') {
    throw createAppError('node.unsupported_operation', {
      debugMessage: `Node "${nodeId}" is ${matched.node.kind}, not a website. Nothing was changed.`,
      details: { next: [`opencove website list --project ${matched.workspace.id}`] },
    })
  }
  const data =
    matched.node.task && typeof matched.node.task === 'object'
      ? (matched.node.task as Record<string, unknown>)
      : {}
  return {
    revision,
    id: matched.node.id,
    title: matched.node.title,
    url: typeof data.url === 'string' ? data.url : '',
  }
}

/**
 * Writes the address to the node document first, so the document stays the durable truth and a
 * client that is not connected opens the new address later, then tells connected clients.
 */
export async function navigateWebsiteForNodeControl(
  deps: WebsiteLiveViewDeps & { input: WebsiteNavigateInput },
): Promise<WebsiteLiveViewResult> {
  const resolved = resolveWebsiteNavigationUrl(deps.input.url)
  if (!resolved.url) {
    throw createAppError('common.invalid_input', {
      debugMessage: `${resolved.error ?? 'Invalid website URL.'} Nothing was changed.`,
    })
  }
  const url = resolved.url
  const before = await readWebsiteNode(deps.store, deps.input.nodeId)
  const changed = before.url !== url
  const revision = changed
    ? (
        await updateNodeForNodeControl({
          store: deps.store,
          input: { nodeId: before.id, kind: 'website', data: { url } },
          assertActive: deps.assertActive,
        })
      ).revision
    : before.revision
  deps.assertActive?.()
  const { applied, failures } = summarize(
    await deps.dispatch({
      revision,
      nodeId: before.id,
      action: 'navigate',
      url,
      createdAt: deps.now.toISOString(),
    }),
  )
  return {
    changed,
    revision,
    node: { id: before.id, title: before.title, url },
    applied,
    warnings: [
      ...(applied === 0 ? [NO_LIVE_VIEW_WARNING] : []),
      ...(failures.length > 0 ? [LIVE_VIEW_FAILED_WARNING] : []),
    ],
    ...(applied === 0 ? { notes: [SAVED_ADDRESS_NOTE] } : {}),
  }
}

/** Reload, back, forward and stop exist only in a live page, so they need a window that shows one. */
export async function controlWebsiteForNodeControl(
  deps: WebsiteLiveViewDeps & { input: WebsiteControlInput },
): Promise<WebsiteLiveViewResult> {
  const node = await readWebsiteNode(deps.store, deps.input.nodeId)
  deps.assertActive?.()
  const { applied, failures } = summarize(
    await deps.dispatch({
      revision: node.revision,
      nodeId: node.id,
      action: deps.input.action,
      url: null,
      createdAt: deps.now.toISOString(),
    }),
  )
  if (applied === 0) {
    const verb =
      deps.input.action === 'back' || deps.input.action === 'forward'
        ? `go ${deps.input.action}`
        : deps.input.action
    throw createAppError('website.no_live_view', {
      debugMessage:
        failures.length > 0
          ? `The OpenCove window showing website node "${node.id}" could not ${verb}: ${failures[0]} Nothing was changed.`
          : `No OpenCove window shows website node "${node.id}" now, so there is no page to ${verb}. Nothing was changed. The saved address loads when the node is next shown in an OpenCove window.`,
      details: { reason: failures.length > 0 ? 'live_view_failed' : 'no_live_view' },
    })
  }
  return {
    changed: false,
    revision: node.revision,
    node: { id: node.id, title: node.title, url: node.url },
    applied,
    warnings: failures.length > 0 ? [LIVE_VIEW_FAILED_WARNING] : [],
  }
}
