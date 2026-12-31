# Claim tasks and share results

Recipes for agents: `opencove skill coordinate`.

Use an existing agent to claim a task, record the result, and release it for review:

```sh
opencove task claim --task "Review"
opencove note append --node "Progress" --text "Review complete; boundary tests passed"
opencove task release --task "Review" --status ai_done
```

Inside an agent session, claim defaults to your authenticated agent. A user must
supply `--agent <selector>`. Session grants may select their own agent or any direct or transitive descendant in the Worker’s recorded spawn lineage; siblings and unrelated agents are refused at the Collaborator level
(`agent_identity_mismatch`, exit 4; the message says the Operator level allows it and that the
agent can claim the task itself). At the Operator level a grant claims for any agent, as a person
can. Task and agent must be in the same project and Space, including the root canvas. A claim
across Spaces is refused with `common.invalid_input`, `details.reason: different_space` and both
Spaces (`details.task.space`, `details.agent.space`, `null` for the root canvas); the message adds
"Moving the task changes the person's canvas." and its `next` moves the task into the agent's
Space (`node move --to`, or `--root-canvas`) and repeats the claim. When a Collaborator-level
refusal (`agent_identity_mismatch`) also meets a Space mismatch, its message states both Spaces in
one more sentence, with no `next`. An `--agent` that is not an agent gets the wrong-kind answer
(`node.unsupported_operation`).

A claim links the task to the agent and sets it to `doing`; it starts nothing. The result adds
`status: {from, to}`. A claim for an agent other than the caller adds `notified: false` and
`agent: {id, title}`, and the CLI prints `"Helper" was not told.` on stderr: the agent is not told
it holds the task; tell it with `agent prompt`. `task release` also returns `status: {from, to}`.
One agent can hold one task; release its current task before claiming another.
A stale reciprocal `agent.taskId` alone does not block a claim.

A task stays held while its linked agent node exists, even if the session has
exited or is waiting. A missing or non-agent link target can be replaced. Claiming
a task you already hold succeeds without changing `lastRunAt`; repairs to status
or the reciprocal link update `updatedAt`. Another holder produces
`task.already_claimed` (exit 1), with `details.taskNodeId` and
`details.holder: {nodeId, title}`. Choose another task or ask for a release. There
is no force claim.

