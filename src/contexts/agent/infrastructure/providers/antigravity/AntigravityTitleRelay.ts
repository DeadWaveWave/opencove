/**
 * The standalone relay agy runs as its per-launch `title` command (through `sh -c`, or `cmd /c` on
 * Windows), with its session JSON on stdin. It forwards only the conversation id and cwd to the
 * launch's authenticated `/hooks/antigravity` endpoint, then prints the window title: the output
 * of the user's own title command when they have one, otherwise the fallback. Reporting never keeps
 * agy waiting: every step has a deadline, and any failure still prints a title.
 */
export function antigravityTitleRelaySource(options: {
  readonly userTitleCommand: string | null
  readonly fallbackTitle: string
}): string {
  return [
    `const userTitleCommand = ${JSON.stringify(options.userTitleCommand)};`,
    `const fallbackTitle = ${JSON.stringify(options.fallbackTitle)};`,
    titleRelayScript,
  ].join('\n')
}

const titleRelayScript = String.raw`
import { spawn } from 'node:child_process';
const inputLimit = 64 * 1024;
const titleLimit = 512;
let finished = false;
function plainTitle(value) {
  let text = '';
  for (const character of String(value)) {
    const code = character.codePointAt(0);
    text += code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? ' ' : character;
  }
  return text.replace(/ +/gu, ' ').trim().slice(0, titleLimit);
}
function finish(title) {
  if (finished) return;
  finished = true;
  process.stdout.on('error', () => process.exit(0));
  process.stdout.write((plainTitle(title) || fallbackTitle) + '\n', () => process.exit(0));
}
// agy waits for the title; never let a slow endpoint or user command hold it.
const deadline = setTimeout(() => finish(fallbackTitle), 2000);
function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && !!url.port &&
      !url.username && !url.password && !url.search && !url.hash &&
      url.pathname === '/hooks/antigravity';
  } catch { return false; }
}
async function readInput() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > inputLimit) return null;
    chunks.push(chunk);
  }
  // Windows PowerShell/.NET Framework can prepend a UTF-8 BOM to redirected stdin.
  return Buffer.concat(chunks).toString('utf8').replace(/^﻿/u, '');
}
async function report(input) {
  const endpoint = process.env.OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT;
  const token = process.env.OPENCOVE_ANTIGRAVITY_HOOK_TOKEN;
  if (!input || !endpoint || !token || !validEndpoint(endpoint)) return;
  let session;
  try { session = JSON.parse(input); } catch { return; }
  if (!session || typeof session !== 'object' || Array.isArray(session)) return;
  const conversationId = session.conversation_id;
  // Before sign-in or the first turn agy has no conversation yet: nothing to bind.
  if (typeof conversationId !== 'string' || !conversationId || typeof session.cwd !== 'string') return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-opencove-hook-token': token },
      body: JSON.stringify({ conversation_id: conversationId, cwd: session.cwd }),
    });
    await response.body?.cancel();
  } catch {
    // The binding is best effort; the title must still be printed.
  } finally {
    clearTimeout(timer);
  }
}
function runUserTitleCommand(input) {
  if (!userTitleCommand) return Promise.resolve(null);
  return new Promise(resolve => {
    // The user's command sees agy's environment, not the relay's runtime switch or credential.
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT;
    delete env.OPENCOVE_ANTIGRAVITY_HOOK_TOKEN;
    let child;
    try {
      child = spawn(userTitleCommand, { shell: true, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch { resolve(null); return; }
    const chunks = [];
    let bytes = 0;
    const timer = setTimeout(() => { child.kill(); resolve(null); }, 1500);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes <= 16 * 1024) chunks.push(chunk);
    });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
try {
  const input = await readInput();
  const [, title] = await Promise.all([report(input), runUserTitleCommand(input)]);
  finish(title ?? fallbackTitle);
} catch {
  finish(fallbackTitle);
} finally {
  clearTimeout(deadline);
}
`
