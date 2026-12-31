### Changed

- Agents: Cmd+W, or Ctrl+W on Windows and Linux, asks before it closes a window whose agent is working or waits for your answer, also in a terminal that runs an agent. Closing such a window stops the agent. Idle and ended agents and all other windows still close at once, and so does the close button in the window's header.
- Canvas: the question before a window is closed calls an agent by the name in its header. Before, it could name the provider and the model, for example "codex · default model".
