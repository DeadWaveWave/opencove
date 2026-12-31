import { taskMutationAccessErrorPresentation } from './taskMutationAccessError'
import { taskClaimErrorPresentation } from './taskClaimError'
import { agentPromptErrorPresentation } from './agentPromptError'
import { agentSpawnErrorPresentation } from './agentSpawnError'
import { nodeParentErrorPresentation } from './nodeParentError'
import { newerDocumentErrorPresentation } from './newerDocumentError'
import { fileSystemErrorReasonMessage } from './filesystemError'
import { publicTerminalSpawnApplicationError } from './terminalSpawnErrorReasons'
import { initialPromptErrorPresentation } from './initialPromptFeedback'
import { workerTooOldMessage } from './workerTooOldError'
import type { AppErrorCode, AppErrorDescriptor, AppErrorParams } from '../contracts/dto'
import type { IpcInvokeResult } from '../contracts/ipc'

function createMessageMap(): Record<AppErrorCode, string> {
  return {
    'common.protocol_incompatible': 'Client and server protocol versions are incompatible.',
    'common.forbidden': 'This credential does not permit the operation.',
    'common.invalid_input': 'The request was invalid.',
    'plugin.operation_failed': 'Plugin operation failed.',
    'common.approved_path_required': 'The selected path is outside approved workspaces.',
    'common.unavailable': 'This feature is unavailable.',
    'common.unexpected': 'Something went wrong. Please try again.',
    'worker.external_owner_unreachable':
      'Another Worker owns this data directory but is unreachable or incompatible. Stop it explicitly before retrying.',
    'worker.stop_not_owned':
      'This Worker was started outside OpenCove Desktop. Stop it where it was started, for example with opencove worker stop.',
    'worker.unavailable': 'Worker is unavailable.',
    'worker.request_timeout': 'The Worker did not answer in time.',
    'endpoint.operation_in_progress': 'Another endpoint operation is already in progress.',
    'project.not_found': 'Project not found.',
    'space.not_found': 'Space not found.',
    'space.ambiguous': 'Space locator matched multiple spaces.',
    'agent.spawn_depth_limit': 'This runtime would exceed the maximum agent lineage depth of 3.',
    'agent.spawn_concurrency_limit':
      'This agent tree has reached its limit of 6 active or starting agent-created runtimes.',
    'node.parent_unavailable': 'The parent node could not be resolved.',
    'task.already_claimed': 'This task is already claimed.',
    'node.not_found': 'Node not found.',
    'node.unsupported_operation': 'This node operation is not supported.',
    'website.no_live_view': 'No OpenCove window is showing this website node. Nothing was changed.',
    'layout.would_overlap':
      'This change would make two sibling Spaces overlap. Nothing was changed.',
    'session.transcript_not_ready': 'Session transcript is not available yet.',
    'session.not_found': 'Session not found.',
    'control_surface.unauthorized': 'Unauthorized request.',
    'integration.github.unavailable': 'GitHub integration is unavailable.',
    'integration.github.resolve_failed': 'Unable to load pull request info.',
    'integration.github.action_failed': 'Unable to run pull request action.',
    'issue_report.prepare_failed': 'Unable to prepare the issue report.',
    'issue_report.open_failed': 'Unable to open the issue report.',
    'issue_report.show_file_failed': 'Unable to show the issue report file.',
    'workspace.select_directory_failed': 'Unable to open the directory picker.',
    'workspace.ensure_directory_failed': 'Unable to create the directory.',
    'workspace.copy_path_failed': 'Unable to copy the path.',
    'workspace.list_path_openers_failed': 'Unable to load available path openers.',
    'workspace.open_path_failed': 'Unable to open the path.',
    'workspace.open_target_failed': 'Unable to start the program.',
    'workspace.canvas_image_write_failed': 'Unable to save the canvas image.',
    'workspace.canvas_image_read_failed': 'Unable to load the canvas image.',
    'workspace.canvas_image_delete_failed': 'Unable to delete the canvas image.',
    'filesystem.create_directory_failed': 'Unable to create the directory.',
    'filesystem.read_file_bytes_failed': 'Unable to read the file.',
    'filesystem.read_file_text_failed': 'Unable to read the file.',
    'filesystem.write_file_text_failed': 'Unable to save the file.',
    'filesystem.copy_entry_failed': 'Unable to copy the file or folder.',
    'filesystem.move_entry_failed': 'Unable to move the file or folder.',
    'filesystem.rename_entry_failed': 'Unable to rename the file or folder.',
    'filesystem.delete_entry_failed': 'Unable to delete the file or folder.',
    'filesystem.read_directory_failed': 'Unable to load the directory.',
    'filesystem.stat_failed': 'Unable to read file details.',
    'worktree.api_unavailable':
      'Worktree API is unavailable. Please restart OpenCove and try again.',
    'worktree.git_unavailable': 'Git is unavailable. Install Git and restart OpenCove.',
    'worktree.not_a_git_repo': 'This directory is not a Git repository.',
    'worktree.list_branches_failed': 'Unable to load Git branches.',
    'worktree.list_worktrees_failed': 'Unable to load Git worktrees.',
    'worktree.status_summary_failed': 'Unable to load Git status.',
    'worktree.get_default_branch_failed': 'Unable to determine the default branch.',
    'worktree.repo_has_no_commits':
      'This Git repository has no commits yet. Create an initial commit to use worktrees.',
    'worktree.create_failed': 'Unable to create the worktree.',
    'worktree.remove_failed': 'Unable to archive the worktree.',
    'worktree.remove_uncommitted_changes':
      'This worktree has uncommitted changes. Commit or stash them before archiving.',
    'worktree.rename_branch_failed': 'Unable to rename the branch.',
    'worktree.remove_branch_cleanup_failed':
      'The worktree was archived, but the branch could not be deleted.',
    'worktree.remove_directory_cleanup_failed':
      'The worktree was archived, but the worktree directory could not be removed.',
    'terminal.spawn_failed': 'Unable to start the terminal.',
    'terminal.runtime_not_ready':
      'Terminal recovery is still in progress. Please wait a moment and try again.',
    'terminal.write_failed': 'Unable to write to the terminal.',
    'terminal.resize_failed': 'Unable to resize the terminal.',
    'terminal.kill_failed': 'Unable to close the terminal.',
    'terminal.attach_failed': 'Unable to attach the terminal session.',
    'terminal.detach_failed': 'Unable to detach the terminal session.',
    'terminal.snapshot_failed': 'Unable to read terminal output.',
    'agent.blocked': 'The agent is waiting for input.',
    'agent.delivery_unsettled':
      'A previous delivery is unresolved. Check its delivery status; never resend.',
    'agent.busy': 'The agent is busy.',
    'agent.state_unknown': 'Agent readiness is not established.',
    'agent.not_running': 'The agent is not running.',
    'agent.prompt_unsupported': 'Prompt delivery is unsupported.',
    'agent.prompt_interrupted':
      'Text may have reached the terminal; Enter was not sent by this operation; inspect before retrying.',
    'agent.prompt_stalled':
      'Submission was not observed; do not resend; check the agent before retrying.',
    'agent.prompt_timeout': 'Prompt delivery deadline expired before any write.',
    'agent.list_models_failed': 'Unable to load models for this provider.',
    'agent.install_failed': 'Unable to install this agent provider.',
    'agent.managed_launch_rejected':
      'This agent session has changed or cannot be resumed. Refresh the workspace and try again.',
    'agent.managed_launch_commit_failed':
      'The agent launch could not be confirmed. Check the session before trying again.',
    'agent.launch_failed': 'Unable to start the agent.',
    'agent.final_message_unavailable': 'No retained hook message is available for this turn.',
    'agent.read_last_message_failed': 'Unable to read the last agent message.',
    'agent.resume_session_resolve_failed': 'Unable to resolve the previous agent session.',
    'persistence.unavailable': 'Storage is unavailable; changes will not be saved.',
    'persistence.saved_by_newer_version':
      'This workspace was saved by a newer OpenCove. Update OpenCove to open it. Nothing was changed.',
    'persistence.quota_exceeded': 'Storage quota was exceeded.',
    'persistence.payload_too_large': 'Workspace state is too large to save.',
    'persistence.io_failed': 'Unable to save data to storage.',
    'persistence.owned_node_identity_conflict':
      'This agent has changed. Refresh the workspace and try again.',
    'persistence.invalid_state': 'The workspace state could not be saved.',
    'persistence.invalid_node_id': 'The terminal history could not be saved.',
    'update.get_state_failed': 'Unable to read the update status.',
    'update.configure_failed': 'Unable to apply update settings.',
    'update.check_failed': 'Unable to check for updates.',
    'update.download_failed': 'Unable to download the update.',
    'update.install_failed': 'Unable to install the update.',
    'release_notes.get_current_failed': 'Unable to load release notes.',
  }
}

