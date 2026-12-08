// Runs index.mjs against a local mock of the Concierge API. `node test.mjs`
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const seen = [];
const server = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, session: req.headers['mcp-session-id'], body: body && JSON.parse(body) });
  if (req.url.includes('/mcp')) {
    const msg = JSON.parse(body);
    if (!msg.id) return res.writeHead(202).end();
    const result = msg.method === 'initialize' ? { protocolVersion: '2024-11-05', capabilities: {} } : { content: [{ type: 'text', text: '{"ok":true}' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
    return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`);
  }
  if (seen.filter((s) => s.method === 'PATCH').length === 1) return res.writeHead(429, { 'retry-after': '0' }).end(); // exercise retry
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 't1', status: 'CLOSED' }));
});
await new Promise((r) => server.listen(0, r));
const runAsync = (extra) =>
  new Promise((resolve, reject) => {
    const out = `${mkdtempSync(`${tmpdir()}/cga-`)}/out`;
    execFile('node', ['index.mjs'], { env: { ...process.env, GITHUB_OUTPUT: out, INPUT_GUILD_ID: 'g1', INPUT_BASE_URL: `http://localhost:${server.address().port}`, ...extra } }, (err, stdout) =>
      err ? reject(new Error(stdout)) : resolve(readFileSync(out, 'utf8')),
    );
  });

const toolOut = await runAsync({ INPUT_TOOL: 'close_ticket', INPUT_ARGUMENTS: '{"ticketId":"t1"}', INPUT_MCP_KEY: 'mk' });
assert.match(toolOut, /\{"ok":true\}/);
const call = seen.find((s) => s.body?.method === 'tools/call');
assert.deepEqual(call.body.params, { name: 'close_ticket', arguments: { ticketId: 't1' } });
assert.equal(call.session, 's1');
assert.equal(call.auth, 'Bearer mk');

const patchOut = await runAsync({ INPUT_TICKET_ID: 't1', INPUT_UPDATE: '{"status":"CLOSED"}', INPUT_API_KEY: 'conc_x' });
assert.match(patchOut, /"status":"CLOSED"/);
const patches = seen.filter((s) => s.method === 'PATCH');
assert.equal(patches.length, 2); // 429 then success
assert.equal(patches[1].url, '/api/v1/ext/g1/tickets/t1');

await assert.rejects(runAsync({ INPUT_TOOL: 'x' }), /needs `mcp-key`/);
server.close();
console.log('ok');
