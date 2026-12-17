// Manufacturer specifications, independent of the inventory database. Source keys
// keep URLs out of model identifiers. Weights refer to Korean models where noted.
export const sources = {
  s22: 'https://news.samsung.com/global/new-samsung-galaxy-s22-and-s22-plus-deliver-revolutionary-camera-experiences-day-and-night',
  s22kr: 'https://www.samsung.com/sec/support/model/SM-S901NIDEKOO/',
  s22chip: 'https://images.samsung.com/kdp/ir/business-report/2024_4Q_Interim_Business_Report_vF_kr.pdf#page=506',
  s23: 'https://news.samsung.com/global/take-your-passions-further-with-the-new-samsung-galaxy-s23-series-designed-for-a-premium-experience-today-and-beyond',
  s23kr: 'https://news.samsung.com/kr/체험기-무거운-카메라-필요-없어요-갤럭시-s23-울트라',
  s24: 'https://news.samsung.com/global/enter-the-new-era-of-mobile-ai-with-samsung-galaxy-s24-series',
  s24kr: 'https://news.samsung.com/kr/세상과-소통하는-방식을-혁신하는-새로운-ai폰의-시',
  foldables: 'https://news.samsung.com/global/samsung-galaxy-z-flip5-and-galaxy-z-fold5-delivering-flexibility-and-versatility-without-compromise',
  tab8: 'https://news.samsung.com/global/breaking-the-rules-with-galaxy-tab-s8-series-the-biggest-boldest-most-versatile-galaxy-tablet-ever',
  tab8chip: 'https://image-us.samsung.com/SamsungUS/samsungbusiness/pdfs/spec-sheet/Galaxy_Tab_S8_Series_Spec_Sheet_2.pdf#page=4',
  tab9: 'https://news.samsung.com/global/samsung-galaxy-tab-s9-sets-the-new-standard-to-bring-galaxys-premium-experience-to-a-tablet',
  tab9fe: 'https://news.samsung.com/global/samsung-galaxy-s23-fe-galaxy-tab-s9-fe-and-galaxy-buds-fe-bring-standout-features-to-even-more-users',
  tab9fechip: 'https://image-us.samsung.com/SamsungUS/home/my-assets/101223/NCM337300_Tab-S9-FE-WiFi-B2B-Spec-Sheet_4Lc.pdf#page=2',
};

const apple = id => ['https://support.apple.com/ko-kr/' + id, 'https://support.apple.com/en-us/' + id];
const samsung = (...keys) => keys.map(key => sources[key]);
const pencil2 = 'Apple Pencil 2세대 / USB-C';
const gen2 = 'Snapdragon 8 Gen 2 for Galaxy';
const gen3 = 'Snapdragon 8 Gen 3 for Galaxy';
const kr24 = 'Exynos 2400 (한국판, 해외판 상이 가능)';
const kr = '한국판 기준, 지역별 차이 가능';

// Keep a sensor crop separate from a dedicated telephoto lens.
const dual = (mainMp, ultraWideMp = 12) => ({ mainMp, ultraWideMp });
const triple = (mainMp, telephotoMp = 10, opticalX = 3) =>
  ({ ...dual(mainMp), telephoto: [{ mp: telephotoMp, opticalX }] });
const ultra = (mp, opticalX) => ({
  ...dual(200), telephoto: [{ mp: 10, opticalX: 3 }, { mp, opticalX }],
});

function phone(model, year, chip, displayInches, weightG, rearCamera, battery, sourceUrls, extra = {}) {
  return { model, category: 'PHONE', year, chip, displayInches, weightG, rearCamera, battery, sourceUrls, ...extra };
}
function iphone(model, year, chip, inches, grams, camera, hours, doc) {
  const connector = year < 2023 ? 'Lightning' : 'USB-C';
  const display = model.includes('Pro') ? { maxRefreshHz: 120 } : {};
  return phone('iPhone ' + model, year, chip, inches, grams, camera, { maxVideoHours: hours }, apple(doc),
    { connector, ...display });
}
function galaxy(model, year, chip, inches, grams, camera, mah, docs, extra) {
  return phone('Galaxy ' + model, year, chip, inches, grams, camera, { typicalMah: mah }, samsung(...docs), { maxRefreshHz: 120, ...extra });
}
function tablet(model, year, chip, displayInches, wifiG, cellularG, rearCamera, battery, stylusSupport, sourceUrls, maxRefreshHz) {
  return { model, category: 'TABLET', year, chip, displayInches, weightG: { wifi: wifiG, cellular: cellularG },
    rearCamera, battery, stylusSupport, sourceUrls, ...(maxRefreshHz ? { maxRefreshHz } : {}) };
}

