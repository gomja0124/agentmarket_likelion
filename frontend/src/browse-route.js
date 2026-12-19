import { api } from './api.js';
import { readPage } from './discovery.js';

// Keep search terms in the fragment so they stay out of HTTP request logs.
export function browseHash(state, detail = false) {
  const { query, category, sort } = state.browseOptions;
  const params = new URLSearchParams({ source: state.examplesOnly ? 'examples' : 'live', sort });
  if (query) params.set('q', query);
  if (category !== 'ALL') params.set('category', category);
  if (state.catalog.listings.length > 6) params.set('count', state.catalog.listings.length);
  if (detail && state.selected) {
    params.set('id', state.selected.id);
    if (state.selected.isExample) params.set('source', 'examples');
    else params.set('source', 'live');
  }
  return (detail ? '#detail?' : '#browse?') + params;
}

export function parseBrowseHash(hash, guest) {
  const [key, raw] = hash.split('?');
  if (!['#browse', '#detail'].includes(key) || !raw) return null;
  const p = new URLSearchParams(raw);
  const examplesOnly = p.get('source') === 'examples';
  if (!examplesOnly && guest) return { needsLogin: true };
  const query = (p.get('q') || '').slice(0, 200);
  const category = ['PHONE', 'TABLET'].includes(p.get('category')) ? p.get('category') : 'ALL';
  const sort = p.get('sort') === 'price' ? 'price' :
    examplesOnly && !query && category === 'ALL' && p.get('sort') === 'explore' ? 'explore' : 'compare';
  const id = key === '#detail' && /^[\w-]{1,100}$/.test(p.get('id') || '') ? p.get('id') : null;
  return { examplesOnly, options: { query, category, sort }, id,
    count: Math.min(144, Math.max(6, Number.parseInt(p.get('count'), 10) || 6)) };
}

export async function restoreBrowse(route, demoAuth) {
  const { examplesOnly, options, count, id } = route;
  const next = offset => readPage(options, demoAuth, offset, examplesOnly);
  const catalog = await next(0);
  while (catalog.nextOffset != null && catalog.listings.length < count) {
    const part = await next(catalog.nextOffset);
    if (!part.listings.length || (part.nextOffset != null && part.nextOffset <= catalog.nextOffset)) break;
    catalog.listings.push(...part.listings);
    catalog.nextOffset = part.nextOffset;
  }
  const restored = { catalog, browseOptions: options, examplesOnly, page: 'browse', selected: null };
  if (id) {
    try {
      const selected = examplesOnly ? catalog.listings.find(item => item.id === id) || await api.getExample(id) : await api.getListing(id);
      if (selected) Object.assign(restored, { page: 'detail', selected, selectedFrom: 'browse' });
      else restored.notice = '이 매물을 찾을 수 없어요.';
    } catch (error) {
      if (error.status !== 404) throw error;
      restored.notice = '이 매물은 더 이상 볼 수 없어요.';
    }
  }
  return restored;
}
