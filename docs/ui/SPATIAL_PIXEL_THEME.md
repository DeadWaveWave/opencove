# Spatial Pixel Theme

Pixel is OpenCove's main tone, not a theme to opt into (owner, 2026-11-08): Cove's own dark and
light appearances carry it through the pixel wall and pixel icons. Both appearances share clear
node boundaries, quiet Space planes and bounded output activity feedback. The pixel background, creation and close effects can be switched
independently in Settings → Appearance. These effects do not change terminal execution behavior.

## Theme ownership

`settings.uiTheme` remains the single source of truth. The former hand-written Pixel themes
(`pixel`, `pixel-light`) are retired: `RETIRED_UI_THEMES` loads them as Cove `dark` and `light`,
and plugin themes that `extends` them resolve the same way. Colors come from the generated Cove
stylesheet and are consumed through semantic `--cove-*` tokens. Terminal colors continue through
the existing applied appearance snapshot owner.

Node surface color and node material are separate tokens: consumers such as Document Node use the
surface color in `color-mix`, so the surface token must not become a gradient. Node header, input,
resize, selection and Find geometry keep their existing contracts.

The light appearance retains the same label semantics, focus distinction and Space geometry. It supplies darker effect colors for visible particles on a light canvas. Its ordinary
terminal and Monaco editor use light reading surfaces; explicit dark terminal mode keeps its own
dark scope. Switching either direction must preserve live terminal/editor instances and dimensions.
Each appearance generates its own 16 ANSI colors; light's foreground colors are tuned for the light
terminal surface, with white and bright white kept as background colors. These colors travel
through the same revisioned appearance snapshot as the background and cursor, including OSC palette
queries. A dark terminal under a light shell takes the dark palette.

All nine node kinds share one anatomy: one neutral solid slab with a hairline and a soft shadow; the
kind shows only in the colour of the header's icon. Headers are flat, with no line under them, and
their controls appear on demand. Terminal content sits on the same slab. Images retain their
image-first layout with matching frame treatment. Spaces are lightweight region boundaries: one
faint neutral wash inside a neutral contour, the same at every zoom. Large Spaces have no broad
blur, gradient, shadow or decorative corner patches.
Entity labels and semantic warning/error colors stay independent of the theme's accent.

## Color identity and lightweight chrome

A window without a label has a neutral frame. An explicit label colours the frame and draws a short
flag at the header's leading corner, the same in every theme. The existing label-color owner projects
its resolved color onto the React Flow wrapper through `data-cove-label-color`; it does not change
label inheritance, filtering, selection, geometry or persisted data. Removing the label removes this
presentation attribute, so old tint cannot remain on the frame.

Terminal, Task, Note, Document, Role, Website and Image use one family of 9×9 pixel glyphs in their
kind colour. Agent windows, including terminal Agent overlays, draw their resolved provider's brand
mark in the AI kind colour instead (owner, 2026-11-06): the vendor reads at a glance and the colour
still names the kind. This applies to the header, the collapsed card, the glance card and the command
center. `resolveAgentPresentationProvider` supplies the provider; titles are never
parsed to guess a brand, and an Agent without a known provider shows the AI pixel glyph. Everywhere
else (create tools, menus, settings, task sessions, the sidebar) the mark takes the ink of the icons
beside it, never the vendor's colour. Plain terminals retain the terminal icon. Image's icon and flag
are overlays, preserving its image-first layout. Header titles use medium weight, with existing sizes, action targets and terminal
body geometry preserved.

Up close a Space is a plane slightly darker than the canvas with a hairline; its colour shows only in
the 8px square before its name. From 92% down it turns into a solid plate, complete at 60%, with a
faint tint of its colour, and its caption into the tab of that plate. Its caption, the card it becomes far away and what each zoom level shows are
described in the [UI standard](./README.md) under 速览与远景.

