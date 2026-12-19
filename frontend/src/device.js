// Illustrations are schematic. Only real uploaded photos use <img>.
const colors = [
  ['#b1c9bb','#28584d','#80c8ae','#f2f8d8'], ['#dbc4ca','#673d60','#e199a0','#ffe6c3'],
  ['#bdd0e6','#244172','#6da6e2','#e1f2fc'], ['#d2cbec','#493678','#a18ddd','#fae4fb'],
  ['#d0d6d7','#284550','#64949e','#d3f3eb'], ['#e8d1b4','#783c32','#e79769','#fff1cc'],
];
let serial = 0;
export function deviceArt(item) {
  const model = item.model || '';
  const tablet = item.category === 'TABLET';
  const apple = /^iP/.test(model);
  const flip = /Flip/.test(model);
  const fold = /Fold/.test(model);
  const pro = /Pro|Ultra/.test(model);
  const seed = [...model].reduce((n,c) => n * 31 + c.charCodeAt(0) >>> 0, 0);
  const [metal, deep, middle, light] = colors[seed % colors.length];
  const w = tablet ? (/mini/.test(model) ? 69 : /Tab/.test(model) ? 72 : 80) :
    fold ? 91 : flip ? 47 : /mini/.test(model) ? 44 : pro ? 55 : 51;
  const h = tablet ? 98 : flip ? 108 : fold ? 93 : /mini/.test(model) ? 89 : 103;
  const r = tablet || fold || /Ultra/.test(model) ? 6 : 10;
  const x = (128 - w) / 2 + (tablet || fold ? 5 : 11);
  const y = (128 - h) / 2;
  const id = 'screen-' + (++serial);
  const shell = 'shell-' + serial;
  const radius = tablet ? 4 : 4.6;
  const lens = (cx,cy) => `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#15202c" stroke="#f6fafb" stroke-width=".8"/>
    <circle cx="${cx}" cy="${cy}" r="2.5" fill="#263345"/><circle cx="${cx-1}" cy="${cy-1}" r="1" fill="#8391a4"/>`;
  const sensor = tablet ? '' : apple && !flip ? `<rect x="${w/2-8}" y="4" width="16" height="4" rx="2" fill="#101416"/>` :
    `<circle cx="${w/2}" cy="5.8" r="1.4" fill="#15202c"/>`;
  const cameras = tablet ? lens(9,10) : apple ?
    `<rect x="3" y="4" width="26" height="25" rx="8" fill="#ffffff" opacity=".42"/>${lens(10,11)}${lens(21,21)}${pro ? lens(10,22) : ''}` :
    flip ? `<rect x="2" y="2" width="${w-4}" height="41" rx="7" fill="#17212b"/>${lens(9,10)}${lens(20,10)}` :
    lens(9,10)+lens(9,21)+lens(9,32)+(pro ? lens(20,16) : '');
  const bezel = tablet ? 4 : 2.2;
  return `<svg class="model-art" aria-hidden="true" viewBox="0 0 128 128">
    <defs>
      <linearGradient id="${shell}" x2="1" y2="1"><stop stop-color="${metal}"/><stop offset=".55" stop-color="#f5f7f9"/><stop offset="1" stop-color="${metal}"/></linearGradient>
      <linearGradient id="${id}" x2=".72" y2="1"><stop stop-color="${deep}"/><stop offset=".53" stop-color="${middle}"/><stop offset="1" stop-color="${light}"/></linearGradient>
      <clipPath id="cut-${id}"><rect x="${bezel}" y="${bezel}" width="${w-bezel*2}" height="${h-bezel*2}" rx="${r-2}"/></clipPath>
    </defs>
    <g transform="translate(${x-(tablet || fold ? 15 : 25)},${y+1}) rotate(-8 ${w/2} ${h/2})">
      <rect width="${w}" height="${h}" rx="${r}" fill="url(#${shell})" stroke="${metal}" stroke-width="1.8"/>
      ${cameras}
      ${flip ? `<path d="M0 54H47" stroke="#677580" stroke-width="2"/>` : ''}
    </g>
    <g transform="translate(${x+4},${y}) rotate(6 ${w/2} ${h/2})">
      <rect width="${w}" height="${h}" rx="${r}" fill="#17212a" stroke="#4f595f" stroke-width="1"/>
      <g clip-path="url(#cut-${id})">
        <rect width="${w}" height="${h}" fill="url(#${id})"/>
        <ellipse cx="${w*.18}" cy="${h*.15}" rx="${w*.91}" ry="${h*.39}" fill="${light}" opacity=".68"/>
        <ellipse cx="${w*1.06}" cy="${h*.77}" rx="${w*.86}" ry="${h*.53}" fill="url(#${id})" transform="rotate(22 ${w/2} ${h/2})"/>
        <ellipse cx="${w*.02}" cy="${h}" rx="${w*.95}" ry="${h*.46}" fill="${deep}" opacity=".72"/>
        ${fold ? '<path d="M45 0V100" stroke="#dbe7ef" opacity=".65"/>' : ''}
        ${flip ? '<path d="M0 54H47" stroke="#dbe7ef" opacity=".65"/>' : ''}
      </g>${sensor}
    </g>
    ${tablet && /펜/.test(item.accessories || '') ? '<path d="M117 30 108 105" stroke="#37434e" stroke-width="4" stroke-linecap="round"/><path d="M108 106l-.6 5" stroke="#61777b" stroke-width="2"/>' : ''}
  </svg>`;
}

export function specDetails(item, esc) {
  const s = item.modelSpecs;
  if (!s) return '';
  const facts = [s.displayInches && s.displayInches + '인치', s.chip, s.maxRefreshHz && s.maxRefreshHz + 'Hz'].filter(Boolean);
  const source = s.sourceUrls?.find(url => /^https:\/\//.test(url));
  if (!facts.length) return '';
  return `<details class="spec-fold"><summary>모델 기본 사양</summary>
    <p>${facts.map(esc).join(' · ')}</p>
    ${s.stylusSupport ? `<p>지원 펜 · ${esc(s.stylusSupport)} (동봉 여부는 구성품 참고)</p>` : ''}
    ${item.specNote ? `<p>${esc(item.specNote)}</p>` : ''}
    ${source ? `<a href="${esc(source)}" rel="noopener noreferrer" target="_blank">제조사 사양 확인 ↗</a>` : ''}
  </details>`;
}
