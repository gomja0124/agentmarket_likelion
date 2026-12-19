import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApiServer } from '../server/app.js';
import { Store } from '../server/database.js';

test('buyers can remove any demand status without losing private search or replaying deleted drafts', async t => {
  const server = createApiServer({ dbPath: ':memory:', seed: false });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    server.store.close();
  });
  const userId = randomUUID();
  const call = async (method, path, body, status = 200, key) => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-User-Id': userId,
        ...(key ? { 'X-Actor-Type': 'AGENT', 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, status, path + JSON.stringify(result));
    return result;
  };
  const conditions = { category: 'TABLET', maxBudgetKrw: 600000 };
  const key = randomUUID();
  const draft = await call('POST', 'purchase-requests', conditions, 201, key);
  await call('DELETE', 'purchase-requests/' + draft.id);
  await call('POST', 'purchase-requests', conditions, 409, key);
  assert.deepEqual(await call('GET', 'purchase-requests/mine'), []);
  const item = await call('POST', 'purchase-requests', conditions, 201);
  const path = 'purchase-requests/' + item.id;
  await call('POST', path + '/confirm');
  for (const state of ['DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED', 'EXPIRED']) {
    const demand = await call('POST', path + '/public-demand', {}, 201);
    const publicPath = 'public-demands/' + demand.id;
    if (state !== 'DRAFT') await call('POST', publicPath + '/publish');
    if (state === 'PAUSED') await call('POST', publicPath + '/pause');
    if (state === 'CLOSED') await call('POST', publicPath + '/close');
    if (state === 'EXPIRED') server.store.db.prepare("UPDATE public_demands SET expires_at='2000-01-01' WHERE id=?").run(demand.id);
    assert.equal((await call('GET', publicPath)).status, state);
    await call('DELETE', publicPath);
    assert.deepEqual(await call('GET', 'public-demands/mine'), []);
    assert.equal((await call('GET', path)).status, 'CONFIRMED');
  }
  await call('DELETE', path);
  await call('GET', path, undefined, 404);
});

test('upgrading a populated DB retains notifications, accepted chats and foreign keys across restarts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'market-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'upgrade.sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    for (const file of ['001_step1', '003_reverse_market', '006_connection_messages']) {
      db.exec(readFileSync(new URL('../server/migrations/' + file + '.sql', import.meta.url), 'utf8'));
    }
    db.exec(`INSERT INTO users VALUES ('b','buyer','t'),('s','seller','t');
      INSERT INTO listing_drafts (id,seller_id,source,status,created_at,updated_at) VALUES ('f','s','HUMAN','PUBLISHED','t','t');
      INSERT INTO listings (id,seller_id,draft_id,category,model,price_krw,status,published_at,created_at,updated_at)
        VALUES ('l','s','f','PHONE','S23',340000,'ACTIVE','t','t','t');
      INSERT INTO purchase_requests (id,buyer_id,source,status,created_at,updated_at) VALUES ('p','b','HUMAN','CONFIRMED','t','t');
      INSERT INTO public_demands (id,buyer_id,purchase_request_id,title,category,max_budget_krw,status,created_at,updated_at)
        VALUES ('d','b','p','test','PHONE',500000,'ACTIVE','t','t');
      INSERT INTO connection_requests VALUES ('c','d','l','s','b','ACCEPTED','t','t');
      INSERT INTO connection_messages VALUES ('m','c','b','문의','t');
      INSERT INTO notifications VALUES ('n','s','CONNECTION_ACCEPTED','d','l','c','t',NULL);`);
  } finally { db.close(); }
  for (let i = 0; i < 2; i++) {
    const store = new Store({ dbPath, seed: false });
    try {
      assert.equal(store.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(store.db.prepare('SELECT body FROM connection_messages').get().body, '문의');
      assert.equal(store.getConnectionRequest('c').publicDemandId, 'd');
      assert.equal(store.db.prepare('SELECT id FROM notifications').get().id, 'n');
      assert.ok(store.db.prepare('PRAGMA index_list(connection_requests)').all().some(x => x.name === 'connection_requests_seller'));
    } finally { store.close(); }
  }
});