Individual collapsed windows become cards with single-click expansion: a window has exactly two
forms, window and card. A card names its window (title, a second line and a status or facts line) and
carries a pixel pile in its kind's ramp that thickens toward the glyph cell on the right. Only running
cards move: an Agent at work orbits its glyph, a task in progress sweeps, a running terminal streams
from the top (a plain terminal only after real output), and waiting beats slowly. Agent cards do not
read or poll a message preview. Status text remains available on hover and to assistive technology,
including when working effects or motion are disabled. Cards replace the full window side-stream
effect while collapsed; runtime size and lifecycle stay unchanged.

A collapsed Space is a compact frame with one clickable icon for each contained window, including
descendant Spaces' windows. Agent icons retain provider identity and use the shared authoritative
runtime status projection. A plain terminal shows session Running/Exited/Connecting; this is not a
claim that a shell command is busy. Clicking an icon reveals its Space and target window without
changing other windows' individual collapse preferences. The header's collapse-and-arrange action
is independent from collapsing the Space and offers an explicit undo.

Input focus remains a separate full-frame highlight using the existing theme focus tokens. The label
flag remains visible while the focused frame lights up. Color identity must not
create batch selection, hide dirty/error indicators or change terminal/editor colors. Controls,
context menus, branch actions and title editing retain their original behavior and accessible names.

## Effect preferences

Settings → Appearance exposes these persisted preferences:

- `canvasBackgroundStyle`: `pixel` (the pixel wall, the default), `minimal` (「简约」: the neutral
  dot grid, still until an event, with output ripples through its dots) or `off` (「关闭」: the dot
  grid with no background effects). It replaces the old `canvasPixelBackgroundEnabled` switch,
  read once at load: on becomes `pixel`, off becomes `off`. A theme whose background effect is not
  `pixel` keeps its own background (or none) under `pixel`; its custom background never runs
  under `minimal`.
- `canvasBackgroundTwinkleEnabled` (「背景流动」/ Moving Background, default on): the currents drift
  and the pointer carries a light. Off, the currents hold still and the wall paints only when the
  view or a window changes; work light keeps moving. Only applies to `pixel`.
- `nodeCreationPixelEffectEnabled`: transparent assembly, converging fragments and virtual pixel rim.
- `nodeClosePixelEffectEnabled`: square fragments scattering from a successfully closed window.

The settings owner normalizes missing preferences to on (and `pixel`) for settings saved with a
retired Pixel theme and off (and `off`) for other legacy themes. Explicit choices survive theme changes and reload. Theme switching changes colors,
not preferences, and never replays creation or closing. Turning off an effect clears only its own
visual state immediately. With all three off the effect layer is unmounted; with only creation/close
enabled it schedules frames only while those effects are active.

Shared `--cove-pixel-*` tokens follow the applied theme: Cove maps them to its generated knowledge
blue, accent cyan and shell green, with the cyan one step darker in light mode to keep 3:1 on
surfaces. System follows the resolved light/dark palette. No pixel color encodes
selection, Agent status or success.

## Pixel wall

The wall is the canvas background: dark water under every window, drawn only with dots. The dots
never change size or brightness to show light; light decides how many of them are lit (an ordered
dither), so the same picture works from one window to a hundred.

- The lattice (`pixelWall/wallLattice.ts`) stands still in the world. A dot is always 2 CSS px;
  points are 1.5 world px apart times a power of two that keeps them (√½, √2] dots apart on screen.
  The threshold pattern (a 64 × 64 Bayer matrix) is self-similar: the points of a coarse lattice
  are the even points of the next finer one, in the same order. Zooming in therefore grows new dots
  between the old ones, with no step and no crossfade, and `density` keeps the brightness equal.
- At rest one point in sixteen shows, on the 24px canvas grid (`--cove-pixel-dot`); the ones halfway
  fade in as the lattice spreads. Below 13% light a point's own threshold decides
  (`wallTone.ts`: coverage 0.44 at full light, gamma 1.6).
