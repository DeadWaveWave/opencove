### Fixed

- Remote projects: a project folder that goes through a symlink now works with the real paths that programs and Git print. A file link in the terminal opens in the project and reuses the window that is already open for that file, and a worktree Space can be created, used by terminals and agents, and archived with its worktree. Access does not change: a path outside the project folder, or behind a symlink that leads out of the approved folders, is still refused. The Worker that has the files has to be updated too.
- Local projects: a terminal link that prints the real path of a file in a symlinked project folder opens the file in the project instead of a second window for the same file. File links printed by an agent working in a local worktree open in that worktree's Space.
