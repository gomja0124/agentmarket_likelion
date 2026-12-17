import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../server/model-catalog.js';
import { modelDetails } from '../server/model-specs.js';

const specs = (model, extra) => modelDetails({ model, ...extra }).modelSpecs;

test('every catalog entry maps unambiguously to a sourced manufacturer record', () => {
  assert.equal(new Set(catalog.map(item => item.model)).size, 24);
  for (const device of catalog) {
    const spec = specs(device.model);
    assert.deepEqual(spec, device);
    assert.ok(spec.chip && spec.displayInches && spec.rearCamera.mainMp && spec.year && spec.weightG);
    assert.equal(Object.keys(spec.battery).length, 1);
    assert.ok(spec.sourceUrls.length && spec.sourceUrls.every(url =>
      /^https:\/\/(?:support\.apple\.com|[a-z-]+\.samsung\.com)\//.test(url)));
    assert.ok(!('storageGb' in spec || 'condition' in spec || 'accessories' in spec));
  }
});

test('Korean names, generation and suffixes are resolved strictly', () => {
  assert.equal(specs('아이폰15프로맥스').weightG, 221);
  assert.equal(specs('Apple iPhone 15 128GB').chip, 'A16 Bionic');
  assert.equal(specs('갤럭시 S24+').displayInches, 6.7);
  assert.equal(specs('갤탭 S9 FE').chip, 'Exynos 1380');
  assert.equal(specs('아이패드 프로 11인치 4세대').chip, 'M2');
  assert.equal(specs('Z플립5').coverInches, 3.4);
  assert.equal(specs('S23').rearCamera.mainMp, 50);
  assert.match(modelDetails({ model: 'iPad Pro 11' }).specNote, /세대/);
  for (const model of ['아이폰', 'iPad Pro 11', '갤탭 S9 FE+', '아이폰 15 플러스', 'iPad Pro 11 3세대', 'S23 FE', 'iPhone 15 모조품']) {
    assert.equal(specs(model), undefined, model);
  }
  assert.equal(specs('iPhone 15', { category: 'TABLET' }), undefined);
  assert.equal(specs('갤럭시 S23', { brand: 'Apple' }), undefined);
});

test('seller exceptions suppress affected factory fields and do not mutate other listings', () => {
  const item = modelDetails({ model: 'iPhone 15', description: '배터리 사설 교체. 후면 카메라 고장' });
  assert.ok(item.specNote);
  assert.equal(item.modelSpecs.battery, undefined);
  assert.equal(item.modelSpecs.rearCamera, undefined);
  assert.equal(item.modelSpecs.chip, 'A16 Bionic');
  assert.equal(specs('iPhone 15').battery.maxVideoHours, 20);
  assert.equal(specs('갤럭시 S24', { title: '미국판 직구' }).chip, undefined);
  assert.equal(specs('iPad Air 5', { description: '화면 필름을 교체했습니다.' }).displayInches, 10.9);
  assert.equal(specs('iPad Air 5', { description: '액정 파손' }).displayInches, undefined);
});
