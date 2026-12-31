import type { WebsiteWindowManager } from '../../src/app/main/websiteWindow/WebsiteWindowManager'
import type { WebsiteWindowRuntime } from '../../src/app/main/websiteWindow/websiteWindowRuntime'

declare global {
  namespace Electron {
    interface BrowserWindow {
      /** Main keeps the manager of a window's website pages on the window. */
      __opencoveWebsiteWindowManager: Pick<WebsiteWindowManager, keyof WebsiteWindowManager> & {
        runtimeByNodeId: Map<string, WebsiteWindowRuntime>
      }
    }
  }
}
