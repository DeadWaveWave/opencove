# Terminal Links

Terminal links are transient projections of the displayed xterm buffer. Detection, source-aware
resolution, pointer intent and workspace navigation have separate owners. Link handling never
changes the terminal's durable execution directory, session recovery state or canonical geometry.

## Detection and coordinates

The renderer reads a complete soft-wrapped logical line through the public xterm buffer API.
UTF-16 string offsets are mapped to cell columns using each cell's text and width; xterm link
ranges are one-based and inclusive. Every physical row of a link resolves to the same target.
Scanning is bounded to 200 rows and 20,000 characters. An incomplete over-budget candidate is
not offered as a truncated link. Hard newlines are boundaries except for file candidates whose
upper row fills the right edge (at most one empty cell, measured with real Claude Code / Codex
TUIs at 60/90/120 columns). Those candidates may span a chain of hard-broken rows, omitting
continuation indentation. Their range covers both halves and their snapshot fingerprints every
participating row, including indentation and hard/soft-wrap state. URLs never use this exception.
Indentation or trailing slashes alone are not sufficient evidence to concatenate output.

A cross-row file candidate is speculative until filesystem stat verifies the joined path on
activation. Only `not_found` falls back to the originally detected fragment on the clicked
logical line, with that fragment's original editor selection and consent behavior. Other failures
(including `not_approved`, `outside_mount`, `forbidden`, and `unavailable`) retain the joined
identity and existing error/consent flow. This preserves the filesystem boundary as authority;
detection itself performs no IO.
A hard-wrap chain that exceeds the scan budget is not joined; its rows keep the links they have
without joining.

Full-width/CJK punctuation and ideographic space (U+3000) delimit automatically detected paths
and URLs, while CJK letters remain valid path characters (`docs/设计说明.md`, `报告/第一版.md:3`).
As with ASCII bracket boundaries, a filename containing full-width brackets such as
`报告（终版）.pdf` is cut at those boundaries rather than detected as a complete filename.

