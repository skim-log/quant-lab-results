// 영어판 번역 엔진(web/i18n.js + 사전 web/i18n_en.js) 테스트 — node web/i18n.test.mjs
// 2026-12-03: 한국어/English 토글(1단계 — 메뉴·제목·버튼·표 머리글·용어·전략 이름·랭킹). 화면 번역은 기계번역이 아니라
// 사전(통째 일치) → 통째 규칙(WHOLE) → ' · ' 조각(seg·RULES) → ' — ' 나눔 순서다. 이 테스트는 그 순서와 사전 위생을 지킨다.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const I = require('./i18n.js');
const D = require('./i18n_en.js');
const T = I.make(D);
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const eq = (a, b, m) => ok(a === b, `${m} — ${JSON.stringify(a)}${a === b ? '' : ' ≠ ' + JSON.stringify(b)}`);
const HAN = /[가-힣]/;

// 1) 사전 위생 — 키는 한국어, 값은 영어(값에 한글이 남으면 영어 화면에 한국어가 섞인다)
const exactKeys = Object.keys(D.exact);
ok(exactKeys.length > 1000, `exact 사전 ${exactKeys.length}개`);
ok(exactKeys.every(k => HAN.test(k)), 'exact 키는 모두 한글을 담는다');
const badV = exactKeys.filter(k => HAN.test(D.exact[k]));
ok(badV.length === 0, 'exact 값에 한글 없음' + (badV.length ? ' — ' + badV.slice(0, 5).join(' | ') : ''));
const badSeg = Object.keys(D.seg).filter(k => HAN.test(D.seg[k]));
ok(badSeg.length === 0, 'seg 값에 한글 없음' + (badSeg.length ? ' — ' + badSeg.slice(0, 5).join(' | ') : ''));
const badHtml = Object.keys(D.html || {}).filter(k => HAN.test(D.html[k]));
ok(badHtml.length === 0, 'html 맵(고정 안내문) 값에 한글 없음');
ok(typeof D.meta_description === 'string' && !HAN.test(D.meta_description), 'meta description 영어');

// 2) 통째 일치 · 숫자 규칙
eq(T.tr('연평균'), 'Avg/yr', 'exact');
eq(T.tr('10년'), '10 yrs', 'RULES: N년');
eq(T.tr('3월'), 'Mar', 'RULES: N월 → 달 이름');
eq(T.tr('250만'), '2.5M', '만 단위 → M');
eq(T.tr('13.4억'), '1.34B', '억 단위 → B');
eq(T.tr('2007-09 부터 지금까지'), 'from 2007-09 to now', '기간 규칙');
eq(T.tr('전체 33개 순위 보기 (전문가용) →'), 'See all 33 ranks (Expert view) →', '랭킹 전체 보기 버튼');
eq(T.tr('QQQ 평가액'), 'QQQ value', '티커 + 평가액');

// 3) 조각 번역(' · ' 로 이은 전략 이름)과 통째 규칙
eq(T.tr('GEM (듀얼 모멘텀) · 분기 · 밴드 20%'), 'GEM (dual momentum) · Quarterly · Band 20%', "' · ' 조각마다 번역");
eq(T.tr('1등 GEM (듀얼 모멘텀) 12.3%'), 'Best GEM (dual momentum) 12.3%', 'WHOLE: 1등 이름 값');
eq(T.tr('2등 QLD · 200일선 −35.1%'), 'Runner-up QLD · 200-day MA −35.1%', 'WHOLE: 2등 이름 값');
eq(T.tr('Composite Dual Momentum (Antonacci) — USD 기준'), 'Composite Dual Momentum (Antonacci) — in USD', "제목 꼬리 '— USD 기준' → in USD");
eq(T.tr('라오어 전략 — TQQQ (실제) · KRW 환산'), 'Laoer strategies — TQQQ (Actual) · in KRW', "제목 꼬리 '· KRW 환산' → in KRW");
eq(T.tr('시작 월별 세후 성과비 (5년 적립 · 1.0 위 = 필터 승)'),
  'After-tax performance ratio by start month (5-yr DCA · above 1.0 = filter wins)', '성과비 제목 — 기간 N 은 아무 값이나');
