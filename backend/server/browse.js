import { structurePurchaseConditions } from './purchase-conditions.js';
import { matchesModel, modelTokens } from './model-matching.js';
import { validationError } from './errors.js';
import { amounts, bound, capacities, normalizeWear } from './search-language.js';

const states = { LIKE_NEW: '거의 새것', GOOD: '좋음', FAIR: '사용감 있음' };
const devices = { PHONE: '스마트폰', TABLET: '태블릿' };
const accessories = [
  ['박스', /박스|상자|풀박|box/i], ['케이스', /케이스|case/i],
  ['케이블', /케이블|cable/i], ['충전기', /충전기|어댑터|charger/i],
  ['애플펜슬', /애플\s*펜슬|apple\s*pencil/i], ['S펜', /[s에]스?\s*펜|s\s*pen/i],
];
export const batteryPattern = /배터리\s*(?:(?:성능|효율|건강|최대치)\s*){0,2}(\d{1,3})\s*%/i;
const battery = item => {
  const value = Number(item.description?.match(batteryPattern)?.[1]);
  return value > 0 && value <= 100 ? value : null;
};
const included = (item, pattern) => pattern.test(item.accessories || '') &&
  !/없음|미포함|제외|분실/.test(item.accessories);
const hasPen = item => included(item, /펜|pencil|\bpen\b/i);
const byPrice = (a, b) => a.priceKrw - b.priceKrw || b.storageGb - a.storageGb || a.model?.localeCompare(b.model || '') || a.id.localeCompare(b.id);

