/**
 * The script agy's global SessionStart hook runs (https://antigravity.google/docs/hooks/). The
 * hook entry only runs it when the agy process carries an OpenCove launch token, so every other agy
 * session is untouched. It forwards the conversation id and cwd to the launch's authenticated
 * `/hooks/antigravity` endpoint and, when the Worker answers with the resident primer, returns it
 * as an injected system message. Every failure prints `{}`: agy reads an empty JSON object as
 * "no output", and a hook failure would only be logged.
 */
export const antigravitySessionStartHookScript = String.raw`
const inputLimit = 64 * 1024;
const contextLimit = 4096;
let finished = false;
function finish(output) {
  if (finished) return;
  finished = true;
  process.stdout.on('error', () => process.exit(0));
  process.stdout.write(JSON.stringify(output) + '\n', () => process.exit(0));
}
// agy bounds the hook by its own timeout; answer well before it.
const deadline = setTimeout(() => finish({}), 2500);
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
  return Buffer.concat(chunks).toString('utf8').replace(/^﻿/u, '');
}
async function requestPrimer(input) {
  const endpoint = process.env.OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT;
  const token = process.env.OPENCOVE_ANTIGRAVITY_HOOK_TOKEN;
  if (!input || !endpoint || !token || !validEndpoint(endpoint)) return null;
  let session;
  try { session = JSON.parse(input); } catch { return null; }
  if (!session || typeof session !== 'object' || Array.isArray(session)) return null;
  if (typeof session.cwd !== 'string') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-opencove-hook-token': token },
      body: JSON.stringify({
        hookEventName: 'SessionStart',
        conversationId: typeof session.conversationId === 'string' ? session.conversationId : null,
        cwd: session.cwd,
      }),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return null;
    }
    const reply = await response.json();
    return reply && reply.v === 1 && typeof reply.context === 'string' &&
      reply.context.length > 0 && reply.context.length <= contextLimit ? reply.context : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
try {
  const primer = await requestPrimer(await readInput());
  clearTimeout(deadline);
  finish(primer ? { injectSteps: [{ systemMessage: { systemMessage: primer } }] } : {});
} catch {
  finish({});
}
`.trimStart()
