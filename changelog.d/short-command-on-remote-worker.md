### Fixed

- Remote Worker: a command that finishes within one network round trip keeps its output. A plugin job, `opencove terminal run` and a terminal window no longer show it as completed with empty output.
- Remote Worker: a plugin job whose output can no longer be fetched in full reports `truncated: true` instead of looking complete.
