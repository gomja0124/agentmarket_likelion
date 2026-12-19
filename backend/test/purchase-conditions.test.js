import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePurchaseRequest } from '../server/validation.js';

const context = { userId: 'buyer', actorType: 'AGENT', now: '2026-10-04T00:00:00Z', id: 'request' };
const parse = (payload, existing) => normalizePurchaseRequest(payload, { ...context, existing });

test('minimal Korean intent becomes a private draft without invented optional values', () => {
  const value = parse({ naturalLanguageRequest: '100만 원 이하 태블릿 찾아줘' });
  assert.equal(value.category, 'TABLET');
  assert.equal(value.maxBudgetKrw, 1000000);
  assert.equal(value.modelQuery, null);
  assert.equal(value.storageGb, null);
  assert.deepEqual(value.conditionPreferences, []);
  assert.deepEqual(value.missingFields, []);
  assert.equal(value.status, 'DRAFT');
});

test('model, decimal KRW budget and TB storage are extracted', () => {
  const value = parse({ naturalLanguageRequest: '아이패드 프로 99.5만원 이하 1TB 이상 양호한 제품' });
  assert.equal(value.category, 'TABLET');
  assert.equal(value.modelQuery, 'iPad Pro');
  assert.equal(value.maxBudgetKrw, 995000);
  assert.equal(value.storageGb, 1024);
  assert.deepEqual(value.conditionPreferences, ['GOOD']);
  assert.equal(parse({ naturalLanguageRequest: '휴대폰 600,000원 미만' }).maxBudgetKrw, 599999);
});

test('presentation wording extracts Galaxy S23, 256GB, 480000원 이하 and 좋음', () => {
  const value = parse({ naturalLanguageRequest: '시연용 포함해서 핸드폰 Galaxy S23 256GB 상태 좋음 480000원 이하 찾아줘' });
  assert.equal(value.category, 'PHONE');
  assert.equal(value.modelQuery, 'Galaxy S23');
  assert.equal(value.storageGb, 256);
  assert.equal(value.maxBudgetKrw, 480000);
  assert.deepEqual(value.conditionPreferences, ['GOOD']);
  assert.deepEqual(value.missingFields, []);
});

test('ambiguous budgets and unsupported bounds produce questions rather than guesses', () => {
  for (const input of ['저렴한 태블릿', '태블릿 50만원 정도', '태블릿 예산 50만원 이상', '태블릿 50만원 이하 또는 80만원 이하']) {
    const value = parse({ naturalLanguageRequest: input });
    assert.equal(value.maxBudgetKrw, null, input);
    assert.ok(value.missingFields.includes('maxBudgetKrw'));
    assert.ok(value.nextQuestions.length);
  }
  const value = parse({ naturalLanguageRequest: '태블릿 100만원 이하 128GB 이하' });
  assert.equal(value.storageGb, null);
  assert.ok(value.missingFields.includes('storageGb'));
});

test('multiple categories, models, capacities and negated terms are not silently selected', () => {
  const value = parse({ naturalLanguageRequest: '아이폰 또는 아이패드 100만원 이하 128GB 또는 256GB' });
  assert.equal(value.category, null);
  assert.equal(value.modelQuery, null);
  assert.equal(value.storageGb, null);
  const negated = parse({ naturalLanguageRequest: '아이패드 말고 태블릿 100만원 이하' });
  assert.equal(negated.modelQuery, null);
});

test('a draft cannot silently invert a lower price or an upper storage limit', () => {
  const request = naturalLanguageRequest => parse({ naturalLanguageRequest });
  const value = request('최대 50만원, 최소 용량 200GB 아이폰 사용감이 많지 않은 제품');
  assert.equal(value.maxBudgetKrw, 500000);
  assert.equal(value.storageGb, 200);
  assert.deepEqual(value.conditionPreferences, ['LIKE_NEW', 'GOOD']);
  const cleared = parse({ naturalLanguageRequest: '사용감은 상관없어' }, value);
  assert.deepEqual(cleared.conditionPreferences, []);
  assert.equal(cleared.storageGb, 200);
  for (const phrase of ['최대 128GB', '128기가까지', '딱 128GB', '128기가만']) {
    const result = request('아이패드 ' + phrase);
    assert.equal(result.storageGb, null);
    assert.ok(result.missingFields.includes('storageGb'));
  }
  for (const phrase of ['최소 50만원', '예산 50만원부터', '최소 50만 이하']) {
    assert.equal(request('아이폰 ' + phrase).maxBudgetKrw, null);
  }
});

