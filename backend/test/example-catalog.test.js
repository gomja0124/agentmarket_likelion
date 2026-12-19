import test from 'node:test';
import assert from 'node:assert/strict';
import { examplePage, getExample } from '../server/example-catalog.js';

function all(options = {}) {
  const rows = [];
  let offset = 0;
  do {
    const page = examplePage({ ...options, offset });
    assert.ok(page.listings.length <= 6);
    rows.push(...page.listings);
    assert.ok(page.nextOffset === null || page.nextOffset > offset);
    offset = page.nextOffset;
  } while (offset != null);
  return rows;
}

test('explore varies models, condition and supplies while explicit sorts preserve the same inventory', () => {
  const rows = all();
  assert.equal(rows.length, 144);
  assert.equal(new Set(rows.map(x => x.id)).size, 144);
  assert.equal(new Set(rows.map(x => x.description)).size, 144);
  assert.equal(new Set(rows.slice(0, 24).map(x => x.model)).size, 24);
  const modelSizes = new Set([...new Set(rows.map(x => x.model))].map(model => rows.filter(x => x.model === model).length));
  assert.ok(modelSizes.size >= 3);
  for (const key of ['accessories', 'condition', 'category']) {
    assert.ok(new Set(rows.slice(0, 6).map(x => x[key])).size >= 2);
  }
  for (const item of rows) {
    assert.ok(item.isExample && item.isSample && item.highlight && item.modelSpecs?.sourceUrls?.length);
    assert.ok(!item.specNote && !item.sellerId && !item.sellerAttestedAt);
    assert.doesNotMatch(item.description, /검색 검증용|시연용|거래 불가/);
    assert.equal(getExample(item.id).model, item.model);
  }
  const compared = all({ sort: 'compare' });
  const byPrice = all({ sort: 'price' });
  assert.deepEqual(new Set(compared), new Set(rows));
  assert.deepEqual(new Set(byPrice), new Set(rows));
  assert.ok(byPrice.every((v,i) => !i || v.priceKrw >= byPrice[i-1].priceKrw));
  for (const first of compared.slice(0,24)) {
    assert.equal(first.priceKrw, Math.min(...rows.filter(x => x.model === first.model).map(x => x.priceKrw)));
  }
});

test('natural language filters keep coverage and explain ignored or unavailable fields', () => {
  for (const [query, total] of [['삼성폰',48],['갤럭시폰',48],['아이폰 배터리 90 이상',18],
    ['256GB 이상 태블릿',30],['256기가 이상 태블릿',30],['상태 좋은 아이폰',37],
    ['박스 있는 S23',3],['S23 박스 포함',3],['필기용 태블릿',48]]) {
    assert.equal(examplePage({ query }).total,total,query);
  }
  assert.ok(all({query:'삼성폰'}).every(x => x.category === 'PHONE' && x.brand === 'Samsung'));
  assert.match(examplePage({ query:'아이폰 파란색' }).message, /파란색/);
  const result = examplePage({ query:'배터리 좋은 갤럭시 S23 50만원 이하' });
  assert.equal(result.total,0);
  assert.match(result.message,/확인할 수 있는 매물이 없어요/);
  assert.doesNotMatch(result.message,/순서/);
  assert.equal(result.retryQuery,'갤럭시 S23 50만원 이하');
  assert.equal(examplePage({query: result.retryQuery}).total,6);
  assert.equal(getExample('not-an-id'),undefined);
});
