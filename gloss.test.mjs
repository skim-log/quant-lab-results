/* web/gloss.test.mjs — web/gloss.js(표 머리글 용어 툴팁) 테스트. 실패 시 exit 1(배포 차단).
 * 실행: node web/gloss.test.mjs
 * 머리글 목록은 2026-12-03 공개 사이트 data/*.json 의 table_columns 전부 + app.js 의 다른 표 머리글에서 모았다.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const G = require('./gloss.js');

let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.error(`✗ ${msg}`); } else console.log(`✓ ${msg}`); };
const ids = label => {                       // 머리글 → 걸린 용어 id 목록(TERMS 순서)
  const s = G.normalize(label);
  return G.TERMS.filter(t => t.re.test(s)).map(t => t.id);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1) 성과표 열(데이터셋 table_columns 전부) — 지표 열은 정확히 그 용어 하나에만 걸려야 한다.
const COLS = {
  'CAGR': ['cagr'], '연변동성': ['vol'], 'Sharpe': ['sharpe'], 'Sortino': ['sortino'], 'MDD': ['mdd'],
  'Calmar': ['calmar'], '총수익': ['total'], '월승률': ['win'], '일승률': ['win'], '연회전율': ['turnover'],
  'XIRR(KRW)': ['xirr'], 'XIRR(USD)': ['xirr'], 'XIRR(KRW)세후': ['xirr'],
  '기간': [], '양도세(만원)': [],
};
for (const [c, want] of Object.entries(COLS)) ok(same(ids(c), want), `성과표 '${c}' → [${want}] (got [${ids(c)}])`);

// 2) 다른 표 머리글(랭킹·적립식·코인·진단) — 정렬 화살표·(세전)·괄호가 붙어도 걸리고, 지표 아닌 열은 비어야 한다.
const OTHER = {
  'Sharpe ▾': ['sharpe'], '변동성 ↕': ['vol'], 'CAGR (세전) ▴': ['cagr'], '총수익 ↕': ['total'],
  '세후 XIRR ↕': ['xirr'], '평가액 MDD ↕': ['mdd'], 'XIRR(VIX)': ['xirr'], 'MDD(단순)': ['mdd'],
  '연수익 CAGR': ['cagr'], '최대 낙폭': ['mdd'], '일별 MDD': ['mdd'],
  '그 비율 연수익 / Sharpe': ['cagr', 'sharpe'],          // 둘 다 → 순서대로 두 줄
  '전략': [], '분류': [], '낙폭': [], '회복': [], '수중(개월)': [], '원금 밑돈 최장 ↕': [],
  '넣은 돈 대비 ↕': [], '매매한 날': [], '투입률': [], '평균배수': [], '': [],
};
for (const [c, want] of Object.entries(OTHER)) ok(same(ids(c), want), `머리글 '${c}' → [${want}] (got [${ids(c)}])`);

// 3) 문구 — 머리글 따라 달라지는 부분과 null.
ok(G.glossFor('일승률').includes('플러스였던 날'), '일승률 = 날 기준');
ok(G.glossFor('월승률').includes('플러스였던 달'), '월승률 = 달 기준');
ok(G.glossFor('XIRR(KRW)세후').includes('세후 = '), '세후 XIRR 은 세후 설명 한 줄 추가');
ok(!G.glossFor('XIRR(KRW)').includes('세후'), '세전 XIRR 엔 세후 설명 없음');
ok(G.glossFor('그 비율 연수익 / Sharpe').split('\n').length === 2, '용어 둘 → 두 줄');
ok(G.glossFor('기간') === null && G.glossFor(null) === null && G.glossFor('  ') === null, '아는 용어 없으면 null');
ok(G.glossFor('Sharpe').includes('무위험수익률 0'), 'Sharpe 는 rf=0 계산임을 밝힘(metrics.py 와 일치)');
ok(G.glossFor('Calmar').includes('CAGR ÷ |MDD|'), 'Calmar 공식');

// 4) title 속성에 그대로 넣으므로 따옴표·꺾쇠·& 금지.
const all = [...Object.keys(COLS), ...Object.keys(OTHER)].map(G.glossFor).filter(Boolean);
ok(all.every(t => !/["<>&]/.test(t)), '문구에 따옴표·꺾쇠·& 없음');
ok(G.TERMS.every(t => G.glossFor(typeof t.text === 'string' ? t.text.split(' ')[0] : 'XIRR 월승률') !== null),
   '용어마다 자기 이름으로 찾아짐');

if (fail) { console.error(`\n${fail}개 실패`); process.exit(1); }
console.log('\n모두 통과');
