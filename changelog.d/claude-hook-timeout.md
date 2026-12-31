### Fixed

- Agents: when OpenCove's hook program starts slowly, for example the first time on macOS, Claude Code no longer reports a hook timeout and OpenCove no longer misses that a turn began. The hooks have 10 seconds instead of 3. (#980)
