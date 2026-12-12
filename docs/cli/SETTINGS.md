# Settings from the CLI

`opencove settings` reads and changes the application settings shown in OpenCove's Settings
window (`AgentSettings`). Project settings, Worker mode, Web access and plugin preferences are not
part of it.

## Commands

```bash
opencove settings list [<words>...] [--search <text>] [--section <name>] [--changed] [-o table]
opencove settings get <key>
opencove settings set <key> <value> [--json] [--dry-run]
opencove settings set <key> --value <text> | --value-file <path|->
opencove settings reset <key>
```

- `list` returns `{revision, total, settings: [...], notice?}`. A row is compact: `key`, `title`,
  `section` (the Settings page, or `internal` for keys without a control), `value`, `access`, and
  `changed: true` when the value differs from the default. `--fields` can project any field `get`
  returns (the Worker then sends full rows). `-o table` shows key, value, access and title.
- Words after `list` (or `--search`) find a key by what the person said: they are matched against
  the key, title, page and aliases, a plural also matches its singular, and the rows matching the
  most words come first (`settings list terminal font` puts `terminalFontSize` first). A word that
  names nothing does not empty the result.
- `get` returns everything about one key: `key`, `title`, `section`, `page` (for example
  `Settings → Appearance`), `type` (with allowed values or range), `allowed` (the same in words),
  `value`, `default`, `changed`, `effect`, `effectNote` (when not `live`), `sensitivity`, `access`,
  `aliases`, `notice` (when the caller cannot write it) and `revision`.
- `set` and `reset` return `{changed, key, value, previous, effect, effectNote?, revision,
  alsoChanged, warnings, notes?}`. `alsoChanged` lists other keys OpenCove adjusted to stay
  consistent; `warnings` then contains `related_settings_adjusted` and `notes` one sentence per key,
  for example `agentProviderOrder changed too: the default agent is always first in the agent menu
  order.` A value this change left unused adds `related_setting_not_in_use` and a note naming the
  key to change, for example `customModelEnabledByProvider.codex is false: codex agents use the
  provider's default model until it is true.` (the custom model is used only while the same entry
  of `customModelEnabledByProvider` is true). `set --dry-run` validates and reports the same
  result with `dryRun: true` and the current `revision`; `changed` says what would change and
  nothing is written.
- `effect` says when a change applies, checked against the code that reads each key:

| Effect | Meaning | `effectNote` |
| --- | --- | --- |
| `live` | Open windows and terminals update at once. | none |
| `new-agents` | Read when an agent starts. | Applies to agents started from now on; running agents keep the old value until they are restarted. |
| `new-terminals-and-agents` | Read when a terminal or agent session starts. | Applies to terminals and agents opened from now on; open ones keep the old value until they are restarted. |

The Settings implementation lives in `src/contexts/settings/domain/settingsRegistry.ts` (one
descriptor per key; a new key without one fails to compile) and
`src/contexts/settings/application/settingsControl.ts` (the Worker-side owner).

## Values

- Booleans: `true`/`false` (also `on`/`off`). Numbers: decimal. Choices and text: as typed.
  `uiTheme` takes a built-in theme (the list the Appearance page offers: `dark`, `light`, `system`)
  or `plugin:<plugin-id>:<theme-id>`.
- Lists, maps and objects: JSON, replaced whole (`--json` is implied for these types).
- `--json` parses any value as JSON, for example `--json null` to clear a nullable text setting.
- Per-provider maps and `websiteWindowPolicy` accept `key.entry`, such as
  `customModelByProvider.codex` or `websiteWindowPolicy.maxActiveCount`. Other maps have no entries.
  `get` of such a key says so in `allowed`. One entry:
  `opencove settings set customModelByProvider.codex gpt-5.2`.
- A value OpenCove would not keep exactly as given (out of range, unknown choice, untrimmed text,
  duplicates, a policy the release channel forbids) is refused with exit 2 and nothing changes;
  `next` starts with the same command and the value OpenCove would keep:

```json
{"error":{"code":"common.invalid_input","message":"Invalid value for uiFontSize: 99. Allowed: a number from 14 to 24 in steps of 1. OpenCove would store 24 instead. Nothing was changed.","hint":"Run: opencove settings get uiFontSize","next":["opencove settings set uiFontSize 24","opencove settings get uiFontSize"]}}
```

- An unknown key lists up to five nearest keys as `candidates`, and `next` reads the nearest and
  searches (`opencove settings get uiFontSize`, `opencove settings list font`), for example
  `Unknown setting "uiFontSise". Did you mean: uiFontSize? Nothing was changed.`. When the text
  spells exactly one key (the same words written another way, such as `terminal.fontSize` or
  `terminal-font-size` for `terminalFontSize`, or a small typo of one key), `settings set` and
  `settings reset` put your own command with that key first in `next` (every other word you typed is kept). An
  entry keeps its name when the key before the dot is the typo (`customModelByProvide.codex` →
  `customModelByProvider.codex`). A text that only resembles keys (`fontSize` is short for two of them) gets the reads alone: a
  resemblance is never offered as a write.

Several changes can be applied atomically with `opencove api call settings.set --input
'{"changes":[{"key":"uiTheme","value":"dark"},{"key":"uiFontSize","value":16}]}'`.

## Sensitivity and agent access

`access` on every row is about the caller: `write`, `read` (the caller's agent control level cannot
change settings) or `person` (human-only: only a person may change it, at every agent control
level). A person's own CLI sees `write` everywhere. A collaborator-level agent's `list` and `get`
also carry one `notice`: `Agent control is collaborator: settings are read-only for agents. A person
can switch it in Settings → Agent → Permissions → Agent control.` `get` of a human-only key names
the place, for example `Only a person can change this, in Settings → Agent → Full Access Mode.`

| Class | Agents in OpenCove (session grants) |
| --- | --- |
| `normal` | Read; an operator-level agent may change it. |
| `private` | Local detail or text the person typed. Operators read it; collaborators see `{"redacted":"private"}`. |
| `secret` | Never returned to any agent: reads show `{"set":true}` or `{"set":false}`. |
| `human` | Only a person may change it. See the list below. |

Human-only keys, at every agent control level:

- Authority: `agentControlLevel`, `agentFullAccess`.
- What is started as an agent: `agentExecutablePathOverrideByProvider` (private),
  `agentEnvByProvider` (secret), `codexReuseRunningAppServer`.
- What later runs or is sent as the person's own: `quickCommands` (secret), `quickPhrases`,
  `taskPromptTemplates`, `taskPromptTemplatesByWorkspaceId`, `projectRolesByWorkspaceId` (private).
- The guidance agents start with: `agentResidentContext`.
- The person's own safety defaults: `archiveSpaceDeleteWorktreeByDefault`,
  `archiveSpaceDeleteBranchByDefault`, `hideWorktreeMismatchDropWarning`.
- Which code runs: `updatePolicy`, `updateChannel`, `disabledPluginIds`,
  `experimentalRemoteWorkersEnabled`.

Writes require an operator-level agent; collaborators read only. A refusal for a human-only key
names the place to change it and changes nothing (exit 4):

```json
{"error":{"code":"common.forbidden","message":"Only a person can change agentFullAccess. Ask the user to change \"Full Access Mode\" in Settings → Agent. Nothing was changed.","hint":"Ask the user to change \"Full Access Mode\" in Settings → Agent."}}
```

Every write stores the complete, normalized settings object with a revision check, retrying at most
three times when another writer committed first. Open OpenCove windows apply the change through
the `app_state.updated` event.
