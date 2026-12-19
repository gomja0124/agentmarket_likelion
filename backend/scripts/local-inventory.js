// Dedicated loopback sandbox only. Never import into the production seed path.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDeployment } from '../deploy/app.js';
import { exampleOffers } from '../server/example-catalog.js';
import { provisionWebUser } from '../web/auth.js';

const dbPath = fileURLToPath(new URL('../.local/search-lab.sqlite', import.meta.url));

export const buyer = { loginName: 'local-buyer', nickname: '로컬 구매자', password: 'local-test-only' };
export const inquirySeller = { loginName: 'local-seller', nickname: '로컬 판매자', password: 'local-test-only',
  userId: exampleOffers.find(({ payload }) => payload.model === 'Galaxy Tab S8' && payload.storageGb === 256 && payload.condition === 'GOOD').sellerId };

// Reuse the verification test's PNG placeholder. UI shows device art instead.
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=';

export async function startLab({ temporary = false, port } = {}) {
  const webSecret = randomBytes(32).toString('hex');
  const dir = temporary ? mkdtempSync(join(tmpdir(), 'market-lab-')) : null;
  const app = await startDeployment({ host: '127.0.0.1', port: port ?? (temporary ? 0 : 4317), seed: false, webSecret,
    localLab: true, dbPath: dir ? join(dir, 'test.sqlite') : dbPath });
  if (dir) {
    const close = app.close;
    app.close = async () => { await close(); rmSync(dir, { recursive: true, force: true }); };
  }
  const store = app.api.store;
  try {
    if (!store.getWebCredential(buyer.loginName)) await provisionWebUser(store, buyer);
    for (const { sellerId, payload: example } of exampleOffers) {
      const payload = { ...example, title: '[로컬 가상] ' + example.title, images: [image] };
      store.ensureUser(sellerId);
      const post = async (path, body = {}) => {
        const res = await fetch('http://127.0.0.1:' + app.api.address().port + '/api/' + path, {
          method: 'POST', redirect: 'error', body: JSON.stringify(body),
          headers: { 'Content-Type': 'application/json', 'X-User-Id': sellerId, 'X-Web-Secret': webSecret },
        });
        const value = await res.json();
        if (!res.ok) throw Error(path + ': ' + value.message);
        return value;
      };
      let [listing] = store.listListingsBySeller(sellerId);
      if (!listing) {
        const draft = store.listDraftsBySeller(sellerId)[0] || await post('listing-drafts', payload);
        listing = await post('listing-drafts/' + draft.id + '/publish');
      }
      // Only our original lab fixtures lacked a generation. Revise via the same
      // publish path, keeping IDs and leaving all real sellers' listings alone.
      if (payload.model === 'iPad Pro 11 (4세대)' && listing.model === 'iPad Pro 11' &&
          listing.status === 'ACTIVE' && listing.title === payload.title.replace(' (4세대)', '')) {
        const revision = await post('listings/' + listing.id + '/drafts', { model: payload.model, title: payload.title });
        listing = await post('listing-drafts/' + revision.id + '/publish');
      }
      // Simulate seller confirmation exclusively for these synthetic sellers.
      if (listing.status === 'ACTIVE' && !store.isPublicListing(listing)) {
        await post('listings/' + listing.id + '/verify', {
          ownedBySeller: true, photosAreOfItem: true, conditionAccurate: true, availableForSale: true,
        });
      }
    }
    if (!store.getWebCredential(inquirySeller.loginName)) await provisionWebUser(store, inquirySeller);
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
