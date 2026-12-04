/* web/lbdca.test.mjs — 🏆 랭킹 적립식 다시 계산(web/lbdca.js) 테스트.
 *
 * (1) 패리티: tests/fixtures/dca_parity.json 의 ranking_cases(파이썬 src/strategies/us/dca_ranking.build 결과 —
 *     기본 · 기간 창(앞뒤 자름) · 세전·명목)를 LBDCA.build 가 같은 이름·같은 지표로 재현하는지. 실패 시 exit 1(배포 차단).
 * (2) navDca · flowMetrics(거치식 곡선에 매달 넣기 · 공통 지표) 합성 검증.
 * 실행: node web/lbdca.test.mjs   (픽스처는 먼저 python scripts/us/export_dca_parity.py 로 생성)
 */
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const require = createRequire(import.meta.url);
const S = require('./dca.js');
const L = require('./lbdca.js');
const here = dirname(fileURLToPath(import.meta.url));
const fixPath = join(here, '..', 'tests', 'fixtures', 'dca_parity.json');

let fail = 0;
const ok = (cond, name, detail = '') => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (detail ? ' — ' + detail : '')); if (!cond) fail++; };
const rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));

// ── (2) 합성: 값이 그대로면 XIRR 0 · 넣은 돈 대비 1 · 원금 밑돈 0 ─────────────────────────
{
  const dates = ['2020-01-31', '2020-02-28', '2020-03-31', '2020-04-30', '2020-05-29', '2020-06-30'];
  const flat = L.flowMetrics(S, L.navDca(dates, [1, 1, 1, 1, 1, 1], null, null, 100));
  ok(Math.abs(flat.xirr) < 1e-6 && Math.abs(flat.multiple - 1) < 1e-12 && flat.under_cal === 0 && flat.mdd === 0,
    '평평한 곡선: XIRR 0 · 1배 · 원금 밑돈 0 · MDD 0', JSON.stringify(flat));
  // 2배로 오른 뒤 반토막: 첫 달 100 → 넷째 달 반값에서 다시 매수 — 손으로 계산한 값과 비교
  const nav = [1, 2, 2, 1, 1, 1];
  const ser = L.navDca(dates, nav, null, null, 1);
  // 단위: 1 + .5 + .5 + 1 + 1 + 1 = 5 → 끝 평가액 5, 납입 6
  ok(Math.abs(ser.value[5] - 5) < 1e-12 && ser.cost[5] === 6, '단위 누적(매달 첫 데이터 날짜 매수)', `${ser.value[5]} / ${ser.cost[5]}`);
  const m = L.flowMetrics(S, ser);
  // 평가액: 1 → 3 → 4 → 3 → 4 → 5 (고점 4 에서 3 으로)
  ok(Math.abs(m.mdd - (3 / 4 - 1)) < 1e-12, '평가액 MDD = 고점(4) 대비 3', String(m.mdd));
  ok(m.under_cal === (Date.parse('2020-06-30') - Date.parse('2020-04-30')) / 86400000, '원금 밑돈 최장(달력 일수)', String(m.under_cal));
  // 구간 자르기 + 빈 값 건너뛰기
  const cut = L.navDca(dates, [1, null, 2, 2, 4, 4], '2020-02-01', '2020-05-31', 1);
  ok(cut.dates.join() === '2020-03-31,2020-04-30,2020-05-29' && cut.flows.length === 3, '기간 자르기 · null 건너뛰기', cut.dates.join());
  // 일별 곡선: 한 달에 한 번만 산다
  const dd = ['2021-01-04', '2021-01-05', '2021-02-01', '2021-02-02', '2021-03-01'];
  const ds = L.navDca(dd, [10, 11, 12, 13, 14], null, null, 1);
  ok(ds.flows.map(f => f[0]).join() === '0,2,4', '일별 곡선은 달마다 첫 거래일에만 매수', ds.flows.map(f => f[0]).join());
}

