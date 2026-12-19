import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startLab, buyer } from '../scripts/local-inventory.js';
import { issueToken } from '../server/auth.js';

test('strict local inventory: Web and MCP see identical verified candidates without samples', async () => {
  const app = await startLab({ temporary: true });
  const client = new Client({ name: 'local-search', version: '1' });
  try {
    const store = app.api.store;
    const all = store.listListings({ includeSamples: false });
    assert.equal(all.length, 144);
    assert.equal(store.listListings({ includeSamples: true }).length, 144);
    assert.equal(all.filter(x => x.category === 'PHONE').length, 96);
    assert.ok(all.every(x => !x.isSample && x.sellerAttestedAt && x.availabilityCheckedAt));
    assert.ok(store.requireVerifiedListings);
    assert.equal(new Set(all.map(row => row.modelSpecs?.model)).size, 24);
    assert.ok(all.every(row => row.modelSpecs?.model === row.model && row.modelSpecs.sourceUrls.length));
    assert.equal(all.filter(row => row.modelSpecs.chip === 'M2').length, 6);
    const login = await fetch(app.origin + '/web/login', {
      method: 'POST', headers: { Origin: app.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName: buyer.loginName, password: buyer.password }),
    });
    assert.equal(login.status, 200);
    const session = await login.json();
    const headers = { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: app.origin,
      'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken };
    const user = store.getWebCredential(buyer.loginName);
    const { token } = issueToken(store, user.userId, {
      name: 'buyer', scopes: ['listing:write', 'purchase:write', 'purchase:confirm', 'search'],
    });
    await client.connect(new StreamableHTTPClientTransport(new URL(app.origin + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }));
    const tools = (await client.listTools()).tools;
    for (const name of ['get_listing', 'browse_listings']) {
      assert.equal(tools.find(tool => tool.name === name).annotations.readOnlyHint, true);
    }
    assert.ok(!tools.find(tool => tool.name === 'create_listing_draft').annotations?.readOnlyHint);
    const call = async (name, args) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content[0].text.slice(0, 250));
      return r.structuredContent;
    };
    // No client prompt or prerequisite guide call is needed at initialization.
    const initial = client.getInstructions().slice(0, 512);
    assert.match(initial, /가상.*추천 대상/);
    assert.match(initial, /실제 거래 불가/);
    assert.match(initial, /browse_listings.*get_listing/);
    const guide = await call('get_market_guide', {});
    assert.ok(initial.startsWith(guide.recommendation));
    assert.ok(tools.find(t => t.name === 'browse_listings').description.startsWith(guide.recommendation));
    const newDraft = await call('create_listing_draft', { productName: '아이폰 15' });
    assert.equal(newDraft.draft.modelSpecs.chip, 'A16 Bionic');
    assert.equal(newDraft.draft.storageGb, null);
    assert.equal(newDraft.publishable, false);
    const changed = await call('update_listing_draft', { draftId: newDraft.draftId, patch: {
      model: '갤럭시 S23', description: '배터리 교체, 카메라 고장', storageGb: 512,
    } });
    assert.equal(changed.draft.modelSpecs.model, 'Galaxy S23');
    assert.equal(changed.draft.storageGb, 512);
    assert.ok(changed.draft.specNote);
    assert.ok(!changed.draft.modelSpecs.battery && !changed.draft.modelSpecs.rearCamera);
    const { listings, labContext } = await call('browse_listings', { query: '아이 패드 에어' });
    assert.ok(guide.recommendation.startsWith(labContext));
    assert.ok(listings.every(row => row.modelSpecs.chip === 'M1' && !row.modelSpecs.sourceUrls));
    const detail = await call('get_listing', { listingId: listings[0].id });
    assert.ok(detail.modelSpecs.sourceUrls[0].includes('support.apple.com/'));
    assert.equal(detail.modelSpecs.chip, 'M1');
    assert.equal(listings.length, 6);
    assert.ok(listings.every(l => l.model === 'iPad Air 5' && !('images' in l)));
    const browse = (query, options = {}) => call('browse_listings', { query, ...options });
    const seen = new Set();
    let offset = 0;
    do {
      const page = await browse('', { offset });
      assert.equal(page.total, 144);
      assert.equal(page.modelCount, 24);
      assert.equal(page.listings.length, 6);
      for (const row of page.listings) {
        assert.ok(!seen.has(row.id));
        seen.add(row.id);
      }
      if (offset === 0) assert.equal(new Set(page.listings.map(l => l.model)).size, 6);
      offset = page.nextOffset;
    } while (offset != null);
    assert.equal(seen.size, 144);
    for (const [query, total] of [
      ['S23', 6], ['갤럭시 S23 시리즈', 12], ['상태 좋은 아이폰', 37],
      ['256기가 이상 태블릿', 30], ['아이폰 배터리 90 이상', 18], ['S23 박스 포함', 3],
      ['256기가 이상의 태블릿 가격은 상관없고 사용감은 없을수록 좋아', 28],
      ['아이폰15프로 256기가만', 3], ['아이패드 애플펜슬', 6], ['아이폰 15 시리즈', 18],
      ['갤럭시 플립5', 6], ['갤럭시탭 펜 있는 거', 8], ['갤럭시 A54', 0], ['아이폰 SE', 0],
    ]) {
      const page = await browse(query);
      assert.equal(page.total, total, query);
      assert.equal(page.listings.length, Math.min(total, 6));
      const response = await fetch(app.origin + '/api/listings/browse', { method: 'POST', headers,
        body: JSON.stringify({ query }) });
      assert.equal(response.status, 200);
      const web = await response.json();
      assert.equal(web.total, total);
      assert.deepEqual(web.listings.map(row => row.id), page.listings.map(row => row.id));
    }
    const notes = await browse('필기용 태블릿');
    assert.equal(notes.total, 48);
    assert.equal(notes.order, 'pen');
    assert.ok(notes.listings.every(row => row.accessories.includes('펜')));
    const batteries = await browse('배터리 좋은 아이폰');
    assert.equal(batteries.total, 32);
    const health = batteries.listings.map(row => Number(row.description.match(/(\d+)%/)[1]));
    assert.deepEqual(health, [...health].sort((a, b) => b - a));
    assert.equal(store.listRequestsByBuyer(user.userId).length, 0);
    for (const [text, expected] of [
      ['갤럭시 S23 256GB 이상 48만원 이하 찾아줘', [365000, 380000, 390000, 450000, 460000, 480000]],
      ['GalaxyS23 거의 새것 48만원 이하 찾아줘', [460000, 480000]],
      ['아이폰15프로 256기가 이상 70만 원 이하 찾아줘', [679000, 690000]],
      ['모델 무관 태블릿 256GB 이상 36만원 이하 찾아줘', [334000, 340000, 340000, 350000]],
      ['Galaxy S24+ 512GB 61만원 이하 찾아줘', [600000, 610000]],
      ['갤탭 S9 FE 256기가 35만원 미만 찾아줘', [340000]],
      ['갤럭시 Z플립5 35만원 이하 찾아줘', [279000, 290000, 304000]],
      ['아이 패드에어5 256GB 이상 47만 원 이하 찾아줘', [460000, 470000]],
    ]) {
      const draft = await call('create_purchase_request_draft', { naturalLanguageRequest: text });
      const purchaseRequestId = draft.requestId;
      await call('confirm_purchase_request', { purchaseRequestId,
        expectedUpdatedAt: draft.purchaseRequest.updatedAt, userSearchRequest: text });
      const { results, summary } = await call('search_listings', { purchaseRequestId, candidatesOnly: true });
      assert.equal(summary.total, 144);
      assert.ok(results.every(r => r.listing.modelSpecs?.model === r.listing.model));
      assert.equal(summary.MATCH, expected.length, text);
      assert.deepEqual(results.map(r => r.listing.priceKrw), expected, text);
      const response = await fetch(app.origin + '/api/purchase-requests/' + purchaseRequestId + '/search',
        { method: 'POST', headers, body: '{}' });
      assert.equal(response.status, 200);
      const web = await response.json();
      assert.deepEqual(results.map(r => r.listingId).sort(),
        web.filter(r => r.matchStatus === 'MATCH').map(r => r.listingId).sort());
    }
    const unsupported = await call('create_purchase_request_draft', { naturalLanguageRequest: '노트북 100만원 이하 찾아줘' });
    assert.equal(unsupported.purchaseRequest.category, null);
    assert.equal(unsupported.purchaseRequest.readyForConfirmation, false);
  } finally {
    await client.close();
    await app.close();
  }
});
