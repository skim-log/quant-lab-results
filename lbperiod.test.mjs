// 🏆 랭킹 기간 재계산(web/lbperiod.js) 테스트 — `node web/lbperiod.test.mjs`
// 지표 식은 app.js 의 computeMetrics 를 **그대로 떼어 와서** 쓴다(상세 화면과 같은 숫자인지가 요점이므로 복제하지 않는다).
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
const require = createRequire(import.meta.url);
const L = require('./lbperiod.js');
const here = dirname(fileURLToPath(import.meta.url));

const src = readFileSync(join(here, 'app.js'), 'utf8');
const m = /function mean\(a\)[\s\S]*?\r?\nfunction computeMetrics\([\s\S]*?\r?\n}\r?\n/.exec(src);
if (!m) { console.error('app.js 에서 computeMetrics 를 찾지 못함'); process.exit(1); }
const computeMetrics = new Function(m[0] + '\nreturn computeMetrics;')();

let fail = 0;
const ok = (cond, name, detail = '') => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (detail ? ' — ' + detail : '')); if (!cond) fail++; };
const near = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// 월별 곡선 2개(같은 날짜열 공유, 하나는 늦게 시작) + 일별 곡선 1개
const mDates = ['2010-01-29', '2010-02-26', '2010-03-31', '2010-04-30', '2010-05-31', '2010-06-30', '2010-07-30', '2010-08-31'];
const dd = d => d.map((x, i) => i ? (Date.parse(x) - Date.parse(d[i - 1])) / 86400000 : 0);
const dDates = ['2010-03-01', '2010-03-02', '2010-03-03', '2010-03-04', '2010-03-05', '2010-03-08', '2010-03-09'];
const payload = {
  cal: { 'a#0': { d0: mDates[0], dd: dd(mDates), ppy: 12 }, 'b#0': { d0: dDates[0], dd: dd(dDates), ppy: 252 } },
  rows: {
    '긴 월별': { c: 'a#0', i: 0, v: [1, 1.02, 0.99, 1.05, 1.04, 1.10, 1.08, 1.12] },
    '늦은 월별': { c: 'a#0', i: 3, v: [1, 0.97, null, 1.03, 1.06] },
    '일별': { c: 'b#0', i: 0, v: [100, 101, 99.5, 102, 103, 101, 104] },
    '깨진 행': { c: 'zz', i: 0, v: [1, 2] },
  },
};

console.log('## decode');
const D = L.decode(payload);
ok(Object.keys(D.rows).length === 3, '깨진 행(없는 cal)은 버린다', Object.keys(D.rows).join(','));
ok(D.rows['긴 월별'].dates.join() === mDates.join(), '날짜열 복원');
ok(D.rows['늦은 월별'].first === '2010-04-30' && D.rows['늦은 월별'].last === '2010-08-31', '시작 위치(i)·끝', D.rows['늦은 월별'].first);
ok(D.rows['일별'].dates[5] === '2010-03-08' && D.rows['일별'].ppy === 252, '일별 주말 건너뛰기 · ppy');
ok(D.minStart === '2010-01-29' && D.maxEnd === '2010-08-31', '전체 최소·최대', `${D.minStart} ${D.maxEnd}`);

console.log('## covers (경계 여유: 월별 35일 · 일별 10일)');
ok(L.covers(D.rows['긴 월별'], '2010-01-01', '2010-08-31'), '월별: 1월 1일 시작도 1월 말 첫 점으로 덮음');
ok(!L.covers(D.rows['늦은 월별'], '2010-01-01', '2010-08-31'), '늦게 시작한 전략은 빠진다');
ok(L.covers(D.rows['늦은 월별'], '2010-04-01', '2010-09-30'), '끝은 한 달 안쪽이면 덮음');
ok(!L.covers(D.rows['일별'], '2010-02-01', '2010-03-09'), '일별: 시작 28일 늦으면 빠짐');
ok(L.covers(D.rows['일별'], '2010-02-25', '2010-03-12'), '일별: 4~5일 차이는 덮음');

console.log('## windowMetrics = app.js computeMetrics(같은 구간)');
const w = L.windowMetrics(D.rows['긴 월별'], '2010-02-01', '2010-07-31', computeMetrics);
const ref = computeMetrics(mDates.slice(1, 7), [1.02, 0.99, 1.05, 1.04, 1.10, 1.08], 12);
ok(w && ['CAGR', 'ann_vol', 'sharpe', 'sortino', 'mdd', 'calmar', 'total'].every(k => near(w[k], ref[k])), '지표 일치', w && `CAGR ${w.CAGR.toFixed(6)}`);
ok(w && w.period === '2010-02-26~2010-07-30', '실제 구간 문자열', w && w.period);
const w2 = L.windowMetrics(D.rows['늦은 월별'], '2010-04-01', '2010-08-31', computeMetrics);
ok(w2 && near(w2.total, 1.06 / 1 - 1), '빈 값(null)은 건너뛰고 계산', w2 && w2.total.toFixed(4));
ok(L.windowMetrics(D.rows['늦은 월별'], '2010-01-01', '2010-08-31', computeMetrics) === null, '덮지 못하면 null');
ok(L.windowMetrics(D.rows['일별'], '2010-03-01', '2010-03-02', computeMetrics) === null, '점 3개 미만이면 null');

console.log('## commonWindow');
const cw = L.commonWindow(['2006-02-28~2026-10-31', '2010-02-11~2026-12-01', '1999-03-10~2026-11-30']);
ok(cw && cw.lo === '2010-02-11' && cw.hi === '2026-10-31', '가장 늦은 시작 ~ 가장 이른 끝', JSON.stringify(cw));
ok(L.commonWindow(['2000-01-31~2005-12-30', '2010-01-29~2020-12-31']) === null, '겹치지 않으면 null');
ok(L.commonWindow(['2000-01-31~2005-12-30', '']) === null, '기간을 모르는 전략이 있으면 null');
ok(Math.abs(L.years('2016-12-01', '2026-12-01') - 10) < 0.01, '연수');

if (fail) { console.error(`\n${fail}건 실패`); process.exit(1); }
console.log('\n모두 통과');
