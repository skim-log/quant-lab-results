// 정량분석 엔진(web/analytics-live.js) 리밸런싱 주기·자산별 시작 테스트 — node web/analytics.test.mjs
// 2026-12-02: 포트폴리오 평가를 월간/분기/반기로 고를 수 있게 했고(상관·자산별 위험은 월간 그대로),
// 자산마다 시작이 다른 자료(미국 ETF 긴 기간 모드)에서 '고른 자산들의 공통 구간'만 쓰도록 했다.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const A = require('./analytics-live.js');
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const near = (a, b, e = 1e-12) => Math.abs(a - b) <= e;

// 결정적 가짜 월수익
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const T = 60, dates = [];
for (let i = 0; i < T; i++) { const y = 2000 + Math.floor(i / 12), m = (i % 12) + 1; dates.push(`${y}-${String(m).padStart(2, '0')}-28`); }
const ret = () => Array.from({ length: T }, () => (rnd() - 0.45) * 0.1);
const payload = { dates, assets: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }],
  returns: { a: ret(), b: ret(), c: ret() }, periods_per_year: 12, rf: 0.02, preset_defs: {} };

// 1) 월간(mask=null)은 기존 portReturns 와 같다
const R = ['a', 'b', 'c'].map(k => payload.returns[k]), w = [0.5, 0.3, 0.2];
const pm = A.portReturnsRebal(R, w, null);
const manual = Array.from({ length: T }, (_, t) => w[0] * R[0][t] + w[1] * R[1][t] + w[2] * R[2][t]);
ok(pm.every((x, t) => near(x, manual[t])), '월간 = 매달 목표 비중(기존 계산과 동일)');
// 모든 달이 리밸 달인 mask 도 월간과 같아야 한다
ok(A.portReturnsRebal(R, w, new Array(T).fill(true)).every((x, t) => near(x, manual[t])), '모든 달 리밸 mask = 월간');

// 2) 반기: 리밸 달(1·7월) 사이엔 표류 — 손으로 계산한 값과 일치
const mask = A.rebalMask(dates, 'semiannual');
ok(mask.filter(Boolean).length === 10 && mask[0] && mask[6] && !mask[1], '반기 리밸 달 = 1·7월(정적 배분 엔진과 같음)');
let h = w.slice(); const hand = [];
for (let t = 0; t < T; t++) {
  const nh = h.map((x, k) => x * (1 + R[k][t])); const tot = nh.reduce((s, x) => s + x, 0);
  hand.push(tot - 1); h = mask[t] ? w.slice() : nh.map(x => x / tot);
}
const ps = A.portReturnsRebal(R, w, mask);
ok(ps.every((x, t) => near(x, hand[t])), '반기 = 리밸 달 사이 비중 표류(손계산 일치)');
ok(ps.some((x, t) => !near(x, manual[t], 1e-9)), '반기 결과는 월간과 다르다');

// 3) 옵션 없이 부르면 월간(전략 블렌딩 탭 등 기존 호출부 보존)
const d0 = A.buildAnalytics(payload, null, null), d1 = A.buildAnalytics(payload, null, null, { rebal: 'monthly' });
ok(d0.rebal === 'monthly' && near(d0.frontier.markowitz.tangency.sharpe, d1.frontier.markowitz.tangency.sharpe), '옵션 없음 = 월간');
const d6 = A.buildAnalytics(payload, null, null, { rebal: 'semiannual' });
ok(d6.rebal === 'semiannual', '반기 옵션 전달');
ok(JSON.stringify(d6.correlation) === JSON.stringify(d0.correlation), '상관관계는 주기와 무관(월간 수익률)');
ok(JSON.stringify(d6.risk_return) === JSON.stringify(d0.risk_return), '자산별 위험·수익도 주기와 무관');
const ex = A.makeExplorer(payload, null, null, { rebal: 'semiannual' }), ex0 = A.makeExplorer(payload, null, null);
const mine = { a: 0.5, b: 0.3, c: 0.2 };
ok(!near(ex.evalWeights(mine).ret, ex0.evalWeights(mine).ret, 1e-9), '전략 탐색기 평가도 주기를 따른다');

// 4) 자산별 시작이 다르면 '고른 자산'의 공통 구간만
const p2 = JSON.parse(JSON.stringify(payload));
for (let t = 0; t < 24; t++) p2.returns.c[t] = null;          // c 는 3년차부터
ok(A.buildAnalytics(p2, null, ['a', 'b']).n_months === T, 'c 를 빼면 전체 60개월');
ok(A.buildAnalytics(p2, null, ['a', 'b', 'c']).n_months === T - 24, 'c 를 넣으면 c 시작부터(36개월)');
ok(A.buildAnalytics(p2, null, ['a', 'b', 'c']).period.startsWith(dates[24]), '기간 문자열도 c 시작부터');

console.log(fail ? `\n실패 ${fail}건` : '\n정량분석 엔진 테스트 통과');
process.exit(fail ? 1 : 0);
