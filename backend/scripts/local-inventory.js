// Dedicated loopback sandbox only. Never import into the production seed path.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDeployment } from '../deploy/app.js';
import { provisionWebUser } from '../web/auth.js';

const dbPath = fileURLToPath(new URL('../.local/search-lab.sqlite', import.meta.url));

export const buyer = { loginName: 'local-buyer', nickname: '로컬 구매자', password: 'local-test-only' };

// Two different offers per model. Prices are synthetic, in ten thousand KRW.
const catalog = [
  ['iPhone 13', 128, 26, 256, 33],
  ['iPhone 13 mini', 128, 28, 256, 34],
  ['iPhone 14', 128, 36, 256, 43],
  ['iPhone 14 Pro', 256, 54, 512, 64],
  ['iPhone 15', 128, 48, 256, 59],
  ['iPhone 15 Pro', 256, 69, 512, 79],
  ['iPhone 15 Pro Max', 256, 82, 512, 95],
  ['iPhone 16', 128, 65, 256, 73],
  ['Galaxy S22', 256, 18, 256, 22],
  ['Galaxy S23', 256, 38, 512, 46],
  ['Galaxy S23 Ultra', 256, 52, 512, 64],
  ['Galaxy S24', 256, 49, 512, 57],
  ['Galaxy S24 Plus', 256, 55, 512, 61],
  ['Galaxy S24 Ultra', 256, 74, 512, 84],
  ['Galaxy Z Flip 5', 256, 29, 512, 36],
  ['Galaxy Z Fold 5', 256, 58, 512, 67],
  ['iPad 10', 64, 25, 256, 38],
  ['iPad mini 6', 64, 29, 256, 39],
  ['iPad Air 5', 64, 33, 256, 47],
  ['iPad Pro 11 (4세대)', 256, 65, 1024, 98],
  ['Galaxy Tab S8', 128, 28, 256, 34],
  ['Galaxy Tab S9 FE', 128, 26, 256, 35],
  ['Galaxy Tab S9', 128, 42, 256, 51],
  ['Galaxy Tab S9 Ultra', 256, 72, 512, 82],
];
const notes = {
  GOOD: '테두리에 작은 생활 흠집이 있고 화면과 충전은 정상입니다.',
  FAIR: '모서리 찍힘과 뒷판 긁힘이 있습니다. 터치와 카메라는 정상입니다.',
  LIKE_NEW: '개봉 직후 필름과 케이스를 씌웠으며 눈에 띄는 흠집이 없습니다.',
};
// Reuse the verification test's PNG placeholder. UI shows device art instead.
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=';
const offers = catalog.flatMap(([model, low, price, high, premium], i) =>
  [[low, price], [high, premium]].map(([storageGb, amount], j) => {
    const condition = j ? (i % 3 === 1 ? 'GOOD' : 'LIKE_NEW') : (i % 3 === 0 ? 'FAIR' : 'GOOD');
    const accessories = j ? '박스, 충전 케이블, 케이스' : i % 2 ? '본체, 충전 케이블' : '본체만';
    return {
      sellerId: 'fbca9010-5429-4000-8000-' + String(i * 2 + j + 1).padStart(12, '0'),
      payload: {
        category: /iPad|Tab/.test(model) ? 'TABLET' : 'PHONE',
        brand: model.startsWith('Galaxy') ? 'Samsung' : 'Apple',
        title: '[로컬 가상] ' + model + ' ' + storageGb + 'GB · ' + accessories,
        model, storageGb, priceKrw: amount * 10000, condition, accessories,
        description: '거래 불가 · 검색 검증용 가상 매물입니다. ' + notes[condition], images: [image],
      },
    };
  }));


// Additional competing listings share a model + capacity, but have different
// wear, bundles and prices. Existing seller IDs stay stable across restarts.
const wear = [
  ['FAIR', '오른쪽 프레임에 찍힘 두 곳, 화면은 켜면 흠집이 거의 보이지 않습니다.'],
  ['GOOD', '필름을 교체했습니다. 하단 충전 단자 옆에 작은 긁힘이 하나 있습니다.'],
  ['GOOD', '화면에 실금은 없고 케이스를 벗기면 뒷면에 옅은 자국이 보입니다.'],
  ['LIKE_NEW', '실내에서만 짧게 사용했습니다. 화면과 테두리에 보이는 흠집이 없습니다.'],
];
for (const [index, [model, low, price, high, premium]] of catalog.entries()) {
  const tablet = /iPad|Tab/.test(model);
  const apple = model.startsWith('i');
  const pen = model.startsWith('Galaxy Tab') ? 'S펜' : ['iPad Air 5', 'iPad mini 6', 'iPad Pro 11 (4세대)'].includes(model) ? '애플펜슬' : null;
  const bundles = ['본체만', '박스, 충전 케이블', pen ? pen + ', 케이스' : '케이스, 충전 케이블',
    ['박스', '충전 케이블', pen || '케이스'].join(', ')];
  for (const [variant, [condition, note]] of wear.entries()) {
    const storageGb = variant < 2 ? low : high;
    const delta = [-15000, 10000, -10000, 20000][variant] + (index % 3) * 2000;
    const priceKrw = (variant < 2 ? price : premium) * 10000 + delta;
    const accessories = bundles[variant];
    const battery = model.startsWith('iPhone') ? ' 배터리 성능 최대치 ' + ([80, 87, 91, 96][variant] + index % 4) + '%.' : '';
    const title = [model + ' ' + storageGb + 'GB', accessories, ['생활 흠집', '필름 교체', '케이스 포함', '짧은 실내 사용'][variant]].join(' · ');
    offers.push({
      sellerId: 'fbca9010-5429-4000-8001-' + String(index * 4 + variant + 1).padStart(12, '0'),
      payload: {
        category: tablet ? 'TABLET' : 'PHONE', brand: apple ? 'Apple' : 'Samsung',
        title: '[로컬 가상] ' + title, model, storageGb, priceKrw, condition, accessories,
        description: '거래 불가 · 검색 검증용 가상 매물입니다. ' + note + battery, images: [image],
      },
    });
  }
}

export async function startLab({ temporary = false } = {}) {
  const webSecret = randomBytes(32).toString('hex');
  const dir = temporary ? mkdtempSync(join(tmpdir(), 'market-lab-')) : null;
  const app = await startDeployment({ host: '127.0.0.1', port: temporary ? 0 : 4317, seed: false, webSecret,
    localLab: true, dbPath: dir ? join(dir, 'test.sqlite') : dbPath });
  if (dir) {
    const close = app.close;
    app.close = async () => { await close(); rmSync(dir, { recursive: true, force: true }); };
  }
  const store = app.api.store;
  try {
    if (!store.getWebCredential(buyer.loginName)) await provisionWebUser(store, buyer);
    for (const { sellerId, payload } of offers) {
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
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
