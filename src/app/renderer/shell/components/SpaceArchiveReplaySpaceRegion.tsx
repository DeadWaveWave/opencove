import React from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { SpaceArchiveRecord } from '@contexts/workspace/presentation/renderer/types'
import { getSpaceArchiveRecordSpaces } from '@contexts/workspace/presentation/renderer/utils/spaceArchiveRecords'

function toShortSha(value: string): string {
  return value.trim().slice(0, 7)
}

export function SpaceArchiveReplaySpaceRegion({
  record,
}: {
  record: SpaceArchiveRecord
}): React.JSX.Element | null {
  const { t } = useTranslation()

  const branchBadge = record.git?.branch
    ? {
        kind: null,
        value: record.git.branch,
        title: record.git.branch,
      }
    : record.git?.head
      ? {
          kind: t('worktree.detached'),
          value: toShortSha(record.git.head),
          title: record.git.head,
        }
      : null

  const pullRequest = record.git?.pullRequest ?? null
  const pullRequestUrl = pullRequest?.ref.url ?? null
  const spaces = getSpaceArchiveRecordSpaces(record).filter(space => space.rect)
  if (spaces.length === 0) {
    return null
  }

  return (
    <>
      {spaces.map(space => {
        if (!space.rect) {
          return null
        }

        const isTargetSpace = space.id === record.space.id
        const frame = {
          transform: `translate(${space.rect.x}px, ${space.rect.y}px)`,
          width: space.rect.width,
          height: space.rect.height,
        }

        return (
          <React.Fragment key={space.id}>
            <div
              className="workspace-space-region"
              style={frame}
              data-testid="space-archives-window-replay-space"
              data-space-id={space.id}
            />
            <div
              className="workspace-space-caption"
              data-cove-label-color={space.labelColor ?? undefined}
              style={frame}
            >
              <div className="workspace-space-caption__track">
                <div className="workspace-space-caption__row">
                  <span className="workspace-space-caption__square" aria-hidden="true" />
                  <div className="workspace-space-caption__text">
                    <span className="workspace-space-caption__name">{space.name}</span>
                    {isTargetSpace && branchBadge ? (
                      <span className="workspace-space-caption__branch" title={branchBadge.title}>
                        {branchBadge.kind ? (
                          <span className="workspace-space-caption__branch-kind">
                            {branchBadge.kind}
                          </span>
                        ) : null}
                        {branchBadge.value}
                      </span>
                    ) : null}
                    {isTargetSpace && pullRequestUrl && pullRequest ? (
                      <a
                        className="workspace-space-caption__pull-request"
                        href={pullRequestUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={`${pullRequest.title} (#${pullRequest.number})`}
                        onPointerDown={event => {
                          event.stopPropagation()
                        }}
                        onClick={event => {
                          event.stopPropagation()
                        }}
                      >
                        {`PR #${pullRequest.number}`}
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </React.Fragment>
        )
      })}
    </>
  )
}
