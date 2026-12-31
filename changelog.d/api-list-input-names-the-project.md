### Fixed

- CLI and API: `space.list` and `worktree.list` refuse an array as input, and `worktree.list` a `projectId` that is not text, with exit code 2. Before, they ignored it and answered for the active project, which could be another one. No input, `null` and an empty object still select the active project.