const APP_ERROR_MESSAGES = createMessageMap()

function normalizeDebugMessage(error: unknown): string | undefined {
  if (error instanceof OpenCoveAppError) {
    return error.debugMessage
  }

  if (error instanceof Error) {
    return error.message.length > 0 ? `${error.name}: ${error.message}` : error.name
  }

  if (typeof error === 'string') {
    return error.length > 0 ? error : undefined
  }

  return undefined
}

export function createAppErrorDescriptor(
  code: AppErrorCode,
  options: {
    params?: AppErrorParams
    details?: unknown
    debugMessage?: string
  } = {},
): AppErrorDescriptor {
  return {
    code,
    ...(options.params ? { params: options.params } : {}),
    ...(options.details !== undefined ? { details: options.details } : {}),
    ...(options.debugMessage ? { debugMessage: options.debugMessage } : {}),
  }
}

export function isAppErrorDescriptor(value: unknown): value is AppErrorDescriptor {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Record<string, unknown>
  return typeof record.code === 'string' && Object.hasOwn(APP_ERROR_MESSAGES, record.code)
}

export class OpenCoveAppError extends Error {
  public readonly code: AppErrorCode
  public readonly params: AppErrorParams | undefined
  public readonly details: unknown | undefined
  public readonly debugMessage: string | undefined