// Round-robin by model: show one affordable option per model first, without
// discarding competing offers. A named single model remains in price order.
function compareModels(sorted) {
  const groups = new Map();
  for (const item of sorted) {
    const key = modelTokens(item.model).join(' ') || item.model;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const rounds = [];
  for (const group of groups.values()) group.forEach((item, i) => (rounds[i] ??= []).push(item));
  return { ordered: rounds.flatMap(round => round.sort(byPrice)), modelCount: groups.size };
}

// This is a read of public inventory. It never creates or confirms a saved
// PurchaseRequest. An absent budget is genuinely unbounded.
export function browseInventory(inventory, options = {}) {
  const { query = '', category = 'ALL', offset = 0, limit = 6, sort = 'compare' } = options;
  if (typeof query !== 'string' || query.length > 200 || !['ALL', 'PHONE', 'TABLET'].includes(category) ||
      !['compare', 'price'].includes(sort) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 24) throw validationError('검색어 또는 표시 범위를 확인해 주세요.');
  const empty = message => ({ total: 0, modelCount: 0, listings: [], filters: [], nextOffset: null, message });
  const text = normalizeWear(query.normalize('NFKC')).trim().replace(/\s+/g, ' ')
    .replace(/(\d)\s*기가바이트/g, '$1GB')
    .replace(/(배터리\s*(?:성능|효율)?\s*(?:최대|최소|적어도|딱|정확히)?\s*\d{1,3})\s*(?:퍼센트|프로|퍼|(?=이상|이하|미만|초과|$))/g, '$1%')
    .replace(/(^|\s)(32|64|128|256|512|1024|2048)(?=\s*(?:이상|이하|미만|초과|짜리|$))/g, '$1$2GB');
  if (/노트북|맥북|워치|이어폰|헤드폰|에어팟|데스크톱|카메라만|laptop/i.test(text)) {
    return empty('지금은 스마트폰과 태블릿만 찾을 수 있어요.');
  }
  if (/제외|않|without|\bnot\b|미포함|말고|빼고|아닌|아니고|싫|또는|혹은|거나|말아|미개봉|새제품|(?:박스|상자|케이스|펜슬|펜|케이블|충전기|어댑터)\s*(?:이|가|은|는|도)?\s*없/.test(text)) {
    return empty('어느 기기와 구성품을 원하시나요? 원하는 조건을 한 가지씩 적어 주세요.');
  }
  if (/보다\s*(?:더|싸|저렴|싼|좋|비싼|비싸)/.test(text)) return empty('비교할 가격이나 조건을 구체적으로 알려 주세요.');
  if (/(?:삼성|갤\s*럭시|galaxy|samsung)/i.test(text) && /아이\s*(?:폰|패드)|iphone|ipad/i.test(text)) {
    return empty('두 브랜드를 함께 보려면 “스마트폰”이나 “태블릿”으로 검색해 주세요.');
  }
  const tests = [];
  const filters = [];
  const add = (label, test) => { filters.push(label); tests.push(test); };
  const cheap = /저렴|싼|최저가|낮은\s*가격|가성비|싸게|저가/.test(text);
  const priceFirst = options.sort === undefined ? cheap : sort === 'price';
  const money = amounts(text);
  if (money.length > 1 || ['conflict', '정도', '쯤'].includes(money[0]?.op)) return empty('가격은 “50만 원 이하”처럼 한 가지 기준으로 적어 주세요.');
  const storage = capacities(text);
  if (storage.length > 1 || storage[0]?.op === 'conflict') return empty('저장 용량은 한 가지로 적어 주세요. 예를 들어 “256GB 이상”처럼요.');
  // "배터리 상태 좋은" describes the battery, not the condition of the case.
  const batteryWords = /배터리\s*(?:성능|효율|상태|건강)?(?:이|가|은|는)?\s*(?:좋은걸로|좋은거|좋은것|좋은걸|좋은|좋아|좋|높은|높|괜찮은|괜찮|최상)/;
  const batteryFirst = batteryWords.test(text) && !batteryPattern.test(text);
  const penFirst = /필기|노트\s*정리/.test(text);
  const phoneText = text.replace(/(삼성|갤럭시|애플|samsung|galaxy)\s*폰/gi, '$1 스마트폰');
  const conditions = structurePurchaseConditions({ naturalLanguageRequest: phoneText.replace(batteryWords, '배터리') });
  const { category: kind, modelQuery, conditionPreferences } = conditions;
  if (conditions.missingFields.includes('category') || conditions.missingFields.includes('modelQuery')) {
    return empty('찾을 기기 종류나 모델을 하나만 알려 주세요.');
  }
  if (kind && category !== 'ALL' && kind !== category) return empty('검색어와 기기 종류가 달라요. 전체에서 다시 검색해 주세요.');
  const device = kind || (category === 'ALL' ? null : category);
  if (device) add(devices[device], item => item.category === device);
  const family = /시리즈|라인업|series/i.test(text);
  if (modelQuery) add(modelQuery + (family ? ' 시리즈' : ''), item => matchesModel(item.model, modelQuery, { family }));
  if (/삼성|갤\s*럭시|galaxy|samsung/i.test(text) && !modelQuery) add('삼성', item => /삼성|samsung|galaxy|갤럭시/i.test(item.brand + ' ' + item.model));
  if (/애플(?!\s*펜슬)|apple(?!\s*pencil)/i.test(text)) add('애플', item => /애플|apple|iphone|ipad|아이폰|아이패드/i.test(item.brand + ' ' + item.model));

  if (money.length) {
    const { value: amount, op = '이하' } = money[0];
    const value = Math.round(amount);
    if (!Number.isSafeInteger(value) || value < 1) return empty('금액을 다시 확인해 주세요.');
    const label = value.toLocaleString('ko-KR') + '원';
    if (op === '대') {
      const width = 10 ** (String(value).length - 1);
      if (value % width !== 0) return empty('가격 범위를 “50만 원 이하”처럼 적어 주세요.');
      add(label + '대', item => item.priceKrw >= value && item.priceKrw < value + width);
    } else add(label + ' ' + op, item => compare(item.priceKrw, value, op));
  }
  if (storage.length) {
    const { value: gb, op = '이상' } = storage[0];
    if (!Number.isSafeInteger(gb) || gb < 1) return empty('저장 용량을 GB 단위로 확인해 주세요.');
    const label = gb % 1024 === 0 ? gb / 1024 + 'TB' : gb + 'GB';
    add(label + ' ' + op, item => compare(item.storageGb, gb, op));
  }
  if (conditionPreferences?.length) {
    add(conditionPreferences.map(key => states[key]).join(' / '), item => conditionPreferences.includes(item.condition));
  } else if (conditions.missingFields.includes('conditionPreferences') && /사용감/.test(text)) {
    return empty('원하는 상태가 “사용감이 적은 제품”인가요, “사용감 있는 제품”인가요?');
  } else if (/새것|새\s*거\s*같|최상급|S급/i.test(text)) add(states.LIKE_NEW, item => item.condition === 'LIKE_NEW');
  else if (conditions.missingFields.includes('conditionPreferences')) {
    return empty('상태는 “거의 새것”, “좋음”, “사용감 있음” 중 하나로 적어 주세요.');
  }
  for (const [label, pattern] of accessories) {
    if (pattern.test(text)) add(label + ' 포함', item => included(item, pattern));
  }
  if (/본체\s*만|단품/.test(text)) add('본체만', item => /^(?:본체\s*만|단품)$/.test(item.accessories?.trim()));
  if (/펜|펜슬/.test(text) && !accessories.slice(4).some(([, pattern]) => pattern.test(text))) {
    add('펜 포함', hasPen);
  }
  if (batteryFirst) {
    add('배터리 수치 확인 가능', item => battery(item) != null);
  } else if (/배터리/.test(text)) {
    const match = text.match(/배터리\s*(?:(?:성능|효율|최대치|건강|최대|최소|적어도|딱|정확히)\s*)*(\d{1,3})\s*%\s*(이상|이하|미만|초과|부터|까지)?/);
    const op = match && (bound(text, match.index + match[0].indexOf(match[1]), match[2]) || '이상');
    if (!match || +match[1] < 1 || +match[1] > 100 || op === 'conflict') return empty('배터리는 “배터리 90% 이상”처럼 적어 주세요.');
    add('배터리 ' + match[1] + '% ' + op, item => compare(battery(item), +match[1], op));
  }
  if (text && filters.length === (device && !kind ? 1 : 0) && !cheap && !penFirst) {
    // Retain literal searches for unrecognised product names and title fragments.
    add(text, item => [item.title, item.model, item.brand].some(v => v?.toLowerCase().includes(text.toLowerCase())));
  }
  const sorted = inventory.filter(item => item.status === 'ACTIVE' && tests.every(test => test(item))).sort(byPrice);
  const { ordered, modelCount } = compareModels(sorted);
  const priority = batteryFirst ? 'battery' : penFirst ? 'pen' : null;
  if (!sorted.length && batteryFirst) {
    const retryQuery = text.replace(batteryWords, '').trim();
    const retry = filters.slice(0, -1).join(' · ').replace(/^삼성$/, '갤럭시');
    return { ...empty((retry ? retry + ' 중 ' : '') + '배터리 수치를 확인할 수 있는 매물이 없어요.'), filters, retryQuery };
  }
  const order = priceFirst ? 'price' : priority || (modelCount <= 1 ? 'price' : 'compare');
  let ranked = order === 'compare' ? ordered : sorted;
  if (order === 'battery') ranked.sort((a, b) => battery(b) - battery(a) || byPrice(a, b));
  if (order === 'pen') ranked.sort((a, b) => Number(hasPen(b)) - Number(hasPen(a)) || byPrice(a, b));
  const page = ranked.slice(offset, offset + limit);
  const color = text.match(/파란색?|푸른색?|빨간색?|노란색?|초록색?|보라색?|검은색?|검정색?|흰색|하얀색?|블랙|화이트|블루|핑크|실버|네이비|그린|퍼플|그레이|베이지|골드|색상/)?.[0];
  const ignored = [color, /지역|직거래|택배/.test(text) && '거래 방식·지역',
    /와이파이|셀룰러|wifi|5g/i.test(text) && '통신 방식', /게임용/.test(text) && '게임 성능',
    /보증|수리|자급제/.test(text) && '보증·수리·개통 정보'].filter(Boolean);
  const message = ignored.length ? ignored.join(', ') + ' 여부는 확인할 수 없어 표시된 조건만 적용했어요.' :
    !sorted.length ? '' :
    order === 'pen' ? '필기용으로 펜이 포함된 매물부터 보여 드려요. 펜 호환 여부는 별도로 확인해 주세요.' :
    order === 'battery' ? '설명에 적힌 배터리 성능이 높은 순서예요. 사용 시간은 다를 수 있어요.' : '';
  return { listings: page, filters, message, total: sorted.length, modelCount, order, priority,
    nextOffset: offset + page.length < sorted.length ? offset + page.length : null };
}

function compare(actual, target, operator) {
  if (!Number.isFinite(actual)) return false;
  switch (operator) {
    case '정확히': return actual === target;
    case '이상': return actual >= target;
    case '초과': return actual > target;
    case '미만': return actual < target;
    case '이하': return actual <= target;
    default: return false;
  }
}
