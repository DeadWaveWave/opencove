# Website nodes from the CLI

The `website` noun opens, reloads and inspects the page a website node shows.

| Command | Operation | Class |
| --- | --- | --- |
| `website list [--space\|--project] [-o table]` | `node.list` (kind `website`) | read |
| `website get --node <selector>` | `node.get` | read |
| `website update --node <selector> [--url <url>] [--title <text>] [--dry-run]` | `node.update` | canvas |
| `website navigate --node <selector> (<url> \| --url <url>)` | `website.navigate` | canvas |
| `website reload\|back\|forward\|stop --node <selector>` | `website.control` | runtime |

```bash
opencove website navigate --node "Preview" http://localhost:5173/
opencove website reload --node "Preview"
opencove website list --project "Lab" -o table
```

## Who owns what

- The node document owns the address (`data.url`). The live page belongs to each OpenCove
  window (Desktop client) that shows the node; every connected window has its own page.
- `website navigate` writes the address to the document first, then tells connected windows.
  `node update website --url` takes the same path: a changed document address is loaded by every
  live page that shows the node, and a window that is not connected opens it when the node is
  next shown.
- In-page navigation (links, redirects) still updates the document address.
- When the document address changed and the live page reported another address at the same
  time, the document wins: the newest explicit request is the one the page loads.
- `--pinned`, `--session-mode` and `--profile` written with `node update website` are applied to
  live pages too.

## Results and errors

`navigate`, `reload`, `back`, `forward` and `stop` return
`{changed, revision, node, applied, warnings, notes}`. `applied` counts the OpenCove windows
that applied the request.

- `navigate` saves the address first, then every window showing the page loads it, even when
  the saved address did not change. With `applied: 0` the address is still saved and loads when
  the node is next shown (warning `no_live_view`). A bare host gets `https://`.
- `reload`, `back`, `forward` and `stop` never change the saved address. When no window shows
  the page they fail with `website.no_live_view` (exit 1, nothing changed); the page loads fresh
  the next time it is shown. When a window is connected, `next` offers
  `opencove canvas focus node --node <id>`.
- Warning `live_view_outcome_unknown`: a window took the request but did not report back, so the
  page may have acted. Such a result never says "Nothing was changed".
- A target that is not a website node fails with `node.unsupported_operation`.
- At most 4 of these requests per caller, and 32 in total, may wait for a window to answer at
  once (`agent restart` has its own limits of the same size). Beyond that the call
  fails with `common.unavailable` (`details.reason: window_requests_per_caller_full` or
  `window_requests_full`, `retryable: true`, "Nothing was changed."); try again once one has
  finished.
- `website update` changes the title, address, `--pinned`, `--session-mode` or `--profile`
  (the `node update website` options) and takes `--dry-run`.

More recipes: `opencove skill web`.
