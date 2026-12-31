# Application Close and Quit Shortcuts

Desktop application shortcuts are reserved at the Electron input boundary, including
native website views. They are independent of configurable canvas commands and the
terminal-focused canvas-shortcut preference.

## Behavior

| Platform | Close selected window node | Guarded keyboard quit |
| --- | --- | --- |
| macOS | Cmd+W | Press Cmd+Q twice within 1.5 seconds |
| Windows | Ctrl+W | No new mapping; preserve existing exit commands |
| Linux | Ctrl+W | No new mapping; preserve existing exit commands |

Close never closes the host BrowserWindow or quits the application, including an empty
canvas, no target node, a disabled canvas, or an unavailable renderer.

A shortcut pressed in the page of a website window closes that website window, whatever
the canvas has focused or selected, and the keyboard returns to the canvas. Contents that
are neither the canvas nor a website page, such as DevTools, consume the shortcut and
close nothing.

Pressed in the canvas, actual DOM focus inside a node of the active canvas takes
priority, including terminal and editor input without canvas selection or with a stale
selection elsewhere. Without node focus, a single selected node is the target; multiple
selected nodes require the user to focus the window to close. Selection array order does
not imply focus. Focus outside the active canvas never identifies a node in that canvas,
and hidden nodes cannot close. Bulk deletion remains a separate command with its existing
confirmation semantics. Document nodes use their existing save-before-close and conflict
handling.

Closing a window ends the Agent in it, and that run cannot be brought back in the same state. The
shortcut is easily pressed by accident (Ctrl+W deletes a word in a shell), so it asks first when
the window holds an unfinished run: an Agent window, or a terminal that hosts an Agent, whose Agent
works or waits for an answer or an approval. The state is the live one the window itself shows
(`resolveUnfinishedAgentRun` in `workspaceNodeRuntimeStatus.ts`), never the stored one. The question
is the canvas's confirmation dialog; it names the window as its header does (`resolveShownTitle`), also one without a title.
"Keep open" has the focus, "Close window" closes. While it (or
the question of the Delete key) is open, a further press closes nothing, whichever window or website
page it came from. An idle or ended Agent, a plain terminal and every other window close at once, and
so does the close button in the window's header, which is a deliberate click. There is no setting.

On macOS the first Cmd+Q displays a localized warning. Autorepeat never confirms quitting.
The second non-repeat keydown within 1.5 seconds confirms quitting. Electron's macOS
Command input stream can omit keyup, so confirmation cannot depend on release. Timeout,
another non-modifier key, host blur, navigation, renderer loss and disposal cancel the
attempt. Explicit menu Quit, window controls, OS shutdown and application updates keep
their existing lifecycle behavior. Windows/Linux Ctrl+Q remains available to terminal
XON and other existing consumers.

## Ownership and Invariants

| State | Owner | Write entry | Restart source |
| --- | --- | --- | --- |
| Quit confirmation | Main window input policy | Keyboard input and lifecycle cancellation | None; transient |
| Contents that had the keyboard | Main | `before-input-event` source | None; transient |
| Selected nodes and focused target | Workspace Renderer | Existing selection and DOM focus | Existing workspace/view state |
| Close in flight | Workspace Renderer shortcut subscription | Existing node close operation | None; transient |
| Question before closing | Canvas store `ui.nodeDeleteConfirmation` | `requestShortcutClose`, the dialog's buttons | None; transient |
| Warning | App shell Renderer | Validated Main event | None; derived UI |
| Durable flush and Worker shutdown | Existing Main quit coordinator | Confirmed `app.quit()` | Existing persisted state |

1. A close shortcut cannot become host-window close or application quit.
2. Unconfirmed keyboard quit cannot begin persistence/Worker shutdown; confirmation
   enters the existing quit coordinator exactly once.
3. Every close event names its target: `canvas-focus` for the canvas, or the node whose
   website page received the key. A key pressed in a page can only close that page's own window.
4. The close shortcut never ends an unfinished Agent run without an answer to its question.
5. Node closure uses that target and existing node/document owners. No selection snapshot, quit
   confirmation or additional durable truth is mirrored into Main.

Main consumes `before-input-event` before page events and native menu accelerators,
then sends a fixed semantic event through Preload. A website page is a native view, so the
canvas DOM cannot see that it took the keyboard: `document.activeElement` still names the
window used before it. Only Main can tell the sources apart. Preload validates the event union,
exposes only subscription/unsubscription and never exposes a renderer-callable quit API.
Each host owns its policy and cancels its timer/listeners on disposal. Async node-close
requests suppress duplicates and only publish failures while their subscription is live.
No schema, migration, recovery policy or executable architecture rule changes are required.

## Rationale and Regression

The policy adapts Chromium's deliberate quit confirmation to Electron's input stream.
It uses two non-repeat keydowns instead of a native nested event loop or a hold timer.
Chrome's Windows shortcut differs from macOS; Ctrl+Q is intentionally not generalized.

- [Chrome shortcuts](https://support.google.com/chrome/answer/157179)
- [Chromium quit confirmation implementation](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/cocoa/confirm_quit_panel_controller.mm)
- [Electron before-input-event](https://www.electronjs.org/docs/latest/api/web-contents#event-before-input-event)

Regression coverage: `applicationShortcutPolicy.spec.ts`, `applicationShortcuts.spec.ts`,
`applicationShortcutEvent.spec.ts`, `closeSelectedNodeShortcut.spec.tsx`,
`closeShortcut.workingAgent.spec.tsx`,
`websiteWindowManager.keyboard.spec.ts`, `application-shortcuts.mac/windows.spec.ts`, and the
close-shortcut journey in `workspace-canvas.website-window.spec.ts` (every platform).
The platform E2E files run on their corresponding CI runners. Policy tests exercise
macOS, Windows and Linux modifier semantics on every host.
