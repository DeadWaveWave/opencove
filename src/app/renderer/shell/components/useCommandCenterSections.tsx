import { agentAttentionLabelKey } from '@contexts/workspace/presentation/renderer/utils/agentAttentionLabel'
import { useMemo } from 'react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BugIcon,
  FocusIcon,
  FolderPlusIcon,
  GridIcon,
  MaximizeIcon,
  PackageIcon,
  PauseIcon,
  SearchIcon,
  SettingsIcon,
  ShowcaseIcon,
  SidebarCloseIcon,
  SidebarOpenIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import {
  describeKeyChord,
  resolveCommandKeybinding,
  type CommandId,
} from '@contexts/settings/domain/keybindings'
import { usePluginCommands } from '@contexts/plugins/presentation/renderer/usePluginCommands'
import { PluginIcon } from '@contexts/plugins/presentation/renderer/PluginIcon'
import { NodeKindIcon } from '@contexts/workspace/presentation/renderer/components/shared/NodeKindIcon'
import { resolveWindowKindFamily } from '@contexts/workspace/presentation/renderer/utils/windowKindFamily'
import { resolveAgentPresentationProvider } from '@contexts/workspace/presentation/renderer/utils/agentPresentation'
import { KindTile } from '@app/renderer/components/ui/KindTile'
import {
  runCanvasCommand,
  useAgentNameWords,
  type CanvasShellCommands,
  type WorkspaceState,
} from '@contexts/workspace/presentation/renderer'
import { useRootSpaceIdInView } from '../hooks/useRootSpaceInView'
import { useWorkspaceMountDetails } from '../hooks/useWorkspaceMountSummaries'
import { useAgentWaitingSinceStore, useMinuteClock } from '../hooks/useAgentWaitingSince'
import { useAgentsNeedingYou } from '../store/useAgentAttentionStore'
import { useAppStore } from '../store/useAppStore'
import { setShowcaseMode, useShowcaseMode } from '../showcase/showcaseMode'
import { summarizeAgentActivity } from '../utils/agentActivitySummary'
import { buildSidebarAgentItems } from '../utils/sidebarAgents'
import { describeWaitDuration, resolveWaitDuration } from '../utils/waitDuration'
import { ProjectIcon } from './ProjectIcon'
import type { CommandCenterItem, CommandCenterSection } from './commandCenterModel'

export interface CommandCenterActions {
  onOpenSettings: () => void
  onOpenWorkspaceSearch: () => void
  onOpenSpaceArchives: () => void
  onTogglePrimarySidebar: () => void
  onAddWorkspace: () => void
  onSelectWorkspace: (workspaceId: string) => void
  onSelectSpace: (spaceId: string) => void
  onSelectNode: (workspaceId: string, nodeId: string) => void
  onNextAttention: () => void
  onReportIssue: () => void
}

/** Windows listed before anything is typed; a canvas can hold many more. */
const BROWSED_WINDOWS = 6

/**
 * One searchable list: agents waiting for you (pinned), the current project's windows, its
 * Spaces, every project, then commands with their shortcuts.
 */
