# Website Window Node

Website Window Node lets a canvas node host a browser runtime while keeping durable canvas state separate from Electron `webContents` state. The complete browser capability plan and current implementation status live in `docs/canvas/BROWSER_WINDOW_CAPABILITY_SPEC.md`.

## Current Capabilities

- Create from canvas/pane menu.
- Create from pasted URL when website window paste is enabled.
- Navigate, go back, go forward, reload, stop and open the local start page.
- Support Safari-style start page search, local history, bookmarks, downloads, permission prompts and page find in client-native mode.
- Support `native` and `iframe` browser modes through Settings. The node toolbar no longer owns mode switching.
- Default browser nodes use the same footprint as four canonical terminal windows, then clamp normal windows to `90%` of the available canvas viewport.
- Support configurable default search engines for address-bar and start-page search text.
- Persist node URL, pinned flag, session mode, profile id, browser mode, fullscreen state, previous frame and current frame.
- Support session modes: `shared`, `incognito`, `profile`.
- Manage runtime lifecycle states: `active`, `warm`, `cold`.
- Capture an in-memory snapshot for cold placeholder.
- Enforce an active window budget and warm/cold discard policy.
- Keep selected hosts alive via `keepAliveHosts`.

## Runtime Owner

Main owns real website runtime through `WebsiteWindowManager`:

- creates and disposes `WebContentsView`
- applies bounds and viewport metrics
- handles lifecycle transitions
- emits state/snapshot/error/open-url events
- enforces active budget
- knows which page has the keyboard: it names the node of a page's close shortcut, and gives the keyboard back to the canvas when the focused page closes

Renderer owns:

- node chrome and canvas placement
- user intent controls
- durable node data edits
- start page and placeholder display
- page bounds: the page rect clipped to the rect of `.workspace-main`, the only source of the canvas area (its grid cell already excludes the header and the sidebar)

Renderer never owns `webContents` or Electron view lifecycle.

## IPC Surface

Channels are defined in `src/shared/contracts/ipc/channels.ts` and DTOs in `src/shared/contracts/dto/websiteWindow.ts`.

Current operations:

- `websiteWindow.configurePolicy`
- `websiteWindow.setOccluded`
- `websiteWindow.activate`
- `websiteWindow.deactivate`
- `websiteWindow.setBounds`
- `websiteWindow.navigate`
- `websiteWindow.goBack`
- `websiteWindow.goForward`
- `websiteWindow.reload`
- `websiteWindow.stop`
- `websiteWindow.findInPage`
- `websiteWindow.stopFindInPage`
- `websiteWindow.close`
- `websiteWindow.setPinned`
- `websiteWindow.setSession`
- `websiteWindow.captureSnapshot`

Events:

- `state`
- `snapshot`
- `closed`
- `error`
- `open-url`
- `find-result`
- `download`

`state` carries the full current state of a node, including `permissionPrompts`.

Browser profile operations are exposed separately through `browserProfile.*` preload APIs. Those APIs own history, bookmarks, downloads and permission decisions as client-local data. Website nodes now treat Home as a local start page projection rather than a remote homepage URL.

## DOM And The Live Page

A live page is a native view and covers any DOM of the renderer. Whatever belongs to the window and must be seen while the page is live (the permission bar, the lists of bookmarks, history and downloads) takes its own place between the toolbar and the page, and the page gives way. Playwright clicks DOM that lies behind the native view without complaint, so a test compares the element with `hostBounds`.

A page far from the middle of the canvas is released and shown as a picture. `resolveViewportFocusRatio` measures that distance with the place of an open list or bar counted as page: opening one is not a move of the window.

## Permission Prompts

Main owns every question (`websiteWindowPermissionPrompts.ts`, one registry per app window); the
renderer shows the first entry of `permissionPrompts` and keeps no state of its own about it.

- A prompt is `waiting -> allowed | denied | cancelled`, once. It exists only while the page now loaded in the node waits for the answer.
- The prompt is a bar between the toolbar and the page, which moves down while a question is open.
- Repeated requests of one page for the same origin and permission share one prompt. Each request is denied after 30 seconds.
- A prompt is cancelled (denied) when its page navigates, reloads, is replaced by an error page, crashes, or its view is given up (session change, discard, close). In-page navigation keeps it.
- A remembered answer is stored first and then settles every waiting request with the same Electron session, origin and permission, in all nodes. It is stored even when its request has just ended.
- Private sessions store nothing, so their next request asks again.

## Durable State

Persisted node data:

- `url`
- `pinned`
- `sessionMode`
- `profileId`
- `browserMode` for sync/WebUI fallback semantics. Desktop clients use Settings as the runtime mode owner.
- `isFullscreen`
- `previousFrame`
- node frame and canvas metadata

Not persisted:

- `webContents`
- browser cookies/cache, history, bookmarks, downloads and permission decisions in shared workspace state
- DOM / JS heap
- current scroll position or form state
- in-memory snapshot image
- runtime lifecycle object

## Lifecycle

`active`:

- The node has a live `WebContentsView`.
- Bounds and viewport metrics are applied from canvas state.

`warm`:

- Runtime remains available but is not the active visible view.
- Used when active budget is exceeded or node is deactivated.

`cold`:

- Runtime view is disposed to release resources.
- Node can display a snapshot or placeholder.
- Reactivation recreates runtime and loads desired URL.

Pinned nodes and `keepAliveHosts` influence discard behavior but do not make browser runtime state durable.

## Security

- Website runtime is hosted by Main-managed Electron views.
- Renderer communicates through validated IPC.
- Electron security baseline remains `contextIsolation: true`, `nodeIntegration: false`, and sandboxed web content where applicable.
- Full native browser capability exists only in the desktop/client runtime.
- WebUI-created browser nodes default to iframe mode.
- WebUI renders synced native nodes as a client-only placeholder and only switches to iframe after explicit user action.
- iframe mode uses an explicit app `frame-src` CSP allowance and the strongest compatible sandbox found for the fallback path, including `allow-same-origin` and user-activated top navigation. It also rewrites Google search/home iframe sources to `igu=1` where applicable, but cannot bypass remote `X-Frame-Options`, CSP `frame-ancestors`, login, cookie or browser embedding policy.

## Verification Anchors

- `tests/e2e/workspace-canvas.website-window.spec.ts`
- `tests/e2e/workspace-canvas.website-window.freeze.spec.ts`
- `tests/e2e/workspace-canvas.website-window.project-switch.spec.ts` (also the remembered permission answer)
- `tests/unit/contexts/websiteWindowPermissionPrompts.spec.ts`
- `tests/e2e/workspace-canvas.website-window.device-pixel-ratio.spec.ts`
- `tests/e2e/workspace-canvas.website-window.iframe.spec.ts`
- `tests/e2e/workspace-canvas.website-window.cli.spec.ts` (CLI navigate and reload reach the live page; see `docs/cli/WEBSITE.md`)
- `src/app/main/websiteWindow/WebsiteWindowManager.ts`
