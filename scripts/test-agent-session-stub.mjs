#!/usr/bin/env node
import { runInitialPromptArgvScenario } from './test-agent-session-stub/initialPromptArgv.mjs'
import { runCodexPromptStrictScenario } from './test-agent-session-stub/codexPromptStrict.mjs'
import { runClaudePromptStrictScenario } from './test-agent-session-stub/claudePromptStrict.mjs'
import { runTerminalStateRestoreScenario } from './test-agent-session-stub/terminalStateRestore.mjs'

import { resolve } from 'node:path'
import { sleep } from './test-agent-session-stub/sleep.mjs'
import {
  runCodexCommentaryThenFinalScenario,
  runCodexClickRedrawAfterClickScenario,
  runCodexStandbyNoNewlineScenario,
  runCodexStandbyOnlyScenario,
  runCodexTitleFromFirstInputScenario,
  runCodexOverlayLifecycleScenario,
  runJsonlOverlayLifecycleScenario,
  runJsonlStdinSubmitDelayedTurnScenario,
  runJsonlTwoStageCtrlCScenario,
  runJsonlStdinSubmitDrivenTurnScenario,
  runJsonlStdinSubmitTurnLifecycleScenario,
} from './test-agent-session-stub/codex.mjs'
import { runStdinEchoScenario } from './test-agent-session-stub/stdinEcho.mjs'
import { runExitCodeOnInputScenario } from './test-agent-session-stub/exitCodeOnInput.mjs'
import { runTwoStageCtrlCFixture } from './test-agent-session-stub/twoStageCtrlC.mjs'
import {
  runCodexHookFallbackScenario,
  runCodexHookLifecycleScenario,
} from './test-agent-session-stub/codexHook.mjs'
import {
  runGeminiStdinSubmitThenReplyScenario,
  runGeminiUserThenGeminiScenario,
} from './test-agent-session-stub/gemini.mjs'
import { runOpenCodeIdleWithMessageScenario } from './test-agent-session-stub/opencode.mjs'
import {
  runClaudeHookArbitrationScenario,
  runClaudeHookFallbackScenario,
  runClaudeHookLifecycleScenario,
} from './test-agent-session-stub/claudeHook.mjs'
import {
  runRawAltScreenWheelEchoScenario,
  runRawBracketedPasteEchoScenario,
  runRawClickRedrawAfterClickScenario,
  runRawColorProbeScenario,
  runRawDsrReplyEchoScenario,
  runRawFocusRedrawAfterFocusScenario,
} from './test-agent-session-stub/raw.mjs'
import {
  reportInjectedTerminalSessionStart,
  reportInjectedTerminalTurnCompleted,
  reportInjectedTerminalTurnStarted,
} from './test-agent-session-stub/terminalShimHook.mjs'

function isLikelyScenarioArg(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return false
  }

  return (
    value === 'stdin-echo' ||
    value === 'exit-code-on-input' ||
    value.startsWith('raw-') ||
    value.startsWith('jsonl-stdin-submit-') ||
    value.startsWith('codex-') ||
    value.startsWith('gemini-') ||
    value.startsWith('opencode-') ||
    value.startsWith('claude-hook-') ||
    value === 'claude-prompt-strict'
  )
}

