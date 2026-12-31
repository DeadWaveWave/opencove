### Fixed

- CLI: `--pretty` prints a result of more than about 25 million lines, such as `opencove api call filesystem.readFileBytes` for a file of 25 MB. Before, the CLI process crashed after it had read the file.
