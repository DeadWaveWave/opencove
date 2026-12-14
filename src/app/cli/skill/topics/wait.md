# Wait for an exact turn or a node state

Waiting never sends input. A timeout or Ctrl-C ends only the wait; the agent keeps running.

## Wait for the turn you started

```sh
opencove agent wait --node agent-123 --turn turn-123 --timeout 10m
opencove agent read --node agent-123 --turn turn-123 -o json
```

After `agent prompt`, confirm delivery, then wait for its saved `turnId`. The exact wait returns
`{nodeId, sessionId, turnId, outcome, endedAt?, state}` even if a newer turn has started, and
includes provider continuations (Claude queued messages stay in one OpenCove turn). Every ended
outcome exits 0: check `outcome` (completed, failed, aborted or unknown). A PTY exit that ends the
turn returns 0/unknown. `--turn` takes one node and conflicts with `--until`, several nodes and
`--any`. An unknown or evicted turn exits 1: inspect `agent get`, whose `lastEndedTurn` names the
latest end and persists during the next turn (a restart clears it). Exact local waits survive an
app restart (`persisted`); OpenCove keeps no turn history for agents on another Worker.

## Wait for a state

```sh
opencove agent wait --node agent-123 --timeout 2m
opencove agent wait --node agent-123 --node agent-456 --until waiting --any --timeout 30s
opencove agent wait --node agent-123 --node agent-456 --until idle --all --timeout 2m
```

Without `--turn` the wait is for `idle` (no active turn, trustworthy evidence; unknown or degraded
never counts). A state that already holds counts at once. `--until turn-end` sees only a future
end, so prefer `--turn`. `--all` (default) resolves when every node matched and remembers each
one; a session change resets it. `--any` stops on the first success or on a waiting/exited
target. Exited sessions are not in `agent list`; wait for or get a known node instead.

The budget is `--timeout` (default 20s, minimum 250ms, at most 2147483647 ms, about 24 days);
a bare number is milliseconds, so write `120s`, not `120`. Smaller budgets exit 2 before
connecting, for every wait.

## Exit codes

Exit 10 = waiting observed: the agent may need the user. Never answer its dialog; ask the user to
resolve it in OpenCove, inspect `agent read --node <id> --screen`, then repeat the wait with the
same --turn. Exit 11 = a target exited before the condition held. Success beats both; 11 beats 10.
`--through-waiting` keeps waiting through waiting (not through exit 11). Exit 124 = timeout:
stdout is empty and stderr has `lastKnown`; repeat the same wait. Exit 130 = Ctrl-C.

## When your tool call has a time limit

Waits outlast many tool calls (the default terminal wait is 10 minutes; tool calls often stop at
2 minutes). Pass a `--timeout` below your tool's limit and repeat the same wait after exit 124,
or start without `--wait` and wait in a later call (`terminal wait`, `agent wait --turn`).
`terminal run --wait` and a prompt or create with `--wait` print the command that continues the
wait on stderr before waiting: run that, never the first command again. Claude Code may instead
run the wait in the background (see `opencove skill coordinate`).

## Identifiers in a result

An exact result may carry `persisted`, `memoryOnlyReason`, `deliveryIds` and `promptIds`; it
never carries the reply (read it). deliveryIds are retained correlations of OpenCove deliveries
with this turn, including refused or uncertain attempts. Membership proves neither submission nor
consumption: inspect each deliveryId with opencove agent delivery <id>. promptIds are the
provider's own prompt IDs; agent delivery does not accept them. Resolved delivery records expire
after 30 minutes and a restart clears them. Missing IDs never justify resending.

## Next completion of several nodes

```sh
opencove events --until-each-turn --node agent-123 --node agent-456 --timeout 10m
```

It exits 0 once each named node ends one turn after the stream is ready, and prints one summary
per node (nodeId, sessionId, turnId, outcome) on stderr for exact reads. See
`opencove skill events` for cursors and resuming.
