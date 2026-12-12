export const enSettingsPanelAgent = {
  residentContextLabel: 'Tell agents about OpenCove',
  residentContextSuggest: 'Suggest',
  residentContextOff: 'Off',
  residentContextHelp:
    'Give supported local agents a short guide to the canvas. Changes apply when a session starts or its context resets. Turning this off does not remove guidance already sent.',
  controlLevelLabel: 'Agent control',
  controlLevelOperator: 'Operator',
  controlLevelCollaborator: 'Collaborator',
  controlLevelHelp: 'Choose what agents on the canvas may change in OpenCove.',
  controlLevelOperatorHelp:
    'Operator: agents on the canvas can do everything you can do in OpenCove, including changing settings, enabling plugins, adding projects and connections, and changing this level.',
  controlLevelCollaboratorHelp:
    'Collaborator: agents work with the canvas, files, terminals and other agents, but cannot change plugins or settings, add projects or connections, or change this level.',
  workerAccessLabel: 'Agents manage the Worker',
  workerAccessHelp: 'Let Operator agents manage the Worker itself.',
  workerAccessOnHelp:
    'On: Operator agents can also change the Worker configuration, shut the Worker down, change Browser Access and open a signed-in Web session. A Web session an agent opens is not limited by the level.',
  workerAccessOffHelp:
    'Off: only you manage the Worker, in Settings → Worker. An agent can turn this off, but only you can turn it on.',
  title: 'Agent',
  defaultAgentLabel: 'Default Agent',
  defaultAgentHelp: 'The default AI provider for new tasks and terminals.',
  agentListLabel: 'Agents',
  agentProviderOrderLabel: 'Agent Menu Order',
  agentProviderOrderHelp: 'The first agent is the default for new tasks and terminals.',
  reorderLabel: 'Reorder {{provider}}',
  reorderInstructions:
    'Press Space to pick up an agent, arrow keys to move, Space to drop, or Escape to cancel.',
  reorderStarted: '{{provider}} picked up at position {{position}}.',
  reorderMoved: '{{provider}} moved to position {{position}}.',
  reorderDropped: '{{provider}} dropped at position {{position}}.',
  reorderCancelled: 'Reordering {{provider}} cancelled.',
  defaultBadge: 'Default',
  configure: 'Configure',
  done: 'Done',
  envSummary_one: '{{count}} environment variable',
  envSummary_other: '{{count}} environment variables',
  envSummaryNone: 'No environment variables',
  moveUp: 'Move up',
  moveDown: 'Move down',
  codexReuseRunningAppServerLabel: 'Reuse a running Codex app-server',
  codexReuseRunningAppServerHelp:
    "When a running Codex app-server is reused, OpenCove can't send prompts to the agent and has only limited status. Applies to newly launched agents.",
  fullAccessLabel: 'Full Access Mode',
  fullAccessHelp: 'Let agents leave their sandbox and act without asking for approval.',
  fullAccessOffHelp:
    'Off: agents stay in their sandbox and ask before running commands or changing files.',
  fullAccessOnHelp:
    'On: agents run commands and change files without asking. Turn this on only for projects you trust.',
} as const
