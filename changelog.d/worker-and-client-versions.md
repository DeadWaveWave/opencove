### Changed

- Worker: a release now works with Workers, apps, browser pages and CLIs of its own minor version and the two before it, so this one works with 0.6.0 and later. The app and the CLI refuse an older Worker before they do anything, name both versions and say how to update it; a window whose sessions run on such a Worker says so too. Before, an old Worker was accepted without a warning and some things went wrong silently. Its sessions go on, and the older app still reaches them. An update of that Worker restarts it, which ends the programs that run in it.
- CLI: `opencove whoami --tree` fails with `common.unavailable` instead of `cli.unsupported` when the Worker cannot count the agents of the tree. The exit code stays 5.
