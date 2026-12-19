// Only bind a prefix to its own number. "딱 50만원, 256GB 이상" has two
// independent bounds. A conflict needs clarification, not a default direction.
const prefixOp = { 최소: '이상', 적어도: '이상', 최저: '이상', 최대: '이하', 많아야: '이하',
  최고: '이하', 딱: '정확히', 정확히: '정확히' };
const suffixOp = { 부터: '이상', 까지: '이하', 이내: '이하', 만: '정확히', 짜리: '정확히' };
export function bound(text, index, suffix) {
  const before = text.slice(Math.max(0, index - 32), index);
  const prefix = before.match(/(최소|최대|최저|최고|적어도|많아야|딱|정확히)\s*(?:(?:예산|가격|금액|(?:저장\s*)?용량|배터리(?:\s*성능)?)\s*)?(?:으로|로|은|는|이|가|:)?\s*$/)?.[1];
  const left = prefixOp[prefix];
  const right = suffixOp[suffix] || suffix;
  if (left && right && left !== right) return 'conflict';
  return left || right;
}

export function amounts(text) {
  const pattern = /(\d[\d,]*(?:\.\d+)?)\s*(만\s*원|원|krw|만(?=\s*(?:이하|이내|까지|미만|이상|초과|부터|대|$)))\s*(이하|이내|까지|미만|이상|초과|부터|대|정도|쯤)?/gi;
  return Array.from(text.matchAll(pattern), match => ({
    value: Number(match[1].replaceAll(',', '')) * (match[2].includes('만') ? 10000 : 1),
    op: bound(text, match.index, match[3]),
    budget: /예산\s*(?:은|이|:)?\s*$/.test(text.slice(Math.max(0, match.index - 12), match.index)),
  }));
}

export function capacities(text) {
  const pattern = /(\d+(?:\.\d+)?)\s*(gb|기가|tb|테라)(?:바이트)?\s*(이상|이하|미만|초과|까지|이내|부터|만|짜리)?/gi;
  return Array.from(text.matchAll(pattern), match => ({
    value: Number(match[1]) * (/tb|테라/i.test(match[2]) ? 1024 : 1),
    op: bound(text, match.index, match[3]),
  }));
}

// Resolve narrow, unambiguous wear phrases before the generic negation guard.
// Permission ("있어도 돼") isn't a request to see only worn devices.
export function normalizeWear(text) {
  return text.replace(/\s+/g, ' ')
    .replace(/(?:사용감|상태)\s*(?:이|가|은|는|도)?\s*(?:(?:상관|관계)\s*없(?:음|어|이|고)?|무관|신경\s*안\s*써)/g, ' ')
    .replace(/사용감\s*(?:이|은|도)?\s*(?:(?:좀|조금|약간|다소|어느\s*정도)\s*)?(?:있어도|없어도|많아도)(?:\s*(?:돼|됨|되는|괜찮[아은]?|상관\s*없[어음이]?))?/g, ' ')
    .replace(/사용감\s*(?:이|은|도)?\s*(?:(?:거의|별로|많이)\s*)?(?:많지|심하지|있지)\s*않/g, '사용감 적')
    .replace(/사용감\s*(?:이|은|도)?\s*(?:있는|많은|심한|있음)\s*(?:제품|매물|기기|것|거|건)?\s*(?:은|는|을|를)?\s*(?:제외|빼고|말고|싫)/g, '사용감 적');
}
