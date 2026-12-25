import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { SettingRow } from '@app/renderer/components/ui/SettingRow'
import { Toggle } from '@app/renderer/components/ui/Toggle'
import { BugIcon, CopyIcon, RefreshIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import {
  formatBytes,
  formatClockTime,
  formatInteger,
  formatMs,
  formatSignedBytes,
  getDisplayProcessSummary,
  getProcessKindLabelKey,
  getProcessScopeLabelKey,
  isUsingElectronMetricsFallback,
} from '@app/renderer/performanceDiagnostics/performanceDiagnosticsFormatting'
import {
  usePerformanceDiagnosticsSnapshot,
  useRendererDiagnosticsSinceMount,
} from '@app/renderer/performanceDiagnostics/rendererDiagnosticsSampling'
import type { PerformanceDiagnosticsProcessSummary } from '@shared/contracts/dto'
import { SettingsGroup, SettingsGroupBody } from './SettingsGroup'

export function DiagnosticsSection({
  headerButtonEnabled,
  onChangeHeaderButtonEnabled,
  onReportIssue,
}: {
  headerButtonEnabled: boolean
  onChangeHeaderButtonEnabled: (enabled: boolean) => void
  onReportIssue: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [copyStatus, setCopyStatus] = useState<string | null>(null)
  const copyStatusTimerRef = useRef<number | null>(null)
  const {
    dom: rendererSnapshot,
    frames: frameSnapshot,
    memoryTrend,
  } = useRendererDiagnosticsSinceMount()
  const { snapshot, isLoading, isRefreshing, error, refreshSnapshot } =
    usePerformanceDiagnosticsSnapshot({
      enabled: true,
      pollIntervalMs: null,
    })

  useEffect(
    () => () => {
      if (copyStatusTimerRef.current !== null) {
        window.clearTimeout(copyStatusTimerRef.current)
      }
    },
    [],
  )

  const visibleProcessSummary = useMemo(() => getDisplayProcessSummary(snapshot), [snapshot])
  const isElectronMetricsFallback = isUsingElectronMetricsFallback(snapshot)

  const copyDiagnostics = async (): Promise<void> => {
    if (!snapshot) {
      return
    }

    await window.opencoveApi.clipboard.writeText(
      JSON.stringify(
        {
          snapshot,
          renderer: {
            dom: rendererSnapshot,
            frames: frameSnapshot,
            memoryTrend,
          },
        },
        null,
        2,
      ),
    )
    setCopyStatus(t('settingsPanel.diagnostics.copied'))
    if (copyStatusTimerRef.current !== null) {
      window.clearTimeout(copyStatusTimerRef.current)
    }
    copyStatusTimerRef.current = window.setTimeout(() => setCopyStatus(null), 2_000)
  }

  return (
    <SettingsGroup
      id="settings-section-diagnostics"
      title={t('settingsPanel.groups.advanced.diagnostics')}
      description={t('settingsPanel.diagnostics.help')}
    >
      <SettingsGroupBody>
        <SettingRow
          label={t('settingsPanel.diagnostics.headerMonitor.label')}
          description={t('settingsPanel.diagnostics.headerMonitor.help')}
          control={
            <Toggle
              data-testid="settings-performance-monitor-header-button-enabled"
              checked={headerButtonEnabled}
              label={t('settingsPanel.diagnostics.headerMonitor.label')}
              onCheckedChange={checked => onChangeHeaderButtonEnabled(checked)}
            />
          }
        />
      </SettingsGroupBody>

      <div className="settings-panel__diagnostics-actions">
        <Button
          variant="secondary"
          data-testid="settings-diagnostics-refresh"
          disabled={isLoading || isRefreshing}
          onClick={() => void refreshSnapshot()}
        >
          <RefreshIcon size={18} />
          {isLoading || isRefreshing
            ? t('settingsPanel.diagnostics.refreshing')
            : t('common.refresh')}
        </Button>
        <Button
          variant="secondary"
          data-testid="settings-diagnostics-copy"
          disabled={!snapshot}
          onClick={() => void copyDiagnostics()}
        >
          <CopyIcon size={18} />
          {t('settingsPanel.diagnostics.copy')}
        </Button>
        <Button
          variant="secondary"
          data-testid="settings-diagnostics-report-issue"
          onClick={onReportIssue}
        >
          <BugIcon size={18} />
          {t('issueReport.open')}
        </Button>
        {copyStatus ? <span className="settings-panel__value">{copyStatus}</span> : null}
      </div>

      {error ? (
        <div className="settings-panel__diagnostics-error" role="status">
          {t('settingsPanel.diagnostics.error', { message: error })}
        </div>
      ) : null}

      <div className="settings-panel__diagnostics-grid">
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.frameP95')}
          value={formatMs(frameSnapshot.frameP95Ms)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.longTasks')}
          value={formatInteger(frameSnapshot.longTaskCount)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.jsHeap')}
          value={formatBytes(rendererSnapshot.jsHeapUsedBytes)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.jsHeapDelta')}
          value={formatSignedBytes(memoryTrend.deltaJsHeapUsedBytes)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.domNodes')}
          value={formatInteger(rendererSnapshot.domNodeCount)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.terminals')}
          value={formatInteger(rendererSnapshot.terminalNodeCount)}
        />
        <MetricTile
          label={t('settingsPanel.diagnostics.metrics.xtermInstances')}
          value={formatInteger(rendererSnapshot.xtermInstanceCount)}
        />
      </div>

      <div className="settings-panel__subsection">
        <div className="settings-panel__subsection-header">
          <strong>{t('settingsPanel.diagnostics.processTotals')}</strong>
          <span>
            {snapshot
              ? t('settingsPanel.diagnostics.capturedAt', {
                  time: formatClockTime(snapshot.capturedAt, i18n.language),
                })
              : t('common.loading')}
          </span>
        </div>

        <div className="settings-panel__diagnostics-memory-note">
          {snapshot ? (
            <span>
              {t(`settingsPanel.diagnostics.processTreeStatus.${snapshot.processTree.status}`, {
                count: snapshot.processTree.sampledProcessCount,
                message: snapshot.processTree.message,
              })}
            </span>
          ) : null}
          {isElectronMetricsFallback ? (
            <span>{t('settingsPanel.diagnostics.processTreeStatus.electronFallback')}</span>
          ) : null}
          <span>{t('settingsPanel.diagnostics.memoryTerms.workingSet')}</span>
        </div>

        <table className="settings-panel__diagnostics-table">
          <thead>
            <tr>
              <th>{t('settingsPanel.diagnostics.table.kind')}</th>
              <th>{t('settingsPanel.diagnostics.table.scope')}</th>
              <th>{t('settingsPanel.diagnostics.table.count')}</th>
              <th>{t('settingsPanel.diagnostics.table.workingSet')}</th>
              <th>{t('settingsPanel.diagnostics.table.threads')}</th>
            </tr>
          </thead>
          <tbody>
            {visibleProcessSummary.length > 0 ? (
              visibleProcessSummary.map(row => <ProcessSummaryRow key={row.kind} row={row} />)
            ) : !snapshot && !error ? (
              <tr>
                <td colSpan={5}>{t('common.loading')}</td>
              </tr>
            ) : (
              <tr>
                <td colSpan={5}>{t('settingsPanel.diagnostics.noProcessRows')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {snapshot?.notes.length ? (
        <div className="settings-panel__diagnostics-notes">
          {snapshot.notes.map(note => (
            <span key={note}>{note}</span>
          ))}
        </div>
      ) : null}
    </SettingsGroup>
  )
}

function MetricTile({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="settings-panel__diagnostics-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function ProcessSummaryRow({
  row,
}: {
  row: PerformanceDiagnosticsProcessSummary
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <tr>
      <td>{t(getProcessKindLabelKey(row.kind))}</td>
      <td>{t(getProcessScopeLabelKey(row.scope))}</td>
      <td>{row.count}</td>
      <td>{formatBytes(row.workingSetBytes)}</td>
      <td>{formatInteger(row.threadCount)}</td>
    </tr>
  )
}
