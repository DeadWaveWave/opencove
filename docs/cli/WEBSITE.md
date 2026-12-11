# Website nodes from the CLI

The `website` noun opens, reloads and inspects the page a website node shows.

| Command | Operation | Class |
| --- | --- | --- |
| `website list [--space\|--project] [-o table]` | `node.list` (kind `website`) | read |
| `website get --node <selector>` | `node.get` | read |
| `website navigate --node <selector> <url>` | `website.navigate` | canvas |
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

Both live-view commands return
`{ changed, revision, node: { id, title, url }, delivered, deliveredClientCount, warnings }`.

- `navigate` with no connected window succeeds with `delivered: false` and the warning
  `no_client_connected`: the address is saved and loads when the node is next shown. `changed` is
  `false` when the node already had that address.
- `reload`, `back`, `forward` and `stop` never change the document (`changed: false`). With no
  connected window they fail with `website.no_live_view` (exit 1, "Nothing was changed.") and
  suggest `website navigate`.
- `delivered` means a window received the request; a window that has the node asleep (no live
  page yet) ignores reload, back, forward and stop.
- A target that is not a website node fails with `node.unsupported_operation`.
