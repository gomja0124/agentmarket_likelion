import { api, currentDemoAccount, isDemo, switchDemoAccount } from './api.js';
import { categories, conditions, formatPrice, labelFor } from './data.js';
import { isSearchResultStale, listingMissing, listingPublicVerificationMissing, requestMissing, unresolvedFields } from './matching.js';
import { discoveryView, initialBrowse, readPage } from './discovery.js';
import { karrotSearchFor } from './karrot.js';
import { prepareListingPhoto } from './photo.js';

const root = document.querySelector('#app');
const state = { page: 'home', myListings: [], drafts: [], purchaseRequests: [], results: [], selected: null,
  listingDraft: null, purchaseDraft: null, publicDemands: [], connections: [], inquiries: [], notifications: [], listingAdvice: null,
  adviceIncludeSamples: false,
  selectedDemand: null, sellerMatches: [], matchingListing: null, chatConnection: null, chatMessages: [],
  tokens: [], issuedToken: null, demoAuth: false, webSession: null,
  browseOptions: initialBrowse, catalog: { listings: [], total: 0, filters: [] }, showSamples: false, notice: '', error: '', intentText: '',
  guest: false, examplesOnly: false,
  role: 'buyer', accountDrafts: {}, demandFormDraft: null };
let toastTimer;
let activeToastKey = '';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const icon = (name, size = 20) => {
  const paths = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    spark: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 17l.6 1.4L21 19l-1.4.6L19 21l-.6-1.4L17 19l1.4-.6L19 17Z"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/>',
    filter: '<path d="M4 7h16M7 12h10m-7 5h4"/>',
    bag: '<path d="M4 8h16l-1 13H5L4 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/>',
    heart: '<path d="M20.8 8.6c0 4.8-8.8 10.2-8.8 10.2S3.2 13.4 3.2 8.6a4.5 4.5 0 0 1 8.8-1.3 4.5 4.5 0 0 1 8.8 1.3Z"/>',
    upload: '<path d="M12 16V3m-4 4 4-4 4 4M4 17v4h16v-4"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
};
const localLab = Boolean(window.AGENT_MARKET_LOCAL_LAB);
const phoneArt = item => `<div class="device-art ${item.category === 'TABLET' ? 'tablet-art' : ''}"><div class="device-screen"><div class="screen-glow"></div><div class="screen-orb"></div></div></div>`;
const productArt = item => item.images?.[0] && !(localLab && item.title?.startsWith('[로컬 가상]'))
  ? `<img class="product-photo" src="${esc(item.images[0])}" alt="${esc(item.model)} 사진" />`
  : phoneArt(item);

function navigate(page, extra = {}) {
  lookupVersion++;
  if (page === 'results') state.resultLimits = { matches: 6, needs: 6 };
  if (page !== 'agent') state.issuedToken = null;
  history.replaceState({ page: state.page, scrollY: window.scrollY }, '', location.href);
  Object.assign(state, extra, { page, error: '', notice: '' });
  history.pushState({ page, scrollY: 0 }, '', `#${page}`);
  render(); window.scrollTo({ top: 0, behavior: 'smooth' });
}
const currentRole = () => state.demoAuth ? currentDemoAccount() : state.role;
const mcpUrl = () => new URL('/mcp', location.origin).href;

const listingNeedsVerification = item => !item.isSample && item.status === 'ACTIVE' &&
  (!item.sellerAttestedAt || !item.availabilityCheckedAt || Date.now() - Date.parse(item.availabilityCheckedAt) > 7 * 86_400_000);
function navigation() {
  const buyer = currentRole() === 'buyer';
  const selected = state.page === 'home' ? (buyer ? 'browse' : 'mine') : state.page;
  const links = buyer ? [['browse', '매물 찾기'], ['buy', '구매 조건'], ['demand', '구해요·알림']]
    : [['mine', '내 판매글'], ['seller-opportunities', '맞는 구해요'], ['sell', '판매글 작성']];
  const pending = state.inquiries.filter(item => !item.isBuyer && item.status === 'PENDING').length;
  return [...links, ['inquiries', `문의·대화${pending ? ' '+pending : ''}`], ['agent', 'AI 연결']].map(([key, label]) =>
    `<button class="nav-link ${selected === key ? 'active' : ''}" ${key === 'sell' ? 'data-new-listing' : 'data-nav="' + key + '"'}>${label}</button>`).join('');
}

function header() {
  if (state.guest) return `<header class="site-header market-top"><div class="container header-inner">
    <button class="brand" data-nav="home" aria-label="Agent Market 홈"><span class="brand-mark">a<span>.</span></span><span>agent market</span></button>
    <nav class="guest-links" aria-label="주요 메뉴">
      <a href="/about">서비스 소개</a><a href="/sell">판매하기</a>
      <a href="/login">로그인</a><a href="/register">회원가입</a>
    </nav>
  </div></header>`;
  const buyer = currentRole() === 'buyer';
  return `<header class="site-header market-top"><div class="container header-inner">
    <button class="brand" data-nav="home" aria-label="Agent Market 홈"><span class="brand-mark">a<span>.</span></span><span>agent market</span></button>
    <nav class="desktop-nav" aria-label="주요 메뉴">${navigation()}</nav>
    <div class="account-actions">
      <button class="role-toggle" data-switch-account="${buyer ? 'seller' : 'buyer'}">${buyer ? '판매자 화면' : '구매자 화면'} ${icon('arrow', 15)}</button>
      ${state.webSession ? `<details class="profile-menu"><summary aria-label="내 계정">${esc(state.webSession.nickname?.slice(0, 1) || '나')}</summary>
        <div><strong>${esc(state.webSession.nickname)}</strong><a href="/account">계정·복구</a><button data-logout>로그아웃</button></div>
      </details>` : ''}
    </div>
  </div></header>
  ${localLab || state.demoAuth ? `<div class="lab-banner">${localLab ? '로컬 테스트 · 모든 매물은 가상 데이터이며 거래할 수 없어요.' : '시연 계정 · 예시 매물 포함'}</div>` : ''}`;
}

function footer() {
  if (state.guest) return `<footer class="guest-footer"><a href="/about">서비스 소개</a><a href="/sell">판매하기</a></footer>`;
  return `<nav class="mobile-nav" aria-label="모바일 주요 메뉴">${navigation()}</nav>`;
}

function card(item, result) {
  const match = result?.matchStatus;
  return `<button class="product-card" data-detail="${esc(item.id)}" aria-label="${esc(item.title)} 상세 보기">
    <div class="card-visual visual-${item.category.toLowerCase()}">${productArt(item)}<span class="card-category">${categories[item.category] || '기기'}</span></div>
    <div class="card-body"><div class="card-topline"><span>${esc(item.brand || '')}</span>${localLab ? '<span class="sample-badge">가상 매물</span>' : item.isSample ? '<span class="sample-badge">시연용 매물</span>' : `<span class="sample-badge">${item.sellerAttestedAt ? '판매자 확인' : '판매자 등록'}</span>`}${match ? `<span class="match-badge ${match === 'MATCH' ? 'match' : 'needs'}">${match === 'MATCH' ? '조건 충족' : '확인 필요'}</span>` : ''}</div>
    <h3>${esc(item.title)}</h3><p class="card-meta">${esc(item.model || '모델 확인 필요')} <span>·</span> ${item.storageGb ? `${esc(item.storageGb)}GB` : '용량 확인 필요'} <span>·</span> ${conditions[item.condition] || '상태 확인 필요'}</p>
    ${result ? `<p class="card-reason">${result.matchedFields?.length ? `충족: ${result.matchedFields.map(labelFor).map(esc).join(', ')}` : ''}${result.missingFields?.length ? `<br>확인 필요: ${result.missingFields.map(labelFor).map(esc).join(', ')}` : ''}</p>` : item.missingFields?.length ? `<p class="card-reason">확인 필요: ${item.missingFields.map(labelFor).map(esc).join(', ')}</p>` : ''}
    <div class="card-bottom"><strong>${formatPrice(item.priceKrw)}</strong><span>${icon('arrow', 18)}</span></div></div></button>`;
}

function home() {
  return currentRole() === 'seller' ? mine() : browse();
}

function browse() {
  return discoveryView(state, { esc, icon, productArt, localLab, sampleToggle: catalogSelector });
}

function catalogSelector() {
  if (state.guest || state.demoAuth || localLab || isDemo) return '';
  return `<select aria-label="매물 종류" id="catalog-source">
    <option value="live" ${!state.examplesOnly && !state.showSamples ? 'selected' : ''}>실매물</option>
    <option value="examples" ${state.examplesOnly ? 'selected' : ''}>가상 매물</option>
    <option value="samples" ${state.showSamples ? 'selected' : ''}>실매물 + 시연용</option>
  </select>`;
}

let lookupVersion = 0;
async function lookup(options, append = false) {
  const version = ++lookupVersion;
  const page = state.page;
  const previous = state.catalog;
  const offset = append ? previous.nextOffset : 0;
  if (offset == null) return;
  const pending = root.querySelector(append ? '[data-more-offers]' : '#quick-search button');
  if (pending) pending.disabled = true;
  try {
    const result = await readPage(options, state.showSamples, offset, state.examplesOnly);
    if (version !== lookupVersion || state.page !== page) return;
    if (append) {
      const seen = new Set(previous.listings.map(item => item.id));
      result.listings = previous.listings.concat(result.listings.filter(item => !seen.has(item.id)));
    }
    state.catalog = result;
    state.browseOptions = options;
    state.error = ''; state.notice = '';
    if (!['home', 'browse'].includes(page)) navigate('browse', { results: [] });
    else {
      render();
      if (append) root.querySelectorAll('.offer')[previous.listings.length]?.focus({ preventScroll: true });
    }
  } catch (error) {
    if (version === lookupVersion && state.page === page) showError(error);
  } finally {
    if (pending) pending.disabled = false;
  }
}

function attachDiscovery() {
  root.querySelector('#catalog-source')?.addEventListener('change', async event => {
    const source = event.currentTarget.value;
    state.examplesOnly = source === 'examples';
    state.showSamples = source === 'samples';
    await lookup(state.browseOptions);
  });
  const search = root.querySelector('#quick-search');
  const submit = query => {
    const sort = /저렴|싼|최저가|낮은\s*가격|가성비|싸게|저가/.test(query) ? 'price' : 'compare';
    return lookup({ ...initialBrowse, query, sort });
  };
  search?.addEventListener('submit', event => {
    event.preventDefault();
    submit(search.elements.query.value.trim());
  });
  root.querySelectorAll('[data-query]').forEach(button => button.addEventListener('click', () => submit(button.dataset.query)));
  root.querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () =>
    lookup({ ...state.browseOptions, category: button.dataset.category })));
  root.querySelector('#browse-sort')?.addEventListener('change', e => lookup({ ...state.browseOptions, sort: e.target.value }));
  root.querySelector('[data-more-offers]')?.addEventListener('click', () => lookup(state.browseOptions, true));
}

function sampleToggle() {
  if (state.demoAuth || localLab) return '';
  return `<label class="sample-toggle"><input id="include-samples" type="checkbox" ${state.showSamples ? 'checked' : ''} /><span>시연용 매물도 보기</span></label>`;
}


