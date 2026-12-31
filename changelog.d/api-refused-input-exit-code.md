### Changed

- CLI and API: `opencove api call` now exits with 2 whenever the input was refused before the operation started, and with 1 when the operation itself refused or failed. Before, some refused values exited with 1, for example every one of `plugin.*` and `worker.*`, or `agentOnly` on `session.stopNode`. The error lists what was refused in `details.issues` or has the code `common.invalid_input`.
- CLI and API: input that `session.stopNode`, `filesystem.readDirectory`, `filesystem.readFileText` or their forms for mounted folders refuse has the code `common.invalid_input` now. It was `terminal.kill_failed` or `common.unexpected`, although nothing had been tried. The codes of real failures are unchanged.
- CLI help: exit code 2 means "invalid input; nothing was changed". It said "nothing was sent", which is not true for `api call`.
