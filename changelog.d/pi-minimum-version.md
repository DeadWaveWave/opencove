### Changed

- Agent: Pi 0.80.5 or newer is needed for a correct status. An older Pi still starts and works, but its window stays on Working after a run, and `opencove agent wait` for the end of that run ends only with its timeout. The former npm package `@mariozechner/pi-coding-agent` stops at 0.73.1; newer versions come only in `@earendil-works/pi-coding-agent`. The agent documentation has one table for the minimum versions of external tools, and Pi is the only tool with a known one so far.
