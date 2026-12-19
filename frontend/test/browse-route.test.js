import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { AGENT_MARKET_WEB_AUTH: true };
const { browseHash, parseBrowseHash, restoreBrowse } = await import('../src/browse-route.js');
const { api } = await import('../src/api.js');

test('search, category, source, sort, page length and selected offer survive a reload', async t => {
  const listings = Array.from({length: 18}, (_,i) => ({id: 'example-' + i, isExample: true}));
  const browseOptions = {query: 'S23 박스 포함', category:'PHONE', sort:'price'};
  const state = { examplesOnly:true, browseOptions, catalog:{ listings }, selected:listings[13] };
  const hash = browseHash(state,true);
  const parsed = parseBrowseHash(hash,true);
  assert.equal(parsed.id,'example-13');
  assert.equal(parsed.count,18);
  assert.deepEqual(parsed.options,browseOptions);
  assert.deepEqual(parseBrowseHash(hash,false),parsed);
  t.mock.method(api,'browseExamples',async ({offset}) => ({
    listings:listings.slice(offset,offset+6), nextOffset:offset<12 ? offset+6 : null
  }));
  const restored = await restoreBrowse(parsed,false);
  assert.equal(restored.selected.id,state.selected.id);
  assert.deepEqual(restored.catalog.listings,listings);
  assert.equal(parseBrowseHash(browseHash(state),true).id,null);
});

test('live links require login and an invalid source cannot turn a private ID into an example', () => {
  const live = '#detail?source=live&id=123';
  assert.equal(parseBrowseHash(live,true).needsLogin,true);
  assert.equal(parseBrowseHash(live,false).examplesOnly,false);
  assert.equal(parseBrowseHash('#detail?id=123',true).needsLogin,true);
  assert.equal(parseBrowseHash('#detail?source=examples&id=../api/me&count=99000',true).id,null);
  assert.equal(parseBrowseHash('#browse?source=examples&count=99000',true).count,144);
});
