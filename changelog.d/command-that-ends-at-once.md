### Added

- Plugins: a job result includes `errorCode`, the stable code of a failure, beside the readable `error`.

### Fixed

- Plugins: a job whose command finishes immediately is reported as completed with its output and exit code instead of "Unable to start the terminal."
- CLI: `opencove node create terminal --command`, `opencove terminal run` and `opencove terminal restart` keep the terminal window with its exit code when the command finishes immediately, instead of answering that nothing was created and suggesting a retry.