- Light is computed once per cell on the CPU (`wallCells.ts`; cells stay 13–26 screen px): RGB is the
  colour already mixed over the ground and alpha is how much of it is light. WebGL2 samples that
  texture with linear filtering and draws ground, glow and dots in one pass; without WebGL2, or with
  a software GPU, `wall2d.ts` paints the same dots into a CSS-resolution canvas. Some browsers hand
  out a software context although it was refused in advance (`failIfMajorPerformanceCaveat`), and one
  frame there costs hundreds of milliseconds, so `createWallGl` also goes by the renderer's name.
- Currents: a few wide ribbons in three neighbouring hues of the accent (`--cove-pixel-current-1…3`)
  drift slowly and keep their size on screen at every zoom; the camera moves them at 35% of the
  canvas, so the water lies deeper than the windows. **They recede as the canvas fills**: from full
  strength on an empty canvas to 16% once windows cover half of it, and to 55% of that from 50% zoom
  down to 18%, where the lights are the picture. This is what keeps a busy canvas calm; do not add
  decoration that ignores it.
- Work light (`wallWorkLight.ts`, `workLight.ts`): only what is going on is lit, in the colour of the
  state and never of the window kind. Working is cyan and spreads wide with waves travelling
  outwards, and from afar breathes as a whole; waiting for you is amber, the strongest and always
  still; failed is red; a finished run leaves a pale rim that fades over 20s. Idle and standby
  windows cast no light. Reach is in screen px and from 60% down no longer shrinks (170 for work, 130
  for the rest), and there the light is half as strong (`CARDS_SPEAK`): the cards say what they do, the
  water only answers them. Many working windows share the water: each reaches
  `1/√(1 + 0.12(n − 1))` as far.
- Light belongs to the Space from afar (`wallPlates.ts`): its source grows from the window to the
  outermost Space's plate on the same ramp that makes the plate solid (`plateStrength`, equal to
  `--cove-space-plate`), all the way round and brightest beside the window. Below 36% a Space shows
  more and more only its loudest state. Where two lights meet, or a light lies on a current, the
  light with more to say keeps its colour, so cyan and amber never mix into green.
- A plain terminal flashes once when it prints after 3s of silence (`OUTPUT_SILENCE_MS`). A log that
  never stops goes dark again, so light that stays on always means an agent.
- Light is derived per frame from `resolveAgentPresentation` and never stored (I7). Restored windows
  start lit; new ones fade in over 700ms. Reduced motion or signals off holds the levels without
  waves, flashes or rims.
- Frosted glass: behind every window and the shell's chrome there are no dots, only the ground moved
  at most `WALL_TONE.frost` (0.3) toward the light. That is the bound the theme contrast checks use
  (I6, `tests/support/themeContrast.ts`). Each frame's cut-out is 3 CSS px wider than the window, 6
  from 60% down (`wallShore`), so windows never touch the dots and narrow gaps between them stay clean
  lines.
- Pointer light: a wide, faint accent light (400px) while the background moves; none with reduced
  motion.
- When the context is lost, the 2D canvas shows a still wall until the browser restores the context,
  then WebGL takes over again. The wall uses one WebGL context and releases it on unmount.
- Ambient motion follows the decorative scheduler: 30fps focused (12fps in the 2D fallback, and 2fps
  there while you type, because the text needs the same processor); one
  still frame and no frame loop while the window is not the focused one (the window's focus as main
  reports it: `blur`, `minimize` and `hide` count, and a Website view holding the keyboard does
  not); none while hidden or with reduced motion. Focus resumes from the still frame. A pan, zoom or
  window move repaints on the next display frame so the wall never trails the windows.
- First frame: the wall host paints the resting dots in CSS (`--cove-wall-dots`,
  `--cove-wall-origin-x/y`), aligned with the view it mounts in, so the first paint already shows
  them and the first drawn frame continues the same grid.
