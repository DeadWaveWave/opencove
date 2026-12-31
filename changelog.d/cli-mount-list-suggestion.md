### Fixed

- CLI: outside OpenCove, a file path in place of a file URI is answered with the way to the root of a mount: it suggests `opencove project list`, which runs as written, and says that the mount list needs `--project`. Before, it named only `opencove mount list`, which was refused without a project.
