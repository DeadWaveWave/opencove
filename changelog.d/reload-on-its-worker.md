### Fixed

- Agents: Reload session and `opencove agent restart` start an agent outside a Space on its own Worker again. In a project without a local folder they ended the session on the Worker and started the agent on this computer. An agent that was moved here this way returns to its Worker on the next reload.
- Agents: a folder outside the location where an agent would start is refused with a sentence that says so, in English and Chinese, instead of "The request was invalid.". The refusal comes before the running session is ended, so the agent keeps running, and `opencove agent restart` reports it at once.
- Agents: a reload that is refused before the session ends is shown as "The agent was not reloaded" and says that its session goes on. Before, the window said "The agent could not start", and some refusals marked the running agent as failed.
- Agents: a reload whose request got no answer says that it is not known whether the agent is running, and `opencove agent restart` no longer reports that the agent did not restart.
- Agents: Reload session no longer moves an agent in a Space to another computer. When the location of the Space is on another computer than the agent, with the same path on both, the reload is refused and the agent keeps running.
- Agents: an agent in a Space that runs in another folder keeps the badge "DIR MISMATCH" after Reload session.
- Canvas: after an app restart, a terminal or agent of an earlier version that is outside a Space, in a project without a local folder, starts in the project's location and not on this computer.
- Agents: an agent that cannot start because its folder is outside its location gives the reason once after another try, not twice.