- The wall fills the app window and the shell floats on it (Tide 应用外壳). The app shell owns an
  empty layer (`.app-shell__wall`, `ShellWallLayerContext`); the canvas's wall portals its host
  there and stays the only writer of what it paints. The flow transform is measured from the
  canvas, so the wall adds the canvas's offset in the window (`placeWallViewport`); a world point
  stays under its window while the sidebar opens or closes. Everything outside
  the canvas is chrome (`resolveWallChrome`: the top bar and the sidebar, in any layout): the wall
  frosts it square-cornered like a window and keeps dots and the shockwave crest out of it. With a wall in the layer the top bar and sidebar read as one
  calm surface: `--cove-surface` (the generator's `--cove-glass-chrome` tint, contrast-checked
  against the frosted wall) mixed 40% into the opaque `--cove-panel`, with no backdrop-filter, so
  only a faint shimmer of the wall comes through. Without a wall
  (「简约」, 「关闭」, a theme's own background, no project) the layer is empty and the shell keeps
  its usual surfaces. The layout never changes. Outside the app shell (no layer) a wall stays inside
  its canvas.
- The settings page is one sheet of glass over the wall: half `--cove-surface-strong` (the
  generator's `--cove-glass-sheet`, 72% dark, 80% light, contrast-checked against the frosted wall)
  and half opaque `--cove-panel`, so the lights stay a hint of colour. Its tab strip, panel,
  navigation and content are transparent. While it covers the canvas it tells the shell
  (`useCoverShellWall`), and the wall frosts and caps all of itself and draws no window glass; the
  focus-zoom preview uncovers the canvas and keeps its own transparent look.
- E2E reads `window.__opencovePixelWallTestApi` (frame counts, a cell checksum, mean colour, the
  glass and chrome rects) and the host's `data-cove-wall-renderer` / `data-cove-wall-state` /
  `data-cove-wall-cell`.

## Showcase mode

For screen recordings and demos (Tide 6.1): the command center's "Enter Showcase Mode" hides the top
bar, the sidebar and every canvas control, docked or floating, and the canvas fills the window. The canvas shows the pixel wall whatever the saved background, the wall
keeps moving at the decorative frame rate even with twinkle off, and its clouds drift four times
faster; reduced motion still holds it still. Esc (when nothing open uses it first) or the same
command leaves. It is session state with one owner (`showcase/showcaseMode.ts`, which marks the
document with `data-cove-showcase`): nothing is saved, the layout returns exactly, and a restart
starts without it. A short hint says how to leave, then fades.

## Output ripples

Plain terminal output (the PTY event hub) that ends a silence of 3s sends one ripple out from the
window's centre: a true circle whose wavefront lights the dots it passes, in the colour of work, for
1100ms. Rings start at 0.35 times the sending window's short side; the radius adds
`reach * (1 - (1 - t)^2.2)` and amplitude decays by `(1 - t)^1.5`. A Gaussian band (`exp(-x²)`, width
at least 0.8 world cells) reaches 2.5 widths on either side. Output uses 240px reach, 30px width and
0.85 amplitude. The canvas carries at most 24 ripples, dropping the oldest when a new one arrives.

The 「简约」 grid has no work light, so there each working agent also sends a low sonar wave every 2.4s
(200/44/0.45 over 1600ms). Its lit dots use the strongest wave above 0.06, with size
`1.5 + round(v*4)*0.8` and alpha `min(1, 0.3+v)`, outside windows and shell chrome.

Agent PTY repaints send neither ripples nor light; authoritative state drives their light, waiting
and completion signals. A ripple only means output arrived, never a tool call, success or completion.
Reduced motion shows none; 「关闭」 has none. E2E reads `getRippleCount()` from the wall probe.

## Waiting for you

Waiting frames derive their border and the line on it from `resolveAgentPresentation`, including
restored windows: a 70% waiting-colour border and a 1px waiting-colour line inside it, with no blur
around it; the light around the window is the wall's. Only opacity pulses, 0.3 → 1 → 0.3 over
1300ms, ease-in-out. Reduced motion or signals off holds the line at 0.8. Failed windows keep
the failed-colour border until their authoritative status changes, independently of transient signals.
The line never paints behind text. Collapsed windows keep their compact status presentation.

A window whose agent waits for you (`resolveAgentPresentation` status `waiting`) sends a slow amber
ring every 3.6s while within 120 screen px of the view (1.8s, 170px reach, 30px width, 0.7
amplitude); reduced motion keeps only the light. When the window is entirely out of view, an edge beacon (`WorkspaceEdgeBeacons`)
sits where the line from the view's centre to the window meets the canvas edge: a neutral plate with
a pause mark, the title, the reason and an arrow, three at most (nearest first) and the rest as one
"+N". A beacon never covers another or a floating canvas control: it moves along its side, or inwards
from the top and the bottom, and folds into "+N" when there is no room.
A click opens the agent like every other way to it: a folded window opens, the camera goes to it, and the
cursor is in its terminal. Beacons are derived from
agent state and the viewport only; with no waiting windows the component does not follow the
view. Only the mark and the reason take the waiting colour, and nothing in a beacon moves. Sidebar
working rows show three cyan dots and the running time of the turn, with no spinner.

## Working patrol

With the pixel background the water shows work (Pixel wall, work light). Without it, two strings of
pixels travel around the outside of a working window's frame: two trains of eight pixels, 11 screen
px apart, with 3.5px heads and 2.5px tails, 6 screen px outside the frame at every zoom, snapped to
the canvas DPR (capped at 2). The head advances 240 world px/s with an ID-derived seed, and the
second train starts half the unexpanded world perimeter later. Only windows within a 40px margin
participate. The colour is the kind ink (`--cove-kind-<family>-ink`), or the blue/cyan/mint palette
for a theme without kind roles. Reduced motion keeps a static 1px frame highlight and no waves;
turning signals off removes the highlight too.

## Finished and failed runs

`WorkspaceWindowSignals` is the one owner of these signals. It watches `resolveAgentPresentation` and
only counts transitions seen live (a reload never signals):

- A run finishing (working → standby), at most once per window per 3s, in one pale colour
  (`--cove-wall-light-done`) whatever the window's kind: a line on the frame fades over 1000ms, 26
  sparks leave random points of the perimeter (speed 260, base life 700ms), and the wall sends a wide
  wave with a white crest that stays outside windows. Both waves last 2100ms; the wave uses 860px
  reach / 56px width / amplitude 1, the crest 900/22/0.95. The passing wave lights the rims of the
  windows it crosses: the maximum `amp(t)*exp(-x²)` over sweeping waves, where
  `x=(centreDistance-radius)/(width+halfShortSide)` and `|x|≤2.6`. Values below 0.02 clear the rim;
  DOM amplitude writes require a change over 0.025, with an unconditional reset to zero at the end.
  Hidden windows, reduced motion, signals off and unmount clear it; there is no sweep timer.
- A change into failed: the frame uses five horizontal offsets and scanline slices over 280ms
  (`steps(1, end)`), using individual `translate` so React Flow keeps its positioning transform; the
  canvas sheds 14 red sparks (speed 150, base life 560ms, gravity 320), and the wall sends a red ripple
  over 820ms, with 190px reach, 26px width and 0.95 amplitude.

Frame signals own a dedicated flash layer, one attribute (`data-cove-signal`) and one colour variable
on the window, only while they last, and never touch the fill behind its text. They follow the Agent
working effect switch. Reduced motion: the line holds opacity 0.9 for 600ms, then disappears; a failure
keeps its authoritative red border; no waves, sparks or glitch.

## Canvas effects

The effects canvas is a viewport-sized, read-only visual layer above the wall. It draws creation,
closing and working effects, completion/failure sparks, status corner marks, and the 「简约」 dot ripples. The ripples are
drawn first, under the patrol and the sparks, as the prototype's dot canvas sits under its effects canvas. It paints no ambient
background (the older ridge and scan-line field is retired) and requests no frames while idle.
It retains only bounded session/timestamp observations, not output text or persisted application state.

Agent identity and status use `resolveAgentPresentation`, including normal terminal nodes with an
Agent overlay. `working`, `waiting`, failure and degraded observation retain their existing meanings.
Received output does not establish a tool category, newly generated text, success or task completion.

The layer must:

- Be `aria-hidden` and `pointer-events: none`; never enter keyboard focus order.
- Read existing viewport, node geometry and session references; never write them.
- Stay outside the terminal body and never resize or remount xterm/Monaco.
- Coalesce output bursts into the decorative scheduler (30fps focused, 10fps in the background) at
  DPR 2.
- Plain terminal output sends a ripple (below); an idle layer requests no frames.
- Stop drawing when hidden/offscreen without pausing Agent execution or dropping runtime output.
- Disable activity particles with reduced motion.
- Discard stale activity on node/session changes and dispose all subscriptions and animation frames.
- Skip filtered-out and offscreen nodes and allocate buffers for the viewport, not the infinite world.

## Node assembly

Local node-creation transactions prepare transparent, instance-scoped CSS masks before committing
new node IDs. The existing successful-created notification remains after the synchronous commit;
failed transactions cancel their prepared styling. Hydration, ordinary updates and theme changes
do not prepare masks or replay creation.

Preparation holds the first frame transparent only until the actual node DOM can be presented.
PTY, editor and media initialization run independently: they never postpone the pixel front or reset
its clock. Slow terminal startup may affect when text arrives, but it does not add a deliberate pause
before the node frame appears. DOM preparation is bounded to 1200ms and then fails open; late mounts
do not replay the effect. The same 380ms visible frame timeline then moves a normalized,
stepped frontier across each node. A wide
node travels farther per millisecond; it does not take longer to complete. Only the traversed portion
of the real node is composited. The foreground canvas draws converging fragments and a virtual pixel
rim along the revealed frame and advancing front, without an opaque veil or placeholder rectangle.
Every window kind uses this same assembly treatment. Masks leave node layout and terminal/editor dimensions intact.
Pointer or keyboard interaction in the main renderer clears masks before existing handlers run,
including pane selection and Tab navigation; programmatic creation autofocus does not cancel it.

Prepared and revealing masks share one deadline function and have cleanup independent of frame
scheduling. Repeated readiness does not restart the reveal. Hidden and
reduced-motion views remove them immediately. There is no history or durable appearance metadata.
Native website contents use the same frontier to clip only the existing host View; full page viewport
bounds, device metrics and zoom remain unchanged. Both decorative canvases keep one scheduler and
stay below controls/transient UI, with no pointer interception.
Input in the revealed native browser region retains its existing routing while the reveal completes;
the application does not forward clicks on still-invisible page controls.

## Node close burst

Successful local close commands publish removed node IDs after the synchronous state commit.
The existing close owners retain all authority over confirmation, task relations, native browser/image
cleanup, PTY termination and persistence; none of those operations wait for animation. Missing-node
closes, canceled deletion and hydration do not publish this notification.

The pixel layer hands off the last visible world rectangle across that commit for at most 160ms,
retaining at most 256 geometry records. It then draws a 420ms radial burst: a fast initial snap,
followed by drifting square fragments that shrink and fade. There is no circular ring or outline.
The burst mixes the window kind's `--cove-kind-<family>-solid` and `-ink` equally, with a stable
choice per fragment. The closure snapshot copies the family with geometry before node removal;
no node reference or later lookup is retained. The burst tracks the current viewport and never
captures document or terminal text.
At most eight bursts run concurrently, with bounded fragments and no deferred playback queue.

The original node is already removed while fragments remain. Ordinary pointer/keyboard interaction
does not cancel this nonblocking burst; it still immediately clears assembly masks on surviving nodes.
Hidden/reduced-motion views clear both effects. Changing projects remounts only the background
decoration, leaving the existing node, terminal and viewport lifecycle owners intact.

## Interaction boundaries

Jumping to a window from the agent list, command center, sidebar or edge beacon
marks the destination for 2400ms. The viewport navigation owner and beacon action share one
canvas-scoped pulse; a new jump replaces the previous pulse and its deadline. Disposal or a
workspace change clears it. Nothing is persisted and selected IDs never change.
The highlight uses accent step 9 (a theme without it falls back to accent): a 1px ring and a label
ring over the material shadow, with no glow. Four square pixel brackets sit 7 world px outside the
frame; each L uses 10×2 and 2×10 world-px bars. Existing batch selection paint takes precedence. This is still navigation feedback, also with reduced motion
or decorative signals off, independent of the brief dismissal focus-transition attribute.

The illuminated active-window border follows real input focus (`:focus-within`), independently of
canvas batch selection. Successful local creation can focus the window's primary input; it must not
add selected IDs or show a batch-selection count. Terminal/Agent autofocus remains owned by their
existing runtime. Other editors activate through the canvas interaction owner, independently of
effect settings, with pending activation canceled by subsequent user input or workspace disposal.
Hydration and theme changes never steal focus. Read-only windows may focus their frame without
entering the normal Tab order. The decorative layer never owns focus or selection.

Collapsed windows use a card presentation. Every node kind has the same 252×80 card, and the card is
also its collision and drag bounds; presentation, collision and arrange read one compact size helper.
Hover lifts the card's edge and shows a quiet expand hint; keyboard focus draws an inset ring; canvas
selection lights the edge, independently of label color and runtime status. Selections containing
only collapsed windows retain their geometry for dragging without painting the enclosing group
rectangle; mixed or expanded selections keep their existing frame. A card selected on its own shows
a small toolbar (expand, more actions, Close); Close and the context menu delegate to the mounted
runtime's original guard. Collapsing an Agent does not read or poll its latest message; its
message-copy action remains independent. Single-click expansion and collapse geometry are unchanged,
and visual feedback must not offset the glyph/title animation anchors.
The still pile is drawn once into a cached image per seed, density and palette; only running cards
that are on screen own a motion canvas, redrawn on one shared clock when its step changes. At far
zoom a card keeps its place and drops detail in bands: below 60% it keeps a screen-sized title and
its glyph, at the far-view threshold only the pile and glyph cell, and when the card is shorter than
13 screen pixels the glyph cell becomes one bright pixel. In light themes a card casts daylight on
the wall just below itself at half a window's strength, so a block of cards does not tint the wall.
Cards that still sit on the grid of the old 112×96 desktop icons overlap at card size; when a
workspace opens, each overlapping group is laid out again in reading order inside its Space, which
grows to hold it. Overlaps made later by dragging are kept.
Arrange treats a container's cards as one block and keeps each card's window size for when it is
expanded. In a Space with windows the block forms columns no taller than its tallest window, at
most as wide as it would be alone; a block alone is 3 cards wide, 4 from 7 cards on. Cards are 12px
apart and ordered by the status the card shows: needing a look (an Agent waiting for you, a failed
run, a task ready for review), running, the rest, then done. While an Agent runs, that status is its
live run state (`resolveLiveRuntimeStatus`), not the saved one, which never reads waiting; the
Worker reads it from its run registry. A plain terminal's live session is not "running". A Space holding only cards
fits its cards instead of the minimum Space size, empty Spaces go after the others, and a top-level
Space leaves room below it for the caption of the Space under it. Collapse-and-arrange in a Space
header uses the same order, gap and block width. The GUI and `canvas arrange` read the same
collapsed set and lay cards out the same way.
The compact title's selected paint remains measurable after disclosure changes state; the motion
owner interpolates its text into the header. Both the first animated frame and final handoff must
match the visible title, including when the card is selected.
Agent header and compact captions use the same provider-free display label alongside the brand
icon. Known generated provider prefixes are stripped only for display, including legacy renamed
titles; the stored title and its owner remain unchanged.

Files and folders share one decorative pixel-icon identity resolver across Explorer entries, window
headers and compact nodes. Directory entries always use the folder icon; file basenames select the
code-file icon (JSON and source files) or the conservative text-file fallback. The resolver does not
read content or claim a MIME type. Header and card glyphs keep the same pixel grid and existing animation anchors. File and folder
cards use the neutral ramp and show their path as the second line; they never add a floating Close
control outside the card's own toolbar.

Expanded directory windows show their current location in a bottom footer with slash-separated,
clickable breadcrumbs bounded by the originating project or Space root, without a separate parent
button. The current breadcrumb scrolls into view when the path or available width changes. The
Explorer title shows the Space name at its root and the current directory name below it, without a
second Space identity beside the title. Folder windows always use their current directory name.
The header places view switches immediately before Close. A compact single-row toolbar expands search
on demand; insufficient space temporarily fades out the other tools until search loses focus.
Navigation preserves the chrome and content containers rather than remounting the window. Icons and List are
two presentations of that same directory: Icons uses a fixed, directory-first natural-name grid;
List uses expandable hierarchy rows. View mode and expanded-directory preferences never rearrange
or move files on disk. Navigation updates the window's title and compact identity to its current
directory; collapsing retains that location and browsing state.

The website showcase contains scripted mouse actions, timed tool calls, illustrative test results and
an input-blocking node reveal. These behaviors are not part of the application theme. In particular,
application effects never delay operability, interpret ANSI text as tool events, or auto-open documents.

File content and unsaved-edit conflicts remain owned by the document workflow. Worktree creation,
Space binding, asynchronous busy state and session recovery keep their existing owners and semantics.

## Validation

The wall must change between frames without requiring PTY output. Reduced-motion frames remain
deterministic, and terminal output never moves a still wall. E2E evidence includes transparent first paint, real node creation, comparable
visible reveal times at different node widths, input inside the unrevealed area and natural completion,
plus reload without replaying old-node assembly. Native website host clipping must preserve page size.
Close E2E evidence checks that the original node is absent while pixels are painted, surviving nodes
remain usable, cancellation does not burst, and reduced motion removes nodes without decoration.

The theme must preserve theme normalization and reload behavior, existing light/dark appearance,
clear keyboard focus/error states, and Control Center usability. Pixel canvas checks cover transparent
hit testing, stable viewport/geometry, real terminal input/output and reduced-motion cleanup.
Preference checks cover independent toggles, reload, cross-theme color changes and all-off cleanup.
Creation activation checks assert the real focused input and an unchanged batch-selection count.
Terminal Find and theme changes must preserve the terminal instance, body size, rows/cols and Worker
geometry; existing terminal continuity tests remain part of validation.

For large workspaces, evaluate drawing cost and input latency with realistic node/output loads before
raising the visual budget. Precise tool-level effects and text-frontier effects require trustworthy
structured events or renderer APIs; they must not be inferred from CLI text.

LOD changes shed 10 sparks per visible expanded window in its kind ink (speed 40, base life
260ms). The effects layer reads the LOD attribute from `useSpaceVisualScale` and subscribes to
`windowSignalEvents` for finished/failed runs; it does not infer either transition itself. An
initial/reloaded LOD is not a transition. Signals off, reduced motion, hidden/offscreen canvases
and disposal clear particles without replay; the background setting does not suppress signals.

All three use Tide’s bounded field of at most 1200 particles. Origins and velocities are world
coordinates; speed is multiplied by `0.5 + random()`, life by `0.7 + random() * 0.6`, size is
`2 + random() * 2.5` screen px multiplied by `clamp(zoom, 0.55, 1.2)`. Exponential drag 2.4
integrates from the event timestamp, gravity is analytic, and alpha is `(1 - age / life)^1.2`.
The existing 30fps focused / 10fps unfocused / 0 hidden scheduler owns their frames. No CSS
corner sparks remain; the frame flash and failure glitch retain their existing owner and timing.
Creation rims and assembly particles use the window kind's `--cove-kind-<family>-ink`, independent
of screen position. Close fragments mix kind solid/ink 50/50 using a stable scene-index hash.
Both reuse the shared theme reader and its pixel palette/text fallbacks, refreshed on theme changes.
Their existing shapes, timelines, readiness, caps and reduced-motion behavior remain unchanged.
The wall’s glass cap is unchanged.