URL and file detectors produce candidates without IO. Complete quoted/compiler paths take
precedence over overlapping partial paths. Raw filesystem percent characters are preserved;
only file URIs undergo URI decoding. Detected links and native OSC 8 links use the same action
owner, and OSC 8 hover shows the target address rather than trusting its visible label.
OpenCove declines HTTP(S) OSC 8 URIs containing the shared CJK boundary punctuation: the
[OSC 8 encoding rule](https://gist.github.com/egmontkob/eb114294efbcd5adb1944c9f3cb5feda#encodings)
requires ASCII/URI-encoded destinations, while prose autolinkers can swallow that punctuation and
the following sentence. Without an attached OSC attribute, text detection owns the visible text;
an unclosed-link replacement passes through to end the previous destination but remains inert.

## Source context and resolution

A link's identity is its source endpoint and path; the terminal's mount is a route. The current
visual Space never changes that identity. Files within the source mount use the mounted
filesystem Control Surface. A local endpoint path outside that mount falls back to the local
unscoped filesystem and its approved-root checks; its resolved target has no mount. Remote
sources never fall back to the local filesystem, including mount-scope and transport failures.

A mount root that is a symlink has a second spelling, its real path, which is what programs usually
print. The mounted stat accepts both and answers the URI in the mount's own spelling
([Mount Routing](../canvas/FILESYSTEM.md#mount-routing)). The resolved target takes that URI, so a
file has one identity however it was printed; the printed path is kept for display and Copy. A
Worker which cannot tell the root's real path refuses the printed spelling with `outside_mount`.
A local target also keeps the printed URI (`unmountedUri`) for a Space that is not on the mount;
see [Workspace destinations](#workspace-destinations).

Unresolved links distinguish outside the Worker mount (`outside_mount`), missing approval
(`not_approved`), missing entries (`not_found`), OS permissions (`forbidden`) and unavailable
transport. Desktop local links requiring approval offer an Open action with an ellipsis.
The action, or a direct modifier-click, requests a main-owned native confirmation showing the
absolute path. A file can be approved alone (siblings remain unapproved) or with its containing
folder; a directory can be approved itself. Cancellation closes the card and restores terminal
focus. Approval re-resolves the link before opening. Renderer requests alone cannot grant access;
Web and remote sources have no local consent action.

OSC 7 directory observations are scoped to normal-buffer markers and the source host/platform.
They are runtime observations of the displayed stream, not durable cwd facts. Historical rows
retain their own observed directory. Snapshot replay is suspended from observation; clear,
reset, reflow, alternate-buffer transitions and source changes invalidate observations. An
unknown/foreign host cannot redirect path interpretation. Shells which do not emit OSC 7, and
restored output without directory observations, use the launch directory only as a candidate
requiring explicit confirmation. No shell prompt text is parsed to infer cwd.

The existing endpoint home-directory query may include a source hostname. Older workers can
omit it; unverified home/host metadata stays unknown. These optional fields require no stored
workspace migration. Host platform metadata does not provide a WSL path translation contract;
paths inside WSL are not translated into Windows host paths by this resolver.

## Actions and lifecycle

Hover displays the destination in a status strip at the bottom left of the terminal. Ordinary
single click offers a compact vertical action menu after selection gestures have been excluded.
Its primary action names the destination (browser, file, or directory); Copy is a secondary
header action. Showing the menu preserves terminal focus, Tab enters its actions, and Escape
dismisses it. macOS Command-click and Windows/Linux Control-click open a verified target directly;
adding Shift opens local files with the system default application. Control-click
on macOS, auxiliary buttons, other selection modifiers, double-clicks and drags retain their original
semantics. In mouse-reporting TUIs, ordinary clicks go to the application; an explicit link
navigation gesture is consumed before PTY mouse reporting.

One controller owns a gesture. Ordinary mouseup still reaches xterm's selection cleanup; the
cleared activation draft prevents duplicate navigation. An ordinary click on an OSC 8 link can
span output parsing and native link revalidation. Its intent is kept while the displayed logical
line is unchanged, and the menu opens only after xterm confirms the same range and destination;
the single-click delay is not a render deadline. A changed destination, a selection gesture,
Escape and lifecycle cleanup cancel the kept intent. Modifier navigation still requires a current
target. The consumed-gesture marker also keeps canvas viewport normalization from interpreting the
same action. Providers, DOM listeners, timers and cwd markers are disposed with the xterm instance.
Delayed results must still match the source session, context and buffer snapshot before
displaying or opening a target.

Known web URLs open synchronously in the browser's user-activation stack. A pending file lookup
shows a disabled Open action until resolved. Explicit file opening rechecks the target and
preserves line/column ranges through a transient document navigation request. Escape and Copy
restore terminal focus; successful file navigation owns editor focus. Remote loopback URLs are
not silently opened on the viewer's machine when no forwarding route is available.

## Workspace destinations

Files open through the same document materialization path as Space Explorer. Mounted targets
require a matching source mount even when the terminal has moved between Spaces. Local unmounted
targets, including fallback from a source mount, open in the source's containing Space or at
workspace root if there is none. A local target that its mount spells another way than it was
printed is unmounted too when the source's containing Space is not on that mount. An agent that
moved its Space to a local worktree of a symlinked project is in this state: the agent keeps the
mount, and the Space, which names the worktree by its real path, has none. The file then opens in
that Space by its printed URI, as its Explorer names it. Unmounted document nodes carry an explicit
`{ endpointId: 'local', mountId: null }` binding that survives persistence and never inherits the
Space's mount. Reuse requires the same URI (the one the mount answered), destination Space and resolved mount. Pending
navigation checks the source terminal's own binding, independently of the target's route. On Electron, verified local directories open in the system
file manager through the existing approved-path boundary; they do not require a matching Space.
This requires a confirmed local Home Worker, because its `local` endpoint name alone does not
prove that files are on the viewing Desktop.
Remote and Web directory actions navigate a matching Space Explorer and never fall back to the
viewer's local filesystem. Ambiguous destinations do not select an arbitrary Space.

## Regression layers

- Real xterm buffer tests cover Unicode widths, wrapped rows, interval endpoints, quoted paths,
  URI encoding, stale snapshots and bounded input.
- Resolver and contract tests cover source identity, scope failures, old remote metadata and
  launch-directory confirmation.
- Renderer tests cover late async results, browser user activation and editor readiness.
- Electron/Web Playwright tests cover actual mouse clicks, selection, menus, platform modifiers,
  canvas transforms and document line/column navigation.
