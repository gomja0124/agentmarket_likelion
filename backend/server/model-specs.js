import { catalog } from './model-catalog.js';

// Unlike a browse query, identifying hardware requires an exact match. Preserve
// unknown suffixes (e.g. FE+, 해외판) rather than silently picking a base model.
function key(model) {
  return (model || '').normalize('NFKC').toLowerCase()
    .replace(/\b(?:64|128|256|512)\s*gb\b|\b[12]\s*tb\b/g, '')
    .replace(/[\s()\-]/g, '')
    .replace(/^(?:apple|애플|samsung|삼성전자|삼성)/, '')
    .replace(/^아이폰/, 'iphone').replace(/^아이패드/, 'ipad')
    .replace(/^갤탭/, 'galaxytab').replace(/^갤럭시/, 'galaxy').replace(/탭/g, 'tab')
    .replace(/프로/g, 'pro').replace(/맥스/g, 'max').replace(/에어/g, 'air').replace(/미니/g, 'mini')
    .replace(/플러스|\+/g, 'plus').replace(/울트라/g, 'ultra')
    .replace(/폴드/g, 'fold').replace(/플립/g, 'flip')
    .replace(/^(s\d{2}|tabs\d)/, 'galaxy$1')
    .replace(/^(?:galaxy)?z?(fold|flip)(\d+)$/, 'galaxyz$1$2')
    .replace(/인치|inch/g, '').replace(/세대$/, '');
}

const index = new Map(catalog.map(spec => [key(spec.model), spec]));
for (const alias of ['ipadpro11m2', 'ipadpro112022', 'ipadpro114thgeneration']) {
  index.set(alias, index.get('ipadpro114'));
}

const exceptional = /교체|수리|파손|고장|불량|개조|사제|비정품|이상\s*있|작동\s*안|안\s*됨|침수|번인|하자|먹통|비공식|수명\s*저하|replaced|broken|defect/i;
const components = [
  [/배터리|밧데리|battery/i, ['battery']],
  [/카메라|렌즈|초점|camera/i, ['rearCamera']],
  [/액정|화면|패널|디스플레이|터치|display|screen/i, ['displayInches', 'coverInches', 'stylusSupport', 'maxRefreshHz']],
  [/충전\s*단자|포트|connector/i, ['connector']],
  [/메인보드|기판|칩셋|프로세서|cpu/i, ['chip']],
  [/펜슬|펜\s*인식|스타일러스|stylus/i, ['stylusSupport']],
];

// Derive on read for drafts and public offers alike. Never infer the actual
// capacity, battery health, accessories or working condition of a used unit.
export function modelDetails({ model, category, brand, title, description }) {
  const id = key(model);
  if (!id) return {};
  if (id === 'ipadpro11') return { specNote: '11인치 iPad Pro의 세대나 출시 연도를 확인해 주세요.' };
  const base = index.get(id);
  if (!base) return {};
  const apple = base.model.startsWith('i');
  const wrongBrand = brand && !(apple ? /^(apple|애플)$/i : /^(samsung|삼성|삼성전자)$/i).test(brand.trim());
  if ((category && category !== base.category) || wrongBrand) {
    return { specNote: '모델과 브랜드 또는 기기 종류가 일치하지 않습니다.' };
  }
  const modelSpecs = { ...base };
  const notes = [];
  const text = [title, description].filter(Boolean).join('\n');
  // Limit exception handling to the affected component. An unrelated scratch
  // or replaced screen protector should not invalidate the factory specs.
  for (const part of text.split(/[.!?。\n,]/)) {
    const detail = part.replace(/(?:보호\s*)?필름(?:을|만)?\s*교체|(?:수리|교체|침수|하자)(?:\s*이력)?(?:은|는|이|가)?\s*없/g, '');
    if (!exceptional.test(detail)) continue;
    for (const [pattern, fields] of components) {
      if (pattern.test(detail)) for (const field of fields) delete modelSpecs[field];
    }
    if (detail.trim()) notes.push('판매자 기재 사항을 우선 확인하세요. 관련 부품의 출고 사양을 현재 상태로 단정하지 마세요.');
  }
  if (/해외판|직구|미국판|중국판|일본판/.test(text) && base.weightNote) {
    delete modelSpecs.weightG;
    delete modelSpecs.weightNote;
    if (base.chip.includes('한국판')) delete modelSpecs.chip;
    notes.push('해외판의 세부 모델 번호 확인이 필요합니다.');
  }
  return { modelSpecs, ...(notes.length ? { specNote: [...new Set(notes)].join(' ') } : {}) };
}
