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
const endMarker = "OC765_CLAUDE_STREAM_DONE";
const oldMarker = "OC765_LINE_012";
const claudeVersion = "2.1.332";
const run = promisify(execFile);

function createGateway() {
  let completedStreams = 0;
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
      { length: 64 },
      (_, i) =>
        "OC765_LINE_" +
        String(i).padStart(3, "0") +
        " **bold** / 中文 example\n\n",
    );
    for (const text of [...lines, endMarker]) {
      if (res.destroyed) return;
      send("content_block_delta", {
        index: 0,
        delta: { type: "text_delta", text },
      });
      await new Promise((resolve) => setTimeout(resolve, 75));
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
  return { server, completed: () => completedStreams };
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
        geometry: probe.getSize(id),
        rendererKind: probe.getRenderMetrics(id)?.rendererStructuralKind,
      };
    },
    { id, marker },
  );
  return {
    renderer: result.buffer,
    viewportY: result.viewportY,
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

test("diagnose #765 using the real Claude Code TUI with fixture responses", async () => {
  test.skip(process.platform !== "win32", "Windows ConPTY diagnostic");
  test.setTimeout(160_000);
  const root = await mkdtemp(path.join(tmpdir(), "oc765-claude-"));
  const gateway = createGateway();
  let app: Awaited<ReturnType<typeof launchApp>> | undefined;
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
    await expect
      .poll(gateway.completed, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(2);
    for (const id of ids) {
      await expect
        .poll(
          () =>
            window.evaluate(
              ({ id, marker }) =>
                window.__opencoveTerminalSelectionTestApi?.getBufferText(
                  id,
                  marker,
                )?.markerAbsoluteLine ?? null,
              { id, marker: endMarker },
            ),
          { timeout: 15_000 },
        )
        .not.toBeNull();
    }
    console.log(
      "Two real Claude Code TUIs rendered complete loopback response streams.",
    );
    const id = ids[0];
    const node = window.locator(`[data-id="${id}"] .terminal-node`);
    const screen = node.locator(".xterm-screen");
    const oldRow = oldMarker;
    const latestRow = endMarker;
    const capture = async (label: string, marker: string) => {
      await window.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const sample = await readPhase(window, id, marker);
      await test.info().attach(`${label}-state`, {
        body: JSON.stringify(sample, null, 2),
        contentType: "application/json",
      });
      await test.info().attach(`${label}-screen`, {
        body: await screen.screenshot(),
        contentType: "image/png",
      });
      console.log(
        `#765 ${label}: worker=${sample.worker.text.some((row) => row.includes(marker))} renderer=${sample.renderer?.viewportLines?.some((row) => row?.includes(marker))} mode=${sample.rendererKind ?? "unknown"}`,
      );
      expect
        .soft(
          sample.worker.text.some((row) => row.includes(marker)),
          `${label}: Worker sees marker`,
        )
        .toBe(true);
      expect
        .soft(
          sample.renderer?.viewportLines.some((row) => row?.includes(marker)) ??
            false,
          `${label}: desktop sees marker`,
        )
        .toBe(true);
    };
    const scrollTo = async (marker: string) => {
      expect(
        await window.evaluate(
          ({ id, marker }) => {
            const probe = window.__opencoveTerminalSelectionTestApi;
            const row = probe?.getBufferText(id, marker)?.markerAbsoluteLine;
            return row == null
              ? false
              : probe?.scrollToLine(id, Math.max(0, row - 2));
          },
          { id, marker },
        ),
      ).toBe(true);
      // Check position without requiring the row to be clean; that is the signal under test.
      await expect
        .poll(() =>
          window.evaluate(
            (id) =>
              window.__opencoveTerminalSelectionTestApi?.getViewportY(id) ??
              Infinity,
            id,
          ),
        )
        .toBeLessThan(85);
    };
    await capture("01-live", latestRow);
    await scrollTo(oldRow);
    await capture("02-scrollback-before-resize", oldRow);
    await window.evaluate(
      (id) => window.__opencoveTerminalSelectionTestApi?.scrollToBottom(id),
      id,
    );
    const before = await window.evaluate(
      (id) => window.__opencoveTerminalSelectionTestApi?.getSize(id),
      id,
    );
    const right = await node
      .getByTestId("terminal-resizer-right")
      .boundingBox();
    if (!right) throw new Error("Terminal right resize handle not visible");
    const x = right.x + right.width / 2;
    const y = right.y + right.height / 2;
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x + 70, y, { steps: 8 });
    await window.mouse.up();
    await expect
      .poll(() =>
        window.evaluate(
          (id) => window.__opencoveTerminalSelectionTestApi?.getSize(id)?.cols,
          id,
        ),
      )
      .toBeGreaterThan(before?.cols ?? 0);
    await window.evaluate(
      (id) => window.__opencoveTerminalSelectionTestApi?.scrollToBottom(id),
      id,
    );
    await capture("03-after-resize", latestRow);
    await scrollTo(oldRow);
    await capture("04-scrollback-after-resize", oldRow);
  } finally {
    if (app) await app.electronApp.close();
    gateway.server.closeAllConnections();
    if (gateway.server.listening)
      await new Promise<void>((resolve) =>
        gateway.server.close(() => resolve()),
      );
    await removePathWithRetry(root);
  }
});
