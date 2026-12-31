### Changed

- CLI and API: `opencove api call` now exits with 2 whenever the input was refused before the operation started. Before, some refused values exited with 1, as if the operation had failed, for example every one of `plugin.*` and `worker.*`, or `agentOnly` on `session.stopNode`. The error lists what was refused in `details.issues` or has the code `common.invalid_input`.
- CLI and API: input that `session.stopNode`, `filesystem.readDirectory`, `filesystem.readFileText` or their forms for mounted folders refuse has the code `common.invalid_input` now. It was `terminal.kill_failed` or `common.unexpected`, although nothing had been tried. The codes of real failures are unchanged.
- CLI and API: `session.writeNode` answers `terminal.write_failed` (exit code 1) when the terminal cannot take the text, for example because it has ended. It was `common.invalid_input` (exit code 2), although the input was right.
- CLI help: exit code 2 means "invalid input; nothing was changed". It said "nothing was sent", which is not true for `api call`.
