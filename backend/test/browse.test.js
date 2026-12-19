import test from 'node:test';
import assert from 'node:assert/strict';
import { browseInventory } from '../server/browse.js';

const phone = { category: 'PHONE', status: 'ACTIVE', condition: 'GOOD', storageGb: 256, brand: 'Apple' };
const rows = [
  { ...phone, id: 'a', model: 'iPhone 15', priceKrw: 450000, condition: 'FAIR', accessories: '본체만' },
  { ...phone, id: 'b', model: '아이폰 15', priceKrw: 470000, accessories: '박스 없음' },
  { ...phone, id: 'c', model: 'iPhone 15 Pro', priceKrw: 600000, accessories: '박스, 케이블', description: '배터리 성능 최대치 90%' },
  { ...phone, id: 'd', model: 'iPhone 15 Pro Max', priceKrw: 690000, storageGb: 512, description: '배터리 85%' },
  { ...phone, id: 'e', model: 'iPhone 14', priceKrw: 250000, status: 'INACTIVE' },
];
const search = (query, options) => browseInventory(rows, { query, ...options });
const ids = (query, options) => search(query, options).listings.map(v => v.id).join('');

test('broad searches compare models, explicit price sort and exact names keep all offers', () => {
  assert.equal(ids('아이폰'), 'acdb');
  assert.equal(ids('아이폰 15'), 'ab');
  assert.equal(ids('아이폰15 시리즈'), 'acdb');
  assert.equal(ids('아이폰15프로'), 'c');
  assert.equal(ids('아이폰 프로'), 'cd');
  assert.equal(ids('가장 싼 폰'), 'abcd');
  assert.equal(ids('가장 싼 폰', { sort: 'compare' }), 'acdb');
  assert.equal(ids('아이폰', { sort: 'price', limit: 2, offset: 2 }), 'cd');
  assert.equal(search('폰', { offset: 4 }).nextOffset, null);
});

test('condition, battery and included items need affirmative evidence', () => {
  assert.equal(ids('상태 괜찮은 아이폰'), 'bcd');
  assert.equal(ids('박스 있는 거'), 'c');
  assert.equal(ids('배터리 90% 이상인 폰'), 'c');
  assert.equal(ids('배터리 85퍼 이상'), 'cd');
  assert.equal(ids('배터리 상태 좋은 아이폰'), 'cd');
  assert.equal(search('배터리 좋은 폰').order, 'battery');
  assert.equal(search('배터리 좋은 폰', { sort: 'price' }).order, 'price');
  assert.equal(ids('본체만'), 'a');
  assert.equal(ids('256기가만'), 'acb');
  assert.equal(ids('256GB 초과'), 'd');
  assert.equal(ids('아이폰 256'), 'acdb');
  assert.equal(ids('1테라 이상 폰'), '');
});

test('asking for less wear never selects worn listings', () => {
  const tablet = { category: 'TABLET', status: 'ACTIVE', storageGb: 256, model: 'Galaxy Tab S8', brand: 'Samsung' };
  const listings = [
    { ...tablet, id: 'worn', condition: 'FAIR', priceKrw: 100000 },
    { ...tablet, id: 'good', condition: 'GOOD', priceKrw: 200000 },
    { ...tablet, id: 'new', condition: 'LIKE_NEW', priceKrw: 300000 },
    { ...tablet, id: 'small', storageGb: 128, condition: 'LIKE_NEW', priceKrw: 150000 },
  ];
  const result = browseInventory(listings, { query: '256기가 이상의 태블릿 가격은 상관없고 사용감은 없을수록 좋아' });
  assert.equal(result.total, 2);
  assert.deepEqual(result.listings.map(row => row.id), ['good', 'new']);
  assert.deepEqual(result.filters, ['태블릿', '256GB 이상', '거의 새것 / 좋음']);
  const unspecified = browseInventory(listings, { query: '태블릿 사용감 확인' });
  assert.equal(unspecified.total, 0);
  assert.match(unspecified.message, /상태/);
});

test('optional wear does not force a worn device and exclusions keep other filters', () => {
  for (const phrase of ['사용감은 무관', '사용감이 좀 있어도 돼', '사용감 상관없음', '상태는 상관없어']) {
    assert.equal(ids(phrase), 'acdb', phrase);
    assert.equal(ids('아이폰 15 ' + phrase), 'ab', phrase);
  }
  for (const phrase of ['사용감 있는 건 제외', '사용감 많지 않은', '사용감이 심하지 않은', '사용감이 덜한']) {
    assert.equal(ids('아이폰 15 ' + phrase), 'b', phrase);
  }
  assert.equal(ids('아이폰 15 사용감 있음'), 'a');
  assert.match(search('아이폰 사용감 있음 사용감 없음').message, /상태/);
  assert.equal(ids('케이블이 없는 아이폰'), '');
});

test('numeric bounds apply to their own fields, including equality and unknown battery', () => {
  for (const [query, expected] of [
    ['최소 47만원', 'bcd'], ['47만 이상', 'bcd'], ['47만원부터', 'bcd'], ['최대 47만 원', 'ab'],
    ['최대 용량 256GB', 'acb'], ['256기가까지', 'acb'], ['200GB 이상', 'acdb'],
    ['딱 69만원 256GB 이상', 'd'], ['최대 256GB 최소 47만원', 'bc'],
    ['배터리 최대 85%', 'd'], ['배터리 90% 미만', 'd'], ['최소 배터리 90%', 'c'],
    ['최대 1테라바이트', 'acdb'], ['최소 512GB', 'd'],
  ]) assert.equal(ids(query), expected, query);
  for (const query of ['최대 256GB 이상', '최소 60만원 이하', '배터리 최소 90% 이하']) {
    assert.equal(search(query).total, 0, query);
    assert.ok(search(query).message, query);
  }
});

test('boundaries for budgets, unknown products and unsupported conditions', () => {
  assert.equal(ids('47만원 미만'), 'a');
  assert.equal(ids('아이폰 47만 이하'), 'ab');
  assert.equal(ids('40만원대 아이폰'), 'ab');
  assert.equal(ids('아이폰 60만 원 이상'), 'cd');
  assert.equal(ids('아이폰 SE'), '');
  assert.equal(ids('없는모델', { category: 'PHONE' }), '');
  assert.match(search('검정 아이폰').message, /표시된 조건/);
  for (const query of ['아이폰 말고', '아이폰 15보다 싼 거', '갤럭시랑 아이폰', '상태 좋은 노트북', '128GB 또는 256GB', '배터리 130%인 폰']) {
    const result = search(query);
    assert.equal(result.total, 0, query);
    assert.ok(result.message, query);
  }
  for (const options of [{ offset: -1 }, { category: 'invalid' }, { limit: 25 }, { sort: 'none' }, { query: {} }]) {
    assert.throws(() => browseInventory(rows, options), error => error.code === 'VALIDATION_ERROR');
  }
});