Release is available to the current holder, any caller that started the holder (directly or transitively), or a
person, from their own CLI or their own shell on the canvas
([Agent access](AGENT_ACCESS.md#agent-control-level)). It
clears the task link and the former agent’s reciprocal link only when that link
still names the task. Release defaults to `todo`; `ai_done` means ready for
review, and `done` means finished. `doing` is not a release status. Release works
after a move to another Space in the same project. It preserves history and
`lastRunAt` and does not stop, delete or archive the agent. Below the Operator level, a grant outside the holder’s recorded ancestry
receives exit 4 with `reason: not_current_holder` and current holder details; an Operator-level
grant may release any holder's task.

### The status of a held task

`task done`, `task update --status …` and `node update --status …` write the status. While an
agent holds a task that is in `doing`, only the holder, an agent that started the holder
(directly or through others) or a person takes it out of `doing`: the callers that may release it.
A person's own shell on the canvas counts as the person here; a terminal that an agent started
counts as another agent at the Collaborator level. For any other agent the
call, or its preview, changes nothing and names the holder:

- At the Collaborator level it is a permission the caller does not have: exit 4 with
  `reason: not_current_holder`, as for `task release`.
- At the Operator level it is a stop: `task.already_claimed` (exit 1), and `next` is
  `opencove task release --task <id> --status <status>`. Run it only when you mean to end the
  work in the holder's place.

Everything else about a task (its other fields, and the status of a task that is not in `doing`)
stays shared content that anyone who can edit the canvas may change. So a task its holder set to
`ai_done` may be marked done by any agent or person, the holder included: OpenCove does not ask
for a second one.

`done` also releases the agent, in the same write; the agent keeps running, and the result's
`previous.data.linkedAgentNodeId` is the agent that held the task. Every other status keeps the
link, `ai_done` too, because a review may come back to the agent. Then stderr says that the agent
still holds the task and names the command that ends the link (`task release`); `-q` and previews
print nothing extra.

A person's status steps in the app always keep the link, `done` included: Run uses it to find the
agent's window again. The Worker decides on the state it writes to, so of a claim and a status
that arrive together, the second one sees the first.

`opencove agent stop <agent>` is closing the agent's window: its process ends, and a linked task
in `doing` goes back to `todo` (any other status stays). The result's `task` is
`{id, title, status: {from, to}}`; `--dry-run` returns the same with `closed: true` and prints
`Dry run: would close agent "X"; task "Y" would go back to todo.` Run `task release --status
ai_done` (or `task done`) first when the work is finished.

## Run a task

`opencove task run --task <selector> [--provider <id>] [--model <id>] [--prompt <text>|--prompt-file <path|->] [--wait] [--read] [--timeout <duration>]`
is Run in the app: it starts an agent linked to the task in the task's Space (the root canvas for a
root task), with the task requirement as the prompt unless `--prompt` is given, and the task moves
to `doing`. The agent is titled like the canvas titles it: `<provider> · <task title>`. It
composes `node.get` and `node.create` (`taskNodeId`). A task still linked to an agent window is
refused before anything starts: `next` offers reading that agent while it runs (and prompting it with the
caller's own `--prompt`, if given), or releasing the task, running it again or restarting the agent once it ended. The app's Run reuses
the window; the CLI cannot. `task run` has no `--dry-run`. `--wait`, `--read`, `--timeout` and `-q`
behave as in `node create agent`.

`task get|update|done` are the node verbs with the kind fixed; `task done <task>` is
`task update --status done` ([what it does to a held task](#the-status-of-a-held-task)). `node convert <note>` turns a note into a task, keeping its title unless
`--title` is given.

`node create agent --task` accepts a task selector (name, ID prefix or ID). `--requirement-file`
reads a task requirement on `node create task` and `node update task`.

## Append to a shared note

```sh
opencove note append --node "Progress" --text "Checked error handling"
opencove note append --node "Progress" --text-file ./result.txt
printf '%s' 'Ready for review' | opencove note append --node "Progress" --text-file -
```

Choose exactly one text source. Text must be nonempty; whitespace is preserved.
An empty note takes the text directly. Otherwise, two newline characters separate
the existing body from the new text. Limits are 64 KiB of UTF-8 text per append
and 1 MiB for the resulting note, including the separator. Overflow is refused
without truncation. Append supports notes, not task requirements. Session grants
can append to notes in their project even without an agent node identity.

Claim/release return `{revision, node, changed}`; `node` is the task detail.
Append returns `{revision, changed, nodeId, appendedBytes, totalBytes}`; `appendedBytes`
includes the separator. Output is newline-terminated JSON. `--pretty` and
`--fields` work on all three commands. Claim/release accept node fields such as
`id,data.status`, plus envelope fields `revision,changed`. Append accepts its five
result fields. Failures leave stdout empty.

## Concurrency and recovery

These commands require a supporting Worker. If unavailable, exit 5 asks you to
restart or update OpenCove; commands never emulate the mutation using replacement
updates. Invalid input exits 2, authorization exits 4, ambiguous selectors exit 6,
and missing targets or persistence failures exit 1. Existing connection, timeout
and interruption codes still apply.

Competing Worker claims have one winning holder. Task and reciprocal changes
commit together. Concurrent successful appends retain all entries in commit order.
Each operation retries at most three definite revision conflicts, recomputing
from current state. Unrelated state changes may exhaust this budget.

These guarantees apply to these Worker mutations. A live renderer applies canonical updates before acknowledging them. A genuinely stale tab
can still overwrite task fields; an ordinary note replacement can overwrite appended
text. These commands do not provide a lease or global project isolation for
other APIs. After a timeout, disconnect or uncertain write outcome, inspect the
task or note before deciding what to do. There is no automatic network replay or
deduplication: repeating an append can duplicate its text.
