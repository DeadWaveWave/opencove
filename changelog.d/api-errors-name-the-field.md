### Fixed

- CLI and API: when a request has a wrong field, the error now names that field and says what it takes. Before, 131 operations, among them `worktree.create`, the file and Git operations and the plugin operations, often answered only "Invalid payload". Error codes and accepted requests are unchanged.