const field = (label, name, content, hint = '') => `<label class="field"><span class="field-label">${label}</span>${content}${hint ? `<small>${hint}</small>` : ''}</label>`;
const tomorrowDate = () => { const date = new Date(); date.setDate(date.getDate() + 1); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const input = (name, placeholder, value = '', type = 'text', required = false) => `<input name="${name}" type="${type === 'number' ? 'text' : type}" placeholder="${placeholder}" value="${esc(value)}" ${type === 'number' ? 'inputmode="numeric" pattern="[1-9][0-9]*" title="1 이상의 정수를 숫자로 입력해 주세요"' : ''}${name === 'title' ? 'maxlength="200"' : ''}${name === 'storageGb' ? 'list="storage-options"' : ''}${type === 'date' ? `min="${tomorrowDate()}"` : ''} ${required ? 'required' : ''} />`;
const storageOptions = '<datalist id="storage-options"><option value="64"></option><option value="128"></option><option value="256"></option><option value="512"></option><option value="1024"></option></datalist>';
const wonPreview = value => value && /^\d+$/.test(String(value)) ? `${(Number(value) / 10000).toLocaleString('ko-KR')}만 원` : '숫자를 입력하면 만 원 단위로 표시됩니다.';
const categorySelect = value => `<select name="category" required><option value="">기기를 선택해 주세요</option>${Object.entries(categories).map(([key, label]) => `<option value="${key}" ${value === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
const conditionSelect = value => `<select name="condition"><option value="">상태를 선택해 주세요</option>${Object.entries(conditions).map(([key, label]) => `<option value="${key}" ${value === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
const missingBox = fields => fields?.length ? `<div class="missing-box">${icon('alert', 19)}<div><strong>확인할 정보가 있어요</strong><p>${fields.map(labelFor).map(esc).join(', ')} 항목을 확인해 주세요. 알 수 없는 정보는 추정하지 않습니다.</p></div></div>` : '';
const questionsBox = questions => questions?.length ? `<div class="question-box"><strong>추가로 확인할 질문</strong><ul>${questions.map(question => `<li>${esc(question)}</li>`).join('')}</ul></div>` : '';

function sell() {
  const draft = state.listingDraft || {};
  const missing = listingMissing(draft);
  return `<main class="container form-layout"><div class="form-head"><span class="section-kicker">SELL YOUR DEVICE</span><h1>기기를 판매해 볼까요?</h1><p>정보를 입력하고 검토한 뒤, 게시 여부는 직접 결정해 주세요.</p></div>
    <div class="form-columns"><div class="form-panel"><div class="panel-heading"><div class="step-number">01</div><div><h2>판매 정보 입력</h2><p>알고 있는 정보만 정확하게 적어 주세요.</p></div></div>
    ${isDemo ? `<button class="sample-link" id="load-agent-listing">${icon('spark', 18)} Agent 초안 예시 불러오기 ${icon('arrow', 16)}</button>` : ''}
    ${missingBox(unresolvedFields(draft, listingMissing))}${questionsBox(draft.nextQuestions)}
    <form id="sell-form">${storageOptions}<div class="form-grid">${field('기기 종류 *', 'category', categorySelect(draft.category))}${field('브랜드', 'brand', input('brand', '예: Apple', draft.brand))}</div>
    <div class="form-grid">${field('모델명 *', 'model', input('model', '예: iPhone 15 Pro', draft.model, 'text', true))}${field('저장 용량 (공개 시 필수)', 'storageGb', input('storageGb', '예: 256', draft.storageGb, 'number'), 'GB 단위 · 1GB 이상의 정수')}</div>
    ${field('제목', 'title', input('title', '제목을 입력해 주세요', draft.title), `최대 200자 · <span data-title-count>${String(draft.title || '').length}</span>/200자`)}
    <div class="form-grid">${field('가격 *', 'priceKrw', input('priceKrw', '예: 800000', draft.priceKrw, 'number', true), `원 단위 · 1억 원 이하 · <span data-won-preview="priceKrw">${wonPreview(draft.priceKrw)}</span>`)}${field('제품 상태 (공개 시 필수)', 'condition', conditionSelect(draft.condition))}</div>
    ${field('구성품', 'accessories', input('accessories', '예: 박스, 충전 케이블', draft.accessories))}
    ${field('상세 설명 (공개 시 10자 이상)', 'description', `<textarea name="description" rows="5" placeholder="기기의 상태와 특징을 알려주세요">${esc(draft.description)}</textarea>`)}
    ${field('직접 촬영한 실물 사진 (공개 시 필수)', 'photo', `<div class="upload-box">${icon('upload', 21)}<span>${draft.images?.length ? '사진 바꾸기' : '사진을 선택해 주세요'}</span><small>최대 15MB · 업로드 전에 크기를 줄여 저장 · AI 분석에는 사용하지 않음</small><input name="photo" type="file" accept="image/*" aria-label="사진 업로드" /></div>${draft.images?.[0] ? `<div class="photo-preview"><img src="${esc(draft.images[0])}" alt="현재 등록할 기기 사진" /><button type="button" data-remove-photo>사진 제거</button></div>` : ''}`)}
    ${!isDemo ? `<div class="advice-controls"><button type="button" class="btn btn-outline" id="listing-advice-button">사양 확인 질문·가격 근거 보기</button><label><input id="advice-include-samples" type="checkbox" ${state.adviceIncludeSamples ? 'checked' : ''} /> 시연용 가격 계산 예시 포함</label></div>${state.listingAdvice ? `<div class="advice-box"><strong>입력 정보 점검</strong>${state.listingAdvice.questions.length ? `<ul>${state.listingAdvice.questions.map(question => `<li>${esc(question)}</li>`).join('')}</ul>` : '<p>추가 확인 질문이 없음.</p>'}<strong>가격 근거</strong><p>${esc(state.listingAdvice.priceAssessment)}</p>${state.listingAdvice.recommendedRange ? `<p>판매 희망가 참고 범위: ${formatPrice(state.listingAdvice.recommendedRange.lowerKrw)}~${formatPrice(state.listingAdvice.recommendedRange.upperKrw)} · 비교 ${state.listingAdvice.realCount}건</p>` : state.listingAdvice.demonstrationRange ? `<p>시연 데이터 계산 예시: ${formatPrice(state.listingAdvice.demonstrationRange.lowerKrw)}~${formatPrice(state.listingAdvice.demonstrationRange.upperKrw)} · 실제 시세 아님</p>` : ''}<small>${esc(state.listingAdvice.method)}</small></div>` : ''}` : ''}
    <div class="form-actions"><button type="submit" class="btn btn-outline" name="action" value="save">임시저장</button><button type="submit" class="btn btn-dark" name="action" value="review">검토하기 ${icon('arrow', 18)}</button></div></form></div>
    <aside class="side-panel"><div class="side-icon">${icon('shield', 24)}</div><h3>게시 전, 한 번 더 확인해요</h3><p>Agent가 만든 내용도 틀릴 수 있어요. 모델과 가격, 상태를 직접 확인한 뒤 게시해 주세요.</p><div class="side-rule"></div><ul><li>${icon('check', 16)} 초안은 자동 게시되지 않아요</li><li>${icon('check', 16)} 필수 정보가 있어야 게시할 수 있어요</li><li>${icon('check', 16)} 사진에서 상태를 추정하지 않아요</li></ul></aside></div></main>`;
}

function reviewListing() {
  const d = state.listingDraft;
  if (!d) return sell();
  const missing = unresolvedFields(d, listingMissing);
  const publicMissing = isDemo ? [] : listingPublicVerificationMissing(d);
  return `<main class="container review-page"><button class="back-link" data-nav="sell">← 정보 수정하기</button><div class="review-title"><span class="section-kicker">FINAL REVIEW</span><h1>판매글을 확인해 주세요</h1><p>아래 내용을 검토한 뒤 직접 게시할 수 있어요.</p></div>
    <div class="review-grid"><div class="review-card"><div class="review-visual visual-${(d.category || 'PHONE').toLowerCase()}">${productArt(d)}</div><div class="review-content"><div class="agent-label">${icon('spark', 16)} ${d.source === 'AGENT' ? 'Agent 초안' : '직접 작성한 초안'}</div><h2>${esc(d.title || `${d.model || '모델 미입력'} 판매글`)}</h2><strong class="review-price">${formatPrice(d.priceKrw)}</strong><div class="detail-table"><div><span>기기 종류</span><strong>${categories[d.category] || '확인 필요'}</strong></div><div><span>모델</span><strong>${esc(d.model || '확인 필요')}</strong></div><div><span>용량</span><strong>${d.storageGb ? `${esc(d.storageGb)}GB` : '확인 필요'}</strong></div><div><span>상태</span><strong>${conditions[d.condition] || '확인 필요'}</strong></div><div><span>구성품</span><strong>${esc(d.accessories || '확인 필요')}</strong></div></div><h3>설명</h3><p class="description">${esc(d.description || '설명이 없습니다.')}</p></div></div>
    <div class="approval-panel"><div class="approval-icon">${icon('shield', 27)}</div><h2>게시 승인은 직접</h2><p>게시한 뒤 실물 정보 확인을 마치면 구매자의 검색과 구해요 매칭에 노출됩니다.</p>${missingBox(missing)}${publicMissing.length ? `<div class="missing-box"><strong>검색 노출 전 필요한 정보</strong><p>${[...new Set(publicMissing)].map(labelFor).map(esc).join(', ')} 항목을 보완해 주세요.</p></div>` : ''}${questionsBox(d.nextQuestions)}
    <button class="btn btn-dark full" id="publish-button" ${listingMissing(d).length || publicMissing.length ? 'disabled' : ''}>확인하고 게시하기 ${icon('arrow', 18)}</button><button class="btn btn-plain full" data-nav="sell">계속 수정하기</button></div></div></main>`;
}

function buy() {
  const d = state.purchaseDraft || {};
  return `<main class="container form-layout"><div class="form-head"><span class="section-kicker">FIND YOUR MATCH</span><h1>${d.id ? '저장한 구매 조건 수정' : '새 구매 조건 만들기'}</h1><p>${d.id ? '이 화면에서 저장하면 선택한 조건만 변경됩니다. 다른 기기를 찾으려면 새 구매 조건을 만드세요.' : '조건을 저장해 다시 검색할 수 있어요. 저장한 조건은 비공개예요.'}</p>${d.id ? '<button class="btn btn-outline" data-new-purchase>+ 다른 구매 조건 만들기</button>' : ''}</div>
    ${state.purchaseRequests.length ? `<details class="fold"><summary>저장한 구매 조건 · ${state.purchaseRequests.length}건</summary><div class="draft-list">${state.purchaseRequests.map(request => { const demand = state.publicDemands.find(item => item.purchaseRequestId === request.id); return `<button data-edit-request="${esc(request.id)}"><div><span class="status-pill draft">${request.status === 'CONFIRMED' ? '검색 조건 확정됨' : '조건 보완 필요'}</span><h3>${esc(request.modelQuery || categories[request.category] || '기기 미정')}${request.storageGb ? ` · ${esc(request.storageGb)}GB 이상` : ''} · ${request.maxBudgetKrw ? formatPrice(request.maxBudgetKrw) : '예산 미정'}</h3><p>${request.source === 'AGENT' ? 'Agent가 정리한 조건' : '직접 작성한 조건'} · 구해요 ${demand ? demandStatusLabel[demand.status] : '비공개'}</p></div>${icon('chevron', 20)}</button>`; }).join('')}</div></details>` : ""}
    ${!isDemo ? `<details class="fold" ${state.intentText ? "open" : ""}><summary>문장으로 조건 입력하기</summary><form class="intent-panel" id="intent-form"><label for="intent-text"><strong>찾는 기기를 편하게 말해 주세요</strong><small>스마트폰과 태블릿을 지원해요. 모델 없이 기기 종류와 최대 예산만 입력해도 됩니다.</small></label><div class="intent-entry"><textarea id="intent-text" name="naturalLanguageRequest" rows="2" maxlength="10000" placeholder="원하는 기기와 예산을 입력해 주세요">${esc(state.intentText)}</textarea><button class="btn btn-dark" type="submit">조건 정리하기 ${icon('arrow', 17)}</button></div><div class="intent-examples">${['갤럭시 S23 256GB 이상 48만원 이하 찾아줘', '아이폰15프로 70만원 이하 찾아줘', '태블릿 256GB 이상 36만원 이하 찾아줘'].map(text => `<button type="button" data-example="${esc(text)}">${esc(text.replace(' 찾아줘', ''))}</button>`).join('')}</div><p>예시는 새 조건으로 시작합니다. 직접 입력한 내용은 조건을 정리한 뒤 확인해 주세요.</p></form></details>` : `<div class="result-summary">자연어로 조건을 정리하려면 백엔드 API를 실행해 주세요. 아래 조건은 직접 입력할 수 있습니다.</div>`}
    <div class="purchase-panel"><div class="form-panel"><div class="panel-heading"><div class="step-number">01</div><div><h2>구매 조건 입력</h2><p>기기 종류와 예산만 있어도 시작할 수 있어요.</p></div></div>
    ${isDemo ? `<button class="sample-link" id="load-agent-request">${icon('spark', 18)} Agent 조건 초안 예시 불러오기 ${icon('arrow', 16)}</button>` : ''}
    ${state.purchaseDraft ? missingBox(unresolvedFields(d, requestMissing)) : ''}${questionsBox(d.nextQuestions)}
    <form id="buy-form">${storageOptions}<div class="form-grid">${field('기기 종류 *', 'category', categorySelect(d.category))}${field('최대 예산 *', 'maxBudgetKrw', input('maxBudgetKrw', '예: 1000000', d.maxBudgetKrw, 'number', true), `원 단위 · 1억 원 이하 · <span data-won-preview="maxBudgetKrw">${wonPreview(d.maxBudgetKrw)}</span>`)}</div>
    <div class="form-grid">${field('원하는 모델 (선택)', 'modelQuery', input('modelQuery', '예: iPad, Galaxy Tab', d.modelQuery), '비워 두면 모든 모델을 검색해요.')}${field('최소 저장 용량 (선택)', 'storageGb', input('storageGb', '예: 128', d.storageGb, 'number'), 'GB 단위 · 1GB 이상의 정수')}</div>
    <div class="budget-presets" role="group" aria-label="최대 예산 빠른 입력"><span>최대 예산</span>${[30, 50, 70, 100].map(amount => `<button type="button" data-budget="${amount * 10000}">${amount}만 원</button>`).join('')}</div>
    <fieldset class="condition-field"><legend>원하는 제품 상태</legend><div class="choice-row">${Object.entries(conditions).map(([key, label]) => `<label class="choice"><input type="checkbox" name="conditionPreferences" value="${key}" ${(d.conditionPreferences || []).includes(key) ? 'checked' : ''} /><span>${label}</span></label>`).join('')}</div><small>선택하지 않으면 모든 상태를 포함해요.</small></fieldset>
    <div class="form-actions"><button type="submit" class="btn btn-outline" name="action" value="save">조건 저장</button><button type="submit" class="btn btn-dark" name="action" value="review">조건 확인하기 ${icon('arrow', 18)}</button></div></form></div>
    </div>
    </main>`;
}

function reviewRequest() {
  const d = state.purchaseDraft;
  if (!d) return buy();
  const missing = unresolvedFields(d, requestMissing);
  const demand = state.publicDemands.find(item => item.purchaseRequestId === d.id);
  return `<main class="container review-page"><button class="back-link" data-nav="buy">← 조건 수정하기</button><div class="review-title"><span class="section-kicker">YOUR SEARCH</span><h1>검색 조건을 확인해 주세요</h1><p>조건을 확정하면 등록된 매물에서 후보를 찾아요.</p></div>
    <div class="review-grid"><div class="review-card request-review"><div class="review-content"><div class="agent-label">${icon('spark', 16)} ${d.source === 'AGENT' ? 'Agent 조건 초안' : '직접 작성한 조건'}</div><h2>내가 찾는 기기</h2><div class="detail-table"><div><span>기기 종류</span><strong>${categories[d.category] || '확인 필요'}</strong></div><div><span>최대 예산</span><strong>${d.maxBudgetKrw ? formatPrice(d.maxBudgetKrw) : '확인 필요'}</strong></div><div><span>모델</span><strong>${esc(d.modelQuery || (missing.includes('modelQuery') ? '미확정' : '상관없음'))}</strong></div><div><span>최소 용량</span><strong>${d.storageGb ? `${esc(d.storageGb)}GB` : '상관없음'}</strong></div><div><span>제품 상태</span><strong>${d.conditionPreferences?.length ? d.conditionPreferences.map(x => conditions[x]).join(', ') : '상관없음'}</strong></div></div></div></div>
    <div class="approval-panel"><div class="approval-icon">${icon('search', 27)}</div><h2>${d.status === 'CONFIRMED' ? '조건 확정됨' : '검색 조건 승인'}</h2><p>${d.status === 'CONFIRMED' ? '확정된 조건으로 다시 매물을 검색할 수 있습니다.' : '사이트에서 직접 승인하거나, 권한 있는 Agent에게 대화에서 명시적으로 검색을 요청할 수 있습니다.'}</p>${demand ? `<p>연결된 구해요: <strong>${demandStatusLabel[demand.status]}</strong>. ${['CLOSED', 'EXPIRED'].includes(demand.status) ? '공개 수요는 종료됐지만 비공개 검색 조건은 유지됩니다.' : '공개 상태는 내 구해요에서 관리합니다.'}</p>` : '<p>연결된 공개 구해요는 없습니다.</p>'}${missingBox(missing)}${questionsBox(d.nextQuestions)}<button class="btn btn-dark full" id="search-button" ${requestMissing(d).length ? 'disabled' : ''}>${d.status === 'CONFIRMED' ? '확정된 조건으로 검색하기' : '등록 매물 검색하기'} ${icon('arrow', 18)}</button><button class="btn btn-plain full" data-nav="buy">조건 수정하기</button><button class="btn btn-plain full" data-new-purchase>다른 구매 조건 만들기</button></div></div>${karrotPanel(d)}</main>`;
}

function karrotPanel(request) {
  if (localLab || !request?.category) return '';
  const search = karrotSearchFor(request);
  return `<section class="karrot-panel"><div><span class="section-kicker">KARROT SEARCH</span><h2>당근에서 실제 판매 매물 찾기</h2><p>정리한 조건으로 당근 중고거래 검색을 엽니다. 우리 서비스의 매칭 결과와는 별개이며, 매물 정보는 당근에서 직접 확인합니다.</p><p class="karrot-filters"><strong>전달 조건</strong> ${esc(search.keyword)} · 디지털기기 · 거래 가능${search.maxBudgetKrw ? ` · ${formatPrice(search.maxBudgetKrw)} 이하` : ''}</p><small>용량·제품 상태·거래 지역은 당근에서 다시 확인해 주세요.</small></div><a class="btn btn-dark" href="${esc(search.url)}" target="_blank" rel="noopener noreferrer">당근 검색 열기 ↗</a></section>`;
}

function results() {
  const group = (items, key) => {
    const limit = state.resultLimits?.[key] || 6;
    const rows = items.slice(0, limit).map(x => card(x.listing, x)).join('');
    const more = items.length > limit
      ? '<button class="more-offers" data-more-results="' + key + '">더 보기 <span>' + limit + ' / ' + items.length + '</span></button>' : '';
    return '<div class="product-grid">' + rows + '</div>' + more;
  };
  const linked = state.publicDemands.find(item => item.purchaseRequestId === state.purchaseDraft?.id);
  const matches = state.results.filter(x => x.matchStatus === 'MATCH').sort((a, b) => a.listing.priceKrw - b.listing.priceKrw);
  const needs = state.results.filter(x => x.matchStatus === 'NEEDS_CONFIRMATION');
  return `<main class="container page-main"><button class="back-link" data-nav="buy">← 조건 다시 설정하기</button><div class="page-intro"><span class="section-kicker">YOUR RESULTS</span><h1>찾으시는 기기, 여기 있어요</h1><p>조건에 맞는 후보 ${matches.length}개${needs.length ? `와 확인이 필요한 후보 ${needs.length}개` : ''}를 찾았습니다.</p></div>
    <div class="result-summary result-freshness">${icon('shield', 21)} <span>검색 당시 가격·상태 기준입니다. 판매자가 수정할 수 있으니 결정 전에 다시 확인해 주세요. ${localLab ? '거래할 수 없는 가상 매물입니다.' : state.showSamples ? '시연용 매물이 포함되어 있습니다.' : '실제 판매자가 등록한 매물만 검색했습니다.'}</span><button class="btn btn-outline" data-refresh-results>현재 정보로 다시 검색</button></div>${sampleToggle()}
    <div class="section-heading compact"><div><h2>조건에 맞는 매물 · 낮은 가격순 <span>${matches.length}</span></h2></div></div>
    ${matches.length ? `${group(matches, 'matches')}` : `<div class="empty-state">${icon('search', 28)}<h3>조건에 딱 맞는 매물이 없어요</h3><p>조건을 조정하거나 검토한 조건을 “구해요”로 공개해 판매자의 제안을 받을 수 있어요.</p>${linked ? `<button class="btn btn-outline" data-select-linked>내 구해요 · ${demandStatusLabel[linked.status]}</button>` : !isDemo && state.purchaseDraft?.status === 'CONFIRMED' ? `<button class="btn btn-dark" data-create-demand="${esc(state.purchaseDraft.id)}">구해요 초안 만들기</button>` : ''}</div>`}
    ${needs.length ? `<div class="section-heading compact needs-heading"><div><h2>확인이 필요한 매물 <span>${needs.length}</span></h2><p>정보가 부족해 판매자에게 확인이 필요한 후보예요.</p></div></div>${group(needs, 'needs')}` : ''}${karrotPanel(state.purchaseDraft)}</main>`;
}

function listingInquiryAction(item) {
  if (item.isExample || item.isSample) return '<p class="detail-note">가상·시연용 매물은 거래할 수 없어 판매자에게 문의할 수 없어요.</p>';
  if (state.guest) return '<a class="btn btn-dark detail-action" href="/login">로그인하고 판매자에게 문의</a>';
  if (isDemo || item.sellerId === state.webSession?.userId) return '';
  const inquiry = state.inquiries.find(value => value.isBuyer && value.listingId === item.id);
  if (inquiry?.status === 'ACCEPTED') return `<button class="btn btn-dark detail-action" data-open-inquiry="${esc(inquiry.id)}">판매자와 대화하기</button>`;
  if (inquiry) return `<button class="btn btn-outline detail-action" data-nav="inquiries">${inquiry.status === 'PENDING' ? '판매자 수락 대기 · 문의 내역 보기' : '문의 처리 내역 보기'}</button>`;
  if (item.status !== 'ACTIVE' || listingNeedsVerification(item)) return '<p class="detail-note">현재 판매 가능한 매물인지 확인한 뒤 문의할 수 있어요.</p>';
  return `<button class="btn btn-dark detail-action" data-create-inquiry="${esc(item.id)}">판매자에게 문의하기</button><p class="detail-note">문의 요청을 보내면 판매자가 수락한 뒤 사이트 안에서 1:1로 대화할 수 있어요.</p>`;
}

function detail() {
  const item = state.selected;
  if (!item) return browse();
  const result = state.selectedFrom === 'results' ? state.results.find(x => x.listingId === item.id) : null;
  const staleResult = isSearchResultStale(result, item);
  return `<main class="container detail-page"><button class="back-link" data-back-list data-fallback="${state.results.length ? 'results' : 'browse'}">← 이전 목록으로 돌아가기</button><div class="detail-grid"><div class="detail-visual visual-${item.category.toLowerCase()}">${productArt(item)}</div>
    <div class="detail-copy"><div class="detail-kicker">${categories[item.category]} <span>·</span> ${esc(item.brand || '')}${localLab ? ' · 로컬 테스트 전용' : item.isExample ? ' · 가상 매물 · 거래 불가' : item.isSample ? ' <span>·</span> 시연용 매물' : item.sellerAttestedAt ? ' <span>·</span> 판매자 자체 확인' : ' <span>·</span> 판매자 등록'}</div><h1>${esc((localLab || item.isExample) && item.model ? item.model + (item.storageGb ? " " + item.storageGb + "GB" : "") : item.title)}</h1><div class="detail-price">${formatPrice(item.priceKrw)}</div><div class="detail-divider"></div>
    ${staleResult ? `<div class="result-detail needs"><strong>${icon('alert', 18)} 검색 뒤 판매 정보가 변경됨</strong><p>현재 표시된 가격·상태를 확인하고 새 정보로 다시 검색해 주세요. 이전의 조건 충족 판정은 적용하지 않습니다.</p><button class="btn btn-outline" data-refresh-results>현재 정보로 다시 검색</button></div>` : result ? `<div class="result-detail ${result.matchStatus === 'MATCH' ? 'matched' : 'needs'}"><strong>${result.matchStatus === 'MATCH' ? `${icon('check', 18)} 조건에 맞는 매물` : `${icon('alert', 18)} 확인이 필요한 매물`}</strong><p>${result.matchedFields?.length ? `충족: ${result.matchedFields.map(labelFor).map(esc).join(', ')}` : ''}</p>${result.missingFields?.length ? `<p>확인 필요: ${result.missingFields.map(labelFor).map(esc).join(', ')}</p>` : ''}</div>` : missingBox(item.missingFields)}
    <div class="detail-table"><div><span>모델</span><strong>${esc(item.model || '확인 필요')}</strong></div><div><span>저장 용량</span><strong>${item.storageGb ? `${esc(item.storageGb)}GB` : '확인 필요'}</strong></div><div><span>제품 상태</span><strong>${conditions[item.condition] || '확인 필요'}</strong></div><div><span>구성품</span><strong>${esc(item.accessories || '확인 필요')}</strong></div>${!localLab && item.sellerAttestedAt ? `<div><span>판매자 확인일</span><strong>${new Date(item.availabilityCheckedAt).toLocaleDateString('ko-KR')}</strong></div>` : ''}</div>${localLab || item.isExample ? "" : `<div class="detail-note">${icon("shield", 19)} 판매자가 직접 입력한 정보예요. 거래 전 실물과 상태를 확인해 주세요.</div>`}${listingInquiryAction(item)}${currentRole() === "buyer" && item.model ? `<button class="btn btn-outline detail-action" data-query="${esc(item.model)}">같은 모델 매물 모두 보기 ${icon('arrow', 17)}</button>` : ''}</div></div>
    <section class="description-section"><h2>${item.isExample ? '가상 매물 설명' : '판매자의 설명'}</h2><p>${esc(item.description || '설명이 없습니다.')}</p></section></main>`;
}

function mine() {
  const accepted = state.connections.filter(item => item.status === 'ACCEPTED' && item.sellerId === state.webSession?.userId);
  return `<main class="container page-main"><div class="page-intro"><span class="section-kicker">MY LISTINGS</span><h1>내 판매글</h1><p>내가 올린 매물과 저장한 초안을 확인하세요.</p></div>
    ${localLab ? '' : `<div class="seller-invite"><div><strong>실제 판매할 기기를 가진 분을 초대해 주세요</strong><p>판매자가 본인 계정으로 사진·모델·가격·상태를 등록하고 판매 정보를 직접 확인하면 검색과 Agent 조회에 반영됨.</p></div><button class="btn btn-outline" data-copy-sell-link>등록 안내 링크 복사</button></div>`}
    <div class="mine-head"><h2>게시된 매물 <span>${state.myListings.length}</span></h2><button class="btn btn-dark" data-new-listing>${icon('plus', 17)} 새 판매글</button></div>
    ${state.myListings.length ? `<div class="my-list">${state.myListings.map(item => `<div class="my-row"><div class="my-art visual-${item.category.toLowerCase()}">${productArt(item)}</div><div><span class="status-pill ${listingNeedsVerification(item) ? 'draft' : item.status.toLowerCase()}">${item.soldAt ? '판매 완료' : listingNeedsVerification(item) ? '판매 정보 재확인 필요' : item.status === 'ACTIVE' ? item.isSample ? '시연용 · 검색 가능' : '판매자 확인 · 검색 가능' : '비활성'}</span><h3>${esc(item.title)}</h3><p>${formatPrice(item.priceKrw)}</p></div><div class="my-actions"><button class="btn btn-outline" data-detail="${esc(item.id)}">상세 보기</button>${item.status === 'ACTIVE' ? `${!item.isSample ? `<button class="btn btn-dark" data-verify-listing="${esc(item.id)}">${listingNeedsVerification(item) ? '판매 정보 확인' : '판매 가능 재확인'}</button>` : ''}<button class="btn btn-outline" data-revise="${esc(item.id)}">수정 시작</button>${listingNeedsVerification(item) ? '' : `<button class="btn btn-outline" data-find-demand="${esc(item.id)}">맞는 구해요</button>`}<button class="btn btn-plain" data-deactivate="${esc(item.id)}">비활성화</button><button class="btn btn-plain" data-sold="${esc(item.id)}">판매 완료</button>` : item.soldAt ? '' : `<button class="btn btn-outline" data-reactivate="${esc(item.id)}">다시 활성화</button>`}</div></div>`).join('')}</div>` : `<div class="empty-state">${icon('bag', 28)}<h3>아직 게시된 판매글이 없어요</h3><p>기기를 등록해 첫 판매글을 만들어 보세요.</p></div>`}
    <div class="mine-head draft-head"><h2>수락된 연결 <span>${accepted.length}</span></h2></div>${accepted.length ? `<div class="draft-list">${accepted.map(item => `<div class="demand-row"><div><span class="status-pill active">구매자 수락</span><h3>${esc(item.listingTitle || '내 매물')}</h3><p>연결 수락 후 거래 대화 가능 · 연락처와 결제 정보 공유 금지</p></div><button class="btn btn-outline" data-open-chat="${esc(item.id)}">안전한 대화 열기</button></div>`).join('')}</div>` : `<p class="no-drafts">구매자가 수락한 연결이 없습니다.</p>`}
    <div class="mine-head draft-head"><h2>저장한 초안 <span>${state.drafts.length}</span></h2></div>${state.drafts.length ? `<div class="draft-list">${state.drafts.map(d => `<button data-edit-draft="${esc(d.id)}"><div><span class="status-pill draft">${d.status === 'READY_FOR_REVIEW' ? 'Agent 초안 검토 필요' : '작성 중 · 보완 필요'}</span><h3>${esc(d.title || d.model || '제목 없는 초안')}</h3><p>${d.source === 'AGENT' ? 'Agent 초안' : '직접 작성'} · ${categories[d.category] || '종류 미정'}</p></div>${icon('chevron', 20)}</button>`).join('')}</div>` : `<p class="no-drafts">저장한 초안이 없습니다.</p>`}</main>`;
}

function sellerOpportunities() {
  const active = state.myListings.filter(item => item.status === 'ACTIVE');
  return `<main class="container page-main"><div class="page-intro"><span class="section-kicker">SELLER MATCHES</span><h1>내 매물에 맞는 구해요</h1><p>공개 구해요는 판매자가 등록하고 확인한 매물에 맞춰 표시됩니다. 매물을 선택하면 맞는 구매 수요를 확인할 수 있어요.</p></div>
    ${active.length ? `<div class="my-list">${active.map(item => `<div class="my-row"><div class="my-art visual-${item.category.toLowerCase()}">${productArt(item)}</div><div><span class="status-pill ${listingNeedsVerification(item) ? 'draft' : 'active'}">${listingNeedsVerification(item) ? '판매 정보 확인 필요' : '판매 중'}</span><h3>${esc(item.title)}</h3><p>${formatPrice(item.priceKrw)}</p></div><div class="my-actions">${listingNeedsVerification(item) ? `<button class="btn btn-outline" data-verify-listing="${esc(item.id)}">판매 정보 확인</button>` : `<button class="btn btn-dark" data-find-demand="${esc(item.id)}">맞는 구해요 보기</button>`}</div></div>`).join('')}</div>` : `<div class="empty-state"><h3>먼저 판매글을 등록해 주세요</h3><p>사진과 상태를 확인해 매물을 게시하면 맞는 공개 구해요를 볼 수 있어요.</p><button class="btn btn-dark" data-new-listing>판매글 작성</button></div>`}</main>`;
}

function verifyListingPage() {
  const item = state.verificationListing;
  if (!item) return mine();
  return `<main class="container page-main verify-page"><button class="back-link" data-nav="mine">← 내 판매글로 돌아가기</button>
    <div class="page-intro"><span class="section-kicker">SELLER CHECK</span><h1>판매 정보를 직접 확인해 주세요</h1><p>판매자가 확인한 내용과 날짜를 기록함. 플랫폼이 실물이나 사진의 진위를 독립적으로 보증하는 절차는 아님.</p></div>
    <div class="review-grid"><div class="review-card"><div class="review-visual visual-${item.category.toLowerCase()}">${productArt(item)}</div><div class="review-content"><h2>${esc(item.title)}</h2><strong class="review-price">${formatPrice(item.priceKrw)}</strong>
    <div class="detail-table"><div><span>모델</span><strong>${esc(item.model)}</strong></div><div><span>용량</span><strong>${item.storageGb ? `${item.storageGb}GB` : '미입력'}</strong></div><div><span>상태</span><strong>${conditions[item.condition] || '미입력'}</strong></div><div><span>마지막 판매 가능 확인</span><strong>${item.availabilityCheckedAt ? new Date(item.availabilityCheckedAt).toLocaleDateString('ko-KR') : '아직 없음'}</strong></div></div>
    <p class="verification-hint">본인이 촬영한 실제 기기 사진, 제품 상태, 용량, 10자 이상의 설명이 있어야 확인할 수 있음. 바뀐 정보는 먼저 판매글 수정에서 고쳐 주세요. 7일마다 판매 가능 여부를 다시 확인해야 검색에 노출됨.</p></div></div>
    <div class="approval-panel"><h2>판매자 확인 항목</h2><form id="verify-listing-form">
    <label class="verification-check"><input type="checkbox" name="ownedBySeller" required /> 이 기기를 직접 소유하거나 판매 허락을 받았음</label>
    <label class="verification-check"><input type="checkbox" name="photosAreOfItem" required /> 첨부한 사진은 현재 판매하는 기기를 직접 촬영한 것임</label>
    <label class="verification-check"><input type="checkbox" name="conditionAccurate" required /> 모델·용량·상태·하자를 확인하고 설명에 반영했음</label>
    <label class="verification-check"><input type="checkbox" name="availableForSale" required /> 현재 판매 가능하며 판매 완료 시 즉시 상태를 변경하겠음</label>
    <button class="btn btn-dark full" type="submit">네 항목 확인하고 검색에 노출</button></form></div></div></main>`;
}

const demandStatusLabel = { DRAFT: '비공개 초안', ACTIVE: '공개 중', PAUSED: '일시정지', CLOSED: '종료', EXPIRED: '만료' };
const connectionStatusLabel = { PENDING: '응답 대기', ACCEPTED: '수락', DECLINED: '거절' };
const notificationLabel = { NEW_MATCH: '새 매칭 후보가 생겼어요', CONNECTION_REQUEST: '판매자가 연결을 요청했어요',
  CONNECTION_ACCEPTED: '연결 요청이 수락됐어요', CONNECTION_DECLINED: '연결 요청이 거절됐어요' };

function demandPage() {
  if (isDemo) return `<main class="container page-main"><div class="page-intro"><span class="section-kicker">PUBLIC DEMAND</span><h1>구해요·알림</h1><p>공개 수요와 연결 요청은 백엔드를 실행한 뒤 이용할 수 있어요.</p></div></main>`;
  const current = state.publicDemands.find(item => item.id === state.selectedDemand?.id);
  const selected = current && current.id === state.demandFormDraft?.id && current.status === state.demandFormDraft.status
    ? state.demandFormDraft : current;
  const closed = ['CLOSED', 'EXPIRED'].includes(selected?.status);
  const notificationContext = item => {
    const demand = state.publicDemands.find(d => d.id === item.publicDemandId);
    return demand ? `<p>${esc(demand.title)} · ${demandStatusLabel[demand.status]}</p>` : '';
  };
  const available = state.purchaseRequests.filter(item => item.status === 'CONFIRMED' && !state.publicDemands.some(d => d.purchaseRequestId === item.id));
  const connections = state.connections;
  return `<main class="container page-main"><div class="page-intro"><span class="section-kicker">PUBLIC DEMAND</span><h1>구해요·알림</h1><p>구매 조건은 기본적으로 비공개예요. 공개할 내용은 내가 검토하고 직접 승인합니다.</p></div>
    <div class="result-summary">${icon('shield', 20)} <span>연락처와 정확한 주소는 공개 내용에 적지 마세요. 판매자의 연결 요청도 직접 수락해야 합니다.</span></div>
    ${selected ? `<section class="demand-editor"><div class="mine-head"><h2>공개 내용 확인 · ${demandStatusLabel[selected.status]}</h2></div>${closed ? '<p class="no-drafts">종료된 구해요는 수정할 수 없습니다. 연결된 비공개 구매 조건은 계속 검색할 수 있습니다.</p>' : ''}<form id="demand-form"><fieldset class="demand-fields" ${closed ? 'disabled' : ''}>${storageOptions}<div class="form-grid">${field('공개 제목 *', 'title', input('title', '예: iPad Air 구해요', selected.title, 'text', true))}${field('최대 예산 *', 'maxBudgetKrw', input('maxBudgetKrw', '예: 600000', selected.maxBudgetKrw, 'number', true))}</div><div class="form-grid">${field('최소 예산', 'minBudgetKrw', input('minBudgetKrw', '선택', selected.minBudgetKrw, 'number'))}${field('원하는 모델', 'modelQuery', input('modelQuery', '선택', selected.modelQuery))}</div><div class="form-grid">${field('최소 용량', 'storageGb', input('storageGb', '선택', selected.storageGb, 'number'))}${field('공개 종료일', 'expiresAt', input('expiresAt', '', selected.expiresAt?.slice(0, 10), 'date'))}</div>${field('공개 설명', 'description', `<textarea name="description" rows="3" placeholder="공개해도 되는 내용만 적어 주세요">${esc(selected.description)}</textarea>`)}<fieldset class="condition-field"><legend>허용하는 제품 상태</legend><div class="choice-row">${Object.entries(conditions).map(([key, label]) => `<label class="choice"><input type="checkbox" name="conditionPreferences" value="${key}" ${(selected.conditionPreferences || []).includes(key) ? 'checked' : ''} /><span>${label}</span></label>`).join('')}</div></fieldset></fieldset><div class="form-actions" ${closed ? 'hidden' : ''}><button class="btn btn-outline" type="submit" value="save">내용 저장</button>${selected.status === 'DRAFT' ? `<button class="btn btn-dark" type="submit" value="publish">검토하고 공개하기</button>` : ''}</div></form></section>` : ''}
    <div class="mine-head"><h2>새 구해요</h2><button class="btn btn-outline" data-new-purchase>새 구매 조건 만들기</button></div>
    ${available.length ? `<details class="fold"><summary>확정한 조건에서 선택 · ${available.length}건</summary><div class="draft-list">${available.map(item => `<button data-create-demand="${esc(item.id)}"><div><h3>${categories[item.category]} · ${item.modelQuery ? esc(item.modelQuery) : '모델 무관'}</h3><p>최대 ${formatPrice(item.maxBudgetKrw)} · ${item.storageGb ? item.storageGb + 'GB 이상 · ' : ''}비공개 초안 만들기</p></div>${icon('plus', 20)}</button>`).join('')}</div></details>` : `<p class="no-drafts">새로 공개할 확정 구매 조건이 없습니다. 맞춤 검색에서 조건을 확정해 주세요.</p>`}
    <div class="mine-head draft-head"><h2>내 구해요 <span>${state.publicDemands.length}</span></h2></div>
    ${state.publicDemands.length ? `<div class="draft-list">${state.publicDemands.map(d => `<div class="demand-row"><div><span class="status-pill ${d.status === 'ACTIVE' ? 'active' : 'draft'}">${demandStatusLabel[d.status]}</span><h3>${esc(d.title)}</h3><p>${categories[d.category]} · ${d.modelQuery ? esc(d.modelQuery) : '모델 무관'} · 최대 ${formatPrice(d.maxBudgetKrw)}</p></div><div class="demand-actions"><button class="btn btn-outline" data-select-demand="${esc(d.id)}">${['CLOSED', 'EXPIRED'].includes(d.status) ? '내용 확인' : '내용 확인·수정'}</button>${d.status === 'ACTIVE' ? `<button class="btn btn-plain" data-demand-action="pause" data-demand-id="${esc(d.id)}">일시정지</button>` : ''}${d.status === 'PAUSED' ? `<button class="btn btn-outline" data-demand-action="resume" data-demand-id="${esc(d.id)}">다시 공개</button>` : ''}${['ACTIVE', 'PAUSED'].includes(d.status) ? `<button class="btn btn-plain" data-demand-action="close" data-demand-id="${esc(d.id)}">종료</button>` : ''}</div></div>`).join('')}</div>` : `<p class="no-drafts">아직 공개 수요 초안이 없습니다.</p>`}
    <div class="mine-head draft-head"><h2>연결 요청·내역 <span>${connections.length}</span></h2></div>${connections.length ? `<div class="draft-list">${connections.map(item => `<div class="demand-row"><div><span class="status-pill ${item.status === 'ACCEPTED' ? 'active' : 'draft'}">${connectionStatusLabel[item.status]}</span><h3>${esc(state.publicDemands.find(d => d.id === item.publicDemandId)?.title || '공개 수요')}</h3><p>매물: ${esc(item.listingTitle || state.catalog.listings.find(listing => listing.id === item.listingId)?.title || item.listingId.slice(-12))}</p></div>${item.buyerId && item.status === 'PENDING' ? `<div class="demand-actions"><button class="btn btn-dark" data-connection-action="accept" data-connection-id="${esc(item.id)}">수락</button><button class="btn btn-outline" data-connection-action="decline" data-connection-id="${esc(item.id)}">거절</button></div>` : item.status === 'ACCEPTED' ? `<button class="btn btn-outline" data-open-chat="${esc(item.id)}">안전한 대화 열기</button>` : ''}</div>`).join('')}</div>` : `<p class="no-drafts">연결 내역이 없습니다.</p>`}
    <div class="mine-head draft-head"><h2>알림 <span>${state.notifications.filter(item => !item.readAt).length}</span></h2></div>${state.notifications.length ? `<div class="draft-list">${state.notifications.map(item => `<div class="demand-row"><div><h3>${notificationLabel[item.type] || '새 알림'}</h3>${notificationContext(item)}<p>${new Date(item.createdAt).toLocaleString('ko-KR')}</p></div>${item.readAt ? '<span class="status-pill draft">읽음</span>' : `<button class="btn btn-outline" data-read-notification="${esc(item.id)}">확인</button>`}</div>`).join('')}</div>` : `<p class="no-drafts">아직 알림이 없습니다.</p>`}</main>`;
}

function sellerDemandPage() {
  const listing = state.matchingListing;
  if (!listing) return mine();
  return `<main class="container page-main"><button class="back-link" data-nav="mine">← 내 판매글</button><div class="page-intro"><span class="section-kicker">REVERSE MATCH</span><h1>내 매물과 맞는 구해요</h1><p>${esc(listing.title)}에 맞는 공개 구매 수요입니다.</p></div>
    ${state.sellerMatches.length ? `<div class="demand-grid">${state.sellerMatches.map(item => {
      const d = item.demand;
      const requested = state.connections.find(c => c.publicDemandId === d.id && c.listingId === listing.id);
      return `<article class="demand-card"><span class="match-badge ${item.matchStatus === 'MATCH' ? 'match' : 'needs'}">${item.matchStatus === 'MATCH' ? '조건 충족' : '확인 필요'}</span><h2>${esc(d.title)}</h2><p>${categories[d.category]} · ${esc(d.modelQuery || '모델 무관')} · ${d.storageGb ? `${esc(d.storageGb)}GB 이상` : '용량 무관'}</p><strong>${d.minBudgetKrw ? `${formatPrice(d.minBudgetKrw)} ~ ` : '최대 '}${formatPrice(d.maxBudgetKrw)}</strong>${d.description ? `<p>${esc(d.description)}</p>` : ''}<p>충족: ${item.matchedFields.map(labelFor).map(esc).join(', ') || '추가 확인 필요'}</p>${item.missingFields.length ? `<p>확인 필요: ${item.missingFields.map(labelFor).map(esc).join(', ')}</p>` : ''}${requested ? `<span class="status-pill draft">연결 요청 ${connectionStatusLabel[requested.status]}</span>` : item.matchStatus === 'MATCH' ? `<button class="btn btn-dark" data-connect="${esc(d.id)}">판매자가 연결 요청하기</button>` : `<span class="status-pill draft">정보 확인 후 연결 가능</span>`}</article>`;
    }).join('')}</div>` : `<div class="empty-state"><h3>아직 맞는 공개 수요가 없어요</h3><p>새 수요가 등록되면 알림에서 확인할 수 있어요.</p></div>`}</main>`;
}

function inquiriesPage() {
  const seller = currentRole() === 'seller';
  const rows = state.inquiries.filter(item => item.isBuyer !== seller);
  return `<main class="container page-main"><div class="page-intro"><span class="section-kicker">LISTING INQUIRIES</span><h1>문의·대화</h1><p>${seller ? '내 매물에 도착한 문의예요. 수락한 상대와 1:1로 대화할 수 있어요.' : '매물 상세에서 보낸 문의예요. 판매자가 수락하면 대화를 열 수 있어요.'}</p><button class="btn btn-outline" data-refresh-inquiries>새로고침</button></div>
    ${rows.length ? `<div class="draft-list">${rows.map(item => `<div class="demand-row"><div><span class="status-pill ${item.status === 'ACCEPTED' ? 'active' : 'draft'}">${({PENDING:'수락 대기',ACCEPTED:'대화 가능',DECLINED:'문의 거절'})[item.status]}</span><h3>${esc(item.listingTitle)}</h3><p>${new Date(item.createdAt).toLocaleString('ko-KR')}</p><button class="btn btn-plain" data-detail="${esc(item.listingId)}">매물 상세</button></div><div class="demand-actions">${item.status === 'ACCEPTED' ? `<button class="btn btn-dark" data-open-inquiry="${esc(item.id)}">대화 열기</button>` : item.status === 'PENDING' && !item.isBuyer ? `<button class="btn btn-dark" data-inquiry-action="accept" data-inquiry-id="${esc(item.id)}">문의 수락</button><button class="btn btn-outline" data-inquiry-action="decline" data-inquiry-id="${esc(item.id)}">거절</button>` : item.status === 'PENDING' ? '<span>판매자 수락을 기다리고 있어요.</span>' : '<span>판매자가 문의를 거절했어요.</span>'}</div></div>`).join('')}</div>` : `<div class="empty-state"><h2>${seller ? '아직 받은 문의가 없어요' : '아직 보낸 문의가 없어요'}</h2><p>${seller ? '등록한 실매물에 문의가 오면 이곳에 표시돼요.' : '관심 있는 실매물 상세에서 판매자에게 문의해 보세요.'}</p></div>`}</main>`;
}

function chatPage() {
  const connection = state.chatConnection;
  if (!connection) return currentRole() === 'seller' ? mine() : demandPage();
  const direct = connection.kind === 'INQUIRY';
  return `<main class="container page-main chat-page"><button class="back-link" data-nav="${direct ? 'inquiries' : currentRole() === 'seller' ? 'mine' : 'demand'}">← ${direct ? '문의' : '연결'} 내역으로 돌아가기</button>
    <div class="page-intro"><span class="section-kicker">${direct ? 'LISTING CONVERSATION' : 'ACCEPTED CONNECTION'}</span><h1>${direct ? (connection.isBuyer ? '판매자와 1:1 대화' : '구매자와 1:1 대화') : '연결된 상대와 대화'}</h1><p>${esc(connection.listingTitle || '매물')} · ${direct ? '판매자가 문의를 수락한 대화예요.' : '구매자가 연결을 수락한 뒤에만 대화할 수 있음.'}</p><button class="btn btn-outline" data-refresh-chat>대화 새로고침</button></div>
    <div class="result-summary">${icon('shield', 20)} <span>공공장소에서의 확인 일정만 조율하세요. 전화번호·이메일·외부 링크·계좌번호는 전송할 수 없음. 정확한 주소나 선입금도 요청하지 마세요. 대화는 30일 뒤 서비스 목록에서 삭제됨. 운영 백업에는 더 오래 남을 수 있음. 이 서비스는 결제를 처리하지 않음.</span></div>
    <div class="chat-thread" aria-label="거래 대화">${state.chatMessages.length ? state.chatMessages.map(message => `<div class="chat-message ${message.fromMe ? 'mine' : ''}"><strong>${message.fromMe ? '나' : '상대방'}</strong><p>${esc(message.body)}</p><small>${new Date(message.createdAt).toLocaleString('ko-KR')}</small></div>`).join('') : '<p class="no-drafts">아직 대화가 없음. 기기 상태 확인이나 공공장소 만남 일정을 이야기해 보세요.</p>'}</div>
    <form id="chat-form" class="chat-form"><label class="field"><span class="field-label">메시지 · 최대 500자</span><textarea name="message" maxlength="500" rows="3" required placeholder="예: 토요일 오후 공공장소에서 기기 상태를 확인할 수 있나요?"></textarea></label><button class="btn btn-dark" type="submit">메시지 보내기</button></form></main>`;
}

function agentPage() {
  const tokens = state.tokens.filter(token => !token.revokedAt);
  if (isDemo) return `<main class="container page-main"><div class="page-intro"><h1>Agent 연결</h1><p>외부 Agent 연결은 백엔드를 실행한 뒤 이용할 수 있어요.</p></div></main>`;
  const seller = currentRole() === 'seller';
  const cursorConfig = JSON.stringify({ mcpServers: { 'agent-market': { url: mcpUrl(),
    headers: { Authorization: 'Bearer <발급받은 토큰>' } } } }, null, 2);
  return `<main class="container page-main agent-connect-page"><div class="page-intro"><h1>AI 연결</h1><p>${seller ? "AI가 작성한 판매 초안은 확인 후 직접 게시해 주세요." : "매물을 찾으려면 조회 권한으로 연결하세요. 구해요 공개는 직접 결정해요."}</p></div>

    <section class="agent-endpoint"><div><span class="section-kicker">MCP SERVER</span><h2>연결 주소</h2><p>외부 Agent 앱의 원격 MCP 서버 설정에 입력하세요.</p></div><code>${esc(mcpUrl())}</code><button class="btn btn-outline" id="copy-mcp-url">주소 복사</button></section>
    <div class="result-summary">${icon('shield', 20)} <span>토큰은 발급 직후 한 번만 표시됩니다. 믿을 수 있는 개인 Agent 설정에만 입력하고, 필요 없으면 아래에서 폐기하세요.</span></div>
    <section class="demand-editor"><div class="mine-head"><h2>새 Agent 토큰 발급</h2></div><form id="token-form"><div class="form-grid">${field('토큰 이름 *', 'name', input('name', '예: 내 Claude Agent', '', 'text', true))}${field('유효 기간', 'expiresInDays', `<select name="expiresInDays"><option value="1">1일</option><option value="7">7일</option><option value="30" selected>30일</option><option value="90">90일</option></select>`)}</div><fieldset class="condition-field"><legend>사용 권한</legend><div class="choice-row"><label class="choice"><input type="checkbox" value="read" checked disabled /><span>매물·공개 구해요·내 데이터 조회</span></label><label class="choice"><input type="checkbox" name="scopes" value="listing:write" ${seller ? 'checked' : ''} /><span>판매 초안 작성</span></label><label class="choice"><input type="checkbox" name="scopes" value="purchase:write" /><span>구매·구해요 초안 작성</span></label><label class="choice"><input type="checkbox" name="scopes" value="purchase:confirm" /><span>대화에서 요청한 구매 조건 확정</span></label><label class="choice"><input type="checkbox" name="scopes" value="search" /><span>확정 조건 검색</span></label></div><small>${seller ? '판매 초안 작성만 필요하면 다른 쓰기·검색 권한을 선택하지 않아도 됩니다. 게시와 판매 가능 확인은 사이트에서 직접 합니다.' : '매물을 찾기만 할 때는 조회 권한만 있으면 돼요. 조건을 저장하고 검색하려면 구매 초안 작성, 조건 확정, 확정 조건 검색을 추가하세요.'}</small></fieldset><div class="form-actions"><button class="btn btn-dark" type="submit">토큰 발급하기</button></div></form>
    ${state.issuedToken ? `<div class="token-reveal" role="status"><strong>지금 한 번만 복사해 주세요</strong><code>${esc(state.issuedToken)}</code><button class="btn btn-outline" id="copy-token">토큰 복사</button></div>` : ''}</section>
    <details class="fold agent-guide"><summary>Codex에서 연결하기</summary><p>${seller ? '판매글 초안 작성 권한으로' : '조회 권한으로'} 토큰을 발급하세요. Codex를 실행하는 환경의 <code>AGENT_MARKET_TOKEN</code> 변수에 토큰을 저장하고 아래 명령을 실행하세요. 토큰은 대화창에 붙여넣지 마세요.</p><pre><code>codex mcp add agent_market --url ${esc(mcpUrl())} --bearer-token-env-var AGENT_MARKET_TOKEN</code></pre>${seller ? '<p>새 대화에서 소유한 기기의 판매글 초안을 요청하고 웹에서 확인하세요.</p>' : '<p>새 대화에서 “Agent Market에서 갤럭시 S23 256GB 이상 48만 원 이하 찾아줘”라고 요청하세요. 연결 없이 시험하려면 <button type="button" class="btn btn-outline" data-new-purchase>웹에서 조건 입력</button></p>'}</details>
    ${localLab ? '' : `<details class="fold agent-guide"><summary>Claude에서 연결하기</summary><ol><li>Claude 앱의 <strong>설정 → 커넥터 → 추가 → 사용자 지정 커넥터 추가</strong>로 이동합니다. 영문 화면에서는 <strong>Customize → Connectors → + Add → Add custom connector</strong>입니다.</li><li>서버 주소에 <code>${esc(mcpUrl())}</code>를 입력합니다.</li><li>인증은 <strong>로그인 없음(No sign in)</strong>으로 정하고, 요청 헤더에 <code>authorization</code> = <code>Bearer &lt;발급받은 토큰&gt;</code>을 넣습니다.</li><li>대화창의 <strong>+ → 커넥터(Connectors)</strong>에서 연결을 켭니다.</li></ol><p>Claude의 원격 연결은 Anthropic 서버에서 이 주소로 접속하고 토큰을 암호화해 저장합니다. 개인용 토큰에 필요한 권한만 부여하세요. <a href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp" target="_blank" rel="noopener noreferrer">Claude 공식 연결 안내 ↗</a></p></details>`}
    <details class="fold agent-guide"><summary>Cursor에서 사용하는 예</summary><p>Cursor의 개인 설정 파일 <code>~/.cursor/mcp.json</code>에 아래 내용을 넣고, <code>&lt;발급받은 토큰&gt;</code>을 방금 복사한 값으로 바꿉니다. 설정 파일은 공유 저장소에 올리지 마세요. <a href="https://cursor.com/docs/mcp" target="_blank" rel="noopener noreferrer">Cursor 설정 안내 ↗</a></p><pre><code>${esc(cursorConfig)}</code></pre><p>외부 Agent 대화에서 “시연용 매물도 포함해서 Galaxy S23 256GB, 상태 좋음, 48만 원 이하를 찾아줘”처럼 요청할 수 있습니다. 초안 작성·조건 확정·검색 권한이 있으면 Agent가 조건을 저장하고 매칭 결과까지 보여줍니다. 판매글 게시·구해요 공개·연결 요청·수락은 이 사이트에서 직접 진행합니다.</p></details>
    <div class="mine-head draft-head"><h2>연결 토큰 <span>${tokens.length}</span></h2></div>${tokens.length ? `<div class="draft-list">${tokens.map(token => `<div class="demand-row"><div><span class="status-pill ${token.revokedAt ? 'draft' : 'active'}">${token.revokedAt ? '폐기됨' : token.expiresAt && Date.parse(token.expiresAt) <= Date.now() ? '만료됨' : token.lastUsedAt ? '접속 기록 있음' : '발급됨'}</span><h3>${esc(token.name)}</h3><p>${esc(token.tokenPrefix)}… · ${token.scopes.map(esc).join(', ')} · 만료 ${token.expiresAt ? new Date(token.expiresAt).toLocaleDateString('ko-KR') : '없음'}${token.lastUsedAt ? ` · 마지막 접속 ${new Date(token.lastUsedAt).toLocaleString('ko-KR')}` : ' · 아직 접속 기록 없음'}</p></div>${token.revokedAt ? '' : `<button class="btn btn-outline" data-revoke-token="${esc(token.id)}">폐기</button>`}</div>`).join('')}</div>` : `<p class="no-drafts">사용 중인 토큰이 없습니다.</p>`}</main>`;
}

function render() {
  document.documentElement.dataset.marketRole = currentRole();
  document.title = currentRole() === 'seller' ? '판매자 작업대 · Agent Market' : '매물 찾기 · Agent Market';
  const pages = { home, browse, sell, 'review-listing': reviewListing, buy, 'review-request': reviewRequest, results, detail, mine, 'seller-opportunities': sellerOpportunities, verify: verifyListingPage,
    demand: demandPage, inquiries: inquiriesPage, 'seller-demand': sellerDemandPage, chat: chatPage, agent: agentPage };
  root.innerHTML = `${header()}
${state.notice ? `<div class="toast success" role="status">${esc(state.notice)}<button class="toast-close" aria-label="알림 닫기" data-dismiss-toast>×</button></div>` : ''}${state.error ? `<div class="toast error" role="alert">${esc(state.error)}<button class="toast-close" aria-label="알림 닫기" data-dismiss-toast>×</button></div>` : ''}${(pages[state.page] || home)()}${footer()}`;
  attach();
  const toastKey = state.error ? `error:${state.error}` : state.notice ? `notice:${state.notice}` : '';
  if (toastKey !== activeToastKey) {
    clearTimeout(toastTimer);
    activeToastKey = toastKey;
    if (toastKey) toastTimer = setTimeout(() => dismissToast(toastKey), state.error ? 7000 : 4000);
  }
}

function dismissToast(expectedKey = activeToastKey) {
  if (expectedKey !== activeToastKey) return;
  clearTimeout(toastTimer);
  activeToastKey = '';
  state.notice = '';
  state.error = '';
  root.querySelector('.toast')?.remove();
}

function showError(error) { if (window.AGENT_MARKET_WEB_AUTH && error.status === 401) { location.replace('/login'); return; } captureForms(); state.error = error.message || String(error); state.notice = ''; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
function getForm(form) {
  const raw = new FormData(form);
  return Object.fromEntries(raw.entries());
}
function captureForms() {
  const sell = root.querySelector('#sell-form');
  if (sell) {
    const values = getForm(sell); delete values.photo; delete values.action;
    state.listingDraft = { ...(state.listingDraft || {}), ...values };
  }
  const buy = root.querySelector('#buy-form');
  if (buy) {
    const values = getForm(buy); delete values.action;
    state.purchaseDraft = { ...(state.purchaseDraft || {}), ...values,
      conditionPreferences: [...buy.querySelectorAll('[name="conditionPreferences"]:checked')].map(item => item.value) };
  }
  const intent = root.querySelector('#intent-text');
  if (intent) state.intentText = intent.value;
  const demand = root.querySelector('#demand-form');
  if (demand && !demand.querySelector('fieldset:disabled') && state.selectedDemand) {
    const values = getForm(demand); delete values.action;
    state.demandFormDraft = { ...(state.demandFormDraft || state.selectedDemand), ...values,
      conditionPreferences: [...demand.querySelectorAll('[name="conditionPreferences"]:checked')].map(item => item.value) };
  }
}
function attach() {
  root.querySelector('[data-dismiss-toast]')?.addEventListener('click', () => dismissToast());
  root.querySelector('[data-logout]')?.addEventListener('click', async () => { try { await api.logout(); location.assign('/login'); } catch (error) { showError(error); } });
  root.querySelector('#include-samples')?.addEventListener('change', async event => {
    const previous = state.showSamples;
    state.showSamples = event.currentTarget.checked;
    if (state.showSamples) state.examplesOnly = false;
    try {
      await refresh();
      if (state.page === 'results' && state.purchaseDraft?.status === 'CONFIRMED') {
        state.results = await api.search(state.purchaseDraft.id, state.showSamples);
      }
      render();
    } catch (error) { state.showSamples = previous; showError(error); }
  });
  root.querySelector('[data-refresh-results]')?.addEventListener('click', async () => {
    if (state.purchaseDraft?.status !== 'CONFIRMED') return;
    try {
      const results = await api.search(state.purchaseDraft.id, state.showSamples);
      await refresh();
      navigate('results', { results });
      state.notice = '현재 판매 정보로 다시 검색했습니다.'; render();
    } catch (error) { showError(error); }
  });
  root.querySelector('[data-copy-sell-link]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(new URL('/sell', location.origin).href); state.notice = '판매자 등록 안내 링크를 복사했습니다.'; render(); }
    catch { showError(new Error('링크 복사에 실패했습니다. 주소창에서 /sell 주소를 복사해 주세요.')); }
  });
  root.querySelector('[data-remove-photo]')?.addEventListener('click', () => {
    captureForms(); state.listingDraft = { ...(state.listingDraft || {}), images: [] }; render();
  });
  root.querySelector('#listing-advice-button')?.addEventListener('click', async () => {
    const form = root.querySelector('#sell-form'); const data = getForm(form);
    try {
      state.adviceIncludeSamples = root.querySelector('#advice-include-samples')?.checked || false;
      state.listingAdvice = await api.listingAdvice({ category: data.category, model: data.model,
        storageGb: data.storageGb, condition: data.condition, priceKrw: data.priceKrw,
        hasPhoto: Boolean(form.elements.photo.files?.length || state.listingDraft?.images?.length),
        hasDescription: Boolean(data.description?.trim()), hasBatteryDetails: /배터리|battery/i.test(data.description || '') }, state.adviceIncludeSamples);
      const photo = form.elements.photo.files?.[0];
      if (photo) state.listingDraft = { ...(state.listingDraft || {}), images: [await prepareListingPhoto(photo)] };
      captureForms(); render(); root.querySelector('.advice-box')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) { showError(error); }
  });
  root.querySelector('#sell-form')?.addEventListener('input', () => {
    state.listingAdvice = null;
    root.querySelector('.advice-box')?.remove();
  });
  root.querySelectorAll('[data-switch-account]').forEach(button => button.addEventListener('click', async () => {
    if (button.dataset.switchAccount === currentRole()) return;
    state.browseOptions = initialBrowse;
    try { captureForms(); state.accountDrafts[currentRole()] = { listingDraft: state.listingDraft, purchaseDraft: state.purchaseDraft,
        intentText: state.intentText, demandFormDraft: state.demandFormDraft };
      if (state.demoAuth) switchDemoAccount(button.dataset.switchAccount);
      else { state.role = button.dataset.switchAccount; localStorage.setItem('agent-market-view-role', state.role); }
      const saved = state.accountDrafts[currentRole()] || {};
      state.listingDraft = saved.listingDraft || null; state.purchaseDraft = saved.purchaseDraft || null;
      state.intentText = saved.intentText || ''; state.demandFormDraft = saved.demandFormDraft || null;
      state.selectedDemand = null; state.issuedToken = null;
      state.sellerMatches = []; state.matchingListing = null; state.results = []; await refresh(); navigate('home');
      state.notice = `${button.dataset.switchAccount === 'seller' ? '판매자' : '구매자'} 화면으로 전환했습니다. 작성 중인 내용은 유지됩니다.`; render(); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-nav]').forEach(button => button.addEventListener('click', () => { captureForms();
    const target = button.dataset.nav;
    if (target === 'home' && currentRole() === 'buyer') {
      if (state.page !== 'browse' && state.page !== 'home') navigate('home');
      lookup(initialBrowse);
    } else navigate(target); }));
  root.querySelectorAll('[data-back-list]').forEach(button => button.addEventListener('click', () => {
    if (history.state?.page === 'detail' && history.length > 1) history.back();
    else navigate(button.dataset.fallback || 'browse');
  }));
  root.querySelectorAll('[data-new-listing]').forEach(button => button.addEventListener('click', () => {
    captureForms(); state.listingAdvice = null; state.adviceIncludeSamples = false;
    navigate('sell', { listingDraft: null });
  }));
  root.querySelectorAll('[data-new-purchase]').forEach(button => button.addEventListener('click', () => {
    captureForms(); navigate('buy', { purchaseDraft: null, intentText: '', results: [] });
  }));
  root.querySelector('[data-show-samples]')?.addEventListener('click', async () => {
    state.showSamples = true;
    state.examplesOnly = false;
    try { await refresh(); render(); } catch (error) { state.showSamples = false; showError(error); }
  });
  root.querySelectorAll('[data-title-count]').forEach(counter => {
    const title = counter.closest('.field')?.querySelector('input[name="title"]');
    title?.addEventListener('input', () => { counter.textContent = String(title.value.length); });
  });
  root.querySelectorAll('[data-budget]').forEach(button => button.addEventListener('click', () => {
    const budget = button.form.elements.maxBudgetKrw;
    budget.value = button.dataset.budget;
    budget.dispatchEvent(new Event('input'));
  }));
  root.querySelectorAll('input[name="priceKrw"], input[name="minBudgetKrw"], input[name="maxBudgetKrw"]').forEach(input => {
    input.addEventListener('input', () => {
      input.setCustomValidity(Number(input.value) > 100_000_000 ? '1억 원 이하로 입력해 주세요.' : '');
    });
  });
  root.querySelectorAll('[data-won-preview]').forEach(preview => {
    const price = preview.closest('.field')?.querySelector(`input[name="${preview.dataset.wonPreview}"]`);
    price?.addEventListener('input', () => { preview.textContent = wonPreview(price.value); });
  });
  attachDiscovery();
  root.querySelectorAll('[data-more-results]').forEach(button => button.addEventListener('click', () => {
    const key = button.dataset.moreResults;
    state.resultLimits ??= { matches: 6, needs: 6 };
    state.resultLimits[key] += 6;
    render();
  }));
  root.querySelectorAll('[data-detail]').forEach(button => button.addEventListener('click', async () => {
    try {
      const id = button.dataset.detail;
      const example = state.catalog.listings.find(item => item.isExample && item.id === id);
      const selected = example || await api.getListing(id);
      navigate('detail', { selected, selectedFrom: state.page });
    } catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => {
    if (state.purchaseDraft?.id) navigate('buy', { purchaseDraft: null, intentText: '', results: [] });
    const text = root.querySelector('#intent-text');
    text.value = button.dataset.example;
    text.focus();
  }));
  root.querySelector('#intent-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const naturalLanguageRequest = event.currentTarget.elements.naturalLanguageRequest.value.trim();
    state.intentText = naturalLanguageRequest;
    if (!naturalLanguageRequest) return showError(new Error('찾는 기기와 예산을 입력해 주세요.'));
    try {
      const id = state.purchaseDraft?.status === 'DRAFT' ? state.purchaseDraft.id : null;
      const saved = await api.savePurchaseRequest({ ...(id ? { id } : {}), naturalLanguageRequest });
      state.purchaseDraft = saved;
      await refresh(); navigate('buy');
      state.notice = '요청에서 확인된 조건을 채웠습니다. 부족한 내용은 직접 확인해 주세요.'; render();
    } catch (error) { showError(error); }
  });
  root.querySelector('#load-agent-listing')?.addEventListener('click', () => navigate('sell', { listingDraft: { source: 'AGENT', category: 'PHONE', brand: 'Apple', model: 'iPhone 15 Pro', storageGb: 256, condition: 'GOOD', title: 'iPhone 15 Pro 256GB 내추럴 티타늄', description: '사용감이 적고 정상 작동합니다. 정확한 배터리 상태는 확인이 필요합니다.', accessories: '박스, 충전 케이블', priceKrw: 890000, missingFields: ['batteryHealth'], nextQuestions: ['배터리 성능 수치를 확인할 수 있나요?'] } }));
  root.querySelector('#load-agent-request')?.addEventListener('click', () => navigate('buy', { purchaseDraft: { source: 'AGENT', category: 'TABLET', maxBudgetKrw: 1000000, modelQuery: '', storageGb: 128, conditionPreferences: [], missingFields: ['modelQuery'], nextQuestions: ['원하는 모델이나 모델군이 있나요?'] } }));
  root.querySelector('#sell-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const action = event.submitter?.value || 'review';
    const form = event.currentTarget;
    const data = getForm(form);
    const photo = form.elements.photo.files?.[0];
    try {
      const images = [...(state.listingDraft?.images || [])];
      if (photo) images[0] = await prepareListingPhoto(photo);
      const draft = { ...state.listingDraft, ...data, storageGb: data.storageGb ? Number(data.storageGb) : null,
        priceKrw: data.priceKrw ? Number(data.priceKrw) : null, images };
      delete draft.photo; delete draft.action;
      state.listingDraft = draft;
      const saved = await api.saveListingDraft(draft); state.listingDraft = saved; await refresh(); navigate(action === 'save' ? 'mine' : 'review-listing', { listingDraft: saved }); if (action === 'save') { state.notice = '판매 초안을 저장했습니다.'; render(); }
    }
    catch (error) { showError(error); }
  });
  root.querySelector('#publish-button')?.addEventListener('click', async () => { try { const listing = await api.publishListing(state.listingDraft.id); state.listingDraft = null; await refresh(); navigate(isDemo ? 'mine' : 'verify', { verificationListing: listing }); state.notice = isDemo ? '판매글이 게시되었습니다.' : '게시했습니다. 아래에서 실물 정보를 확인하면 구매자 검색에 표시됩니다.'; render(); } catch (error) { showError(error); } });
  root.querySelector('#buy-form')?.addEventListener('submit', async event => {
    event.preventDefault(); const action = event.submitter?.value || 'review'; const data = getForm(event.currentTarget);
    const draft = { ...state.purchaseDraft, ...data, maxBudgetKrw: data.maxBudgetKrw ? Number(data.maxBudgetKrw) : null,
      storageGb: data.storageGb ? Number(data.storageGb) : null,
      conditionPreferences: [...event.currentTarget.querySelectorAll('[name="conditionPreferences"]:checked')].map(x => x.value) };
    delete draft.action;
    state.purchaseDraft = draft;
    try { const saved = await api.savePurchaseRequest(draft); state.purchaseDraft = saved; await refresh(); navigate(action === 'save' ? 'buy' : 'review-request', { purchaseDraft: saved }); if (action === 'save') { state.notice = '구매 조건을 저장했습니다.'; render(); } }
    catch (error) { showError(error); }
  });
  root.querySelector('#search-button')?.addEventListener('click', async () => { try { const confirmed = state.purchaseDraft.status === 'CONFIRMED' ? state.purchaseDraft : await api.confirmPurchaseRequest(state.purchaseDraft.id); const results = await api.search(confirmed.id, state.showSamples); await refresh(); navigate('results', { purchaseDraft: confirmed, results }); } catch (error) { showError(error); } });
  root.querySelectorAll('[data-edit-draft]').forEach(button => button.addEventListener('click', () => {
    const draft = state.drafts.find(item => item.id === button.dataset.editDraft);
    state.listingAdvice = null; navigate('sell', { listingDraft: draft });
  }));
  root.querySelectorAll('[data-edit-request]').forEach(button => button.addEventListener('click', () => {
    const draft = state.purchaseRequests.find(item => item.id === button.dataset.editRequest);
    if (draft) navigate(draft.status === 'CONFIRMED' ? 'review-request' : 'buy', { purchaseDraft: draft, intentText: '', results: [] });
  }));
  root.querySelectorAll('[data-revise]').forEach(button => button.addEventListener('click', async () => { try {
    const draft = await api.startListingRevision(button.dataset.revise);
    state.listingAdvice = null; await refresh(); navigate('sell', { listingDraft: draft });
  } catch (error) { showError(error); } }));
  root.querySelectorAll('[data-verify-listing]').forEach(button => button.addEventListener('click', () => {
    const item = state.myListings.find(value => value.id === button.dataset.verifyListing);
    navigate('verify', { verificationListing: item });
  }));
  root.querySelector('#verify-listing-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const item = state.verificationListing;
    try {
      await api.verifyListing(item.id, { ownedBySeller: true, photosAreOfItem: true, conditionAccurate: true, availableForSale: true });
      state.verificationListing = null; await refresh(); navigate('mine');
      state.notice = '판매자 확인을 기록했습니다. 7일 뒤 판매 가능 여부를 다시 확인해 주세요.'; render();
    } catch (error) { showError(error); }
  });
  root.querySelectorAll('[data-deactivate]').forEach(button => button.addEventListener('click', async () => { if (!confirm('이 매물을 검색에서 제외할까요?')) return; try { await api.deactivateListing(button.dataset.deactivate); await refresh(); state.notice = '매물을 비활성화했습니다.'; render(); } catch (error) { showError(error); } }));
  root.querySelectorAll('[data-sold]').forEach(button => button.addEventListener('click', async () => { if (!confirm('판매 완료로 처리할까요? 이 매물은 다시 활성화할 수 없습니다.')) return; try { await api.markListingSold(button.dataset.sold); await refresh(); state.notice = '판매 완료로 처리해 검색에서 제외했습니다.'; render(); } catch (error) { showError(error); } }));
  root.querySelectorAll('[data-reactivate]').forEach(button => button.addEventListener('click', async () => { if (!confirm('이 매물을 다시 검색에 노출할까요?')) return; try { await api.reactivateListing(button.dataset.reactivate); await refresh(); state.notice = '매물을 다시 활성화했습니다.'; render(); } catch (error) { showError(error); } }));
  root.querySelector('[data-select-linked]')?.addEventListener('click', () => {
    navigate('demand', { selectedDemand: state.publicDemands.find(d => d.purchaseRequestId === state.purchaseDraft.id) });
  });
  root.querySelectorAll('[data-create-demand]').forEach(button => button.addEventListener('click', async () => { try { const demand = await api.createPublicDemandDraft(button.dataset.createDemand); await refresh(); navigate('demand', { selectedDemand: demand }); } catch (error) { showError(error); } }));
  root.querySelectorAll('[data-select-demand]').forEach(button => button.addEventListener('click', () => { state.selectedDemand = state.publicDemands.find(item => item.id === button.dataset.selectDemand); if (state.demandFormDraft?.id !== state.selectedDemand?.id) state.demandFormDraft = null; render(); root.querySelector('.demand-editor')?.scrollIntoView({ behavior: 'smooth' }); }));
  root.querySelector('#demand-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const data = getForm(event.currentTarget);
    const changes = { title: data.title, description: data.description || null, modelQuery: data.modelQuery || null,
      minBudgetKrw: data.minBudgetKrw ? Number(data.minBudgetKrw) : null,
      maxBudgetKrw: data.maxBudgetKrw ? Number(data.maxBudgetKrw) : null,
      storageGb: data.storageGb ? Number(data.storageGb) : null,
      expiresAt: data.expiresAt ? new Date(`${data.expiresAt}T23:59:59`).toISOString() : null,
      conditionPreferences: [...event.currentTarget.querySelectorAll('[name="conditionPreferences"]:checked')].map(x => x.value) };
    try {
      let selectedDemand = await api.updatePublicDemand(state.selectedDemand.id, changes);
      if (event.submitter?.value === 'publish') selectedDemand = await api.changePublicDemandStatus(selectedDemand.id, 'publish');
      await refresh(); state.selectedDemand = selectedDemand; state.demandFormDraft = null;
      state.notice = event.submitter?.value === 'publish' ? '구매 수요를 공개했습니다.' : '공개 내용을 저장했습니다.'; render();
    }
    catch (error) { showError(error); }
  });
  root.querySelectorAll('[data-demand-action]').forEach(button => button.addEventListener('click', async () => {
    try { const updated = await api.changePublicDemandStatus(button.dataset.demandId, button.dataset.demandAction);
      if (state.selectedDemand?.id === updated.id) { state.selectedDemand = updated; state.demandFormDraft = null; }
      await refresh();
      state.notice = updated.status === 'CLOSED' ? '구해요가 종료되어 새 매칭 알림이 중단됩니다. 비공개 조건으로는 계속 검색할 수 있어요.' : '공개 상태를 변경했습니다.';
      render(); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-find-demand]').forEach(button => button.addEventListener('click', async () => {
    try { const listing = state.myListings.find(item => item.id === button.dataset.findDemand); const sellerMatches = await api.matchingPublicDemands(listing.id); navigate('seller-demand', { matchingListing: listing, sellerMatches }); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-connect]').forEach(button => button.addEventListener('click', async () => {
    try { await api.createConnectionRequest(button.dataset.connect, state.matchingListing.id); await refresh(); state.notice = '구매자에게 연결을 요청했습니다.'; render(); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-connection-action]').forEach(button => button.addEventListener('click', async () => {
    try { await api.respondConnectionRequest(button.dataset.connectionId, button.dataset.connectionAction); await refresh(); state.notice = '연결 요청을 처리했습니다.'; render(); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-open-chat]').forEach(button => button.addEventListener('click', async () => {
    try {
      const connection = state.connections.find(item => item.id === button.dataset.openChat);
      const chatMessages = await api.listConnectionMessages(connection.id);
      navigate('chat', { chatConnection: connection, chatMessages });
    } catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-create-inquiry]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const inquiry = await api.createListingInquiry(button.dataset.createInquiry);
      await refresh();
      if (inquiry.status === 'ACCEPTED') {
        const chatMessages = await api.listInquiryMessages(inquiry.id);
        navigate('chat', { chatConnection: { ...inquiry, kind: 'INQUIRY' }, chatMessages });
      } else {
        navigate('inquiries');
        state.notice = '판매자에게 문의 요청을 보냈어요. 수락되면 대화할 수 있어요.'; render();
      }
    } catch (error) { button.disabled = false; showError(error); }
  }));
  root.querySelectorAll('[data-inquiry-action]').forEach(button => button.addEventListener('click', async () => {
    try { await api.respondListingInquiry(button.dataset.inquiryId, button.dataset.inquiryAction); await refresh(); render(); }
    catch (error) { showError(error); }
  }));
  root.querySelectorAll('[data-open-inquiry]').forEach(button => button.addEventListener('click', async () => {
    try {
      const inquiry = state.inquiries.find(item => item.id === button.dataset.openInquiry);
      const chatMessages = await api.listInquiryMessages(inquiry.id);
      navigate('chat', { chatConnection: { ...inquiry, kind: 'INQUIRY' }, chatMessages });
    } catch (error) { showError(error); }
  }));
  root.querySelector('[data-refresh-inquiries]')?.addEventListener('click', async () => {
    try { state.inquiries = await api.listListingInquiries(); render(); } catch (error) { showError(error); }
  });
  const loadChat = () => state.chatConnection?.kind === 'INQUIRY'
    ? api.listInquiryMessages(state.chatConnection.id) : api.listConnectionMessages(state.chatConnection.id);
  root.querySelector('[data-refresh-chat]')?.addEventListener('click', async () => {
    try { state.chatMessages = await loadChat(); render(); } catch (error) { showError(error); }
  });
  root.querySelector('#chat-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const message = event.currentTarget.elements.message.value.trim();
    try {
      if (state.chatConnection.kind === 'INQUIRY') await api.sendInquiryMessage(state.chatConnection.id, message);
      else await api.sendConnectionMessage(state.chatConnection.id, message);
      state.chatMessages = await loadChat();
      render(); root.querySelector('.chat-thread')?.scrollTo({ top: 999999 });
    } catch (error) { showError(error); }
  });
  root.querySelectorAll('[data-read-notification]').forEach(button => button.addEventListener('click', async () => {
    try { await api.markNotificationRead(button.dataset.readNotification); await refresh(); render(); }
    catch (error) { showError(error); }
  }));
  root.querySelector('#token-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const details = { name: form.elements.name.value,
      expiresInDays: Number(form.elements.expiresInDays.value),
      scopes: ['read', ...[...form.querySelectorAll('[name="scopes"]:checked')].map(item => item.value)] };
    try { const issued = await api.issueAgentToken(details); state.issuedToken = issued.token; await refresh(); state.notice = '토큰을 발급했습니다. 지금 복사해 주세요.'; render(); }
    catch (error) { showError(error); }
  });
  root.querySelector('#copy-mcp-url')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(mcpUrl()); state.notice = 'MCP 서버 주소를 복사했습니다.'; render(); }
    catch { showError(new Error('주소를 복사할 수 없습니다. 표시된 주소를 직접 선택해 복사해 주세요.')); }
  });
  root.querySelector('#copy-token')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(state.issuedToken); state.notice = '토큰을 복사했습니다.'; render(); }
    catch { showError(new Error('복사할 수 없습니다. 토큰을 직접 선택해 복사해 주세요.')); }
  });
  root.querySelectorAll('[data-revoke-token]').forEach(button => button.addEventListener('click', async () => {
    if (!confirm('이 토큰을 폐기할까요? 연결된 Agent는 즉시 사용할 수 없게 됩니다.')) return;
    try { await api.revokeAgentToken(button.dataset.revokeToken); state.issuedToken = null; await refresh(); state.notice = '토큰을 폐기했습니다.'; render(); }
    catch (error) { showError(error); }
  }));
}

async function refresh() {
  lookupVersion++;
  [state.catalog, state.myListings, state.drafts, state.purchaseRequests, state.publicDemands, state.connections, state.inquiries, state.notifications, state.tokens] = await Promise.all([
    readPage(state.browseOptions, state.showSamples, 0, state.examplesOnly), api.listMyListings(), api.listMyDrafts(), api.listMyPurchaseRequests(),
    api.listMyPublicDemands(), api.listConnections(), api.listListingInquiries(), api.listNotifications(), api.listAgentTokens(),
  ]);
}

try {
  if (window.AGENT_MARKET_WEB_AUTH) {
    state.webSession = await api.webSession();
    state.guest = !state.webSession?.authenticated;
  }
  if (state.guest) {
    state.examplesOnly = true;
    state.catalog = await readPage(initialBrowse, false, 0, true);
  } else {
    state.demoAuth = (await api.authMode()) === 'demo';
    state.showSamples = state.demoAuth || new URLSearchParams(location.search).get('samples') === '1';
    state.role = localStorage.getItem('agent-market-view-role') === 'seller' ? 'seller' : 'buyer';
    await refresh();
    // Never replace an empty filtered search with examples. Only choose a
    // starting catalog when the entire verified marketplace is empty.
    if (state.webSession?.authenticated && !localLab && !state.showSamples && !state.catalog.total) {
      state.examplesOnly = true;
      state.catalog = await readPage(initialBrowse, false, 0, true);
    }
    state.page = ({ '#browse': 'browse', '#sell': 'sell', '#buy': 'buy', '#mine': 'mine', '#seller-opportunities': 'seller-opportunities', '#demand': 'demand', '#inquiries': 'inquiries', '#agent': 'agent' })[location.hash] || 'home';
  }
  history.replaceState({ page: state.page, scrollY: window.scrollY }, '', location.href);
  window.addEventListener('popstate', event => {
    captureForms();
    const page = event.state?.page || 'home';
    state.page = state.guest && !['home', 'browse', 'detail'].includes(page) ? 'home' : page;
    state.error = ''; state.notice = '';
    render(); requestAnimationFrame(() => window.scrollTo({ top: event.state?.scrollY || 0, behavior: 'instant' }));
  });
  render();
}
catch (error) { if (window.AGENT_MARKET_WEB_AUTH && error.status === 401) location.replace('/login'); else { state.error = `매물을 불러오지 못했습니다. ${error.message}`; render(); } }
