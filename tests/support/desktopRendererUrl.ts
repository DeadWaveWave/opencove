import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * A page of the desktop renderer as `assertDesktopSender` accepts it. The check resolves the
 * renderer directory next to its own module (`../renderer` from `src/app/main/ipc` here, from the
 * bundled `out/main` in the packaged app, where it is `out/renderer`).
 */
export const DESKTOP_RENDERER_URL = pathToFileURL(resolve('src/app/main/renderer/index.html')).href
