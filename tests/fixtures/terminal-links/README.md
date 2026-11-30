# Hard-wrap TUI captures

These fixtures contain the assistant-output byte slices captured from interactive PTYs on
2026-11-30, using Claude Code 2.1.331 and Codex 0.167.2 at 60, 90 and 120 columns (60 rows).
Only the assistant output between `PROSE_BEGIN` and `LIST_END`, including its leading bullet,
is retained. ANSI cursor motion, spaces and CR/LF bytes are preserved in JSON `raw`; no account,
workspace, prompt, timestamp or other personal output is included.

Both installed CLIs used isolated configuration and localhost Messages/Responses API stand-ins,
following `tests/e2e/agent.prompt.real-{claude,codex}.helpers.ts`. The response was a prose
paragraph and a Markdown list item, each containing `说明（Sources/`, 48 repetitions of
`a中b文`, and `/ACPClient.swift:2963）。`, with BEGIN/END markers. The PTY output was parsed by
the real xterm buffer. `rows` records each displayed row's text, `isWrapped`, last occupied
column (one-based, including the second cell of wide characters), and leading indentation.
The unit test replays the original bytes and checks this geometry before link assertions.

For token breaks at the edge, the last occupied columns were 59–60, 89–90, and 119–120;
continuations were indented two cells in prose and four in lists. This supports one cell of
edge tolerance. Ordinary word wraps remain present in the captures: notably Codex's 60-column
list breaks after a slash at column 40, so its last row must remain an independent fragment.
The detector must not generalize that break into a larger tolerance.
