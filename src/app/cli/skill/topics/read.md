# Read replies and inspect screens

## Read a reply

```sh
opencove agent read --node Reviewer
opencove agent read --node Reviewer --turn turn-123 -o json
opencove agent read --node Reviewer --node Lead --fields node,ok,message,error
```

A plain read returns the latest ended turn's reply as text; `-o json` adds `outcome`, IDs,
`source: hook|transcript` and `truncated`. `--turn <turnId>` reads exactly the turn `agent prompt`
returned: no prefix, no other turn, no transcript fallback. An ended turn is not a successful
one: check `outcome`. Never resend a prompt because a reply is unavailable.

Repeat `--node` for up to 10 agents: the result is always a JSON array in input order, one
`{node, ok, …}` or `{node, ok: false, error}` per target, and the exit code is the first failing
target's. `--turn` needs one target; `--expect-turn` is unsupported by `agent read`.

## When there is no reply

Exact reads keep `agent.final_message_unavailable` with `details.reason`: `turn_not_ended` (wait
for the turn; includes the state), `turn_not_found` (unknown or evicted; inspect `agent get`),
`no_ended_turn` or `provider_sent_no_message`. remote_history_unavailable means OpenCove keeps no
turn history for agents on another Worker; a plain read still returns the latest reply.

Only a read without `--turn` falls back to the provider transcript, and only for
`no_ended_turn` or `provider_sent_no_message`. An empty or whitespace-only hook reply succeeds
and wins. Unqualified reads are current-incarnation reads: they never search older replies.
A transcript or `session final --session <id>` with no readable message fails with
`session.transcript_not_ready` (exit 1): wait for idle if the agent is working; otherwise check
its transcript setting and inspect the screen.

A cut reply keeps its prefix (`truncated`) and prints one stderr notice: look for the rest with
`session final --session <sessionId>` or `agent read --screen`; neither is guaranteed complete.
Claude continuations end in one turn; an unknown continuation marks the last reply
`messageKind: intermediate`. Codex stores the first matching Stop reply that ends the local turn;
a later continuation does not replace it.

## Archive and retention

Replies (at most 64 KiB each), outcomes and IDs are kept in a private archive on the Worker that
ran the agent, so exact local reads and waits survive restarts. Limits: 60 turns/node, 30 days,
20,000 records and 128 MiB in total. JSON reports `persisted` and, when false,
`memoryOnlyReason`. A closed window's replies stay readable by full node ID for 30 days
(`nodeClosed: true`); its name and ID prefixes no longer resolve. Prompt text is never archived.

```sh
opencove agent history clear --node Reviewer
```

`opencove agent history clear` deletes a node's stored replies (archive and memory) and keeps the
node, provider transcripts and run state.

## Identifiers in a result

deliveryIds are retained correlations of OpenCove deliveries with this turn, including refused or
uncertain attempts. Membership proves neither submission nor consumption: inspect each deliveryId
with opencove agent delivery <id>. promptIds are the provider's own prompt IDs; agent delivery
does not accept them. Missing IDs never justify resending.

## Screens and scrollback

```sh
opencove agent read --node Reviewer --screen
opencove agent read --node Reviewer --screen --lines 20 -o json
opencove agent read --node Shell --scrollback --lines 500
opencove agent read --node Shell --screen -o text | grep -n Error
```

Screen reads replay the terminal at its size: cursor spacing and wide CJK/emoji cells are kept,
the normal/alternate buffer in use is chosen, styling is dropped, row-end spaces and trailing blank
rows are trimmed, and the last 40 rows are returned. `--scrollback` adds retained history (last
200 lines; `--lines` 1–5000); an alternate screen has none. Both work for agent windows and plain
terminals (`terminal read` joins rows a long line wrapped into; see `opencove skill terminal`). --lines requires --screen or --scrollback;
--screen and --scrollback conflict with each other and with --last and --turn. Reading never
sends input and never gives permission to answer another agent's dialog.
