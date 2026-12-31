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

Where the edge of the canvas cuts a page off, main keeps the whole page in its place and cuts what shows. Linux and Windows cut the native view itself. macOS does not (#985), so `websiteWindowHostClip.ts` and `websiteWindowCoveredMouse.ts` do two things there:

- The host has a layer of its own, because only a layer cuts the page in it. Such a host shows nothing at all when it is narrower or lower than 32 points, so it grows to the side on which the page has nothing more to show.
- The native view still gets the mouse on the part of the sidebar or header that it lies under. Main hands that mouse to the app; a press stays with the side where it began. Electron leaves the modifier keys out of a mouse event, so main hears them from the keyboard (`websiteWindowModifierKeys.ts`): a click with Control opens a menu. The wheel scrolls the page there, because Electron does not tell how far it turned. A page that holds the pointer (pointer lock) keeps the mouse: macOS then counts the screen position on while the pointer stands still.

A page far from the middle of the canvas is released and shown as a picture. `resolveViewportFocusRatio` measures that distance with the place of an open list or bar counted as page: opening one is not a move of the window.

## Permission Prompts

Main owns every question (`websiteWindowPermissionPrompts.ts`, one registry per app window); the
renderer shows the first entry of `permissionPrompts` and keeps no state of its own about it.

- A prompt is `waiting -> allowed | denied | cancelled`, once. It exists only while the page now loaded in the node waits for the answer.
- The prompt is a bar between the toolbar and the page, which moves down while a question is open.
- The bar names the permission in plain words (`websiteNode.permissions` in both languages). Electron calls the camera and the microphone `media`; main tells them apart by the media types of the request, and each has its own answer. A request for both is one prompt, and asks only for what is not decided yet.
- Repeated requests of one page for the same origin and permission share one prompt. Each request is denied after 5 minutes: no answer never grants anything.
- A prompt is cancelled (denied) when its page navigates, reloads, is replaced by an error page, crashes, or its view is given up (session change, discard, close). In-page navigation keeps it.
- A remembered answer is stored first and then settles every waiting request with the same Electron session, origin and permission, in all nodes. It is stored even when its request has just ended.
- **Whose question it is comes from the origin of the frame, never from its address.** Electron tells only the address. A sandboxed page (`sandbox` attribute or policy) has the address of its site but no origin, and an empty frame of another site has no address at all. `resolveRequestingOrigin` looks up the frame. When a frame has no origin, or two frames with one address have different ones, remembered answers do not count, the answer is not remembered, and the bar names the site of the address or says "Embedded content without an address".
- Private sessions store nothing. The bar offers no "Remember" there (`canRemember`), and main treats every answer as not remembered, whatever the caller sends: it settles only the question of its page, and the next request asks again.

### What A Page Reads About Its Permissions

A page can look at a permission without asking for it (`navigator.permissions.query`, `Notification.permission`). `check` of the same registry gives the answer:

| What a person did                                      | The page reads                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Nothing yet, no answer in time, or Deny                | `denied`                                                                         |
| Allow, not remembered                                  | `granted` for this origin in this page, until the page is gone                   |
| Allow, remembered                                      | `granted` in every page and service worker of the origin in this Electron session |

- **A true answer is more than words.** In Electron 45 it alone, without a request, opens the names of the cameras, microphones and speakers, notifications, idle detection, the fonts of the computer and files the page holds. So it is true only for a permission that a person allowed by that name, and nothing else becomes true with it. A page never asks for the fonts, so they stay closed.
- `granted` answers no request. After an Allow that is not remembered the next use is a new question. Only notifications are different: Electron sends a request for each one that a page shows, so an allowed page is not asked again.
- **Files are never `granted`.** That check is about one file, and a yes lets the page read and overwrite it.
- The origin is the one of the frame that looks. A frame of another site gets its own answer, and a frame without an origin always reads `denied`.
- Electron knows only yes and no here, so a page that has not asked reads `denied`, not `prompt`. A site that gives up at `denied` without asking still shows no question.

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
- `tests/e2e/workspace-canvas.website-window.permission-state.spec.ts` (what a page reads after each answer, with the real Electron)
- `tests/e2e/workspace-canvas.website-window.device-pixel-ratio.spec.ts`
- `tests/e2e/workspace-canvas.website-window.sidebar-clip.mac.spec.ts` (macOS only: photographs the screen, because the numbers can be right while the page still paints over the sidebar)
- `tests/e2e/workspace-canvas.website-window.iframe.spec.ts`
- `tests/e2e/workspace-canvas.website-window.cli.spec.ts` (CLI navigate and reload reach the live page; see `docs/cli/WEBSITE.md`)
- `src/app/main/websiteWindow/WebsiteWindowManager.ts`
