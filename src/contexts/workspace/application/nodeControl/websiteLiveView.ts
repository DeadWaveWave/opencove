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
const OUTCOME_UNKNOWN_WARNING = 'live_view_outcome_unknown'
const SAVED_ADDRESS_NOTE =
  'No OpenCove window shows this page now; the saved address loads when the node is next shown in an OpenCove window.'
const OUTCOME_UNKNOWN_NOTE =
  'An OpenCove window showing this page took the request but did not report in time; the page may already have acted.'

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
  /** Windows that claimed the request but did not report an outcome in time. */
  unknown: number
  /** Connected windows were asked: one of them can bring the node into view. */
  windowsConnected: boolean
} {
  return {
    applied: report.outcomes.filter(outcome => outcome.ok).length,
    failures: report.outcomes.flatMap(outcome => (outcome.ok ? [] : [outcome.message])),
    unknown: report.claimed - report.outcomes.length,
    windowsConnected: report.notified > 0,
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
  const { applied, failures, unknown } = summarize(
    await deps.dispatch({
      revision,
      nodeId: before.id,
      action: 'navigate',
      url,
      createdAt: deps.now.toISOString(),
    }),
  )
  const noLiveView = applied === 0 && unknown === 0
  return {
    changed,
    revision,
    node: { id: before.id, title: before.title, url },
    applied,
    warnings: [
      ...(noLiveView ? [NO_LIVE_VIEW_WARNING] : []),
      ...(unknown > 0 ? [OUTCOME_UNKNOWN_WARNING] : []),
      ...(failures.length > 0 ? [LIVE_VIEW_FAILED_WARNING] : []),
    ],
    ...(noLiveView ? { notes: [SAVED_ADDRESS_NOTE] } : {}),
    ...(unknown > 0 && applied === 0 ? { notes: [OUTCOME_UNKNOWN_NOTE] } : {}),
  }
}

/** Reload, back, forward and stop exist only in a live page, so they need a window that shows one. */
export async function controlWebsiteForNodeControl(
  deps: WebsiteLiveViewDeps & { input: WebsiteControlInput },
): Promise<WebsiteLiveViewResult> {
  const node = await readWebsiteNode(deps.store, deps.input.nodeId)
  deps.assertActive?.()
  const { applied, failures, unknown, windowsConnected } = summarize(
    await deps.dispatch({
      revision: node.revision,
      nodeId: node.id,
      action: deps.input.action,
      url: null,
      createdAt: deps.now.toISOString(),
    }),
  )
  if (applied === 0 && unknown === 0) {
    const verb =
      deps.input.action === 'back' || deps.input.action === 'forward'
        ? `go ${deps.input.action}`
        : deps.input.action
    if (failures.length > 0) {
      throw createAppError('website.no_live_view', {
        debugMessage: `The OpenCove window showing website node "${node.id}" could not ${verb}: ${failures[0]} Nothing was changed.`,
        details: { reason: 'live_view_failed' },
      })
    }
    // canvas focus needs a connected window; with none, no command can bring the page up.
    throw createAppError('website.no_live_view', {
      debugMessage: `No OpenCove window is showing website node "${node.id}", so there is no page to ${verb}. Nothing was changed. It loads fresh the next time it is shown.`,
      details: {
        reason: 'no_live_view',
        ...(windowsConnected ? { next: [`opencove canvas focus node --node ${node.id}`] } : {}),
      },
    })
  }
  return {
    changed: false,
    revision: node.revision,
    node: { id: node.id, title: node.title, url: node.url },
    applied,
    warnings: [
      ...(unknown > 0 ? [OUTCOME_UNKNOWN_WARNING] : []),
      ...(failures.length > 0 ? [LIVE_VIEW_FAILED_WARNING] : []),
    ],
    ...(unknown > 0 && applied === 0 ? { notes: [OUTCOME_UNKNOWN_NOTE] } : {}),
  }
}
