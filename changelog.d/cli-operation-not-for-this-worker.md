### Fixed

- CLI: `opencove api call` of an operation that only some Workers offer, for example `worker.config.get` on a Worker started with `opencove worker start`, says which Worker offers it. Before, it said that the Worker is older than the CLI and asked to update OpenCove.
