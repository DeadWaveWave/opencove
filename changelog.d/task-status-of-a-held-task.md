### Changed

- Tasks: while an agent holds a task that is in progress, another agent can no longer mark it done or change its status with `opencove task done`, `task update --status` or `node update --status`. Nothing changes and the answer names the agent that holds it. A Collaborator gets a refusal (`not_current_holder`, exit 4). An Operator is stopped with exit 1 (`task.already_claimed`) and the `opencove task release` command that does it on purpose. The holder, an agent that started it, and you can always change it.
- Tasks: `opencove task release` from a terminal you opened yourself releases a task of any agent in its project, as `opencove task done` does there. Before, it was refused for an agent that this terminal had not started.
- Tasks: marking a held task done with the CLI also releases its agent, so a task is no longer done and still held. Ready for review (`ai_done`) keeps the agent. The status steps on a task card work as before.
