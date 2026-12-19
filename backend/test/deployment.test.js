import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startDeployment } from '../deploy/app.js';
import { provisionWebUser } from '../web/auth.js';

test('single public deployment routes Web, strict API and token-authenticated MCP to one database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-market-deploy-'));
  const deployment = await startDeployment({ host: '127.0.0.1', port: 0,
    dbPath: join(dir, 'market.sqlite'), webSecret: 'deployment-test-web-secret-12345', seed: false });
  const origin = deployment.origin;
  try {
    const user = await provisionWebUser(deployment.web.store, {
      loginName: 'buyer-deploy', nickname: '배포 구매자', password: 'deployment-password-strong',
    });
    const health = await (await fetch(`${origin}/healthz`)).json();
    assert.deepEqual(health.services, ['web', 'api', 'mcp']);
    assert.equal((await fetch(`${origin}/api/me`)).status, 401);
    assert.equal((await fetch(`${origin}/mcp`, { method: 'POST' })).status, 401);

    const preview = async params => {
      const response = await fetch(origin + '/web/examples?' + new URLSearchParams(params));
      assert.equal(response.status, 200);
      return response.json();
    };
    const all = await preview({ includeSamples: true, examplesOnly: false });
    assert.equal(all.total, 144);
    assert.equal(all.modelCount, 24);
    assert.equal(all.nextOffset, 6);
    assert.equal(all.listings.length, 6);
    const ids = new Set();
    for (let offset = 0; offset < 144; offset += 6) {
      const page = await preview({ offset });
      assert.ok(page.examplesOnly);
      for (const item of page.listings) {
        assert.ok(item.isExample && item.isSample && item.modelSpecs?.sourceUrls.length);
        assert.ok(!item.sellerId && !item.draftId && !item.images && !item.sellerAttestedAt);
        ids.add(item.id);
      }
    }
    assert.equal(ids.size, 144);
    const first = all.listings[0];
    const direct = await fetch(origin + '/web/examples/' + first.id);
    assert.deepEqual(await direct.json(), first);
    assert.equal((await fetch(origin + '/web/examples/' + user.id)).status, 404);
    assert.equal((await fetch(origin + '/web/examples?sort=explore')).status, 200);
    assert.equal((await fetch(origin + '/web/examples?sort=invalid')).status, 422);
    assert.equal((await preview({ query: '상태 좋은 아이폰' })).total, 37);
    assert.equal((await preview({ query: '256기가 이상 태블릿' })).total, 30);
    const s23 = await preview({ query: 'S23 박스 포함' });
    assert.equal(s23.total, 3);
    assert.equal((await fetch(origin + '/web/examples?offset=-1')).status, 422);
    assert.equal((await fetch(origin + '/web/examples?category=PRIVATE')).status, 422);
    assert.equal((await fetch(origin + '/api/listings/browse', { method: 'POST' })).status, 401);
    assert.equal(deployment.api.store.listListings().length, 0);

    const login = await fetch(`${origin}/web/login`, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName: 'buyer-deploy', password: 'deployment-password-strong' }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const session = await login.json();
    assert.equal((await (await fetch(`${origin}/api/me`, { headers: { Cookie: cookie } })).json()).userId, user.id);

    const issued = await fetch(`${origin}/api/agent-tokens`, { method: 'POST', headers: {
      Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken,
    }, body: JSON.stringify({ name: '배포 Agent', scopes: ['read', 'purchase:write'] }) });
    assert.equal(issued.status, 201);
    const { token } = await issued.json();
    const client = new Client({ name: 'deployment-e2e-test', version: '0.0.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`),
        { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
      const tools = await client.listTools();
      assert.ok(tools.tools.some(tool => tool.name === 'create_purchase_request_draft'));
      const home = await client.callTool({ name: 'browse_listings', arguments: { examplesOnly: true } });
      assert.deepEqual(home.structuredContent.listings.map(x => x.id), all.listings.map(x => x.id));
      const actual = await client.callTool({ name: 'browse_listings', arguments: { liveOnly: true } });
      assert.equal(actual.structuredContent.total, 0);
      const browse = async args => (await client.callTool({ name: 'browse_listings', arguments: args })).structuredContent;
      const fallback = await browse({ query: 'S23 박스 포함' });
      assert.equal(fallback.source, 'examples');
      assert.equal(fallback.fallback, true);
      assert.equal(fallback.canTransact, false);
      assert.match(fallback.message, /거래.*불가/);
      assert.deepEqual(fallback.listings.map(x => x.id), s23.listings.map(x => x.id));
      assert.equal((await browse({})).total, 144);
      assert.equal((await browse({ query: '매물 좀 보여줘' })).total, 144);
      assert.equal((await browse({ query: '매물 추천해 줘', category: 'TABLET' })).total, 48);
      assert.equal((await browse({ query: 'S23만 보여줘' })).total, 6);
      assert.equal((await browse({ query: '아이폰 15만' })).total, 7);
      assert.equal((await browse({ query: '아이폰 15만 원 이하' })).total, 0);
      assert.equal((await browse({ query: '살 수 있는 S23 박스 포함' })).total, 3);
      assert.equal((await browse({ query: '실제로 살 수 있는 S23 박스 포함' })).total, 0);
      assert.equal((await browse({ query: 'S23 박스 포함', includeSamples: true })).total, 3);
      const draft = await client.callTool({ name: 'create_purchase_request_draft', arguments: { naturalLanguageRequest: 'S23만' } });
      assert.equal(draft.structuredContent.structuredConditions.modelQuery, 'Galaxy S23');
      assert.equal((await browse({ query: '판매 중인 S23' })).total, 6);
      assert.equal((await browse({ query: '판매 중인 매물만' })).total, 0);
      assert.equal((await browse({ query: '실매물만 아이폰' })).total, 0);
      assert.equal((await browse({ query: '아이폰', offset: 6 })).listings.length, 6);
      assert.equal((await browse({ examplesOnly: true, liveOnly: true })).code, 'VALIDATION_ERROR');
      const examples = await client.callTool({ name: 'browse_listings', arguments: { examplesOnly: true, query: 'S23 박스 포함' } });
      assert.deepEqual(examples.structuredContent.listings.map(item => item.id), s23.listings.map(item => item.id));
      const detail = await client.callTool({ name: 'get_listing', arguments: { listingId: s23.listings[0].id } });
      assert.equal(detail.structuredContent.isExample, true);
      assert.equal(detail.structuredContent.canTransact, false);
      assert.ok(detail.structuredContent.modelSpecs.sourceUrls.length);
      assert.equal(deployment.api.store.listListings().length, 0);
    } finally { await client.close(); }
  } finally { await deployment.close(); rmSync(dir, { recursive: true, force: true }); }
});
