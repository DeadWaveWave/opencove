import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { replayScreen } from "../../src/app/cli/core/screenReplay";
import {
  clearAndSeedWorkspace,
  launchApp,
  removePathWithRetry,
} from "./workspace-canvas.helpers";

const ids = ["probe-a", "probe-b"] as const;
const shellMarker = "OC765_OUTER_SHELL_HISTORY_ONLY";
const endMarker = "OC765_CLAUDE_STREAM_DONE";
const claudeVersion = "2.1.332";
const run = promisify(execFile);

function createGateway() {
  let completedStreams = 0;
  let warmStreams = 0;
  let tailStreams = 0;
  let sentRows = 0;
  let releaseWarm!: () => void;
  let releaseTail!: () => void;
  const warmGate = new Promise<void>((resolve) => { releaseWarm = resolve; });
  const tailGate = new Promise<void>((resolve) => { releaseTail = resolve; });
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/v1/messages/count_tokens")) {
      res.end('{"input_tokens":30}');
      return;
    }
    if (!req.url?.startsWith("/v1/messages") || req.method !== "POST") {
      res.end("{}");
      return;
    }
    let request: { model?: string; stream?: boolean };
    try {
      request = JSON.parse(raw);
    } catch {
      res.writeHead(400).end("{}");
      return;
    }
    const message = {
      id: "msg_oc765_local_fixture",
      type: "message",
      role: "assistant",
      model: request.model ?? "claude-sonnet-4-6",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 30,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    };
    if (!request.stream) {
      res.end(
        JSON.stringify({
          ...message,
          content: [{ type: "text", text: "Fixture ready" }],
          stop_reason: "end_turn",
        }),
      );
      return;
    }
    res.setHeader("Content-Type", "text/event-stream");
    const send = (type: string, payload: object = {}) => {
      res.write(
        "event: " +
          type +
          "\ndata: " +
          JSON.stringify({ type, ...payload }) +
          "\n\n",
      );
    };
    send("message_start", { message });
    send("content_block_start", {
      index: 0,
      content_block: { type: "text", text: "" },
    });
    const lines = Array.from(
      { length: 100 },
      (_, i) =>
        "OC765_LINE_" +
        String(i).padStart(3, "0") +
        " **bold** / 中文 example\n\n",
    );
    for (const [index, text] of [...lines, endMarker].entries()) {
      if (index === 24) {
        warmStreams += 1;
        await warmGate;
      }
      if (index === 92) {
        tailStreams += 1;
        await tailGate;
      }
      if (res.destroyed) return;
      send("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text },
      });
      sentRows += 1;
      await new Promise((resolve) => setTimeout(resolve, 135));
    }
    send("content_block_stop", { index: 0 });
    send("message_delta", {
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 500 },
    });
    send("message_stop");
    completedStreams += 1;
    res.end();
  });
  return {
    server,
    completed: () => completedStreams,
    warm: () => warmStreams,
    tail: () => tailStreams,
    sent: () => sentRows,
    releaseWarm,
    releaseTail,
  };
}

const quotePowerShell = (value: string) =>
  "'" + value.replaceAll("'", "''") + "'";

async function readPhase(page: Page, id: string, marker: string) {
  const result = await page.evaluate(
    async ({ id, marker }) => {
      const probe = window.__opencoveTerminalSelectionTestApi;
      const sessionId = probe?.getRuntimeSessionId(id);
      if (!probe || !sessionId)
        throw new Error("Terminal has no runtime session");
      await probe.flushOutput(id);
      return {
        worker: await window.opencoveApi.pty.presentationSnapshot({
          sessionId,
        }),
        buffer: probe.getBufferText(id, marker),
        viewportY: probe.getViewportY(id),
        baseY: probe.getRenderMetrics(id)?.baseY,
        geometry: probe.getSize(id),
        rendererKind: probe.getRenderMetrics(id)?.rendererStructuralKind,
      };
    },
    { id, marker },
  );
  return {
    renderer: result.buffer,
    viewportY: result.viewportY,
    baseY: result.baseY,
    geometry: result.geometry,
    rendererKind: result.rendererKind,
    worker: {
      cols: result.worker.cols,
      rows: result.worker.rows,
      bufferKind: result.worker.bufferKind,
      text: replayScreen(result.worker, 300).filter((row) =>
        row.includes("OC765_"),
      ),
    },
  };
}

