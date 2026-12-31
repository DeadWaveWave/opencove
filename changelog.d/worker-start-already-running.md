### Fixed

- CLI: `opencove worker start` says when a Worker already runs for the profile: `{"status":"running","started":false,"reason":"already_running","worker":{…}}` with its process and address. When options such as `--port` or `--web-ui-password` were given, which the running Worker did not take, it fails with exit code 1 and names them. Before, both cases printed `{"status":"stopped"}` with exit code 0.
