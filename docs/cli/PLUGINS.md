# Plugins from the CLI

`opencove plugin <verb>` manages independently installed plugins. Plugin authoring, the
manifest and the runtime are described in [docs/plugins](../plugins/README.md).

## Who may do what

A plugin backend runs unsandboxed, with more authority than any agent, and starts with the
Worker. So the one thing only a person decides is **when new plugin code starts running**.

| Action | Person (Desktop, Web UI, Worker token) | Agent at Operator level | Agent at Collaborator level |
| --- | --- | --- | --- |
| `list`, `get`/`details`, `commands`, `logs`, `source`, `skill`, `windows`, `prefs list/get` | yes | yes | yes |
| `discover`, `check` | yes | yes | refused |
| `install <source>` | yes, enabled | yes, **lands disabled** | refused |
| `enable` | yes | refused: a person enables it | refused |
| `disable`, `uninstall` | yes | yes | refused |
| `update`, `apply`, `reload`, `rollback` | yes | only while the plugin is disabled | refused |
| `run`, `open`, `prefs set` | yes | yes, for a plugin a person enabled | refused |

A person enables plugins and applies code to an enabled plugin in OpenCove under
Settings → Plugins. A refused agent call exits 4 and changes nothing; the message names that
place, or the Operator level (Settings → Agent → Permissions → Agent control).

Once a person has enabled a plugin, its commands do what the plugin can do: the plugin's host
calls are not re-checked against the agent that ran the command.

## Install

```sh
opencove plugin install ./sample-clock
opencove plugin install https://github.com/example/sample-clock.git --ref v1.2.0
opencove plugin install https://github.com/example/tools.git --directory plugins/clock --build pnpm
```

`<source>` is a Git URL (`https://`, `ssh://`, `git://`, `file://`, `user@host:path`, or a path
ending in `.git`) or a directory. `--ref`, `--directory`, `--build`, `--script` and
`--build-output` apply only to Git sources. `install-git <repository>` remains the same as
`install <git-url>`.

A directory is read by the **Worker**, on the Worker's machine. A relative path is resolved
against the CLI's current directory; with a Worker on another machine, pass an absolute path on
that machine.

The result leads with what happened: `{changed, id, version, enabled, status, running,
waitingFor?, message?, warnings}`. `running` means enabled and ready; when a person must enable
the plugin, `waitingFor: "person"` and `message` say where. The manifest is in `plugin get <id>`.

Installing the same directory again with identical code returns `changed: false`. The same id
from another source (a directory or a Git repository) or with changed code is refused (exit 1,
`details.reason: "plugin_already_installed"`, `next: ["opencove plugin reload <id>"]`); for an agent and an enabled plugin, `next` starts with `plugin disable`, because only a
person applies code to an enabled plugin.

## Results and failures

| Command | Result |
| --- | --- |
| `list` | `{plugins: [{id, name, version, enabled, status, commands}]}` (`commands` = count; `-o table`) |
| `install`, `install-git`, `enable`, `disable`, `reload`, `update`, `apply`, `rollback` | `{changed, id, version, enabled, status, running, waitingFor?, message?, warnings}` |
| `uninstall` | `{changed: true, id, warnings}` |
| `prefs set` | `{changed, pluginId, key, value, warnings}` |

`enable`/`disable` of a plugin already in that state return `changed: false`.

When a command fails because of the plugin's state, the error says which:

- not installed: `plugin.not_found`, exit 1, `candidates` with similar ids, `next: ["opencove plugin list"]`;
- disabled (`run`, `open`): exit 1, "Plugin <id> is disabled; a person enables it in OpenCove
  under Settings → Plugins. Nothing was changed.", `details: {reason: "plugin_disabled",
  pluginId, requires: "person"}`;
- enabled but not running (`run`, `open`): exit 1, `details.reason: "plugin_failed"`,
  `next: ["opencove plugin logs <id>"]`.

`--build` runs the repository's build script once on the Worker's machine, as a command in a
terminal would run, and only for a person: a build script is new code starting. An agent's
`install`, `update`, `reload` or `apply` of a Git source with a build step is refused before
anything is cloned (exit 4, "This plugin needs a build step (npm run build); OpenCove runs build
scripts only for a person. … Nothing was installed."), with `next` holding the clone, the frozen
install and the build to run in its own terminal, then `opencove plugin install <dir>/<output>`.
A Git source without a build step installs for an agent as above, disabled until a person
enables it.

## Commands and preferences

```sh
opencove plugin commands sample-clock          # declared commands, usage text, target, run line
opencove plugin run sample-clock status --params '{"verbose":true}'
opencove plugin prefs list sample-clock
opencove plugin prefs set sample-clock interval 30
opencove plugin logs sample-clock --lines 20
```

- `run` with an undeclared command exits 2 and lists the declared commands as candidates.
- `prefs set` parses the value by the declared type (`string`, `number`, `true`/`false`), checks
  allowed values and range before writing, and returns `{changed, pluginId, key, value,
  warnings}`; the current value returns `changed: false`.
- `logs` shows the last lines (default and maximum 100) the Worker kept since it started.

## Windows

`open` creates or reuses the plugin window. Inside OpenCove a new window defaults to your own
project and Space; `--near <node>` places it beside a node in that node's project and Space;
outside OpenCove pass `--project`.
