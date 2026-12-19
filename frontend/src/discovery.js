import { api, isDemo } from './api.js';
import { categories, conditions, formatPrice } from './data.js';
import { matchesBrowseQuery } from './model-search.js';

export const initialBrowse = { query: '', category: 'ALL', sort: 'compare' };
const pageSize = 6;

// The standalone static demo has no API. Keep its literal search available.
export async function readPage(options, includeSamples, offset = 0, examplesOnly = false) {
  if (examplesOnly) return api.browseExamples({ ...options, offset });
  if (!isDemo) return api.browseListings({ ...options, includeSamples, offset, limit: pageSize });
  const rows = (await api.listListings()).filter(item => item.status === 'ACTIVE' &&
    (options.category === 'ALL' || options.category === item.category) && matchesBrowseQuery(item, options.query))
    .sort((a, b) => a.priceKrw - b.priceKrw);
  return { listings: rows.slice(offset, offset + pageSize), total: rows.length, filters: [], order: 'price',
    nextOffset: offset + pageSize < rows.length ? offset + pageSize : null };
}

export function discoveryView({ catalog, browseOptions, guest }, { esc, icon, productArt, sampleToggle, localLab }) {
  const { query, category, sort } = browseOptions;
  const { listings, filters, total, modelCount, nextOffset, message, order, priority } = catalog;
  const examples = isDemo ? ['아이폰', '갤럭시', '아이패드'] : ['상태 좋은 아이폰', '256기가 이상 태블릿', 'S23 박스 포함'];
  const exampleButtons = examples.map(text => `<button type="button" data-query="${text}">${text}</button>`).join('');
  const active = query || category !== 'ALL';
  const label = query ? '검색 결과' : category === 'ALL' ? '전체 매물' : categories[category] + ' 매물';
  const tabs = Object.entries({ ALL: '전체', PHONE: '스마트폰', TABLET: '태블릿' })
    .map(([key, name]) => `<button data-category="${key}" aria-pressed="${category === key}">${name}</button>`).join('');
  const tile = item => {
    const color = [...item.id].reduce((sum, s) => sum + s.charCodeAt(0), 0) % 6;
    const name = (localLab || item.isExample ? item.model : item.title) || item.model;
    const info = [item.storageGb ? item.storageGb + 'GB' : '용량 미확인', conditions[item.condition] || '상태 미확인'];
    const battery = item.description?.match(/배터리\s*(?:(?:성능|효율|건강|최대치)\s*){0,2}(\d{1,3})\s*%/);
    if (battery) info.push('배터리 ' + battery[1] + '%');
    return `<button class="offer" data-detail="${esc(item.id)}">
      <div class="offer-image tone-${color}">${productArt(item)}</div>
      <span class="offer-copy">
        <strong>${esc(name)}</strong>
        <span class="offer-info">${esc(info.join(' · '))}</span>
        <span class="offer-parts">${esc(item.accessories || '구성품 미확인')}</span>
        <b>${formatPrice(item.priceKrw)}</b>
      </span>
      ${item.isSample && !item.isExample ? '<span class="offer-sample">시연용</span>' : ''}
    </button>`;
  };
  return `<main class="discovery">
    <section class="lookup">
      <div class="container">
        <h1>어떤 기기를 찾으세요?</h1>
        <form id="quick-search" role="search">
          ${icon('search', 23)}
          <input type="search" aria-label="매물 검색" name="query" value="${esc(query)}" maxlength="200"
            placeholder="${isDemo ? '모델명이나 브랜드 검색' : '모델명이나 원하는 조건 입력'}" autocomplete="off">
          <button type="submit">검색</button>
        </form>
        <div class="lookup-examples">${exampleButtons}</div>
      </div>
    </section>
    <section class="container inventory" aria-label="매물 목록">
      <div class="browse-options">
        <div class="kind-tabs">${tabs}</div>
        <div class="order-options">${sampleToggle()}
          ${isDemo ? '' : `<select aria-label="매물 정렬" id="browse-sort">
            <option value="compare" ${sort === 'compare' ? 'selected' : ''}>${priority === 'battery' ? '배터리 높은 순' : priority === 'pen' ? '펜 포함 우선' : '모델별 최저가 먼저'}</option>
            <option value="price" ${sort === 'price' ? 'selected' : ''}>낮은 가격순</option>
          </select>`}
        </div>
      </div>
      <div class="browse-count" aria-live="polite">
        <h2>${catalog.examplesOnly && !active ? '가상 매물' : label} <span>${total}건</span></h2>
        ${modelCount > 1 && order === 'compare' ? `<span>${modelCount}개 모델</span>` : ''}
        ${active ? '<button data-query="">초기화</button>' : ''}
      </div>
      ${catalog.examplesOnly ? `<p class="applied example-note">검색 체험용 가상 매물로, 거래할 수 없어요.${guest ? ' <a href="/login">로그인하고 실매물 보기</a>' : ' 상단 메뉴에서 실매물로 전환할 수 있어요.'}</p>` : ''}
      ${query && filters.length ? `<p class="applied">적용한 조건 · ${filters.map(esc).join(' · ')}</p>` : ''}
      ${message && total ? `<p class="applied" role="status">${esc(message)}</p>` : ''}
      ${total ? `<div class="offers">${listings.map(tile).join('')}</div>` :
        `<div class="no-offer"><h3>${esc(message || (active ? '조건에 맞는 매물이 없어요.' : '아직 등록된 매물이 없어요.'))}</h3>
        ${active ? '<button class="btn btn-outline" data-query="">전체 매물 보기</button>' : ''}</div>`}
      ${nextOffset != null ? `<button class="more-offers" data-more-offers>더 보기 <span>${listings.length} / ${total}</span></button>` : ''}
    </section>
  </main>`;
}
