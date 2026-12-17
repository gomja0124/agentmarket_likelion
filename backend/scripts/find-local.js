// Read-only MCP lookup for the local fixtures. Never use a production URL or token.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { batteryPattern } from '../server/browse.js';
import { buyer } from './local-inventory.js';

const origin = 'http://127.0.0.1:4317';
const headers = { Origin: origin, 'Content-Type': 'application/json' };
async function web(path, body, method = 'POST') {
  const response = await fetch(origin + path, { method, headers, redirect: 'error', body: JSON.stringify(body) });
  if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
  if (path === '/web/login') headers.Cookie = response.headers.get('set-cookie').split(';')[0];
  return response.json();
}

const client = new Client({ name: 'local-market-lookup', version: '1.0' });
const { loginName, password } = buyer;
const session = await web('/web/login', { loginName, password });
headers['X-CSRF-Token'] = session.csrfToken;
let issued;
try {
  issued = await web('/api/agent-tokens', { name: '로컬 매물 조회', scopes: ['read'], expiresInDays: 1 });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + issued.token } },
  }));
  const queries = process.argv.slice(2);
  const offset = queries[0] === '--offset' ? Number(queries.splice(0, 2)[1]) : 0;
  for (const query of queries.length ? queries : ['']) {
    const result = await client.callTool({ name: 'browse_listings', arguments: { query, offset } });
    if (result.isError) throw new Error(result.content[0].text);
    const { listings, total, order, filters, message, nextOffset } = result.structuredContent;
    console.log(JSON.stringify({ query, total: total ?? listings.length, order, filters, message, nextOffset,
      listings: listings.map(({ id, model, storageGb, condition, accessories, priceKrw, description }) =>
        ({ id, model, storageGb, condition, accessories, priceKrw,
          batteryPercent: Number(description?.match(batteryPattern)?.[1]) || null })) }));
  }
} finally {
  try { await client.close(); }
  finally {
    try { if (issued) await web('/api/agent-tokens/' + issued.id, undefined, 'DELETE'); }
    finally { await web('/web/logout', {}); }
  }
}