test('known constraints can complete intent and concrete conflicts are surfaced', () => {
  const value = parse({ naturalLanguageRequest: '저렴한 태블릿', knownConstraints: { maxBudgetKrw: 500000 } });
  assert.equal(value.maxBudgetKrw, 500000);
  assert.deepEqual(value.missingFields, []);
  const conflict = parse({ naturalLanguageRequest: '태블릿 100만원 이하', knownConstraints: { maxBudgetKrw: 800000 } });
  assert.equal(conflict.maxBudgetKrw, null);
  assert.ok(conflict.missingFields.includes('maxBudgetKrw'));
  assert.throws(() => parse({ knownConstraints: { category: 'PHONE' }, category: 'TABLET' }), /충돌/);
});

test('invalid inputs keep validation errors even when they conflict with text', () => {
  for (const payload of [
    { naturalLanguageRequest: 123 },
    { knownConstraints: [] },
    { knownConstraints: { status: 'CONFIRMED' } },
    { naturalLanguageRequest: '100만원 이하', maxBudgetKrw: 'bad' },
    { naturalLanguageRequest: '태블릿', knownConstraints: { category: 'LAPTOP' } },
  ]) assert.throws(() => parse(payload), error => error.code === 'VALIDATION_ERROR');
});

test('structured clients stay compatible and natural-language patches preserve unrelated fields', () => {
  const existing = parse({ category: 'PHONE', maxBudgetKrw: 500000, modelQuery: 'Galaxy S23' });
  const value = parse({ naturalLanguageRequest: '256GB 이상' }, { ...existing, status: 'CONFIRMED' });
  assert.equal(value.category, 'PHONE');
  assert.equal(value.maxBudgetKrw, 500000);
  assert.equal(value.modelQuery, 'Galaxy S23');
  assert.equal(value.storageGb, 256);
  assert.equal(value.status, 'DRAFT');
  assert.equal(value.nextQuestions.length, 1);
  assert.match(value.nextQuestions[0], /제품 상태/);
});

test('MCP can repeat a model in English without dropping the equivalent Korean constraint', () => {
  const naturalLanguageRequest = '아이폰15프로 80만원 이하 찾아줘';
  const query = modelQuery => parse({ naturalLanguageRequest, knownConstraints: { modelQuery } });
  assert.equal(query('iPhone 15 Pro').modelQuery, 'iPhone 15 Pro');
  assert.equal(query('아이폰 15 프로').modelQuery, '아이폰 15 프로');
  assert.equal(query('iPhone 15 Pro Max').modelQuery, null);
});

test('low-wear requests keep their meaning with Korean particles and predicates', () => {
  for (const wording of ['사용감은 없을수록 좋아', '사용감이 없는', '사용감 없는', '사용감 없어야 해',
    '사용감 없음', '사용감 적은', '사용감은 적을수록 좋아', '사용감이 거의 없는', '사용감이 별로 없는']) {
    const value = parse({ naturalLanguageRequest: `256기가 이상 태블릿 ${wording}` });
    assert.equal(value.category, 'TABLET', wording);
    assert.equal(value.storageGb, 256, wording);
    assert.deepEqual(value.conditionPreferences, ['LIKE_NEW', 'GOOD'], wording);
    assert.ok(!value.missingFields.includes('conditionPreferences'), wording);
  }
  for (const wording of ['사용감 있음', '사용감이 있는', '사용감 많은', 'fair']) {
    assert.deepEqual(parse({ naturalLanguageRequest: `태블릿 ${wording}` }).conditionPreferences, ['FAIR'], wording);
  }
  for (const wording of ['사용감 확인', '사용감 없는 제품과 사용감 있는 제품']) {
    const value = parse({ naturalLanguageRequest: `태블릿 ${wording}` });
    assert.deepEqual(value.conditionPreferences, [], wording);
    assert.ok(value.missingFields.includes('conditionPreferences'), wording);
  }
});
