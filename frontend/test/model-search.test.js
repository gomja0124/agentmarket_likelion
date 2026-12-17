import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesBrowseQuery, matchesModel } from '../src/model-search.js';

test('한글 모델 별칭으로 영문 매물을 찾고 다른 세대는 제외한다', () => {
  const listing = { title: 'iPad Air 5 256GB · 스페이스 그레이', brand: 'Apple', model: 'iPad Air 5' };
  assert.equal(matchesBrowseQuery(listing, '아이패드 에어'), true);
  assert.equal(matchesBrowseQuery(listing, '아이패드 에어 5'), true);
  assert.equal(matchesBrowseQuery(listing, '아이패드 에어 4'), false);
  assert.equal(matchesModel('iPhone 15 Pro', '아이폰 1'), false);
});

test('모델 가족과 세부 모델의 한영 표기, 띄어쓰기를 구분한다', () => {
  assert.equal(matchesModel('Galaxy Tab S9 FE', '갤탭 S9FE'), true);
  assert.equal(matchesModel('Galaxy S24 Plus', 'GalaxyS24+'), true);
  assert.equal(matchesModel('iPad Air 5', '아이 패드에어 5세대'), true);
  assert.equal(matchesModel('iPhone 15 Pro Max', 'iphone15promax'), true);
  assert.equal(matchesModel('Galaxy S24 Ultra', '갤럭시 S24'), false);
});
