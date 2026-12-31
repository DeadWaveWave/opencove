import React, { useEffect, useMemo, useState } from 'react'
import { TextAreaField, TextField } from '@app/renderer/components/ui/TextField'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import { Checkbox } from '@app/renderer/components/ui/Checkbox'
import { SegmentedControl } from '@app/renderer/components/ui/SegmentedControl'
import { useTranslation } from '@app/renderer/i18n'
import { toFailureMessage } from '../utils/format'
import type { IssueReportKind, PrepareIssueReportResult } from '@shared/contracts/dto'
import { captureIssueReportUiGeometry } from '@contexts/issueReport/presentation/renderer/uiGeometryDiagnostics'

type IssueReportStatus = 'idle' | 'generating' | 'ready' | 'copied' | 'error'

function reportFileName(reportPath: string): string {
  return reportPath.split(/[\\/]/).pop() ?? reportPath
}

function defaultSummaryKey(kind: IssueReportKind): string {
  if (kind === 'run_agent_failed') {
    return 'runAgentFailed'
  }

  if (kind === 'app_error') {
    return 'appError'
  }

  return 'other'
}

export function IssueReportDialog({
  isOpen,
  activeWorkspaceName,
  activeWorkspacePath,
  onClose,
}: {
  isOpen: boolean
  activeWorkspaceName: string | null
  activeWorkspacePath: string | null
  onClose: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const [kind, setKind] = useState<IssueReportKind>('run_agent_failed')
  const typeLabelId = React.useId()
  const [summary, setSummary] = useState('')
  const [description, setDescription] = useState('')
  const [includeLocalPaths, setIncludeLocalPaths] = useState(false)
  const [isDetailsOpen, setIsDetailsOpen] = useState(false)
  const [status, setStatus] = useState<IssueReportStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<PrepareIssueReportResult | null>(null)

  useEffect(() => {
    if (!isOpen) {
      return
    }

    setKind('run_agent_failed')
    setSummary(t('issueReport.defaultSummary.runAgentFailed'))
    setDescription('')
    setIncludeLocalPaths(false)
    setIsDetailsOpen(false)
    setStatus('idle')
    setError(null)
    setReport(null)
  }, [isOpen, t])

  const typeOptions = useMemo<Array<{ kind: IssueReportKind; label: string }>>(
    () => [
      { kind: 'run_agent_failed', label: t('issueReport.types.runAgentFailed') },
      { kind: 'app_error', label: t('issueReport.types.appError') },
      { kind: 'other', label: t('issueReport.types.other') },
    ],
    [t],
  )

  if (!isOpen || typeof document === 'undefined' || !document.body) {
    return null
  }

  const clearPreparedReport = (): void => {
    if (report) {
      setReport(null)
    }
    if (status === 'ready' || status === 'copied') {
      setStatus('idle')
    }
    setError(null)
  }

  const prepareReport = async (): Promise<void> => {
    setStatus('generating')
    setError(null)

    try {
      const nextReport = await window.opencoveApi.issueReport.prepare({
        kind,
        title: summary,
        description,
        includeLocalPaths,
        context: {
          activeWorkspaceName,
          activeWorkspacePath,
        },
        uiGeometry: captureIssueReportUiGeometry(),
      })
      setReport(nextReport)
      setStatus('ready')
    } catch (prepareError) {
      setReport(null)
      setError(
        toFailureMessage(prepareError, reason => `${t('issueReport.generateFailed')} ${reason}`),
      )
      setStatus('error')
    }
  }

  const copyReport = async (): Promise<void> => {
    if (!report) {
      return
    }

    try {
      await window.opencoveApi.clipboard.writeText(report.markdown)
      setStatus('copied')
    } catch (copyError) {
      setError(toFailureMessage(copyError, reason => `${t('issueReport.copyFailed')} ${reason}`))
      setStatus('error')
    }
  }

  const openGitHubIssue = async (): Promise<void> => {
    if (!report) {
      return
    }

    try {
      await window.opencoveApi.issueReport.openGitHubIssue({
        githubIssueUrl: report.githubIssueUrl,
      })
    } catch (openError) {
      setError(toFailureMessage(openError, reason => `${t('issueReport.openFailed')} ${reason}`))
      setStatus('error')
    }
  }

  const showReportFile = async (): Promise<void> => {
    if (!report) {
      return
    }

    try {
      await window.opencoveApi.issueReport.showReportFile({ reportPath: report.reportPath })
    } catch (showError) {
      setError(
        toFailureMessage(showError, reason => `${t('issueReport.showFileFailed')} ${reason}`),
      )
      setStatus('error')
    }
  }

  return (
    <Dialog
      open
      backdropClassName="cove-window-backdrop issue-report-backdrop"
      backdropTestId="issue-report-dialog"
      className="cove-window issue-report-window"
      aria-labelledby="issue-report-title"
      onDismiss={onClose}
    >
      <div className="issue-report-window__header">
        <div>
          <h3 id="issue-report-title">{t('issueReport.title')}</h3>
        </div>
      </div>

      <div className="cove-window__fields issue-report-window__fields">
        <div className="cove-window__field-row">
          <label id={typeLabelId}>{t('issueReport.typeLabel')}</label>
          <SegmentedControl
            className="issue-report-window__type"
            size="md"
            labelledBy={typeLabelId}
            value={kind}
            options={typeOptions.map(option => ({ value: option.kind, label: option.label }))}
            onValueChange={nextKind => {
              const currentDefaultSummaries = [
                t('issueReport.defaultSummary.runAgentFailed'),
                t('issueReport.defaultSummary.appError'),
                t('issueReport.defaultSummary.other'),
              ]
              setKind(nextKind)
              if (summary.trim().length === 0 || currentDefaultSummaries.includes(summary)) {
                setSummary(t(`issueReport.defaultSummary.${defaultSummaryKey(nextKind)}`))
              }
              clearPreparedReport()
            }}
          />
        </div>

        <TextField
          label={t('issueReport.summaryLabel')}
          id="issue-report-summary"
          data-testid="issue-report-summary"
          value={summary}
          placeholder={t('issueReport.summaryPlaceholder')}
          onChange={event => {
            setSummary(event.target.value)
            clearPreparedReport()
          }}
        />

        <TextAreaField
          label={t('issueReport.descriptionLabel')}
          id="issue-report-description"
          data-testid="issue-report-description"
          value={description}
          placeholder={t('issueReport.descriptionPlaceholder')}
          onChange={event => {
            setDescription(event.target.value)
            clearPreparedReport()
          }}
        />

        <div className="issue-report-window__details">
          <button
            type="button"
            className="issue-report-window__details-toggle"
            aria-expanded={isDetailsOpen}
            onClick={() => {
              setIsDetailsOpen(open => !open)
            }}
          >
            <span>{t('issueReport.includedDetails')}</span>
            <span>{t('issueReport.includedDetailsSummary')}</span>
          </button>

          {isDetailsOpen ? (
            <div className="issue-report-window__details-body">
              <Checkbox
                checked={includeLocalPaths}
                description={t('issueReport.localPathsHint')}
                onCheckedChange={checked => {
                  setIncludeLocalPaths(checked)
                  clearPreparedReport()
                }}
              >
                {t('issueReport.includeLocalPaths')}
              </Checkbox>
            </div>
          ) : null}
        </div>

        {report ? (
          <div className="issue-report-window__ready" data-testid="issue-report-ready">
            <CheckIcon size={18} />
            <div>
              <strong>{t('issueReport.generated')}</strong>
              <span>
                {t('issueReport.generatedMeta', { fileName: reportFileName(report.reportPath) })}
              </span>
              <span
                className="issue-report-window__ready-hint"
                data-testid="issue-report-github-subset-hint"
              >
                {t('issueReport.githubSubsetHint')}
              </span>
            </div>
          </div>
        ) : null}

        {error ? <p className="cove-window__error">{error}</p> : null}
      </div>

      <div className="cove-window__actions issue-report-window__actions">
        <button
          type="button"
          className="cove-window__action cove-window__action--ghost"
          onClick={onClose}
        >
          {t('common.close')}
        </button>
        {report ? (
          <>
            <button
              type="button"
              className="cove-window__action cove-window__action--secondary"
              onClick={showReportFile}
            >
              <FolderOpenIcon size={18} />
              <span>{t('issueReport.showFile')}</span>
            </button>
            <button
              type="button"
              className="cove-window__action cove-window__action--secondary"
              onClick={copyReport}
            >
              <CopyIcon size={18} />
              <span>
                {status === 'copied' ? t('issueReport.copied') : t('issueReport.copyReport')}
              </span>
            </button>
            <button
              type="button"
              className="cove-window__action cove-window__action--primary"
              onClick={openGitHubIssue}
            >
              <ExternalLinkIcon size={18} />
              <span>{t('issueReport.openGitHub')}</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className="cove-window__action cove-window__action--primary"
            data-testid="issue-report-generate"
            disabled={status === 'generating'}
            onClick={() => {
              void prepareReport()
            }}
          >
            {status === 'generating' ? <PixelSpinner size={18} /> : null}
            <span>
              {status === 'generating' ? t('issueReport.regenerating') : t('issueReport.generate')}
            </span>
          </button>
        )}
      </div>
    </Dialog>
  )
}
