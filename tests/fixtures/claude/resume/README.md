# Resume history

`probe-transcript.jsonl` preserves the first 95 record positions from the generic Claude Code
2.1.331 probe used for #813. Only fields consumed by the transcript/state readers and compaction
markers remain. IDs and content are neutralized; the local-command tag structure is retained.

- Lines 1–30: interrupted tool turn.
- Lines 1–42: normally completed turn.
- Lines 1–95: manual compaction, including the summary at 78 and local-command records at 79–81.

`tests/support/agentResume.ts` builds the idle automatic-compaction tail separately, with the
observed `isCompactSummary: true` marker and no human-origin metadata. It also supplies a minimal
Codex rollout ending at `task_started`. No provider CLI or personal session directories are used.
