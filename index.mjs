// Zero-dependency runner (Node 20+ on GitHub runners). Inputs arrive as INPUT_* env vars from action.yml.
import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const env = (k) => process.env[`INPUT_${k}`]?.trim() || '';
const base = (env('BASE_URL') || 'https://api.conciergetickets.net').replace(/\/$/, '');
const guild = env('GUILD_ID');
const UA = 'concierge-github-action/0.1.0';

const fail = (msg) => {
  console.log(`::error::${msg}`);
  process.exit(1);
};
const parseJson = (name, raw) => {
  try {
    const v = JSON.parse(raw || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  fail(`${name} must be a JSON object`);
};

async function http(url, init, attempt = 0) {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...init.headers } });
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    const wait = Number(res.headers.get('retry-after')) * 1000 || 500 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, wait));
    return http(url, init, attempt + 1);
  }
  return res;
}

// MCP Streamable HTTP: a response is either JSON or an SSE stream with `data: {...}` lines.
async function rpcBody(res) {
  const text = await res.text();
  if (!res.headers.get('content-type')?.includes('text/event-stream')) return text ? JSON.parse(text) : null;
  const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
  return data.find((m) => 'result' in m || 'error' in m) ?? null;
}

async function callTool(name, args, key) {
  const url = `${base}/api/v1/guilds/${guild}/mcp`;
  let session;
  const send = async (method, params, notify = false) => {
    const res = await http(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(session && { 'mcp-session-id': session }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(!notify && { id: randomUUID() }) }),
    });
    if (!res.ok) fail(`${method} -> HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
    session ??= res.headers.get('mcp-session-id') ?? undefined;
    if (notify) return;
    const msg = await rpcBody(res);
    if (msg?.error) fail(`${method} -> ${msg.error.message}`);
    return msg?.result;
  };
  await send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'concierge-github-action', version: '0.1.0' } });
  await send('notifications/initialized', undefined, true);
  const result = await send('tools/call', { name, arguments: args });
  const text = (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (result?.isError) fail(`${name} failed: ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function updateTicket(id, update, key) {
  const res = await http(`${base}/api/v1/ext/${guild}/tickets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
  const body = await res.text();
  if (!res.ok) fail(`PATCH ticket ${id} -> HTTP ${res.status}: ${body.slice(0, 500)}`);
  return JSON.parse(body);
}

if (!guild) fail('guild-id is required');
const tool = env('TOOL');
const ticketId = env('TICKET_ID');
if (!tool && !ticketId) fail('Set either `tool` or `ticket-id`');
if (tool && !env('MCP_KEY')) fail('`tool` needs `mcp-key`');
if (ticketId && !env('API_KEY')) fail('`ticket-id` needs `api-key`');
for (const k of ['MCP_KEY', 'API_KEY']) if (env(k)) console.log(`::add-mask::${env(k)}`);

const result = tool
  ? await callTool(tool, parseJson('arguments', env('ARGUMENTS')), env('MCP_KEY'))
  : await updateTicket(ticketId, parseJson('update', env('UPDATE')), env('API_KEY'));

const out = JSON.stringify(result);
console.log(out.length > 2000 ? `${out.slice(0, 2000)}…` : out);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result<<__CONCIERGE_EOF__\n${out}\n__CONCIERGE_EOF__\n`);
