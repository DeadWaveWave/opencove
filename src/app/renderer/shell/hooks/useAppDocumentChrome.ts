import { useEffect } from 'react'
import { selectActiveWorkspaceName } from '../store/appStoreSelectors'
import { useAppStore } from '../store/useAppStore'

/**
 * The window title follows the shown workspace's name. It subscribes to the store outside React,
 * so the title changes without the shell rendering for it.
 */
export function useAppDocumentChrome(): void {
  useEffect(() => {
    const apply = (): void => {
      const name = selectActiveWorkspaceName(useAppStore.getState())
      document.title = name ? `${name} — OpenCove` : 'OpenCove'
    }
    apply()
    return useAppStore.subscribe(apply)
  }, [])

  const platform =
    typeof window !== 'undefined' && window.opencoveApi?.meta?.platform
      ? window.opencoveApi.meta.platform
      : undefined

  useEffect(() => {
    if (platform) {
      document.documentElement.dataset.covePlatform = platform
    }
  }, [platform])
}