  public constructor(descriptor: AppErrorDescriptor) {
    super(formatAppErrorMessage(descriptor))
    this.name = 'OpenCoveAppError'
    this.code = descriptor.code
    this.params = descriptor.params
    this.details = descriptor.details
    this.debugMessage = descriptor.debugMessage
  }

  public toDescriptor(): AppErrorDescriptor {
    return createAppErrorDescriptor(this.code, {
      params: this.params,
      details: this.details,
      debugMessage: this.debugMessage,
    })
  }
}

export function createAppError(
  codeOrDescriptor: AppErrorCode | AppErrorDescriptor,
  options: {
    params?: AppErrorParams
    details?: unknown
    debugMessage?: string
  } = {},
): OpenCoveAppError {
  const descriptor =
    typeof codeOrDescriptor === 'string'
      ? createAppErrorDescriptor(codeOrDescriptor, options)
      : codeOrDescriptor

  return new OpenCoveAppError(descriptor)
}

export function toAppErrorDescriptor(
  error: unknown,
  fallbackCode: AppErrorCode = 'common.unexpected',
): AppErrorDescriptor {
  if (error instanceof OpenCoveAppError) {
    return error.toDescriptor()
  }

  if (isAppErrorDescriptor(error)) {
    return error
  }

  return createAppErrorDescriptor(fallbackCode, {
    debugMessage: normalizeDebugMessage(error),
  })
}

export function formatAppErrorMessage(error: AppErrorDescriptor | OpenCoveAppError): string {
  const descriptor = error instanceof OpenCoveAppError ? error.toDescriptor() : error
  const initialPrompt = initialPromptErrorPresentation(descriptor)
  if (initialPrompt) {
    return `${initialPrompt.message} ${initialPrompt.hint}`
  }
  const spawnApplication = publicTerminalSpawnApplicationError(descriptor)
  if (spawnApplication) {
    return spawnApplication.debugMessage
  }
  const prompt = agentPromptErrorPresentation(descriptor)
  if (prompt) {
    return prompt.message
  }
  const spawn = agentSpawnErrorPresentation(descriptor)
  if (spawn) {
    return `${spawn.message} ${spawn.hint}`
  }
  const taskAccess = taskMutationAccessErrorPresentation(descriptor)
  if (taskAccess) {
    return taskAccess.message
  }
  const claim = taskClaimErrorPresentation(descriptor)
  if (claim) {
    return claim.message
  }
  const parent = nodeParentErrorPresentation(descriptor)
  if (parent) {
    return parent.message
  }
  const workerTooOld = workerTooOldMessage(descriptor)
  if (workerTooOld) {
    return workerTooOld
  }
  const newerDocument = newerDocumentErrorPresentation(descriptor)
  if (newerDocument) {
    return newerDocument.message
  }
  const message = APP_ERROR_MESSAGES[descriptor.code] ?? APP_ERROR_MESSAGES['common.unexpected']
  if (descriptor.code.startsWith('filesystem.')) {
    const reason = fileSystemErrorReasonMessage(descriptor.params?.reason)
    return reason ? `${message} ${reason}` : message
  }
  return message
}

export function getAppErrorDebugMessage(
  error: AppErrorDescriptor | OpenCoveAppError | Error | string | null | undefined,
): string | undefined {
  if (!error) {
    return undefined
  }

  if (error instanceof OpenCoveAppError) {
    return error.debugMessage
  }

  if (isAppErrorDescriptor(error)) {
    return error.debugMessage
  }

  return normalizeDebugMessage(error)
}

export function isIpcInvokeResult<T>(value: unknown): value is IpcInvokeResult<T> {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Record<string, unknown>
  return record.__opencoveIpcEnvelope === true && typeof record.ok === 'boolean'
}
