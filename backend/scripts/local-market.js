import { startLab } from './local-inventory.js';

const app = await startLab();
console.log(app.origin, '거래 불가 · 로컬 전용', app.api.store.listListings({ includeSamples: false }).length, '건');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
