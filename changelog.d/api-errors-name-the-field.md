### Fixed

- CLI and API: when a field of a request is missing, unknown or of the wrong type, the error now names that field and says what it takes. Before, 131 operations, among them `worktree.create`, the file and Git operations and the plugin operations, often answered only "Invalid payload".
