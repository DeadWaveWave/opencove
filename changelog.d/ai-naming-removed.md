### Removed

- Tasks and worktrees: the parts that let an AI write a task title or a worktree name. They have been switched off since March 2026, so no button goes away. The settings `taskTitleProvider` and `taskTitleModel` go with them: `opencove settings` no longer lists them, and values that were saved are ignored while every other setting stays as it is.
- API: the operation `gitWorktree.suggestNames`, which a script could still call. It is now answered like any unknown operation, and `opencove api call` refuses it before it connects. `gitWorktree.create` takes the branch name in `branchMode.name` as before.
