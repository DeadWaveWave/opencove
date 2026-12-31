### Fixed

- CLI: outside OpenCove, an error that needs the root of a mount (a file path in place of a file URI, an unknown mount ID) suggests `opencove project list`, which runs as written, and says that the mount list needs `--project`. Before, it named only `opencove mount list`, which was refused without a project.