eq(T.tr('시작 월별 성과비 (20년 적립 · 1.0 위 = 신호 승)'),
  'Performance ratio by start month (20-yr DCA · above 1.0 = signal wins)', '성과비 제목(세전)');

// 4) 차트 라벨(<br> 로 나뉜 줄마다)
eq(T.trLabel('좋음 ↖<br>덜 빠지고 더 벌기'), 'Better ↖<br>Lose less, earn more', 'trLabel: <br> 줄마다');
eq(T.trLabel('10년 롤링 CAGR (창 종료일 기준)'), '10-yr rolling CAGR (by window end date)', 'trLabel: 축 제목');

// 5) 모르는 문장은 그대로(깨진 반쪽 영어 대신 한국어 원문) · 한글 없는 문자열은 손대지 않음
eq(T.tr('완전히 새로운 한국어 문장'), '완전히 새로운 한국어 문장', '모르는 문장 = 원문 그대로');
eq(T.tr('CAGR · MDD'), 'CAGR · MDD', '한글 없는 문자열 = 그대로');
eq(T.tr(''), '', '빈 문자열');

// 6) 2단계 — 문단 통째(blocks) 사전 · 전략 상세 설명(explain_en.js)
const B = D.blocks || {};
const bKeys = Object.keys(B);
ok(bKeys.length > 200, `blocks 사전 ${bKeys.length}개`);
ok(bKeys.every(k => HAN.test(k) && k === I.blockKey(k)), 'blocks 키 = 한글 · 공백 정규화(textContent 와 맞춰짐)');
const badB = bKeys.filter(k => HAN.test(B[k]));
ok(badB.length === 0, 'blocks 값에 한글 없음' + (badB.length ? ' — ' + badB.slice(0, 3).join(' | ') : ''));
{
  const fs = require('fs');
  const load = (f, name) => new Function('window', fs.readFileSync(new URL(f, import.meta.url), 'utf8') + `;return ${name};`)({});
  const K = load('./explain.js', 'EXPLAIN'), E = load('./explain_en.js', 'EXPLAIN_EN');
  const bad = [], ph = [];
  for (const g of Object.keys(E)) for (const k of Object.keys(E[g])) {
    if (!K[g] || !K[g][k]) bad.push(`${g}.${k} (explain.js 에 없음)`);
    else for (const p of (K[g][k].title + K[g][k].body).match(/\{\{\w+\}\}/g) || [])
      if (!(E[g][k].title + E[g][k].body).includes(p)) ph.push(`${g}.${k} ${p}`);
    if (HAN.test(E[g][k].title + E[g][k].body)) bad.push(`${g}.${k} (한글)`);
  }
  ok(bad.length === 0, 'explain_en.js — explain.js 와 같은 키 · 값에 한글 없음' + (bad.length ? ' — ' + bad.slice(0, 3).join(' | ') : ''));
  ok(ph.length === 0, 'explain_en.js — 자리표시자({{MA_WINDOW}}·{{BAND_PCT}}) 유지' + (ph.length ? ' — ' + ph.join(' | ') : ''));
  const need = ['static', 'dynamic', 'momentum', 'crypto', 'leverage', 'laoer'].filter(k => !E.type[k]);
  ok(need.length === 0, 'explain_en.js — 부동산 밖 유형 설명 전부' + (need.length ? ' — ' + need.join(',') : ''));
}

// 7) node(브라우저 밖)에선 한국어가 기본 — DOM 이 없어도 불러오기만으로 터지지 않는다
eq(I.lang, 'ko', 'node 기본 언어 = ko');
ok(typeof I.apply === 'function' && typeof I.L === 'function', 'API: apply · L');

if (fail) { console.error(`\n${fail}개 실패`); process.exit(1); }
console.log('\n모두 통과');
