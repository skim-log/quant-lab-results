/* web/best.test.mjs — web/best.js(전략 '최고' 표시용 순수 함수) 테스트. 실패 시 exit 1(배포 차단).
 * 실행: node web/best.test.mjs
 * 기대값은 docs/leverage_defense.md 3절 TQQQ 결과표(2026-12-01 데이터, 원화)에서 손으로 계산했다.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const B = require('./best.js');

let fail = 0;
const eq = (got, want, msg) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fail++; console.error(`✗ ${msg}\n   got  ${g}\n   want ${w}`); } else console.log(`✓ ${msg}`);
};

// [이름, CAGR, MDD] — TQQQ 실제 2010~
const REAL = [
  ['QQQ 매수후보유', 19.7, -30.3], ['QLD 매수후보유', 32.1, -60.9], ['TQQQ 매수후보유', 40.4, -80.3],
  ['무한매수법 V4.0 (20분할)', 20.3, -53.5], ['VR 5.0 (거치식 G10)', 40.4, -78.3], ['200일선 추세 필터', 25.7, -61.0],
  ['60일선 추세 필터', 17.7, -59.8], ['200일선 ±3% 밴드', 28.4, -62.1], ['터틀 A', 19.7, -37.9], ['터틀 B', 12.2, -35.2],
  ['절대 모멘텀 12개월', 40.2, -67.9], ['관리 변동성 15%', 17.9, -22.9], ['관리 변동성 20%', 22.3, -26.2],
  ['200일선 + 관리 변동성 20%', 16.7, -39.1], ['TQQQ 50% + 현금 50%', 26.0, -47.6], ['9-Sig', 40.0, -61.1],
  ['TQQQ 55% + TMF 45%', 29.9, -75.7],
];
// TQQQ 합성 1999~
const SYN = [
  ['QQQ 매수후보유', 10.7, -80.9], ['QLD 매수후보유', 9.7, -98.6], ['TQQQ 매수후보유', 2.1, -99.97],
  ['무한매수법 V4.0 (20분할)', 2.4, -98.0], ['VR 5.0 (거치식 G10)', 2.1, -99.96], ['200일선 추세 필터', 17.7, -87.8],
  ['60일선 추세 필터', 9.1, -88.3], ['200일선 ±3% 밴드', 20.0, -83.6], ['터틀 A', 6.3, -92.4], ['터틀 B', 7.9, -63.1],
  ['절대 모멘텀 12개월', 20.0, -92.8], ['관리 변동성 15%', 11.4, -41.0], ['관리 변동성 20%', 13.2, -55.9],
  ['200일선 + 관리 변동성 20%', 12.0, -44.0], ['TQQQ 50% + 현금 50%', 12.5, -90.5], ['9-Sig', 11.7, -99.3],
  ['TQQQ 55% + TMF 45%', 16.7, -88.6],
];
const toMetrics = rows => Object.fromEntries(rows.map(([n, c, m]) => [n, { CAGR: c / 100, mdd: m / 100 }]));

const toPts = rows => rows.map(([name, c, m]) => ({ name, ret: c, risk: -m }));

// ── 옛 정의(파레토) — 함수는 남아 있다. 2026-12-03 사용자: "수익은 비슷한데 낙폭 차이가 큰 전략도 같은 선에 묶인다" ──
const par = B.paretoFrontier(toPts(REAL));
eq([...par].sort(), ['9-Sig', 'QLD 매수후보유', 'TQQQ 50% + 현금 50%', 'VR 5.0 (거치식 G10)', '관리 변동성 15%',
  '관리 변동성 20%', '절대 모멘텀 12개월'].sort(), '파레토(옛 정의): 실제 7개 — QLD 는 9-Sig 보다 낙폭이 0.2%p 작다는 이유만으로 경계');
const ppath = B.frontierPath(toPts(REAL), par).map(p => p.name);
eq([ppath[0], ppath[ppath.length - 1]], ['관리 변동성 15%', 'VR 5.0 (거치식 G10)'], '파레토 경로는 낙폭 작은 쪽부터');

// ── 효율선(점들을 감싸는 경계 — frontierFromMetrics·점그래프가 쓰는 정의) ──
const fr = B.frontierFromMetrics(toMetrics(REAL));
eq([...fr].sort(), ['9-Sig', '관리 변동성 15%', '관리 변동성 20%'].sort(), '실제: 효율선 3개');
eq(fr.has('QLD 매수후보유'), false, '실제: QLD 는 관리 변동성 20%↔9-Sig 를 섞은 선 아래(낙폭 0.2%p 차이로 경계가 되지 않음)');
eq(fr.has('절대 모멘텀 12개월') || fr.has('VR 5.0 (거치식 G10)'), false, '실제: 9-Sig 와 수익이 사실상 같고(0.5%p 미만) 더 빠지는 절대 모멘텀·VR 5.0 은 빠짐');
const fx = B.efficientFrontier(toPts(REAL), { unit: 100 });
eq(fx.vertices.map(v => v.name), ['관리 변동성 15%', '관리 변동성 20%', '9-Sig'], '꼭짓점은 낙폭 오름차순');
eq(+fx.at(47.6).toFixed(1), 31.5, 'TQQQ 50%+현금(26.0%) 의 낙폭 −47.6% 에서 효율선 = 연 31.5%(관리 변동성 20% + 9-Sig 조합)');
eq(fx.at(10) === null && fx.at(70) === null, true, '효율선 범위 밖 낙폭은 null');
const first = fx.path[0], last = fx.path[fx.path.length - 1];
eq([+first.risk.toFixed(6), +first.ret.toFixed(6), +last.risk.toFixed(6), +last.ret.toFixed(6)], [22.9, 17.9, 61.1, 40], '곡선은 첫 꼭짓점 → 끝 꼭짓점');
eq(fx.path.every((p, i) => !i || (p.risk > fx.path[i - 1].risk && p.ret > fx.path[i - 1].ret)), true, '곡선은 낙폭·수익 모두 오름');

const fs = B.frontierFromMetrics(toMetrics(SYN));
eq([...fs].sort(), ['200일선 + 관리 변동성 20%', '200일선 ±3% 밴드', '관리 변동성 15%'].sort(),
  '합성: 효율선 3개(관리 변동성 20% 는 15%↔200일선+20% 조합선 아래)');
eq([...fr].filter(n => fs.has(n)).sort(), ['관리 변동성 15%'], '두 기간 모두 효율선 위 = 관리 변동성 15%');

// '사실상 같다'(0.5%p) — 끝은 최고 수익과 0.5%p 안인 점 중 가장 덜 빠지는 점(연쇄로 깎지 않음), 시작은 최소 낙폭과 0.5%p 안인 점 중 가장 많이 버는 점
const names = f => [...f.set].sort().join(',');
eq(names(B.efficientFrontier([{ name: 'a', risk: 0.20, ret: 0.10 }, { name: 'b', risk: 0.40, ret: 0.104 }])), 'a', '수익 0.4%p 더 벌려고 낙폭 20%p → 덜 빠지는 쪽만');
eq(names(B.efficientFrontier([{ name: 'a', risk: 0.20, ret: 0.400 }, { name: 'b', risk: 0.30, ret: 0.404 }, { name: 'c', risk: 0.40, ret: 0.408 }])),
  'a,b', '0.4%p 씩 오르는 사슬: 최고(40.8%)와 0.5%p 안인 첫 점 b 에서 끝 — a 까지 깎지 않음');
eq(names(B.efficientFrontier([{ name: 'a', risk: 0.200, ret: 0.10 }, { name: 'b', risk: 0.203, ret: 0.12 }, { name: 'c', risk: 0.40, ret: 0.20 }])),
  'b,c', '낙폭 0.3%p 차이로 2%p 덜 버는 a 는 빠짐');
eq(names(B.efficientFrontier([{ name: 'a', risk: 1, ret: 1 }, { name: 'b', risk: 1, ret: 1 }, { name: 'c', risk: null, ret: 9 }], { unit: 100 })),
  'a,b', '효율선: 같은 점 둘은 둘 다 · 결측 제외');
eq(B.efficientFrontier([]).vertices.length, 0, '빈 입력');

// 근거 검증 — 두 전략을 매일 같은 비율로 섞은 결과는 효율선(두 꼭짓점 사이 곡선)보다 항상 같거나 위(Jensen)
{
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const T = 252 * 12, ra = [], rb = [];
  for (let t = 0; t < T; t++) { const z = gauss(); ra.push(0.0003 + 0.008 * z + 0.004 * gauss()); rb.push(0.0009 + 0.03 * (0.6 * z + 0.8 * gauss())); }
  const stats = r => { let v = 1, pk = 1, dd = 0; for (const x of r) { v *= 1 + x; pk = Math.max(pk, v); dd = Math.max(dd, 1 - v / pk); } return { risk: dd, ret: Math.pow(v, 252 / r.length) - 1 }; };
  const A = stats(ra), Bs = stats(rb);
  const f2 = B.efficientFrontier([{ name: 'A', ...A }, { name: 'B', ...Bs }], { eps: 0 });
  let worst = Infinity, n = 0;
  for (let w = 0.05; w < 1; w += 0.05) {
    const m = stats(ra.map((x, i) => w * x + (1 - w) * rb[i])), y = f2.at(m.risk);
    if (y != null) { worst = Math.min(worst, m.ret - y); n++; }
  }
  eq(f2.vertices.length === 2 && n >= 5 && worst >= -1e-12, true,
    `매일 같은 비율로 섞기 19가지(효율선 범위 안 ${n}개): 모두 선 위 또는 위쪽 — 최소 여유 ${(worst * 100).toFixed(3)}%p`);
}

// 완전히 같은 두 점은 서로를 지배하지 않는다 · 결측은 무시
eq([...B.paretoFrontier([{ name: 'a', risk: 1, ret: 1 }, { name: 'b', risk: 1, ret: 1 }, { name: 'c', risk: null, ret: 9 }])].sort(),
  ['a', 'b'], '동점은 둘 다 경계 · 결측 점 제외');

// 열별 1등·꼴찌
const tbl = { A: { CAGR: 10, MDD: -30, 연변동성: 20, 기간: 'x' }, B: { CAGR: 20, MDD: -50, 연변동성: 30 }, C: { CAGR: null, MDD: -10, 연변동성: 30 } };
const ex = B.columnExtremes(Object.keys(tbl), ['CAGR', 'MDD', '연변동성', '기간'], (n, c) => tbl[n][c]);
eq(ex, { CAGR: { best: 20, worst: 10 }, MDD: { best: -10, worst: -50 }, '연변동성': { best: 20, worst: 30 } },
  '열 방향(MDD 는 0 에 가까울수록, 변동성은 작을수록) · 방향 없는 열 제외');
eq(B.columnExtremes(['A', 'B'], ['CAGR'], () => 5), {}, '전부 같은 열은 칠하지 않음');

// 기준별 승자
const w = B.winners(REAL.map(r => r[0]), [{ key: 'CAGR' }, { key: 'MDD' }],
  (n, k) => { const r = REAL.find(x => x[0] === n); return k === 'CAGR' ? r[1] : r[2]; });
eq(w[1].winner, '관리 변동성 15%', '최소 낙폭 승자');
eq([w[1].runner, w[1].runnerValue], ['관리 변동성 20%', -26.2], '최소 낙폭 2등');
eq(B.winners(['A'], [{ key: 'X' }], () => null)[0].winner, null, '값이 없으면 승자 없음');

if (fail) { console.error(`\n${fail}개 실패`); process.exit(1); }
console.log('\n모두 통과');
