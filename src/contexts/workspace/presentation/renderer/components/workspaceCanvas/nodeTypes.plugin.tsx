import { useEffect } from 'react'
import type { TerminalNodeData } from '../../types'
import type { WorkspaceCanvasNodeTypeProps } from './nodeTypes.types'
import { useCanvasNodeCommands } from './nodeTypes.context'
import { useNodePosition } from './nodePosition'
import { usePluginEnabled } from '@contexts/plugins/presentation/renderer/usePluginEnabled'
import { usePluginManifest } from '@contexts/plugins/presentation/renderer/usePluginRegistry'
import { GenericPluginView } from '@contexts/plugins/presentation/renderer/GenericPluginView'
import {
  setPluginWindowTitle,
  usePluginWindowTitle,
} from '@contexts/plugins/presentation/renderer/pluginWindowPresentation'
import { PluginUnavailableNode } from '../PluginUnavailableNode'
import { CanvasNodeWindow, type CanvasNodeWindowProps } from '../shared/CanvasNodeWindow'

/** What a plugin calls its window now, unless you named the window yourself. */
export function usePluginNodeTitle(id: string, data: TerminalNodeData): string {
  const liveTitle = usePluginWindowTitle(id)
  return data.titlePinnedByUser ? data.title : (liveTitle ?? data.title)
}

/** What a plugin says about itself: what it is called and what it is there for. */
export function usePluginNodeIntro(
  data: TerminalNodeData,
): { name: string; description: string } | null {
  const manifest = usePluginManifest(data.plugin?.pluginId ?? '')
  return manifest ? { name: manifest.displayName, description: manifest.description } : null
}

export function WorkspaceCanvasPluginNodeType({ data, id }: WorkspaceCanvasNodeTypeProps) {
  const windowCommands = useCanvasNodeCommands().window
  const nodePosition = useNodePosition(id)
  const enabled = usePluginEnabled(data.plugin?.pluginId ?? '')
  const manifest = usePluginManifest(data.plugin?.pluginId ?? '')
  const title = usePluginNodeTitle(id, data)
  useEffect(() => () => setPluginWindowTitle(id, null), [id])
  if (data.kind !== 'plugin' || !data.plugin) {
    return null
  }
  const windowProps: Omit<CanvasNodeWindowProps, 'children'> = {
    id,
    title,
    pluginId: data.plugin.pluginId,
    position: nodePosition,
    width: data.width,
    height: data.height,
    onClose: () => {
      void windowCommands.close(id)
    },
    onResize: frame => windowCommands.resize(id, frame),
    // Only the header reports a press, as the body is the plugin's: it selects, and the camera stays.
    onInteractionStart: ({ shiftKey }) => {
      windowCommands.select(id, shiftKey ? { toggle: true } : undefined)
    },
  }
  const unavailableReason = !manifest?.view
    ? 'missing'
    : data.plugin.schemaVersion !== 1
      ? 'schemaUnavailable'
      : !enabled
        ? 'disabled'
        : null
  if (unavailableReason) {
    return (
      <PluginUnavailableNode
        {...windowProps}
        testIdPrefix={`plugin-${data.plugin.pluginId}`}
        reason={unavailableReason}
      />
    )
  }
  if (manifest) {
    return (
      <CanvasNodeWindow
        {...windowProps}
        testIdPrefix={`plugin-${manifest.id}`}
        kindFamily={manifest.view?.kind ?? 'neutral'}
        minSize={
          manifest.view
            ? { width: manifest.view.minWidth, height: manifest.view.minHeight }
            : undefined
        }
      >
        <GenericPluginView
          plugin={manifest}
          nodeId={id}
          workspaceId={
            typeof data.plugin.workspaceId === 'string' ? data.plugin.workspaceId : undefined
          }
          directoryPath={data.plugin.mountId ? undefined : data.plugin.repoPath}
          onTitleChange={nextTitle => setPluginWindowTitle(id, nextTitle)}
          onViewReset={() => setPluginWindowTitle(id, null)}
        />
      </CanvasNodeWindow>
    )
  }
  return null
}
