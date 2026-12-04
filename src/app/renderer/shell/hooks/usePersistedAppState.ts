import { registerWorkspaceDocumentPersistFlush } from '@contexts/workspace/presentation/renderer'
import { currentManagedClaudeCompatibilityNotice } from '@contexts/workspace/presentation/renderer/utils/managedClaudeCompatibilityNotice'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { PersistedAppState } from '@contexts/workspace/presentation/renderer/types'
import {
  flushScheduledPersistedStateWrite,
  isConflictRetryAtCap,
  subscribeRetrySettled,
  type PersistWriteResult,
  schedulePersistedStateWrite,
} from '@contexts/workspace/presentation/renderer/utils/persistence'
import type { PersistNotice } from '../types'
import { useAppStore } from '../store/useAppStore'
import { flushScheduledScrollbackWrites } from '@contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule'
import { CANVAS_PENDING_WRITES_FLUSH_EVENT } from '@contexts/workspace/presentation/renderer/utils/persistence/pendingWritesFlushEvent'
import { toErrorMessage } from '../utils/format'
import { createPersistenceDiagnostics, persistenceFailureNoticeKey } from './persistenceDiagnostics'
import { logRuntimeDiagnostics } from '@app/renderer/debug/runtimeDiagnostics'

function flushTerminalScrollback(): void {
  if (typeof window === 'undefined') {
    return
  }

  window.dispatchEvent(new Event(CANVAS_PENDING_WRITES_FLUSH_EVENT))
}

