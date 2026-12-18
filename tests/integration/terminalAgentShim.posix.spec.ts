import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TerminalAgentActivityGateway } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityGateway'
import { TerminalAgentInvocationRegistry } from '../../src/contexts/agent/application/TerminalAgentInvocationRegistry'
import { TerminalAgentActivityEnvironmentService } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { TerminalAgentTelemetryAssetStore } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentTelemetryAssetStore'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async root => await rm(root, { recursive: true, force: true })),
  )
})

function run(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; input?: string },
): Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += String(chunk)))
    child.stderr.on('data', chunk => (stderr += String(chunk)))
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve({ code, signal, stdout, stderr }))
    if (options.input !== undefined) {
      child.stdin.end(options.input)
    }
  })
}

describe.skipIf(process.platform === 'win32')('terminal Agent POSIX shim', () => {
  it('preserves empty PATH entries and resolves the same current-directory executable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-empty-path-'))
    roots.push(root)
    const realBin = join(root, 'later-bin')
    await mkdir(realBin)
    await writeFile(
      join(root, 'claude'),
      '#!/bin/sh\nprintf "EXECUTABLE=CURRENT_DIRECTORY\\n"\nprintf "CHILD_PATH=%s\\n" "$PATH"\n',
    )
    await chmod(join(root, 'claude'), 0o700)
    await writeFile(join(realBin, 'claude'), '#!/bin/sh\nprintf "EXECUTABLE=LATER_PATH\\n"\n')
    await chmod(join(realBin, 'claude'), 0o700)
    const gateway = new TerminalAgentActivityGateway({
      registry: new TerminalAgentInvocationRegistry(),
      resolveHookInjection: () => ({
        prepareHookInjection: async () => ({
          args: [],
          env: {},
          hookInstallState: 'installed',
        }),
      }),
    })
    const assets = new TerminalAgentTelemetryAssetStore({
      parentDirectory: root,
      runtimeExecutable: process.execPath,
      platform: process.platform,
    })
    const published = await assets.ensure()
    const originalPath = ['', realBin, '', '/usr/bin', ''].join(':')
    const service = new TerminalAgentActivityEnvironmentService({
      assets,
      gateway,
      inheritedPath: process.env.PATH ?? '',
      inheritedShell: '/bin/bash',
      platform: process.platform,
    })
    const prepared = await service.prepare({
      args: [],
      command: '/bin/bash',
      cwd: root,
      environment: { ...process.env, PATH: originalPath },
      interactiveShell: false,
    })
    prepared.commit('pty-empty-path')

    expect(prepared.environment?.PATH).toBe(`${published.shimDirectory}:${originalPath}`)
    const result = await run('claude', [], {
      cwd: root,
      env: prepared.environment!,
    })
    expect(result).toMatchObject({ code: 0, signal: null })
    expect(result.stdout).toContain('EXECUTABLE=CURRENT_DIRECTORY')
    expect(result.stdout).toContain(`CHILD_PATH=${published.shimDirectory}:${originalPath}`)
    expect(result.stdout).not.toContain('EXECUTABLE=LATER_PATH')

    await prepared.dispose()
    await assets.dispose()
    await gateway.dispose()
  })

  it.skipIf(!existsSync('/bin/zsh'))(
    'mirrors the zsh login startup chain after a custom ZDOTDIR replaces PATH',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-zsh-'))
      roots.push(root)
      const home = join(root, 'home')
      const userZdot = join(root, 'user-zdot')
      const realBin = join(root, 'real')
      await mkdir(home)
      await mkdir(userZdot)
      await mkdir(realBin)
      await writeFile(
        join(userZdot, '.zshenv'),
        `export STARTUP_ORDER=env\nexport PATH=${JSON.stringify(`${realBin}:/usr/bin:/bin`)}\n`,
      )
      await writeFile(
        join(userZdot, '.zprofile'),
        `export STARTUP_ORDER="$STARTUP_ORDER,profile"\nexport PATH=${JSON.stringify(
          `${realBin}:/usr/bin:/bin`,
        )}\n`,
      )
      await writeFile(join(userZdot, '.zshrc'), 'export STARTUP_ORDER="$STARTUP_ORDER,rc"\n')
      await writeFile(join(userZdot, '.zlogin'), 'export STARTUP_ORDER="$STARTUP_ORDER,login"\n')
      const realCodex = join(realBin, 'codex')
      await writeFile(realCodex, '#!/bin/sh\nprintf "CODEX=<%s>\\n" "$1"\nexit 29\n')
      await chmod(realCodex, 0o700)
      const gateway = new TerminalAgentActivityGateway({
        registry: new TerminalAgentInvocationRegistry(),
        resolveHookInjection: () => ({
          prepareHookInjection: async () => ({
            args: ['--zsh-hook'],
            env: {},
            hookInstallState: 'installed',
          }),
        }),
      })
      const assets = new TerminalAgentTelemetryAssetStore({
        parentDirectory: root,
        runtimeExecutable: process.execPath,
        platform: process.platform,
      })
      const service = new TerminalAgentActivityEnvironmentService({
        assets,
        gateway,
        inheritedPath: process.env.PATH ?? '',
        inheritedShell: '/bin/zsh',
        platform: process.platform,
      })
      const prepared = await service.prepare({
        args: ['-l', '-c', 'printf "ORDER=%s\\n" "$STARTUP_ORDER"; codex'],
        command: '/bin/zsh',
        cwd: root,
        environment: { ...process.env, HOME: home, ZDOTDIR: userZdot },
        interactiveShell: true,
      })
      prepared.commit('pty-zsh')
      const result = await run(prepared.command, prepared.args, {
        cwd: root,
        env: prepared.environment,
        input: '',
      })

      expect(result).toMatchObject({
        code: 29,
        signal: null,
        stdout: expect.stringContaining('ORDER=env,profile,rc,login'),
      })
      expect(result.stdout).toContain('CODEX=<--zsh-hook>')
      await prepared.dispose()
      await assets.dispose()
      await gateway.dispose()
    },
  )

  it.each(['claude', 'pi', 'agy'])(
    'survives bash rc PATH replacement and preserves %s binary, args, and exit code',
    async command => {
      const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-'))
      roots.push(root)
      const home = join(root, 'home')
      const realBin = join(root, 'real bin')
      await mkdir(home)
      await mkdir(realBin)
      const bashRcPath = join(home, '.bashrc')
      const bashRc = `export PATH=${JSON.stringify(`${realBin}:/usr/bin:/bin`)}\nexport USER_RC_SENTINEL=loaded\n`
      await writeFile(bashRcPath, bashRc)
      const realAgent = join(realBin, command)
      await writeFile(
        realAgent,
        '#!/bin/sh\nprintf "REAL=%s\\n" "$0"\nprintf "ARGS=<%s><%s>\\n" "$1" "$2"\nprintf "RC=%s\\n" "$USER_RC_SENTINEL"\nprintf "ELECTRON_RUN_AS_NODE=%s\\n" "$ELECTRON_RUN_AS_NODE"\nexit 37\n',
      )
      await chmod(realAgent, 0o700)

      const registry = new TerminalAgentInvocationRegistry()
      const gateway = new TerminalAgentActivityGateway({
        registry,
        resolveHookInjection: () => ({
          prepareHookInjection: async () => ({
            args: ['--injected'],
            env: {},
            hookInstallState: 'installed',
          }),
        }),
      })
      const assets = new TerminalAgentTelemetryAssetStore({
        parentDirectory: root,
        runtimeExecutable: process.execPath,
        platform: process.platform,
      })
      const service = new TerminalAgentActivityEnvironmentService({
        assets,
        gateway,
        inheritedPath: process.env.PATH ?? '',
        inheritedShell: '/bin/bash',
        platform: process.platform,
      })
      const prepared = await service.prepare({
        args: [],
        command: '/bin/bash',
        cwd: root,
        environment: { ...process.env, HOME: home },
        interactiveShell: true,
      })
      prepared.commit('pty-1')

      const result = await run(prepared.command, prepared.args, {
        cwd: root,
        env: prepared.environment,
        input: `${command} 'user arg'\nexit\n`,
      })

      expect(result.stdout).toContain(`REAL=${realAgent}`)
      expect(result.stdout).toContain('ARGS=<--injected><user arg>')
      expect(result.stdout).toContain('RC=loaded')
      expect(result.stdout).toContain('ELECTRON_RUN_AS_NODE=\n')
      expect(result).toMatchObject({ code: 37, signal: null })
      expect(await readFile(bashRcPath, 'utf8')).toBe(bashRc)
      const published = await assets.ensure()
      expect((await stat(published.rootDirectory)).mode & 0o777).toBe(0o700)
      expect(existsSync(join(published.shimDirectory, 'pi'))).toBe(true)
      expect(existsSync(join(published.shimDirectory, 'kimi'))).toBe(true)
      expect(existsSync(join(published.shimDirectory, 'gemini'))).toBe(false)
      if (command === 'pi') {
        const revision = registry.list().revision
        const nested = await run('pi', ['nested arg'], {
          cwd: root,
          env: {
            ...prepared.environment,
            PATH: `${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
            OPENCOVE_PI_STATUS_OWNER_PID: '123',
          },
        })
        expect(nested.stdout).toContain('ARGS=<nested arg><>')
        expect(registry.list().revision).toBe(revision)
      }
      await prepared.dispose()
      await assets.dispose()
      await gateway.dispose()
    },
  )

  it('waits for hook planning before launching the real provider', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-planning-'))
    roots.push(root)
    const realBin = join(root, 'real')
    await mkdir(realBin)
    const realClaude = join(realBin, 'claude')
    await writeFile(realClaude, '#!/bin/sh\nprintf "ARG=%s\\n" "$1"\n')
    await chmod(realClaude, 0o700)
    const gateway = new TerminalAgentActivityGateway({
      registry: new TerminalAgentInvocationRegistry(),
      resolveHookInjection: () => ({
        prepareHookInjection: async () => {
          await new Promise(resolve => setTimeout(resolve, 1_700))
          return {
            args: ['--delayed-hook'],
            env: {},
            hookInstallState: 'installed',
          }
        },
      }),
    })
    const terminal = await gateway.reserveTerminal()
    terminal.commit('pty-delayed')
    const assets = new TerminalAgentTelemetryAssetStore({
      parentDirectory: root,
      runtimeExecutable: process.execPath,
      platform: process.platform,
    })
    const published = await assets.ensure()

    const result = await run(process.execPath, [published.launcherPath, 'claude'], {
      cwd: root,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        OPENCOVE_TERMINAL_AGENT_ENDPOINT: terminal.endpoint,
        OPENCOVE_TERMINAL_AGENT_TOKEN: terminal.token,
        OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY: published.shimDirectory,
        PATH: `${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
      },
    })

    expect(result).toMatchObject({ code: 0, signal: null })
    expect(result.stdout).toContain('ARG=--delayed-hook')
    await terminal.dispose()
    await assets.dispose()
    await gateway.dispose()
  })

  it('skips canonical aliases of its own directory and launches the same real executable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-signal-'))
    roots.push(root)
    const realBin = join(root, 'real')
    await mkdir(realBin)
    const realClaude = join(realBin, 'claude')
    await writeFile(realClaude, '#!/bin/sh\nprintf "REAL_EXECUTABLE=%s\\n" "$0"\nexit 23\n')
    await chmod(realClaude, 0o700)
    const assets = new TerminalAgentTelemetryAssetStore({
      parentDirectory: root,
      runtimeExecutable: process.execPath,
      platform: process.platform,
    })
    const published = await assets.ensure()
    const shimAlias = join(root, 'shim-alias')
    await (await import('node:fs/promises')).symlink(published.shimDirectory, shimAlias)
    const result = await run(process.execPath, [published.launcherPath, 'claude'], {
      cwd: root,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        OPENCOVE_TERMINAL_AGENT_ENDPOINT: 'http://127.0.0.1:1/unavailable',
        OPENCOVE_TERMINAL_AGENT_TOKEN: 'unavailable',
        OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY: published.shimDirectory,
        PATH: `${shimAlias}:${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
      },
    })

    expect(result.stdout).toContain(`REAL_EXECUTABLE=${realClaude}`)
    expect(result).toMatchObject({ code: 23, signal: null })
    await assets.dispose()
  })

  it('skips its own provider shims when the environment does not name them', async () => {
    // A canvas agent launch resolves `claude` by name. If provider shims reach that PATH without
    // OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY, the launcher must still find the real executable
    // instead of re-entering its own shim forever.
    const root = await mkdtemp(join(tmpdir(), 'opencove-terminal-shim-unnamed-'))
    roots.push(root)
    const realBin = join(root, 'real')
    await mkdir(realBin)
    const realClaude = join(realBin, 'claude')
    await writeFile(realClaude, '#!/bin/sh\nprintf "REAL_EXECUTABLE=%s\\n" "$0"\nexit 23\n')
    await chmod(realClaude, 0o700)
    const assets = new TerminalAgentTelemetryAssetStore({
      parentDirectory: root,
      runtimeExecutable: process.execPath,
      platform: process.platform,
    })
    const published = await assets.ensure()
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PATH: `${published.cliShimDirectory}:${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
    }
    delete env.OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY
    delete env.OPENCOVE_TERMINAL_AGENT_ENDPOINT
    delete env.OPENCOVE_TERMINAL_AGENT_TOKEN
    const result = await run(join(published.shimDirectory, 'claude'), [], { cwd: root, env })

    expect(result.stdout).toContain(`REAL_EXECUTABLE=${realClaude}`)
    expect(result).toMatchObject({ code: 23, signal: null })
    // The CLI shim directory is the only one a canvas session gets; it must not shadow providers.
    expect(existsSync(join(published.cliShimDirectory, 'opencove'))).toBe(true)
    expect(existsSync(join(published.cliShimDirectory, 'claude'))).toBe(false)
    expect(existsSync(join(published.shimDirectory, 'opencove'))).toBe(false)
    await assets.dispose()
  })

  it.each(['SIGHUP', 'SIGINT', 'SIGTERM'] as const)(
    'forwards %s and boundedly kills a child that ignores it',
    async signal => {
      const root = await mkdtemp(join(tmpdir(), `opencove-terminal-shim-${signal}-`))
      roots.push(root)
      const realBin = join(root, 'real')
      await mkdir(realBin)
      const realClaude = join(realBin, 'claude')
      const signalMarkerPath = join(root, `${signal}.marker`)
      const forwardedText = `FORWARDED=${signal}\n`
      await writeFile(
        realClaude,
        [
          `#!${process.execPath}`,
          "const { writeFileSync } = require('node:fs')",
          `const forwardedText = ${JSON.stringify(forwardedText)}`,
          `process.on(${JSON.stringify(signal)}, () => {`,
          `  writeFileSync(${JSON.stringify(signalMarkerPath)}, forwardedText, 'utf8')`,
          '  process.stdout.write(forwardedText)',
          '})',
          'process.stdout.write(`CHILD_PID=${process.pid}\\nREADY\\n`)',
          'setInterval(() => {}, 1_000)',
          '',
        ].join('\n'),
      )
      await chmod(realClaude, 0o700)
      const assets = new TerminalAgentTelemetryAssetStore({
        parentDirectory: root,
        runtimeExecutable: process.execPath,
        platform: process.platform,
      })
      const published = await assets.ensure()
      const child = spawn(process.execPath, [published.launcherPath, 'claude'], {
        cwd: root,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          OPENCOVE_TERMINAL_AGENT_ENDPOINT: 'http://127.0.0.1:1/unavailable',
          OPENCOVE_TERMINAL_AGENT_TOKEN: 'unavailable',
          OPENCOVE_TERMINAL_AGENT_SHIM_DIRECTORY: published.shimDirectory,
          PATH: `${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let output = ''
      let childPid: number | null = null
      let sent = false
      let signalSentAt = 0
      let failSafe: NodeJS.Timeout | null = null
      child.stdout.on('data', chunk => {
        output += String(chunk)
        const match = /CHILD_PID=(\d+)/u.exec(output)
        childPid = match ? Number(match[1]) : childPid
        if (!sent && output.includes('READY')) {
          sent = true
          signalSentAt = Date.now()
          child.kill(signal)
          failSafe = setTimeout(() => {
            if (childPid) {
              try {
                process.kill(childPid, 'SIGKILL')
              } catch {}
            }
          }, 3_000)
        }
      })
      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve, reject) => {
          child.once('error', reject)
          child.once('exit', (code, exitSignal) => resolve({ code, signal: exitSignal }))
        },
      )
      if (failSafe) {
        clearTimeout(failSafe)
      }

      expect(await readFile(signalMarkerPath, 'utf8')).toBe(forwardedText)
      expect(output.split(/\r?\n/u)).toContain(`FORWARDED=${signal}`)
      expect(result).toEqual({ code: 137, signal: null })
      expect(Date.now() - signalSentAt).toBeLessThan(2_000)
      expect(childPid).not.toBeNull()
      expect(() => process.kill(childPid!, 0)).toThrow()
      await assets.dispose()
    },
  )
})