// ── (1) 파이썬 dca_ranking.build 패리티 ─────────────────────────────────────────────
let fix;
try { fix = JSON.parse(readFileSync(fixPath, 'utf-8')); }
catch (e) { console.error(`픽스처 없음: ${fixPath}\n  먼저 실행: python scripts/us/export_dca_parity.py`); process.exit(2); }
const cases = fix.ranking_cases || [];
ok(cases.length >= 3, `픽스처 ranking_cases ${cases.length}개(기본·기간 창·세전 명목)`);
const t0 = Date.now();
const ctx = L.prepare(fix.payload, S);
const KEYS = ['xirr', 'mdd', 'multiple', 'final', 'total_cost', 'tax'];
let maxRel = 0;
for (const c of cases) {
  const o = c.opts || {};
  for (const cur of ['krw', 'usd']) {
    const want = c.rows.filter(r => r.cur === cur);
    const got = L.build(ctx, S, { cur, start: o.start, end: o.end, tax: o.tax, real: o.real }).rows;
    const tag = `${JSON.stringify(o)} ${cur}`;
    ok(got.map(r => r.name).join('|') === want.map(r => r.name).join('|'), `${tag}: 이름·순서 ${want.length}행`,
      got.length !== want.length ? `JS ${got.length}행` : '');
    let bad = 0;
    for (let i = 0; i < Math.min(got.length, want.length); i++) {
      const g = got[i], w = want[i];
      if (g.period !== w.period || g.under_days !== w.under_days || g.group !== w.group || g.tab !== w.tab) {
        bad++; if (bad <= 3) console.log('    ≠', w.name, g.period, w.period, g.under_days, w.under_days); continue;
      }
      for (const k of KEYS) {
        const e = rel(g[k], w[k]);
        if (e > maxRel) maxRel = e;
        if (!(e <= 1e-9)) { bad++; if (bad <= 3) console.log('    ≠', w.name, k, g[k], w[k]); }
      }
    }
    ok(bad === 0, `${tag}: 지표 일치(상대오차 ≤1e-9)`, bad ? `${bad}칸 불일치` : '');
  }
}
console.log(`  (최대 상대오차 ${maxRel.toExponential(2)} · ${Date.now() - t0}ms)`);
// 기간 창은 늦게 시작한 전략을 뺀다 — 빠진 이름을 돌려준다
{
  const r = L.build(ctx, S, { cur: 'krw', start: '2008-01-01' });
  ok(r.out.length > 0 && r.out.every(n => !r.rows.some(x => x.name === n)), `2008~ 기간: 늦게 시작한 ${r.out.length}행은 빠지고 out 에`);
  const s = L.build(ctx, S, { cur: 'krw', start: '2012-03-01', end: '2020-06-30', series: true, tax: false, real: false });
  const row = s.rows[0], m = L.flowMetrics(S, row.series);
  ok(row.series.dates[0] >= '2012-03-01' && row.series.dates[row.series.dates.length - 1] <= '2020-06-30', 'series 는 기간 안');
  ok(Math.abs(m.multiple - row.series.value[row.series.value.length - 1] / row.total_cost) < 1e-12, 'flowMetrics 넣은 돈 대비 = 평가액 ÷ 납입');
}

// ── (3) 게시 데이터가 있으면: 같은 규칙의 거치식 곡선에 매달 넣기 ≈ ⑥ 적립식 엔진(세전·명목) ─────────────
// '🌐 합쳐 보기 > 적립식 기준'이 거치식 전략을 적립식과 같은 잣대에 세운다는 근거. 둘은 매매 방식이 조금 다르다
// (거치식 곡선 = 매일 목표 비중, 엔진 = 밴드 5%p · 납입일 매수) — 실측 차이 XIRR 0.03~0.14%p · MDD 0.2%p(2012~2025).
{
  const site = join(here, '..', '..', 'quant-lab-site', 'data');
  let nav = null, dca = null;
  try {
    const LBP = require('./lbperiod.js');
    nav = LBP.decode(JSON.parse(readFileSync(join(site, 'leaderboard_nav_stock_krw.json'), 'utf-8')));
    dca = JSON.parse(readFileSync(join(site, 'dca.json'), 'utf-8'));
  } catch (e) { console.log('  (게시 데이터 없음 — 거치식↔적립식 대조 건너뜀)'); }
  if (nav && dca) {
    const c2 = L.prepare(dca, S), s0 = '2012-01-01', e0 = '2025-12-31';
    const b = L.build(c2, S, { cur: 'krw', start: s0, end: e0, tax: false, real: false, series: true });
    for (const n of ['TQQQ · 관리 변동성 15%', 'TQQQ · 200일선 + 관리 변동성 20%', 'QLD · 관리 변동성 20%']) {
      const nr = nav.rows[n], r = b.rows.find(x => x.name === n);
      if (!nr || !r) { ok(false, `대조 전략 없음: ${n}`); continue; }
      const m1 = L.flowMetrics(S, L.navDca(nr.dates, nr.nav, s0, e0, 1e6)), m2 = L.flowMetrics(S, r.series);
      ok(Math.abs(m1.xirr - m2.xirr) < 0.005 && Math.abs(m1.mdd - m2.mdd) < 0.01,
        `거치식 곡선에 매달 넣기 ≈ 적립식 엔진: ${n}`, `XIRR ${(m1.xirr * 100).toFixed(2)}% vs ${(m2.xirr * 100).toFixed(2)}% · MDD ${(m1.mdd * 100).toFixed(1)}% vs ${(m2.mdd * 100).toFixed(1)}%`);
    }
  }
}

console.log(fail ? `\n${fail}개 실패` : '\n모두 통과');
process.exit(fail ? 1 : 0);
