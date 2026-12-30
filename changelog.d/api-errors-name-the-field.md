### Fixed

- CLI and API: when a request has a wrong field, the error now names that field and says what it takes. Before, 131 operations, among them `worktree.create`, the file and Git operations and the plugin operations, often answered only "Invalid payload". Error codes and accepted requests are unchanged. `opencove api call` now exits with 2, the documented code for invalid input, for every malformed request; for some operations, such as `plugin.*`, `worker.*` and `filesystem.readFileText`, it exited with 1.
