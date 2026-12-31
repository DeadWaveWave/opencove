### Fixed

- CLI: `opencove worker start` says when a Worker already runs for the profile: `{"status":"running","started":false,"reason":"already_running","worker":{…}}` with its process and address. When an option asks for something else than the running Worker has, such as another `--port` or a `--web-ui-password`, it fails with exit code 1 and names the option. Before, both cases printed `{"status":"stopped"}` with exit code 0.
