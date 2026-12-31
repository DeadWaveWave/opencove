### Fixed

- CLI: `opencove terminal stop` with a title, state or Space filter no longer stops a terminal that no longer matches it, for example because it was renamed or moved after the command listed it. That terminal keeps running and is reported as a failed row. (#978)
