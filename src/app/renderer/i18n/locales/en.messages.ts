import { agentSpawnPresentations } from '../../../../shared/errors/agentSpawnError'
import { initialPromptPresentations as prompts } from '../../../../shared/errors/initialPromptFeedback'
export const enMessages = {
  taskAgentAccess: 'You can claim or release tasks only for your own agents or agents you started.',
  taskAgentAccessHint:
    'Choose your own agent or one you started, or ask the user to assign the task.',
  taskAlreadyClaimed: 'This task is already claimed by {{holder}}.',
  taskAlreadyClaimedHint: 'Choose another task, or ask the holder or user to release this task.',
  initialPromptCommandToken: prompts.command_token.message,
  initialPromptCommandTokenHint: prompts.command_token.hint,
  initialPromptCommandPrefix: prompts.provider_command_prefix.message,
  initialPromptCommandPrefixHint: prompts.provider_command_prefix.hint,
  initialPromptExitWord: prompts.provider_exit_word.message,
  initialPromptExitWordHint: prompts.provider_exit_word.hint,
  initialPromptFileReference: prompts.unverified_file_reference.message,
  initialPromptFileReferenceHint: prompts.unverified_file_reference.hint,
  initialPromptSkillReference: prompts.provider_skill_reference.message,
  initialPromptSkillReferenceHint: prompts.provider_skill_reference.hint,
  initialPromptLeadingDash: prompts.leading_dash.message,
  initialPromptLeadingDashHint: prompts.leading_dash.hint,
  initialPromptNul: prompts.nul.message,
  initialPromptNulHint: prompts.nul.hint,
  initialPromptContainsNul:
    'This prompt contains a null character. Remove it and try again. Your text has been kept.',
  invalidSpawnArguments:
    'The launch settings contain a null character. Remove null characters and try again.',
  wslArgumentsUnsupported:
    'WSL cannot use these launch settings. Choose a distribution name without spaces or quotes, and paths without quotes.',
  workerRequestTimedOut:
    'The Worker did not answer in time. Try again, or check the connection to it.',
  workerRequestOutcomeUnknown:
    'The Worker did not answer in time. The change may have been made: check before you repeat it.',
  changeOutcomeUnknown:
    'OpenCove got no clear answer. The change may have been made: check before you repeat it.',
  workerTooOld:
    'The Worker {{worker}} runs OpenCove {{workerVersion}}. This is OpenCove {{ownVersion}}, which works with {{oldestVersion}} and later, so it gave that Worker no work. Sessions that run there go on, but you can reach them again only after that Worker is updated, or with the older app. To update it, install OpenCove {{ownVersion}} where it runs and restart it; this ends the programs that run in it.',
  workerTooOldHere:
    'The Worker on this computer runs OpenCove {{workerVersion}}. This is OpenCove {{ownVersion}}, which works with {{oldestVersion}} and later, so it gave that Worker no work. Sessions that run there go on, but you can reach them again only after that Worker is updated, or with the older app. To update it, stop it (run opencove worker stop, or quit the app that started it) and start OpenCove {{ownVersion}} again; this ends the programs that run in it.',
  workerVersionUnknown: '(unknown version)',
  fileTooLargeToRead: 'This file is too large to open here.',
  spaceOutsideWorkerMount:
    "This Space's folder is outside the Worker's mounted folder, so terminals and agents can't start in it. Add a mount for it on the Worker, or move the Space into a mounted folder.",
  directoryOutsideWorkerMount:
    "This folder is outside the Worker's mounted folder, so terminals and agents can't start in it here. Start a new window, or add the folder to the project as a location, and move this one out if it is in a Space.",
  directoryOutsideLocalMount:
    "This folder is outside the mounted folder on this computer, so terminals and agents can't start in it here. Start a new window, or move this one out of the Space.",
  invalidSpawnEnvironment:
    'The launch environment contains a null character. Remove null characters from environment variable names and values, then try again.',
  initialPromptUnsupported:
    'This prompt could run a provider command instead of starting a conversation. Rephrase the task, or open a blank session and enter provider controls there. Your text has been kept.',
  agentSpawnDepth: agentSpawnPresentations.agentSpawnDepth.message,
  agentSpawnDepthHint: agentSpawnPresentations.agentSpawnDepth.hint,
  agentSpawnConcurrency: agentSpawnPresentations.agentSpawnConcurrency.message,
  agentSpawnConcurrencyHint: agentSpawnPresentations.agentSpawnConcurrency.hint,
  agentSpawnRoute: agentSpawnPresentations.agentSpawnRoute.message,
  agentSpawnRouteHint: agentSpawnPresentations.agentSpawnRoute.hint,
  agentSpawnCaller: agentSpawnPresentations.agentSpawnCaller.message,
  agentSpawnCallerHint: agentSpawnPresentations.agentSpawnCaller.hint,
  agentSpawnBinding: agentSpawnPresentations.agentSpawnBinding.message,
  agentSpawnBindingHint: agentSpawnPresentations.agentSpawnBinding.hint,
  agentSpawnRemote: agentSpawnPresentations.agentSpawnRemote.message,
  agentSpawnRemoteHint: agentSpawnPresentations.agentSpawnRemote.hint,
  agentSpawnAccounting: agentSpawnPresentations.agentSpawnAccounting.message,
  agentSpawnAccountingHint: agentSpawnPresentations.agentSpawnAccounting.hint,
  agentSpawnCapability: agentSpawnPresentations.agentSpawnCapability.message,
  agentSpawnCapabilityHint: agentSpawnPresentations.agentSpawnCapability.hint,
  managedAgentClearSaveUnconfirmed:
    'The latest Claude conversation could not be confirmed. Try resuming again before closing this agent.',
  managedAgentClientUpgradeRequired:
    'Update OpenCove and reload this window before controlling this agent.',
  // @compat managed-claude-paused-worker
  managedAgentWritesDisabled:
    'Managed Claude restarts and saving new resume targets are paused. Existing saved targets remain protected. Ask the Worker administrator to enable updates.',
  workerConnectionRetry: 'Retry connection',
  newerDocumentWindowType:
    'This workspace was saved by a newer OpenCove (unknown window type: {{name}}). Update OpenCove to open it. Nothing was changed.',
  newerDocumentAgent:
    'This workspace was saved by a newer OpenCove (unknown agent: {{name}}). Update OpenCove to open it. Nothing was changed.',
  newerDocumentOnCanvas:
    'Changes you make here are not saved. A newer OpenCove saved something in this workspace that this version does not know ({{name}}). Update OpenCove to go on.',
  managedAgentChanged: 'This agent has changed. Refresh the workspace and try again.',
  managedAgentDirectoryConflict:
    'This agent belongs to a different folder. Keep its current folder or start a new agent.',
  managedAgentLaunchUncertain:
    'The agent launch could not be confirmed. Check the session before trying again.',
  managedAgentResumeUnavailable:
    'This conversation cannot be resumed yet. Select a saved session or start a new conversation.',
  nodeNoParent: 'This node was started by the user, so it has no parent agent.',
  nodeNoParentHint:
    'Use "opencove agent list" to choose a recipient, or report your findings to the user.',
  nodeParentDeleted: 'The agent that created this node has been deleted.',
  nodeParentDeletedHint:
    'Use "opencove agent list" to choose another recipient, or leave your findings in a shared note.',
  nodeParentIdentityMismatch: 'The current terminal identity does not match its OpenCove session.',
  nodeParentIdentityMismatchHint:
    'Open a new OpenCove terminal and run "opencove whoami" before choosing a recipient.',
  nodeParentIdentityRequired: '@parent works only inside an OpenCove terminal.',
  nodeParentIdentityRequiredHint:
    'Run this command inside OpenCove, or replace @parent with a node ID from "opencove node list".',
  nodeParentUnavailable: 'The parent node could not be resolved.',
  nodeParentUnavailableHint:
    'Run "opencove node get --node @self" to inspect your lineage, then choose a recipient with "opencove node list".',
  agentLaunchFailed: 'Agent launch failed: {{message}}',
  agentResumeFailed: 'Agent resume failed: {{message}}',
  terminalAgentReexecFailed: 'Failed to restart the agent in this terminal: {{message}}',
  terminalAgentReexecTimeout:
    'The agent did not return to the terminal prompt, so no command was entered.',
  terminalLaunchFailed: 'Terminal launch failed: {{message}}',
  fallbackTerminalFailed: 'Fallback terminal launch also failed: {{message}}',
  agentPromptRequired: 'Agent prompt cannot be empty.',
  taskRequirementRequired: 'Task requirement cannot be empty.',
  taskCreateFailed: 'Failed to create task: {{message}}',
  taskUpdateFailed: 'Failed to update task: {{message}}',
  taskTitleRequired: 'Enter a task title.',
  taskPromptTemplateNameRequired: 'Template name cannot be empty.',
  taskPromptTemplateContentRequired: 'Template content cannot be empty.',
  taskPromptTemplateNameTaken: 'A template with this name already exists.',
  taskPromptTemplateProjectUnavailable: 'Project templates are unavailable.',
  taskLinkedAgentWindowOpen: 'Close the currently linked agent window before continuing.',
  taskResumeSessionMissing:
    'This agent record does not have a verified resumeSessionId, so it cannot resume.',
  agentSessionSwitchIncomplete: 'The agent did not open that session.',
  resumeSessionMissing: 'This agent does not have a verified resumeSessionId yet.',
  noTerminalSlotNearby:
    'No room nearby in the current view. Move or close some terminal windows first.',
  noWindowSlotOnRight:
    'No room to the right of the current agent. Move or close some windows first.',
  noWindowSlotNearby: 'No room nearby in the current view. Move or close some windows first.',
  arrangeAllSkippedSpaces_one: 'Skipped {{count}} space: not enough room to arrange.',
  arrangeAllSkippedSpaces_other: 'Skipped {{count}} spaces: not enough room to arrange.',
  arrangeSpaceNoRoom: 'Not enough room to arrange this space. Resize the space and try again.',
  noteToTaskRequiresContent: 'Cannot convert an empty note into a task.',
  noteMarkdownSaved: 'Saved {{fileName}}.',
  noteMarkdownDownloadStarted: 'Download started for {{fileName}}.',
  noteMarkdownDownloadFailed: 'Failed to download note: {{message}}',
  agentLastMessageUnavailable:
    'The current agent is unavailable, so the last message cannot be copied.',
  agentLastMessageStartedAtMissing:
    'The current agent is missing its session start time, so the last message cannot be copied.',
  agentLastMessageEmpty: 'The current agent does not have a last message to copy yet.',
  agentLastMessageCopied: 'The last agent message was copied.',
  agentLastMessageCopyFailed: 'Failed to copy the last agent message: {{message}}',
  agentSpaceDirectoryMismatch:
    'Agent windows cannot enter or leave a space with a different directory.',
  terminalSpaceDirectoryMismatch:
    'Terminal windows cannot enter or leave a space with a different directory.',
  taskSpaceMoveBlocked: 'Tasks with active agents cannot be moved between spaces.',
  spaceRequiresNode: 'Space must include at least one task or agent.',
  childSpaceCreateFailed: 'Failed to create Space.',
  childSpaceRequiresSelection: 'Select windows inside one space first.',
  childSpaceRequiresParent: 'Space can only be created from windows inside one parent space.',
  projectHasNoMounts: 'Project has no mounts yet. Add a mount first.',
  spaceNodeHasNoDirectory: 'The selected node has no usable directory.',
  spaceDirectoryOutsideMounts: 'This directory is not inside any project mount.',
  projectNoLocalLocationToOpen: 'This project does not have a local location to open.',
  projectOpenInFileManagerFailed: 'Failed to open the project in the file manager: {{message}}',
  openTargetFailed: '{{name}} could not be started: {{reason}}',
  openTargetFailure: {
    program_not_found: 'program not found',
    permission_denied: 'permission denied',
    unsupported_program: "use the program's .exe",
    relative_program: 'use a full path or a command name',
    no_match: 'no matching file',
    start_failed: 'it could not start',
  },
  mountListFailed: 'Failed to load mounts: {{message}}',
  canvasImageUnsupportedType: 'Unsupported image type. Use PNG, JPEG, WebP, GIF, or AVIF.',
  canvasImageTooLarge: 'Image is too large (max {{maxMb}} MB).',
  canvasImageImportFailed: 'Failed to import image: {{message}}',
} as const