export function usePersistedAppState({
  isHydrated,
  producePersistedState,
}: {
  isHydrated: boolean
  producePersistedState: () => PersistedAppState
}): {
  persistNotice: PersistNotice | null
  requestPersistFlush: () => void
  flushPersistNow: () => void
} {
  const { t } = useTranslation()
  const persistNotice = useAppStore(state => state.persistNotice)
  const setPersistNotice = useAppStore(state => state.setPersistNotice)
  const persistFlushRequestedRef = useRef(false)
  const initialHydrationWriteSkippedRef = useRef(false)
  const diagnosticsRef = useRef<ReturnType<typeof createPersistenceDiagnostics> | null>(null)
  diagnosticsRef.current ??= createPersistenceDiagnostics(logRuntimeDiagnostics)

  const handlePersistWriteResult = useCallback(
    (result: PersistWriteResult) => {
      const noticeKey = result.ok ? null : persistenceFailureNoticeKey(result)
      diagnosticsRef.current?.(result, noticeKey, Date.now())
      // A lost race is retried quietly; the user hears about it only once the backoff hit its cap.
      const quietConflict = !result.ok && result.reason === 'conflict' && !isConflictRetryAtCap()
      setPersistNotice(previous => {
        if (previous?.kind === 'connection') {
          return previous
        }
        if (result.ok) {
          if (result.level === 'full') {
            return previous?.kind === 'recovery' ||
              /* @compat managed-claude-worker-support */ previous?.kind === 'compatibility'
              ? previous
              : /* @compat managed-claude-worker-support */ currentManagedClaudeCompatibilityNotice()
          }

          const message =
            result.level === 'no_scrollback'
              ? t('persistence.savedWithoutScrollback')
              : t('persistence.savedSettingsOnly')

          const next: PersistNotice = { tone: 'warning', message, kind: 'write' }
          return previous?.tone === next.tone &&
            previous.message === next.message &&
            previous.kind === next.kind
            ? previous
            : next
        }

        if (quietConflict) {
          return previous
        }

        const identityConflict = result.error.code === 'persistence.owned_node_identity_conflict'
        const message = t(noticeKey!, { message: toErrorMessage(result.error) })

        const next: PersistNotice = {
          tone: identityConflict ? 'warning' : 'error',
          message,
          kind: 'write',
        }
        return previous?.tone === next.tone &&
          previous.message === next.message &&
          previous.kind === next.kind
          ? previous
          : next
      })
    },
    [setPersistNotice, t],
  )

  // A remote commit that already contains the unsaved change settles it without any write; the
  // failure notice it left behind is then stale.
  useEffect(
    () =>
      subscribeRetrySettled(() => {
        setPersistNotice(previous =>
          previous?.kind === 'write' && previous.tone === 'error' ? null : previous,
        )
      }),
    [setPersistNotice],
  )

  const requestPersistFlush = useCallback(() => {
    persistFlushRequestedRef.current = true

    // Most callers also update the app-state object, which naturally reruns
    // the persistence effect below. Canvas disclosure state lives in a
    // presentation store, though, so collapsing a node may not change that
    // object at all. Schedule a write here as well so the preference is
    // durable even when it is the only change before the app closes.
    if (isHydrated) {
      schedulePersistedStateWrite(producePersistedState, {
        onResult: handlePersistWriteResult,
      })
      // Every requested flush runs here, once the caller's synchronous work is done, whether or
      // not that work wrote the store: the flush then sees all of the turn's writes.
      queueMicrotask(() => {
        if (persistFlushRequestedRef.current) {
          persistFlushRequestedRef.current = false
          flushScheduledPersistedStateWrite()
        }
      })
    }
  }, [handlePersistWriteResult, isHydrated, producePersistedState])

  // One registration for the shell's lifetime, calling the latest `requestPersistFlush`. Its
  // identity changes with hydration and the language; re-registering on each change left the
  // child effects of that commit with nothing to reach, because React runs every passive cleanup
  // of a commit before any passive setup. A layout effect registers before any passive effect of
  // the first commit runs.
  const requestPersistFlushRef = useRef(requestPersistFlush)
  useLayoutEffect(() => {
    requestPersistFlushRef.current = requestPersistFlush
  }, [requestPersistFlush])
  useLayoutEffect(
    () => registerWorkspaceDocumentPersistFlush(() => requestPersistFlushRef.current()),
    [],
  )

  useEffect(() => {
    if (window.opencoveApi?.meta?.isTest) {
      return
    }

    const handleBeforeUnload = () => {
      flushTerminalScrollback()
      flushScheduledScrollbackWrites()
      flushScheduledPersistedStateWrite()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      flushTerminalScrollback()
      flushScheduledScrollbackWrites()
      flushScheduledPersistedStateWrite()
    }
  }, [])

  useEffect(() => {
    if (!isHydrated) {
      initialHydrationWriteSkippedRef.current = false
      return
    }

    if (!initialHydrationWriteSkippedRef.current && !persistFlushRequestedRef.current) {
      initialHydrationWriteSkippedRef.current = true
      return
    }

    initialHydrationWriteSkippedRef.current = true
    schedulePersistedStateWrite(producePersistedState, { onResult: handlePersistWriteResult })

    if (persistFlushRequestedRef.current) {
      persistFlushRequestedRef.current = false
      flushScheduledPersistedStateWrite()
    }
  }, [handlePersistWriteResult, isHydrated, producePersistedState])

  // What is persisted is read from the store when a write runs, so a change to any of its parts
  // schedules one. The hook subscribes outside React: the shell does not render for a document
  // write only because that write has to be saved. A layout effect subscribes before any passive
  // effect of the commit where hydration flips, so a write a child's effect makes in that commit is
  // seen. The listener only schedules: a requested flush runs in the microtask
  // `requestPersistFlush` queued, after its caller's synchronous work.
  useLayoutEffect(() => {
    if (!isHydrated) {
      return undefined
    }
    return useAppStore.subscribe((state, previous) => {
      if (
        state.workspaces === previous.workspaces &&
        state.activeWorkspaceId === previous.activeWorkspaceId &&
        state.agentSettings === previous.agentSettings
      ) {
        return
      }
      schedulePersistedStateWrite(producePersistedState, { onResult: handlePersistWriteResult })
    })
  }, [handlePersistWriteResult, isHydrated, producePersistedState])

  const flushPersistNow = useCallback(() => {
    schedulePersistedStateWrite(producePersistedState, {
      delayMs: 0,
      onResult: handlePersistWriteResult,
    })
    flushTerminalScrollback()
    flushScheduledScrollbackWrites()
    flushScheduledPersistedStateWrite()
  }, [handlePersistWriteResult, producePersistedState])

  return { persistNotice, requestPersistFlush, flushPersistNow }
}