export function useCommandCenterSections({
  isOpen,
  activeWorkspace,
  workspaces,
  projectIds,
  isPrimarySidebarCollapsed,
  actions,
}: {
  isOpen: boolean
  activeWorkspace: WorkspaceState | null
  workspaces: WorkspaceState[]
  /** The project ids while `workspaces` is withheld (closed): their mount details stay loaded. */
  projectIds?: readonly string[]
  isPrimarySidebarCollapsed: boolean
  actions: CommandCenterActions
}): CommandCenterSection[] {
  const { t } = useTranslation()
  const showcase = useShowcaseMode()
  const mountDetails = useWorkspaceMountDetails({ workspaces, projectIds })
  const keybindings = useAppStore(state => state.agentSettings.keybindings)
  const observations = useAgentWaitingSinceStore(state => state.observations)
  const agentsNeedingYou = useAgentsNeedingYou()
  const words = useAgentNameWords()
  const waitingAgents = useMemo(
    () => summarizeAgentActivity(workspaces, agentsNeedingYou, words).waiting,
    [agentsNeedingYou, words, workspaces],
  )
  const nowMs = useMinuteClock(isOpen && waitingAgents.length > 0)
  const activeSpace =
    activeWorkspace?.spaces.find(space => space.id === activeWorkspace.activeSpaceId) ?? null
  const spaceIdInView = useRootSpaceIdInView(activeWorkspace)
  const pluginCommands = usePluginCommands(
    {
      surface: 'commandCenter',
      ...(activeWorkspace ? { projectId: activeWorkspace.id } : {}),
      ...(activeSpace ? { spaceId: activeSpace.id } : {}),
    },
    isOpen,
  )

  return useMemo<CommandCenterSection[]>(() => {
    const platform = window.opencoveApi?.meta?.platform
    const shortcutFor = (commandId: CommandId) =>
      describeKeyChord(
        platform,
        resolveCommandKeybinding({ commandId, overrides: keybindings, platform }),
      )

    const needsYou: CommandCenterItem[] = waitingAgents.map(agent => {
      const sinceMs =
        observations.get(agent.nodeId)?.waitingSinceMs ?? agent.needsYouSinceMs ?? null
      return {
        id: `needs-you:${agent.workspaceId}:${agent.nodeId}`,
        title: agent.title,
        subtitle: `${agent.projectName} · ${agent.spaceName ?? t('sidebar.rootCanvas')}`,
        status: {
          tone: agent.needsYouSinceMs === undefined ? 'waiting' : 'finished',
          label: [
            t(agentAttentionLabelKey(agent)),
            ...(sinceMs === null
              ? []
              : [describeWaitDuration(t, resolveWaitDuration(sinceMs, nowMs))]),
          ].join(' · '),
        },
        icon: (
          <KindTile kind="ai">
            <NodeKindIcon kind="agent" provider={agent.provider} />
          </KindTile>
        ),
        onSelect: () => actions.onSelectNode(agent.workspaceId, agent.nodeId),
      }
    })

    const waitingNodeIds = new Set(waitingAgents.map(agent => agent.nodeId))
    const agentItems = new Map(
      activeWorkspace
        ? buildSidebarAgentItems(activeWorkspace, undefined, words).map(item => [
            item.node.id,
            item,
          ])
        : [],
    )
    const isWorking = (nodeId: string): boolean => agentItems.get(nodeId)?.status === 'working'
    const windows: CommandCenterItem[] = activeWorkspace
      ? activeWorkspace.nodes
          .filter(node => !waitingNodeIds.has(node.id))
          // Working agents first: of all windows they are the ones worth a look.
          .toSorted((left, right) => Number(isWorking(right.id)) - Number(isWorking(left.id)))
          .map(node => {
            const space = activeWorkspace.spaces.find(item => item.nodeIds.includes(node.id))
            const spaceName = space?.name ?? t('sidebar.rootCanvas')
            const agent = agentItems.get(node.id)
            const provider = resolveAgentPresentationProvider(node.data)
            return {
              id: `window:${node.id}`,
              title: agent?.displayTitle || node.data.title || node.data.kind,
              // A session without a name is still found by its program and model.
              keywords:
                agent?.displayTitle === words.newSession
                  ? `${spaceName} ${node.data.title}`
                  : spaceName,
              // A working agent shows its state where other windows name their Space.
              ...(agent?.status === 'working'
                ? { status: { tone: 'working' as const, label: t('sidebar.status.working') } }
                : { trailing: spaceName }),
              icon: (
                <KindTile kind={resolveWindowKindFamily(node.data)}>
                  <NodeKindIcon
                    kind={provider ? 'agent' : node.data.kind}
                    provider={provider}
                    pluginId={node.data.plugin?.pluginId}
                    taskStatus={node.data.task?.status}
                  />
                </KindTile>
              ),
              onSelect: () => actions.onSelectNode(activeWorkspace.id, node.id),
            }
          })
      : []

    const spaces: CommandCenterItem[] =
      activeWorkspace?.spaces
        .filter(space => !space.parentSpaceId)
        .map(space => ({
          id: `space:${space.id}`,
          title: space.name,
          icon: <span className="command-center__space-mark" />,
          labelColor: space.labelColor,
          isCurrent: space.id === spaceIdInView,
          onSelect: () => actions.onSelectSpace(space.id),
        })) ?? []

    const projects: CommandCenterItem[] = workspaces.map(workspace => ({
      id: `workspace:${workspace.id}`,
      title: workspace.name,
      keywords: [workspace.path, mountDetails[workspace.id]?.summary].filter(Boolean).join(' '),
      icon: (
        <ProjectIcon iconId={workspace.iconId} isExpanded={workspace.id === activeWorkspace?.id} />
      ),
      remoteLabel: mountDetails[workspace.id]?.remote?.displayName,
      isCurrent: workspace.id === activeWorkspace?.id,
      showCurrentMarker: workspace.id === activeWorkspace?.id,
      onSelect: () => actions.onSelectWorkspace(workspace.id),
    }))

    // The canvas looks at the focused window, so it is asked once the dialog has given focus back.
    const onCanvas = (command: keyof CanvasShellCommands) => () => {
      if (activeWorkspace) {
        window.setTimeout(() => runCanvasCommand(activeWorkspace.id, command), 0)
      }
    }

    const commands: CommandCenterItem[] = [
      {
        id: 'command:next-attention',
        title: t('commandCenter.commands.nextAttention'),
        keywords: t('commandCenter.commands.nextAttentionHint'),
        icon: <PauseIcon />,
        shortcut: shortcutFor('app.nextAttention'),
        onSelect: actions.onNextAttention,
      },
      ...(activeWorkspace
        ? [
            {
              id: 'command:zoom-to-fit',
              title: t('commandCenter.commands.zoomToFit'),
              keywords: t('commandCenter.commands.zoomToFitHint'),
              icon: <MaximizeIcon />,
              shortcut: shortcutFor('workspaceCanvas.zoomToFit'),
              onSelect: onCanvas('zoomToFit'),
            },
            {
              id: 'command:zoom-to-selection',
              title: t('commandCenter.commands.zoomToSelection'),
              keywords: t('commandCenter.commands.zoomToSelectionHint'),
              icon: <FocusIcon />,
              shortcut: shortcutFor('workspaceCanvas.zoomToSelection'),
              onSelect: onCanvas('zoomToSelection'),
            },
            {
              id: 'command:camera-back',
              title: t('commandCenter.commands.cameraBack'),
              keywords: t('commandCenter.commands.cameraBackHint'),
              icon: <ArrowLeftIcon />,
              shortcut: shortcutFor('workspaceCanvas.cameraBack'),
              onSelect: onCanvas('cameraBack'),
            },
            {
              id: 'command:camera-forward',
              title: t('commandCenter.commands.cameraForward'),
              keywords: t('commandCenter.commands.cameraForwardHint'),
              icon: <ArrowRightIcon />,
              shortcut: shortcutFor('workspaceCanvas.cameraForward'),
              onSelect: onCanvas('cameraForward'),
            },
            {
              id: 'command:tidy-up',
              title: t('commandCenter.commands.tidyUp'),
              keywords: t('commandCenter.commands.tidyUpHint'),
              icon: <GridIcon />,
              onSelect: onCanvas('tidyUp'),
            },
            {
              id: 'command:workspace-search',
              title: t('commandCenter.commands.searchWorkspace'),
              icon: <SearchIcon />,
              shortcut: shortcutFor('workspace.search'),
              onSelect: actions.onOpenWorkspaceSearch,
            },
          ]
        : []),
      {
        id: 'command:settings',
        title: t('commandCenter.commands.openSettings'),
        keywords: t('commandCenter.commands.openSettingsHint'),
        icon: <SettingsIcon />,
        shortcut: shortcutFor('app.openSettings'),
        onSelect: actions.onOpenSettings,
      },
      ...(activeWorkspace
        ? [
            {
              id: 'command:space-archives',
              title: t('commandCenter.commands.spaceArchives'),
              keywords: t('commandCenter.commands.spaceArchivesHint'),
              icon: <PackageIcon />,
              onSelect: actions.onOpenSpaceArchives,
            },
            {
              id: 'command:toggle-primary-sidebar',
              title: isPrimarySidebarCollapsed
                ? t('commandCenter.commands.showPrimarySidebar')
                : t('commandCenter.commands.hidePrimarySidebar'),
              keywords: t('commandCenter.commands.togglePrimarySidebarHint'),
              icon: isPrimarySidebarCollapsed ? <SidebarOpenIcon /> : <SidebarCloseIcon />,
              shortcut: shortcutFor('app.togglePrimarySidebar'),
              onSelect: actions.onTogglePrimarySidebar,
            },
          ]
        : []),
      {
        id: 'command:showcase-mode',
        title: showcase
          ? t('commandCenter.commands.exitShowcase')
          : t('commandCenter.commands.enterShowcase'),
        keywords: t('commandCenter.commands.showcaseHint'),
        icon: <ShowcaseIcon />,
        onSelect: () => setShowcaseMode(!showcase),
      },
      {
        id: 'command:add-project',
        title: t('commandCenter.commands.addProject'),
        keywords: t('commandCenter.commands.addProjectHint'),
        icon: <FolderPlusIcon />,
        shortcut: shortcutFor('workspace.addProject'),
        onSelect: actions.onAddWorkspace,
      },
      {
        id: 'command:report-issue',
        title: t('issueReport.open'),
        icon: <BugIcon />,
        onSelect: actions.onReportIssue,
      },
    ]

    const plugins: CommandCenterItem[] = pluginCommands.items.map(item => ({
      id: item.id,
      title: item.title,
      keywords: item.command.description,
      icon: <PluginIcon pluginId={item.plugin.id} />,
      onSelect: () => {
        void pluginCommands.run(item)
      },
    }))

    return [
      {
        id: 'needs-you',
        label: t('commandCenter.sections.needsYou'),
        items: needsYou,
        pinned: true,
      },
      {
        id: 'windows',
        label: t('commandCenter.sections.windows'),
        items: windows,
        browseLimit: BROWSED_WINDOWS,
      },
      { id: 'spaces', label: t('commandCenter.sections.spaces'), items: spaces },
      { id: 'projects', label: t('commandCenter.sections.projects'), items: projects },
      { id: 'commands', label: t('commandCenter.sections.commands'), items: commands },
      { id: 'plugins', label: t('pluginHostExtensions.commands'), items: plugins },
    ]
  }, [
    actions,
    spaceIdInView,
    activeWorkspace,
    isPrimarySidebarCollapsed,
    keybindings,
    mountDetails,
    nowMs,
    observations,
    pluginCommands,
    showcase,
    t,
    waitingAgents,
    words,
    workspaces,
  ])
}
