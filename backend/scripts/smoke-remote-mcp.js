import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Store } from '../server/database.js';

const dbPath = process.env.AGENT_MARKET_DB_PATH;
const origin = process.env.AGENT_MARKET_WEB_URL;
if (!dbPath || !origin) throw new Error('AGENT_MARKET_DB_PATH와 AGENT_MARKET_WEB_URL이 필요합니다.');
const base = new URL(origin);
const localHttp = base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname);
if ((base.protocol !== 'https:' && !localHttp) || base.pathname !== '/' || base.search || base.hash) {
  throw new Error('공개 HTTPS 또는 로컬 HTTP 서비스의 origin만 점검할 수 있습니다.');
}

const store = new Store({ dbPath, seed: false });
const loginName = `smoke-${randomUUID()}`;
const password = randomBytes(24).toString('base64url');
const mcpUrl = new URL('/mcp', base);
const client = new Client({ name: 'agent-market-production-smoke', version: '1.0.0' });
const buyerClient = new Client({ name: 'agent-market-buyer-smoke', version: '1.0.0' });
let connected = false;
let buyerConnected = false;
let cookie;
let csrf;
let userId;
let agentToken;
let agentTokenId;

try {
  const registration = await fetch(new URL('/web/register', base), {
    method: 'POST', headers: { Origin: base.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginName, nickname: '운영 연결 점검', password }),
  });
  assert.equal(registration.status, 200, '공개 회원가입에 실패했습니다.');
  cookie = registration.headers.get('set-cookie')?.split(';')[0];
  const session = await registration.json();
  userId = session.userId;
  csrf = session.csrfToken;
  assert.ok(cookie && userId && csrf);

  const home = await fetch(base, { headers: { Cookie: cookie } });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /src\/app\.js/, '로그인 후 앱 화면이 열리지 않습니다.');
  const me = await fetch(new URL('/api/me', base), { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).userId, userId);
  const inbox = new URL('/api/listing-inquiries/mine', base);
  assert.equal((await fetch(inbox)).status, 401);
  const mine = await fetch(inbox, { headers: { Cookie: cookie } });
  assert.equal(mine.status, 200);
  assert.deepEqual(await mine.json(), []);
  console.log('Private inquiry inbox: guest blocked, fresh account empty.');

  const issued = await fetch(new URL('/api/agent-tokens', base), {
    method: 'POST',
    headers: { Cookie: cookie, Origin: base.origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'production-smoke', scopes: ['read'], expiresInDays: 1 }),
  });
  assert.equal(issued.status, 201, 'Agent 토큰 발급에 실패했습니다.');
  const record = await issued.json();
  agentToken = record.token;
  agentTokenId = record.id;
  assert.ok(agentToken && agentTokenId);

  await client.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: `Bearer ${agentToken}` } },
  }));
  connected = true;
  const tools = (await client.listTools()).tools.map(tool => tool.name);
  assert.ok(tools.includes('whoami') && tools.includes('get_market_guide') && tools.includes('review_listing_details'));
  assert.ok(!tools.includes('create_listing_draft'), '읽기 전용 토큰에 쓰기 도구가 노출됐습니다.');

  const identity = await client.callTool({ name: 'whoami', arguments: {} });
  assert.ok(!identity.isError);
  assert.equal(identity.structuredContent?.userId, userId);
  const guide = await client.callTool({ name: 'get_market_guide', arguments: {} });
  assert.ok(!guide.isError);
  assert.ok(!tools.some(name => /inquir|message/.test(name)));
  const listings = await client.callTool({ name: 'browse_listings', arguments: { liveOnly: true } });
  assert.ok(!listings.isError);
  assert.ok(listings.structuredContent.listings.every(item => !item.isExample));
  const catalog = await (await fetch(new URL('/web/examples', base))).json();
  const front = await client.callTool({ name: 'browse_listings', arguments: { examplesOnly: true } });
  assert.equal(catalog.order, 'explore');
  assert.equal(catalog.total, 144);
  assert.deepEqual(front.structuredContent.listings.map(x => x.id), catalog.listings.map(x => x.id));
  const query = 'S23 박스 포함';
  const preview = await fetch(new URL('/web/examples?' + new URLSearchParams({ query }), base));
  assert.equal(preview.status, 200);
  const webPage = await preview.json();
  const mcpPage = await client.callTool({ name: 'browse_listings', arguments: { query, examplesOnly: true } });
  assert.equal(webPage.total, 3);
  const automatic = (await client.callTool({ name: 'browse_listings', arguments: { query } })).structuredContent;
  const live = (await client.callTool({ name: 'browse_listings', arguments: { query, liveOnly: true } })).structuredContent;
  assert.ok(live.listings.every(row => !row.isExample && !row.isSample));
  assert.equal(automatic.source, live.total ? 'mixed' : 'examples');
  assert.equal(automatic.total, live.total + webPage.total);
  if (!live.total) assert.deepEqual(automatic.listings.map(x => x.id), webPage.listings.map(x => x.id));
  const simple = (await client.callTool({ name: 'browse_listings', arguments: { query: '매물 추천해줘' } })).structuredContent;
  assert.equal(simple.exampleTotal, 144);
  console.log('General comparison: web catalog', simple.exampleTotal, 'seller listings', simple.liveTotal);
  console.log('S23 boxed: live', live.total, 'default', automatic.total, automatic.source);
  assert.deepEqual(mcpPage.structuredContent.listings.map(item => item.id), webPage.listings.map(item => item.id));
  const example = await client.callTool({ name: 'get_listing', arguments: { listingId: webPage.listings[0].id } });
  assert.ok(example.structuredContent.isExample && example.structuredContent.modelSpecs.sourceUrls.length);
  console.log('Web and MCP example search and detail OK.');
  const lowWear = '256기가 이상의 태블릿 가격은 상관없고 사용감은 없을수록 좋아';
  const seen = new Set();
  for (let offset = 0; offset < 28; offset += 6) {
    const web = await (await fetch(new URL('/web/examples?' + new URLSearchParams({ query: lowWear, offset }), base))).json();
    const mcp = await client.callTool({ name: 'browse_listings', arguments: { query: lowWear, offset, examplesOnly: true } });
    assert.equal(web.total, 28);
    assert.equal(mcp.structuredContent.total, web.total);
    assert.deepEqual(mcp.structuredContent.listings.map(row => row.id), web.listings.map(row => row.id));
    for (const row of web.listings) {
      assert.ok(row.category === 'TABLET' && row.storageGb >= 256 && ['LIKE_NEW', 'GOOD'].includes(row.condition));
      seen.add(row.id);
    }
  }
  assert.equal(seen.size, 28);
  const category = await client.callTool({ name: 'get_category_schema', arguments: { category: 'PHONE' } });
  assert.deepEqual(category.structuredContent.listingStorageOptionsGb, [8, 16, 32, 64, 128, 256, 512, 1024, 2048]);
  console.log('Web/MCP low-wear match: 28 unique tablets. Seller capacity options OK.');
  if (process.env.AGENT_MARKET_EXPECT_STEP2 === '1') {
    assert.ok(tools.includes('list_my_public_demands'));
    assert.ok(tools.includes('browse_matching_public_demands'));
    assert.equal(guide.structuredContent?.step2Enabled, true);
  }
  console.log(`Public Web signup, session and remote MCP OK: ${tools.length} read-only tools; Step 2 ${guide.structuredContent?.step2Enabled ? 'on' : 'off'}.`);

  const buyerIssued = await fetch(new URL('/api/agent-tokens', base), {
    method: 'POST',
    headers: { Cookie: cookie, Origin: base.origin, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'buyer-search-smoke', scopes: ['purchase:write', 'purchase:confirm', 'search'], expiresInDays: 1 }),
  });
  assert.equal(buyerIssued.status, 201, '구매 검색용 Agent 토큰 발급에 실패했습니다.');
  const buyerToken = (await buyerIssued.json()).token;
  await buyerClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: `Bearer ${buyerToken}` } },
  }));
  buyerConnected = true;
  const buyerTools = (await buyerClient.listTools()).tools.map(tool => tool.name);
  assert.ok(buyerTools.includes('create_purchase_request_draft'));
  assert.ok(buyerTools.includes('confirm_purchase_request'));
  assert.ok(buyerTools.includes('search_listings'));
  const callBuyer = async (name, args) => {
    const result = await buyerClient.callTool({ name, arguments: args });
    assert.ok(!result.isError, `${name} 도구가 실패했습니다: ${result.content?.[0]?.text || ''}`);
    return result.structuredContent;
  };
  const prompt = '핸드폰 Galaxy S23 256GB 상태 좋음 480000원 이하 찾아줘';
  const draft = await callBuyer('create_purchase_request_draft', { naturalLanguageRequest: prompt });
  assert.equal(draft.structuredConditions.maxBudgetKrw, 480000);
  assert.deepEqual(draft.structuredConditions.conditionPreferences, ['GOOD']);
  const confirmed = await callBuyer('confirm_purchase_request', {
    purchaseRequestId: draft.requestId, expectedUpdatedAt: draft.purchaseRequest.updatedAt,
    userSearchRequest: prompt,
  });
  assert.equal(confirmed.status, 'CONFIRMED');
  const matched = await callBuyer('search_listings', { purchaseRequestId: draft.requestId, candidatesOnly: true });
  assert.ok(matched.exampleTotal > 0);
  const trade = await callBuyer('search_listings', { purchaseRequestId: draft.requestId, liveOnly: true, candidatesOnly: true });
  assert.ok(trade.results.every(row => !row.listing.isExample && !row.listing.isSample));
  console.log('Saved search default inventory: candidates', matched.total, 'live only', trade.total);
  assert.ok(matched.results.some(result => result.matchStatus === 'MATCH' &&
    result.listing.model === 'Galaxy S23' && result.listing.storageGb === 256 &&
    result.listing.priceKrw <= 480000 && result.listing.condition === 'GOOD'),
  '시연용 Galaxy S23 매칭 결과가 없습니다.');
  console.log('Remote buyer MCP draft, chat confirmation and sample matching OK.');

  // All operations below are confined to this temporary account. No publication.
  const webAction = async (path, method, expected) => {
    const r = await fetch(new URL('/api/' + path, base), {
      method, headers: { Cookie: cookie, Origin: base.origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: method === 'POST' ? '{}' : undefined,
    });
    assert.equal(r.status, expected, method + ' ' + path.split('/')[0]);
    return r.json();
  };
  const privatePath = 'purchase-requests/' + draft.requestId;
  const firstDemand = await webAction(privatePath + '/public-demand', 'POST', 201);
  assert.equal(firstDemand.status, 'DRAFT');
  await webAction('public-demands/' + firstDemand.id, 'DELETE', 200);
  assert.equal((await webAction(privatePath, 'GET', 200)).status, 'CONFIRMED');
  const linked = await webAction(privatePath + '/public-demand', 'POST', 201);
  assert.notEqual(linked.id, firstDemand.id);
  await webAction(privatePath, 'DELETE', 409);
  await webAction(privatePath + '?linkedDemandId=' + linked.id, 'DELETE', 200);
  assert.deepEqual(await webAction('public-demands/mine', 'GET', 200), []);
  assert.deepEqual(await webAction('purchase-requests/mine', 'GET', 200), []);
  assert.deepEqual((await callBuyer('list_my_purchase_requests', {})).purchaseRequests, []);
  console.log('Web deletion OK: draft removed, condition reusable, linked delete guarded, MCP list empty.');

  const revoked = await fetch(new URL(`/api/agent-tokens/${agentTokenId}`, base), {
    method: 'DELETE', headers: { Cookie: cookie, Origin: base.origin, 'X-CSRF-Token': csrf },
  });
  assert.equal(revoked.status, 200, 'Agent 토큰 폐기에 실패했습니다.');
  const afterRevoke = await fetch(mcpUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(afterRevoke.status, 401, '폐기한 토큰이 즉시 거부되지 않았습니다.');
  console.log('Revoked token rejected immediately.');
} finally {
  if (connected) await client.close().catch(() => {});
  if (buyerConnected) await buyerClient.close().catch(() => {});
  const testUserId = store.getWebCredential(loginName)?.userId;
  if (testUserId && (!userId || testUserId === userId)) {
    store.db.exec('BEGIN');
    try {
      store.db.prepare('DELETE FROM search_results WHERE purchase_request_id IN (SELECT id FROM purchase_requests WHERE buyer_id = ?)').run(testUserId);
      store.db.prepare("DELETE FROM public_demands WHERE buyer_id = ? AND status = 'DRAFT'").run(testUserId);
      store.db.prepare('DELETE FROM purchase_requests WHERE buyer_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM agent_action_logs WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM idempotency_keys WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM agent_tokens WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM web_sessions WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM web_recovery_codes WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM web_credentials WHERE user_id = ?').run(testUserId);
      store.db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
      store.db.exec('COMMIT');
    } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  }
  store.close();
  if (testUserId) console.log('Temporary test account removed.');
}