test("diagnose #765 using real Claude Code fullscreen TUIs and user wheel input", async ({}, testInfo) => {
  test.skip(process.platform !== "win32", "Windows ConPTY diagnostic");
  test.setTimeout(190_000);
  const root = await mkdtemp(path.join(tmpdir(), "oc765-claude-"));
  const gateway = createGateway();
  let app: Awaited<ReturnType<typeof launchApp>> | undefined;
  const timeline: unknown[] = [];
  try {
    const npm = path.join(
      path.dirname(process.execPath),
      "node_modules",
      "npm",
      "bin",
      "npm-cli.js",
    );
    const pkg = "@anthropic-ai/claude-code-win32-x64";
    await run(
      process.execPath,
      [
        npm,
        "install",
        "--prefix",
        root,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-package-lock",
        pkg + "@" + claudeVersion,
      ],
      { cwd: root, timeout: 75_000 },
    );
    const cli = path.join(
      root,
      "node_modules",
      ...pkg.split("/"),
      "claude.exe",
    );
    const version = await run(cli, ["--version"], {
      cwd: root,
      timeout: 15_000,
    });
    expect(version.stdout).toContain(claudeVersion);
    console.log("Native Claude Code: " + version.stdout.trim());
    await new Promise<void>((resolve, reject) => {
      gateway.server.once("error", reject);
      gateway.server.listen(0, "127.0.0.1", resolve);
    });
    const address = gateway.server.address();
    if (!address || typeof address === "string")
      throw new Error("Fixture gateway not listening");
    const gatewayUrl = "http://127.0.0.1:" + address.port;
    const workspace = path.join(root, "empty-workspace");
    await mkdir(workspace);
    app = await launchApp({ deviceScaleFactor: 1.5 });
    const { window } = app;
    await clearAndSeedWorkspace(
      window,
      ids.map((id, index) => ({
        id,
        title: id,
        position: { x: 100 + index * 500, y: 90 },
        width: 420,
        height: 350,
      })),
      {
        settings: {
          nodeCreationPixelEffectEnabled: false,
          nodeClosePixelEffectEnabled: false,
        },
      },
    );
    const write = async (sessionId: string, data: string) =>
      window.evaluate(
        ({ sessionId, data }) =>
          window.opencoveApi.pty.write({ sessionId, data }),
        { sessionId, data },
      );
    const sessionIds = await Promise.all(
      ids.map(async (id) => {
        const read = () =>
          window.evaluate(
            (id) =>
              window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(
                id,
              ) ?? null,
            id,
          );
        await expect.poll(read).toBeTruthy();
        const sid = await read();
        if (!sid) throw new Error("Runtime session missing: " + id);
        return sid;
      }),
    );
    await Promise.all(
      ids.map(async (id, i) => {
        const config = path.join(root, id);
        await mkdir(config);
        const trust = { hasTrustDialogAccepted: true };
        await writeFile(
          path.join(config, ".claude.json"),
          JSON.stringify({
            hasCompletedOnboarding: true,
            theme: "dark",
            projects: {
              [workspace]: trust,
              [workspace.replaceAll("\\", "/")]: trust,
            },
          }),
        );
        const command = [
          "Set-Location -LiteralPath " + quotePowerShell(workspace),
          "Remove-Item Env:ANTHROPIC_API_KEY, Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue",
          "$env:CLAUDE_CONFIG_DIR=" + quotePowerShell(config),
          "$env:ANTHROPIC_BASE_URL=" + quotePowerShell(gatewayUrl),
          "$env:ANTHROPIC_AUTH_TOKEN='local-fixture-only'",
          "$env:CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1'",
          "Remove-Item Env:CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN -ErrorAction SilentlyContinue",
          "$env:CLAUDE_CODE_NO_FLICKER='1'",
          "Write-Output " + quotePowerShell(shellMarker),
          "& " +
            quotePowerShell(cli) +
            " --model claude-sonnet-4-6 --strict-mcp-config --tools= 'Render this local terminal test fixture.'",
        ].join("; ");
        await write(sessionIds[i]!, command + "\r");
      }),
    );
    // Accept only the specific, newly created empty fixture folder, never the repo.
    for (const id of ids) {
      const trustLabel = "Yes, I trust this folder";
      const trustRows = () => window.evaluate(({ id, trustLabel }) =>
        window.__opencoveTerminalSelectionTestApi?.getBufferText(id, trustLabel)?.viewportLines ?? [],
      { id, trustLabel });
      await expect.poll(async () => (await trustRows()).some(row => row?.includes(trustLabel)), {
        timeout: 15_000,
      }).toBe(true);
      const terminalInput = window.locator('[data-id="' + id + '"] .xterm-helper-textarea');
      await terminalInput.focus();
      await window.keyboard.press("ArrowDown");
      await expect.poll(async () => (await trustRows()).some(row =>
        row?.includes("❯") && row.includes(trustLabel),
      )).toBe(true);
      await window.keyboard.press("Enter");
    }
    const apiSize = (id: string) => window.evaluate((id) =>
      window.__opencoveTerminalSelectionTestApi?.getSize(id), id);
    const viewport = (id: string) => window.evaluate((id) =>
      window.__opencoveTerminalSelectionTestApi?.getViewportY(id) ?? -1, id);
    const locator = (id: string) => window.locator(`[data-id="${id}"] .terminal-node`);
    const frame = () => window.evaluate(() => new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const assertFullscreen = (sample: Awaited<ReturnType<typeof readPhase>>, label: string) => {
      expect(sample.worker.bufferKind, label + ": canonical buffer is alternate").toBe("alternate");
      expect(sample.baseY, label + ": desktop outer scrollback has no retained lines").toBe(0);
      expect(sample.viewportY, label + ": desktop outer scrollback stays at origin").toBe(0);
      expect(sample.renderer?.viewportLines.some(row => row?.includes(shellMarker)),
        label + ": PowerShell history must not appear").toBe(false);
    };
    const capture = async (label: string, screenshot = false) => {
      await frame();
      const samples = await Promise.all(ids.map(async (id) => {
        const sample = await readPhase(window, id, endMarker);
        const visible = sample.renderer?.viewportLines ?? [];
        const tagged = visible.filter(row => row?.includes("OC765_"));
        const odd = tagged.filter(row =>
          !/^\s*(?:OC765_LINE_\d{3} bold \/ 中文 example|OC765_CLAUDE_STREAM_DONE)\s*$/.test(row ?? ""));
        return { id, ...sample, tagged, odd };
      }));
      timeline.push({ label, sentRows: gateway.sent(), completed: gateway.completed(), samples });
      console.log("#765 " + JSON.stringify({label, sent: gateway.sent(),
        samples: samples.map(({id, viewportY, baseY, worker, geometry, rendererKind, tagged, odd}) =>
          ({id, viewportY, baseY, screen: worker.bufferKind, geometry, rendererKind, tags: tagged.length, odd}))}));
      if (screenshot) await testInfo.attach(label, {
        body: await window.screenshot({timeout: 4000}),
        contentType: "image/png",
      });
      for (const sample of samples) assertFullscreen(sample, label + ": " + sample.id);
      return samples;
    };
    const resize = async (id: string, dx: number) => {
      const before = await apiSize(id);
      const right = await locator(id).getByTestId("terminal-resizer-right").boundingBox();
      if (!right || !before) {
        timeline.push({operation: "resize-unavailable", id, dx});
        expect.soft(!!right && !!before, "Resize handle and geometry: " + id).toBe(true);
        return;
      }
      const x = right.x + right.width / 2;
      const y = right.y + right.height / 2;
      await window.mouse.move(x, y);
      await window.mouse.down();
      await window.mouse.move(x + dx, y, {steps: 8});
      await window.mouse.up();
      await expect.poll(async () => {
        const now = await apiSize(id);
        return !!now && (dx > 0 ? now.cols > before.cols : now.cols < before.cols);
      }, {timeout: 3000}).toBe(true).catch(() => {});
      const after = await apiSize(id);
      timeline.push({operation: "resize", id, dx, before, after, sent: gateway.sent()});
      expect.soft(!!after && (dx > 0 ? after.cols > before.cols : after.cols < before.cols),
        "Terminal columns changed after drag: " + id).toBe(true);
    };
    const wheel = async (id: string, deltaY: number) => {
      const screen = await locator(id).locator(".xterm-screen").boundingBox();
      if (!screen) throw new Error("No visible terminal screen for real wheel input: " + id);
      await window.mouse.move(screen.x + screen.width / 2, screen.y + screen.height / 2);
      const before = await viewport(id);
      const sent = gateway.sent();
      for (let spin = 0; spin < 4; spin++) await window.mouse.wheel(0, deltaY);
      await frame();
      const after = await viewport(id);
      timeline.push({operation: "real-wheel", id, deltaY, before, after, sent});
      expect(after, "wheel cannot scroll the outer terminal buffer").toBe(before);
    };
    const focus = (id: string) =>
      window.locator(`[data-id="${id}"] .xterm-helper-textarea`).focus({timeout: 3000})
        .catch(() => { timeline.push({operation: "focus-unavailable", id}); });
    await expect.poll(gateway.warm, {timeout: 30_000}).toBe(2);
    // Do not report a fullscreen result unless both actually enter alternate mode.
    await expect.poll(async () => Promise.all(ids.map(async id => {
      const {worker, baseY, viewportY} = await readPhase(window, id, shellMarker);
      return [worker.bufferKind, baseY, viewportY];
    })), {timeout: 15_000}).toEqual([["alternate", 0, 0], ["alternate", 0, 0]]);
    await capture("01-fullscreen-with-both-native-sessions", true);

    gateway.releaseWarm();
    const startedAt = gateway.sent();
    await focus(ids[0]);
    await resize(ids[0], 40);
    await capture("02-first-expanded-during-generation", true);
    await focus(ids[1]);
    await resize(ids[1], -38);
    await capture("03-second-narrowed-during-generation", true);
    await wheel(ids[0], -100);
    await capture("04-real-wheel-during-generation", true);
    await wheel(ids[0], 150);
    await resize(ids[0], -40);
    await resize(ids[1], 38);
    await capture("05-widths-restored-during-generation", true);
    const endingAt = gateway.sent();
    timeline.push({operation: "live-window", startedAt, endingAt});
    expect.soft(endingAt, "Gateway emitted rows across the live operations").toBeGreaterThan(startedAt);
    await expect.poll(gateway.tail, {timeout: 25_000}).toBe(2);
    gateway.releaseTail();
    await expect.poll(gateway.completed, {timeout: 15_000}).toBe(2);
    await expect.poll(async () => {
      const done = await Promise.all(ids.map(id => readPhase(window, id, endMarker)));
      return done.every(sample => sample.renderer?.viewportLines.some(row => row?.includes(endMarker)));
    }, {timeout: 15_000}).toBe(true);
    const settled = await capture("06-both-output-complete", true);
    await wheel(ids[0], -120);
    const above = await capture("07-fullscreen-wheel-up", true);
    const transcriptMoved = JSON.stringify(settled[0]?.tagged) !== JSON.stringify(above[0]?.tagged);
    timeline.push({operation: "claude-owned-transcript-motion", transcriptMoved});
    expect.soft(transcriptMoved, "real wheel changed Claude-owned visible transcript without moving outer scrollback").toBe(true);
    await resize(ids[0], 48);
    const afterResize = await capture("08-fullscreen-after-resize", true);
    await wheel(ids[0], 260);
    const returned = await capture("09-fullscreen-wheel-down", true);
    for (const [label, samples] of [["up", above], ["resized", afterResize], ["down", returned]] as const) {
      const sample = samples[0]!;
      expect.soft(sample.tagged.length, label + ": tagged text visible").toBeGreaterThan(0);
      expect.soft(sample.odd, label + ": malformed tagged rows").toEqual([]);
    }
  } finally {
    gateway.releaseWarm();
    gateway.releaseTail();
    await testInfo.attach("765-timeline", {
      body: JSON.stringify(timeline, null, 2),
      contentType: "application/json",
    });
    if (app) await app.electronApp.close();
    gateway.server.closeAllConnections();
    if (gateway.server.listening)
      await new Promise<void>((resolve) =>
        gateway.server.close(() => resolve()),
      );
    await removePathWithRetry(root);
  }
});
