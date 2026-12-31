### Fixed

- CLI: `opencove terminal send --until output:<regex>` no longer matches the typed command itself when the shell wraps it over several rows. (#973)
- CLI: in a command started with `opencove terminal run` or `opencove node create terminal --command`, `opencove` is OpenCove's own CLI again when the shell's login profile sets `PATH`. (#973)
