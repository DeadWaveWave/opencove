### Changed

- Claude agents: an app, browser page or CLI from 0.4.0 or earlier is asked to update when it starts or recovers a Claude agent window in this Worker. Before, it started the agent, and the Worker did not keep which conversation the window resumes.

### Removed

- Worker: `OPENCOVE_MANAGED_CLAUDE_BINDINGS=0` no longer pauses the restart of Claude agents and the saving of the conversation they resume. Both are always on. Remove the variable from the service of your Worker.
