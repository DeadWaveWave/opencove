# Settings from the CLI

`opencove settings` reads and changes the application settings shown in OpenCove's Settings
window (`AgentSettings`). Project settings, Worker mode, Web access and plugin preferences are not
part of it.

## Commands

```bash
opencove settings list [--search <text>] [--section <name>] [--changed] [-o table]
opencove settings get <key>
opencove settings set <key> <value> [--json]
opencove settings set <key> --value <text> | --value-file <path|->
opencove settings reset <key>
```

- `list` returns `{revision, total, settings: [...]}`. Each row has `key`, `section` (the Settings
  page, or `internal` for keys without a control), `title`, `type`, `value`, `default`, `changed`,
  `sensitivity`, `access` (`write`, `read` or `human only`) and `effect`. `--search` matches words in
  the key, title, page and aliases. `-o table` shows key, section, type, value and access.
- `get` returns one row plus `revision`.
- `set` and `reset` return `{changed, key, value, previous, effect, revision, alsoChanged, warnings}`.
  `alsoChanged` lists other keys OpenCove adjusted to stay consistent (for example the agent menu
  order after `defaultProvider`); `warnings` then contains `related_settings_adjusted`.
- `effect` says when a change applies: `live` (open windows update at once), `next-launch` (new
  terminals and agents) or `restart`.

The Settings implementation lives in `src/contexts/settings/domain/settingsRegistry.ts` (one
descriptor per key; a new key without one fails to compile) and
`src/contexts/settings/application/settingsControl.ts` (the Worker-side owner).

## Values

- Booleans: `true`/`false` (also `on`/`off`). Numbers: decimal. Choices and text: as typed.
- Lists, maps and objects: JSON, replaced whole (`--json` is implied for these types).
- `--json` parses any value as JSON, for example `--json null` to clear a nullable text setting.
- Per-provider maps and `websiteWindowPolicy` accept `key.entry`, such as
  `customModelByProvider.codex` or `websiteWindowPolicy.maxActiveCount`. Other maps have no entries.
- A value OpenCove would not keep exactly as given (out of range, unknown choice, untrimmed text,
  duplicates, a policy the release channel forbids) is refused with exit 2 and nothing changes:

```json
{"error":{"code":"common.invalid_input","message":"Invalid value for uiFontSize: 99. Allowed: a number from 14 to 24 in steps of 1. OpenCove would store 24 instead. Nothing was changed.","hint":"Run: opencove settings get uiFontSize"}}
```

- An unknown key lists the nearest keys and a search to run, for example
  `Unknown setting "uiFontSise". Did you mean: uiFontSize? Nothing was changed.` with hint
  `Run: opencove settings list --search font`.

Several changes can be applied atomically with `opencove api call settings.set --input
'{"changes":[{"key":"updateChannel","value":"stable"},{"key":"updatePolicy","value":"auto"}]}'`.

## Sensitivity and agent access

| Class | Agents in OpenCove (session grants) |
| --- | --- |
| `normal` | Read; an operator-level agent may change it. |
| `private` | Content the person typed (quick commands and phrases, prompt templates, project roles). Operators read it; collaborators see `{"redacted":"private"}`. |
| `secret` | Never returned to any agent: reads show `{"set":true}` or `{"set":false}`. |
| `human` | Only a person may change it: Full Access Mode, agent executable overrides, Codex app-server reuse, agent environment variables (also secret) and disabled built-in plugins. |

Writes require an operator-level agent; collaborators read only. A refusal for a human-only key
names the place to change it and changes nothing (exit 4):

```json
{"error":{"code":"common.forbidden","message":"Only a person can change agentFullAccess. Ask the user to change \"Full Access Mode\" in Settings → Agent. Nothing was changed.","hint":"Ask the user to change \"Full Access Mode\" in Settings → Agent."}}
```

Every write stores the complete, normalized settings object with a revision check, retrying at most
three times when another writer committed first. Open OpenCove windows apply the change through
the `app_state.updated` event.