async function main() {
  const [
    provider = 'codex',
    rawCwd = process.cwd(),
    mode = 'new',
    model = 'default-model',
    rawResumeSessionId = '',
    rawScenario = '',
    ...providerArgs
  ] = process.argv.slice(2)
  const cwd = resolve(rawCwd)
  const scenario =
    rawScenario.length > 0
      ? rawScenario
      : isLikelyScenarioArg(rawResumeSessionId)
        ? rawResumeSessionId
        : ''
  const positionalResumeSessionId =
    rawScenario.length > 0 || !isLikelyScenarioArg(rawResumeSessionId) ? rawResumeSessionId : ''
  const providerInvocation = resolveProviderInvocation(provider, providerArgs)
  const effectiveMode = providerInvocation?.mode ?? mode
  const resumeSessionId = providerInvocation?.resumeSessionId ?? positionalResumeSessionId

  if (scenario === 'initial-prompt-argv') {
    await runInitialPromptArgvScenario(cwd, provider, providerArgs)
    return
  }

  if (scenario === 'raw-late-first-output') {
    // No banner or hooks: the first visible output must arrive after presentation attach.
    await sleep(400)
    process.stdout.write('late plain\r\n')
    await sleep(120_000)
    return
  }

  process.stdout.write(`[opencove-test-agent] ${provider} ${effectiveMode} ${model}\n`)
  if (scenario === 'raw-agent-terminal-state-restore') {
    await runTerminalStateRestoreScenario()
    return
  }

  if (provider === 'codex' && effectiveMode === 'resume' && scenario === 'codex-active-writer') {
    // Reproduce a provider that rejects after the original short startup observation window.
    await sleep(350)
    process.stderr.write('thread already has an active writer (code -32600)\n')
    process.exitCode = 1
    return
  }

  if (provider === 'codex' && scenario === 'codex-standby-no-newline') {
    await runCodexStandbyNoNewlineScenario(cwd)
    return
  }

  if (provider === 'codex' && scenario === 'codex-prompt-strict') {
    await runCodexPromptStrictScenario(cwd, providerArgs)
    return
  }

  if (provider === 'codex' && scenario === 'codex-hook-lifecycle') {
    await runCodexHookLifecycleScenario()
    return
  }

  if (provider === 'codex' && scenario === 'codex-hook-fallback') {
    await runCodexHookFallbackScenario(cwd)
    return
  }

  if (provider === 'claude-code' && scenario === 'claude-prompt-strict') {
    await runClaudePromptStrictScenario(cwd, providerArgs)
    return
  }

  if (provider === 'claude-code' && scenario === 'claude-hook-lifecycle') {
    await runClaudeHookLifecycleScenario(cwd, { mode: effectiveMode, resumeSessionId })
    return
  }

  if (provider === 'claude-code' && scenario === 'claude-hook-arbitration') {
    await runClaudeHookArbitrationScenario(cwd, { mode: effectiveMode, resumeSessionId })
    return
  }

  if (provider === 'claude-code' && scenario === 'claude-hook-fallback') {
    await runClaudeHookFallbackScenario(cwd, { mode: effectiveMode, resumeSessionId })
    return
  }

  if (provider === 'codex' && scenario === 'codex-standby-only') {
    await runCodexStandbyOnlyScenario(cwd)
    return
  }

  if (provider === 'codex' && scenario === 'codex-commentary-then-final') {
    await runCodexCommentaryThenFinalScenario(cwd)
    return
  }

  if (provider === 'codex' && scenario === 'codex-click-redraw-after-click') {
    await runCodexClickRedrawAfterClickScenario(cwd)
    return
  }

  if (provider === 'codex' && scenario === 'codex-title-from-first-input') {
    await runCodexTitleFromFirstInputScenario(cwd)
    return
  }

  if (provider === 'codex' && scenario === 'codex-overlay-lifecycle') {
    await runCodexOverlayLifecycleScenario(cwd)
    return
  }

  if (
    (provider === 'codex' || provider === 'claude-code') &&
    scenario === 'jsonl-overlay-lifecycle'
  ) {
    await runJsonlOverlayLifecycleScenario(provider, cwd, {
      mode: effectiveMode,
      resumeSessionId,
      onSessionStart: async sessionFilePath =>
        await reportInjectedTerminalSessionStart(provider, cwd, sessionFilePath),
      onTurnCompleted: async sessionFilePath =>
        await reportInjectedTerminalTurnCompleted(provider, cwd, sessionFilePath),
    })
    return
  }

  if (
    (provider === 'codex' || provider === 'claude-code') &&
    (scenario === 'jsonl-two-stage-ctrl-c' || scenario === 'jsonl-two-stage-ctrl-c-unbound')
  ) {
    await runJsonlTwoStageCtrlCScenario(provider, cwd, {
      mode: effectiveMode,
      resumeSessionId,
      onSessionStart: async sessionFilePath =>
        scenario === 'jsonl-two-stage-ctrl-c-unbound'
          ? await reportInjectedTerminalTurnStarted(provider, cwd, sessionFilePath)
          : await reportInjectedTerminalSessionStart(provider, cwd, sessionFilePath),
    })
    return
  }

  if (
    (provider === 'codex' || provider === 'claude-code') &&
    scenario === 'jsonl-stdin-submit-delayed-turn'
  ) {
    await runJsonlStdinSubmitDelayedTurnScenario(provider, cwd, effectiveMode, resumeSessionId)
    return
  }

  if (
    (provider === 'codex' || provider === 'claude-code') &&
    scenario === 'jsonl-stdin-submit-turn-lifecycle'
  ) {
    await runJsonlStdinSubmitTurnLifecycleScenario(provider, cwd, effectiveMode, resumeSessionId)
    return
  }

  if (
    (provider === 'codex' || provider === 'claude-code') &&
    scenario === 'jsonl-stdin-submit-driven-turn'
  ) {
    await runJsonlStdinSubmitDrivenTurnScenario(
      provider,
      cwd,
      effectiveMode,
      resumeSessionId.length > 0 ? resumeSessionId : null,
    )
    return
  }

  if (scenario === 'exit-code-on-input') {
    await runExitCodeOnInputScenario()
    return
  }

  if (scenario === 'stdin-echo') {
    await runStdinEchoScenario()
    return
  }

  if (scenario === 'raw-bracketed-paste-echo') {
    await runRawBracketedPasteEchoScenario()
    return
  }

  if (scenario === 'raw-two-stage-ctrl-c') {
    await runTwoStageCtrlCFixture(provider)
    return
  }

  if (scenario === 'raw-alt-screen-wheel-echo') {
    await runRawAltScreenWheelEchoScenario()
    return
  }

  if (scenario === 'raw-dsr-reply-echo') {
    await runRawDsrReplyEchoScenario()
    return
  }

  if (scenario === 'raw-color-probe') {
    await runRawColorProbeScenario()
    return
  }

  if (scenario === 'raw-focus-redraw-after-focus') {
    await runRawFocusRedrawAfterFocusScenario()
    return
  }

  if (scenario === 'raw-click-redraw-after-click') {
    await runRawClickRedrawAfterClickScenario()
    return
  }

  if (provider === 'gemini' && scenario === 'gemini-user-then-gemini') {
    await runGeminiUserThenGeminiScenario(cwd)
    return
  }

  if (provider === 'gemini' && scenario === 'gemini-stdin-submit-then-reply') {
    await runGeminiStdinSubmitThenReplyScenario(cwd)
    return
  }

  if (provider === 'opencode' && scenario === 'opencode-idle-with-message') {
    await runOpenCodeIdleWithMessageScenario(cwd)
    return
  }

  await sleep(120_000)
}

function resolveProviderInvocation(provider, args) {
  if (provider === 'codex') {
    const resumeIndex = args.indexOf('resume')
    const resumeSessionId = resumeIndex >= 0 ? args[resumeIndex + 1]?.trim() : ''
    return resumeSessionId ? { mode: 'resume', resumeSessionId } : null
  }
  if (provider === 'claude-code') {
    const resumeIndex = args.indexOf('--resume')
    const resumeSessionId = resumeIndex >= 0 ? args[resumeIndex + 1]?.trim() : ''
    if (resumeSessionId) {
      return { mode: 'resume', resumeSessionId }
    }
    const sessionIndex = args.indexOf('--session-id')
    const sessionId = sessionIndex >= 0 ? args[sessionIndex + 1]?.trim() : ''
    return sessionId ? { mode: 'new', resumeSessionId: sessionId } : null
  }
  return null
}

await main()
