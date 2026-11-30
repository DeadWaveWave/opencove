/** Private diagnostic vocabulary; never includes provider text, paths or errors. */
export type AgentRunDegradationReason =
  | 'continuation_deadline'
  | 'uncertain_queue'
  | 'generation_reset'
  | 'hook_install_partial'
  | 'hook_install_failed'
  | 'hook_install_unavailable'
  | 'hook_stale'
  | 'observation_unavailable'
  | 'compaction_hook_missing'
  | 'remote_unavailable'
