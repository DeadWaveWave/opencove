### Fixed

- CLI and API: `space.list` and `worktree.list` refuse input that names no project correctly, with exit code 2: an array, an unknown field such as `{"project":"p1"}`, a blank `projectId`, or for `worktree.list` a `projectId` that is not text. Before, they ignored it and answered for the active project, which could be another one. No input, `null` and an empty object still select the active project.
