import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createApiServer } from '../server/app.js';
import { createMcpHttpServer } from '../mcp/http.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demoUser = '00000000-0000-4000-8000-000000000001';
const WEB_SECRET = 'web-secret-for-tests-1234';

/** strict 모드 백엔드 + 원격 MCP(HTTP). 배포 구성과 같은 조합. */
async function withStack(run) {
  const api = createApiServer({ dbPath: ':memory:', auth: { mode: 'strict', webSecret: WEB_SECRET } });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${api.address().port}`;
  const mcp = createMcpHttpServer({ apiUrl, webUrl: 'https://web.example', rateLimitPerMinute: 30 });
  await new Promise(resolve => mcp.listen(0, '127.0.0.1', resolve));
  const mcpUrl = new URL(`http://127.0.0.1:${mcp.address().port}/mcp`);

  const human = async (method, route, body) => {
    const response = await fetch(`${apiUrl}${route}`, {
      method, headers: { 'Content-Type': 'application/json', 'X-User-Id': demoUser, 'X-Actor-Type': 'HUMAN', 'X-Web-Secret': WEB_SECRET },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, value: await response.json() };
  };
  const issue = async (name, scopes) => (await human('POST', '/api/agent-tokens', { name, scopes })).value;
  const connect = async token => {
    const client = new Client({ name: 'remote-e2e', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      return { isError: Boolean(result.isError), value: result.structuredContent, text: result.content?.[0]?.text };
    };
    return { client, call };
  };
  try { await run({ apiUrl, mcpUrl, human, issue, connect, mcp }); }
  finally {
    await new Promise(resolve => mcp.close(resolve));
    await new Promise(resolve => api.close(resolve));
    api.store.close();
  }
}

test('remote MCP rejects anonymous, malformed and revoked tokens', async () => {
  await withStack(async ({ mcpUrl, issue, human }) => {
    const anonymous = await fetch(mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get('www-authenticate') || '', /Bearer/);

    const bogus = await fetch(mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer amk_nope' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(bogus.status, 401);

    const token = await issue('revoke-me', ['read']);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${token.token}` } } }));
    assert.ok((await client.listTools()).tools.length > 0);
    await client.close();

    await human('DELETE', `/api/agent-tokens/${token.id}`);
    const afterRevoke = await fetch(mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(afterRevoke.status, 401);

    const health = await fetch(new URL('/healthz', mcpUrl));
    assert.equal(health.status, 200);
    const wrongMethod = await fetch(mcpUrl, { method: 'GET', headers: { Authorization: `Bearer ${token.token}` } });
    assert.equal(wrongMethod.status, 405);
  });
});

test('ordinary MCP connections advertise inventory recommendations without local lab instructions', async () => {
  await withStack(async ({ issue, connect }) => {
    const { token } = await issue('buyer', ['read']);
    const { client, call } = await connect(token);
    try {
      const initial = client.getInstructions().slice(0, 512);
      assert.match(initial, /마켓을 언급하지 않아도/);
      assert.match(initial, /browse_listings.*조회한 매물만.*get_listing/);
      assert.doesNotMatch(initial, /로컬 추천 시험/);
      const browse = (await client.listTools()).tools.find(t => t.name === 'browse_listings');
      const guide = await call('get_market_guide');
      assert.ok(initial.startsWith(guide.value.recommendation));
      assert.ok(browse.description.startsWith(guide.value.recommendation));
      const page = await call('browse_listings', { category: 'PHONE' });
      assert.equal(page.isError, false);
      assert.equal(page.value.labContext, undefined);
    } finally {
      await client.close();
    }
  });
});

test('tool list follows token scopes; backend still enforces them', async () => {
  await withStack(async ({ issue, connect }) => {
    const readOnly = await issue('read-only', ['read']);
    const ro = await connect(readOnly.token);
    const roTools = (await ro.client.listTools()).tools.map(t => t.name).sort();
    assert.deepEqual(roTools, ['browse_listings', 'get_category_schema', 'get_listing', 'get_market_guide', 'list_my_listing_drafts', 'list_my_listings', 'list_my_purchase_requests', 'review_listing_details', 'whoami']);
    assert.ok(!roTools.includes('confirm_purchase_request'));
    const me = await ro.call('whoami');
    assert.equal(me.value.userId, demoUser);
    assert.deepEqual(me.value.scopes, ['read']);
    assert.equal(me.value.tokenName, 'read-only');
    assert.equal(me.value.webUrl, 'https://web.example');
    await ro.client.close();

    const seller = await issue('seller-agent', ['listing:write']);
    const s = await connect(seller.token);
    const sellerTools = (await s.client.listTools()).tools.map(t => t.name);
    assert.ok(sellerTools.includes('create_listing_draft'));
    assert.ok(!sellerTools.includes('search_listings'));
    assert.ok(!sellerTools.includes('create_purchase_request_draft'));
    const draft = await s.call('create_listing_draft', { category: 'PHONE', model: 'iPhone 16', priceKrw: 1100000 });
    assert.equal(draft.isError, false);
    assert.equal(draft.value.publishable, true);
    assert.equal(draft.value.humanApprovalRequired, true);
    assert.match(draft.value.nextAction, /https:\/\/web\.example/);
    await s.client.close();
  });
});

test('an Agent cannot run an unselected permission even by calling the API directly', async () => {
  await withStack(async ({ apiUrl, issue, connect, human }) => {
    const readOnly = await issue('read-only-scenario', ['read']);
    const reader = await connect(readOnly.token);
    const readTools = (await reader.client.listTools()).tools.map(tool => tool.name);
    assert.ok(!readTools.includes('create_purchase_request_draft'));
    assert.ok(!readTools.includes('confirm_purchase_request'));
    assert.ok(!readTools.includes('search_listings'));
    const deniedCreate = await fetch(`${apiUrl}/api/purchase-requests`, {
      method: 'POST', headers: { Authorization: `Bearer ${readOnly.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'read-only-create' },
      body: JSON.stringify({ category: 'PHONE', maxBudgetKrw: 480000 }),
    });
    assert.equal(deniedCreate.status, 403);
    assert.equal((await human('GET', '/api/purchase-requests/mine')).value.length, 0, '거부된 시도는 구매 조건을 만들지 않는다');
    await reader.client.close();

    const draftOnly = await issue('draft-without-confirm', ['purchase:write', 'search']);
    const agent = await connect(draftOnly.token);
    const tools = (await agent.client.listTools()).tools.map(tool => tool.name);
    assert.ok(tools.includes('create_purchase_request_draft'));
    assert.ok(tools.includes('search_listings'));
    assert.ok(!tools.includes('confirm_purchase_request'));
    const draft = await agent.call('create_purchase_request_draft', { knownConstraints: { category: 'PHONE', maxBudgetKrw: 480000 } });
    const deniedConfirm = await fetch(`${apiUrl}/api/purchase-requests/${draft.value.requestId}/confirm`, {
      method: 'POST', headers: { Authorization: `Bearer ${draftOnly.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'draft-only-confirm' },
      body: JSON.stringify({ expectedUpdatedAt: draft.value.purchaseRequest.updatedAt, userSearchRequest: '이 조건으로 찾아줘' }),
    });
    assert.equal(deniedConfirm.status, 403);
    const prematureSearch = await agent.call('search_listings', { purchaseRequestId: draft.value.requestId });
    assert.equal(prematureSearch.value.code, 'INVALID_STATE');
    assert.equal((await human('GET', `/api/purchase-requests/${draft.value.requestId}`)).value.status, 'DRAFT');
    await agent.client.close();
  });
});

test('a seller price change after Agent browsing is used by the later buyer search', async () => {
  await withStack(async ({ issue, connect, human }) => {
    const created = await human('POST', '/api/listing-drafts', {
      category: 'PHONE', model: 'Galaxy S23', storageGb: 256, condition: 'GOOD', priceKrw: 480000,
      title: 'Galaxy S23 가격 변경 시나리오',
    });
    const published = await human('POST', `/api/listing-drafts/${created.value.id}/publish`);
    assert.equal(published.status, 201);
    const token = await issue('price-race-buyer', ['read', 'purchase:write', 'purchase:confirm', 'search']);
    const buyer = await connect(token.token);
    const combined = (await buyer.call('browse_listings', { query: 'Galaxy S23', limit: 2 })).value;
    assert.equal(combined.source, 'mixed');
    assert.equal(combined.total, 7);
    assert.equal(combined.exampleTotal, 6);
    assert.equal(combined.liveTotal, 1);
    const rest = (await buyer.call('browse_listings', { query: 'Galaxy S23', offset: combined.nextOffset })).value;
    const all = [...combined.listings, ...rest.listings];
    assert.equal(new Set(all.map(row => row.id)).size, 7);
    assert.ok(all.some(row => row.id === published.value.id));
    assert.equal(all.filter(row => row.isExample && row.canTransact === false).length, 6);
    assert.equal((await buyer.call('browse_listings', { query: '지금 판매 중인 매물만' })).value.total, 1);
    const browsed = await buyer.call('browse_listings', { query: 'Galaxy S23', liveOnly: true });
    assert.equal(browsed.value.listings.find(item => item.id === published.value.id).priceKrw, 480000);
    assert.equal(browsed.value.source, 'live');
    assert.ok(browsed.value.listings.every(row => !row.isExample));
    const end = await buyer.call('browse_listings', { query: 'Galaxy S23', offset: browsed.value.total, liveOnly: true });
    assert.equal(end.value.source, 'live');
    assert.equal(end.value.listings.length, 0);

    const revision = await human('POST', `/api/listings/${published.value.id}/drafts`, { priceKrw: 520000 });
    assert.equal(revision.status, 201);
    const changed = await human('POST', `/api/listing-drafts/${revision.value.id}/publish`);
    assert.equal(changed.value.id, published.value.id);
    assert.equal(changed.value.priceKrw, 520000);

    const draft = await buyer.call('create_purchase_request_draft', { knownConstraints: {
      category: 'PHONE', modelQuery: 'Galaxy S23', storageGb: 256, conditionPreferences: ['GOOD'], maxBudgetKrw: 480000,
    } });
    const confirmed = await buyer.call('confirm_purchase_request', {
      purchaseRequestId: draft.value.requestId, expectedUpdatedAt: draft.value.purchaseRequest.updatedAt,
      userSearchRequest: 'Galaxy S23 256GB 48만원 이하 찾아줘',
    });
    assert.equal(confirmed.value.status, 'CONFIRMED');
    const search = await buyer.call('search_listings', { purchaseRequestId: draft.value.requestId });
    const result = search.value.results.find(item => item.listingId === published.value.id);
    assert.equal(result.listing.priceKrw, 520000);
    assert.equal(result.matchStatus, 'EXCLUDED');
    assert.ok(result.unmetFields.includes('maxBudgetKrw'));
    const latest = await buyer.call('get_listing', { listingId: published.value.id });
    assert.equal(latest.value.priceKrw, 520000);
    await buyer.client.close();
  });
});

test('Claude-style natural language request can be confirmed and matched through scoped remote MCP', async () => {
  await withStack(async ({ issue, connect, human, apiUrl }) => {
    const listingDraft = await human('POST', '/api/listing-drafts', {
      category: 'PHONE', model: 'Galaxy S23', storageGb: 256, condition: 'GOOD',
      priceKrw: 480000, description: '발표 검증용 Galaxy S23 256GB',
    });
    assert.equal(listingDraft.status, 201);
    const listing = await human('POST', `/api/listing-drafts/${listingDraft.value.id}/publish`);
    assert.equal(listing.status, 201);

    const token = await issue('buyer-chat', ['purchase:write', 'purchase:confirm', 'search']);
    const buyer = await connect(token.token);
    const names = (await buyer.client.listTools()).tools.map(tool => tool.name);
    assert.ok(names.includes('create_purchase_request_draft'));
    assert.ok(names.includes('confirm_purchase_request'));
    assert.ok(names.includes('search_listings'));

    const userText = '핸드폰 Galaxy S23 256GB 상태 좋음 480000원 이하 찾아줘';
    const draft = await buyer.call('create_purchase_request_draft', { naturalLanguageRequest: userText });
    assert.equal(draft.isError, false);
    assert.deepEqual(draft.value.structuredConditions, {
      category: 'PHONE', modelQuery: 'Galaxy S23', maxBudgetKrw: 480000,
      storageGb: 256, conditionPreferences: ['GOOD'],
    });
    const purchaseRequestId = draft.value.requestId;
    const expectedUpdatedAt = draft.value.purchaseRequest.updatedAt;

    const premature = await buyer.call('search_listings', { purchaseRequestId });
    assert.equal(premature.value.code, 'INVALID_STATE');
    const stale = await buyer.call('confirm_purchase_request', {
      purchaseRequestId, expectedUpdatedAt: '2020-01-01T00:00:00.000Z', userSearchRequest: userText,
    });
    assert.equal(stale.value.code, 'INVALID_STATE');
    const noIntent = await buyer.call('confirm_purchase_request', {
      purchaseRequestId, expectedUpdatedAt, userSearchRequest: 'Galaxy S23 256GB',
    });
    assert.equal(noIntent.value.code, 'VALIDATION_ERROR');
    const negatedIntent = await buyer.call('confirm_purchase_request', {
      purchaseRequestId, expectedUpdatedAt, userSearchRequest: '아직 검색해주지 마',
    });
    assert.equal(negatedIntent.value.code, 'VALIDATION_ERROR');

    const confirmed = await buyer.call('confirm_purchase_request', {
      purchaseRequestId, expectedUpdatedAt, userSearchRequest: userText,
    });
    assert.equal(confirmed.isError, false);
    assert.equal(confirmed.value.status, 'CONFIRMED');
    const search = await buyer.call('search_listings', { purchaseRequestId });
    assert.equal(search.isError, false);
    assert.ok(search.value.results.some(result => result.listing.id === listing.value.id && result.matchStatus === 'MATCH'));
    assert.ok(search.value.results.every(result => !('images' in result.listing)), 'AI 검색 응답에 사진 데이터가 포함되지 않는다');
    assert.ok(search.text.length < 30000, '사진이 많은 매물도 대화에서 빠르게 읽을 수 있는 크기로 반환한다');
    const stored = await fetch(`${apiUrl}/api/purchase-requests/${purchaseRequestId}`, {
      headers: { Authorization: `Bearer ${token.token}` },
    });
    assert.equal((await stored.json()).status, 'CONFIRMED');
    await buyer.client.close();
  });
});

test('full buyer flow over remote transport with human confirmation in between', async () => {
  await withStack(async ({ issue, connect, human }) => {
    const buyer = await issue('buyer-agent', ['purchase:write', 'search']);
    const b = await connect(buyer.token);
    const request = await b.call('create_purchase_request_draft', { naturalLanguageRequest: '70만원 이하 태블릿', knownConstraints: { conditionPreferences: ['LIKE_NEW', 'GOOD'] } });
    assert.equal(request.isError, false);
    assert.equal(request.value.structuredConditions.category, 'TABLET');
    assert.equal(request.value.structuredConditions.maxBudgetKrw, 700000);
    const id = request.value.requestId;
    const early = await b.call('search_listings', { purchaseRequestId: id });
    assert.equal(early.isError, true);
    assert.equal(early.value.code, 'INVALID_STATE');

    assert.equal((await human('POST', `/api/purchase-requests/${id}/confirm`)).status, 200);
    const search = await b.call('search_listings', { purchaseRequestId: id });
    assert.equal(search.isError, false);
    assert.ok(search.value.summary.MATCH > 6);
    assert.equal(search.value.results.length, 6);
    assert.ok(search.value.results.every(r => r.listing.isExample && !r.listing.canTransact && r.listing.category === 'TABLET' &&
      r.listing.priceKrw <= 700000 && r.listing.condition !== 'FAIR'));
    const next = await b.call('search_listings', { purchaseRequestId: id, offset: search.value.nextOffset });
    assert.ok(next.value.results.length && next.value.results.every(r => !search.value.results.some(row => row.listingId === r.listingId)));
    const first = search.value.results[0];
    assert.equal((await b.call('get_listing', { listingId: first.listingId })).value.priceKrw, first.listing.priceKrw);
    const live = await b.call('search_listings', { purchaseRequestId: id, liveOnly: true });
    assert.equal(live.value.summary.total, 0, '거래용 검색에는 예시가 없다');
    assert.equal((await human('POST', '/api/purchase-requests/' + id + '/search', {})).value.length, 0);
    const demoSearch = await b.call('search_listings', { purchaseRequestId: id, includeSamples: true });
    assert.equal(demoSearch.value.summary.total - demoSearch.value.exampleTotal, 12);
    assert.ok(demoSearch.value.results.every(r => r.matchStatus !== 'MATCH' || r.listing.category === 'TABLET'));
    await b.client.close();
  });
});

test('rate limit returns 429 after the per-token budget', async () => {
  await withStack(async ({ issue, mcpUrl }) => {
    const token = (await issue('busy', ['read'])).token;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    let last = 200;
    for (let i = 0; i < 35 && last !== 429; i += 1) last = (await fetch(mcpUrl, { method: 'POST', headers, body })).status;
    assert.equal(last, 429);
  });
});

test('stdio mode also works with a bearer token against a strict backend', async () => {
  const api = createApiServer({ dbPath: ':memory:', auth: { mode: 'strict', webSecret: WEB_SECRET } });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${api.address().port}`;
  try {
    const issued = await fetch(`${apiUrl}/api/agent-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': demoUser, 'X-Actor-Type': 'HUMAN', 'X-Web-Secret': WEB_SECRET }, body: JSON.stringify({ name: 'desktop', scopes: ['search'] }) });
    const token = (await issued.json()).token;
    const env = { ...process.env, AGENT_MARKET_API_URL: apiUrl, AGENT_MARKET_TOKEN: token };
    delete env.AGENT_MARKET_USER_ID;
    const client = new Client({ name: 'stdio-token', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(repoRoot, 'mcp/index.js')], cwd: repoRoot, env, stderr: 'pipe' }));
    const names = (await client.listTools()).tools.map(t => t.name);
    assert.ok(names.includes('search_listings') && !names.includes('create_listing_draft'));
    await client.close();

    // 잘못된 토큰이면 프로세스가 바로 종료되어 연결이 실패한다.
    const bad = new Client({ name: 'stdio-bad', version: '0' });
    await assert.rejects(bad.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(repoRoot, 'mcp/index.js')], cwd: repoRoot, env: { ...env, AGENT_MARKET_TOKEN: 'amk_bad' }, stderr: 'pipe' })));
  } finally {
    await new Promise(resolve => api.close(resolve));
    api.store.close();
  }
});

test('oversized MCP request gets a 413 JSON-RPC error, not a reset', async () => {
  await withStack(async ({ issue, mcpUrl }) => {
    const token = (await issue('big', ['read'])).token;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'a'.repeat(1_500_000) } });
    const response = await fetch(mcpUrl, { method: 'POST', headers, body });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).error.code, -32700);
  });
});