export const catalog = [
  iphone('13', 2021, 'A15 Bionic', 6.1, 173, dual(12), 19, 111872),
  iphone('13 mini', 2021, 'A15 Bionic', 5.4, 140, dual(12), 17, 111873),
  iphone('14', 2022, 'A15 Bionic', 6.1, 172, dual(12), 20, 111850),
  iphone('14 Pro', 2022, 'A16 Bionic', 6.1, 206, { ...triple(48, 12), macro: true, sensorCropX: 2 }, 23, 111849),
  iphone('15', 2023, 'A16 Bionic', 6.1, 171, { ...dual(48), sensorCropX: 2 }, 20, 111831),
  iphone('15 Pro', 2023, 'A17 Pro', 6.1, 187, { ...triple(48, 12), macro: true, sensorCropX: 2 }, 23, 111829),
  iphone('15 Pro Max', 2023, 'A17 Pro', 6.7, 221, { ...triple(48, 12, 5), macro: true, sensorCropX: 2 }, 29, 111828),
  iphone('16', 2024, 'A18', 6.1, 170, { ...dual(48), macro: true, sensorCropX: 2 }, 22, 121029),

  galaxy('S22', 2022, 'Snapdragon 8 Gen 1 / Exynos 2200 (지역별)', 6.1, 167, triple(50), 3700,
    ['s22', 's22kr', 's22chip'], { weightNote: kr }),
  galaxy('S23', 2023, gen2, 6.1, 168, triple(50), 3900, ['s23']),
  galaxy('S23 Ultra', 2023, gen2, 6.8, 233, ultra(10, 10), 5000,
    ['s23', 's23kr'], { weightNote: kr, stylusSupport: 'S Pen' }),
  galaxy('S24', 2024, kr24, 6.2, 167, triple(50), 4000, ['s24', 's24kr'], { weightNote: kr }),
  galaxy('S24 Plus', 2024, kr24, 6.7, 196, triple(50), 4900, ['s24', 's24kr'], { weightNote: kr }),
  galaxy('S24 Ultra', 2024, gen3, 6.8, 232, ultra(50, 5), 5000,
    ['s24', 's24kr'], { weightNote: kr, stylusSupport: 'S Pen' }),
  galaxy('Z Flip 5', 2023, gen2, 6.7, 187, dual(12), 3700, ['foldables'], { coverInches: 3.4 }),
  galaxy('Z Fold 5', 2023, gen2, 7.6, 253, triple(50), 4400,
    ['foldables'], { coverInches: 6.2, stylusSupport: 'S Pen Fold Edition (내부 화면)' }),

  tablet('iPad 10', 2022, 'A14 Bionic', 10.9, 477, 481, { mainMp: 12 }, { wh: 28.6 },
    'Apple Pencil USB-C / 1세대(어댑터 필요)', apple(111840)),
  tablet('iPad mini 6', 2021, 'A15 Bionic', 8.3, 293, 297, { mainMp: 12 }, { wh: 19.3 }, pencil2, apple(111886)),
  tablet('iPad Air 5', 2022, 'M1', 10.9, 461, 462, { mainMp: 12 }, { wh: 28.6 }, pencil2, apple(111887)),
  tablet('iPad Pro 11 (4세대)', 2022, 'M2', 11, 466, 468, dual(12, 10), { wh: 28.65 }, pencil2, apple(111842)),
  tablet('Galaxy Tab S8', 2022, 'Snapdragon 8 Gen 1', 11, 503, 507, dual(13, 6),
    { typicalMah: 8000 }, 'S Pen', samsung('tab8', 'tab8chip'), 120),
  tablet('Galaxy Tab S9 FE', 2023, 'Exynos 1380', 10.9, 523, 524, { mainMp: 8 },
    { typicalMah: 8000 }, 'S Pen', samsung('tab9fe', 'tab9fechip'), 90),
  tablet('Galaxy Tab S9', 2023, gen2, 11, 498, 500, { mainMp: 13 }, { typicalMah: 8400 }, 'S Pen', samsung('tab9'), 120),
  tablet('Galaxy Tab S9 Ultra', 2023, gen2, 14.6, 732, 737, dual(13, 8),
    { typicalMah: 11200 }, 'S Pen', samsung('tab9'), 120),
];
