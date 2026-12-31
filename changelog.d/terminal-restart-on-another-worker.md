### Fixed

- CLI: `opencove terminal restart` warns when the new terminal runs on another Worker than the old one, also when the folder has the same path on both. `--dry-run` says so before anything is stopped. The result names both Workers, and `opencove node get` reports the Worker of a terminal as `data.endpointId`.
