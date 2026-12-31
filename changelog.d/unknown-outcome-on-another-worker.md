### Changed

- CLI: a change that another Worker did not answer carries `details.outcome: "unknown"` for terminals, sessions, files and Git, whether the time ran out or the connection broke. The new `details.lostAnswer` says where the answer was lost: `cli_to_home` or `home_to_worker`. Only a refused connection or a Worker without an address still counts as not sent.

### Fixed

- Remote Workers: when the app starts and another Worker does not answer whether it started an agent or a terminal, the window says that it is not known whether it runs. Before, OpenCove started a terminal there in place of the agent, although the agent could run. Another window of the same project does not start it again either; Retry does.
- Agents, Terminals: a window that could not get its session back shows the new session when you start it again in another window. Before, it kept the old notice, and its Retry ended the session that ran.
- CLI: `opencove terminal restart` no longer says that no new terminal was started when another Worker started it and its answer was lost. It says that this is not known, points to `opencove terminal list` first, and does not start the command again.
- CLI: `opencove terminal run` says that the command may run when another Worker did not answer, and points to `opencove terminal list` first.
- CLI: `opencove terminal stop` and `opencove terminal restart` no longer report a terminal on another Worker as stopped when that Worker did not confirm it. The restart then starts nothing. With several terminals, the row of that terminal has `error.reason: "stop_not_confirmed"`.
