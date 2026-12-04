/* 🏆 랭킹 기간 재계산 — leaderboard_nav_<영역>_<통화>.json 풀기 + 고른 기간의 지표 (2026-12-03).
 *
 * 랭킹표의 숫자는 전략마다 '자기 전체 기간'이라(1871~ 도 2010~ 도 있다) 같은 잣대가 아니다. 사용자가 기간을
 * 고르면 이 모듈이 각 전략 곡선에서 그 구간을 잘라 지표를 다시 계산한다. 지표 식은 호출부가 넘기는
 * computeMetrics(app.js — 상세 화면의 기간 재계산과 같은 함수)를 그대로 쓴다 → 같은 기간이면 상세 화면과 같은 숫자.
 *
 * 규칙: 고른 기간 **전체를 데이터가 덮는 전략만** 줄 세운다(시작이 늦은 전략을 짧은 구간으로 끼워 넣으면 다시
 * 다른 잣대가 된다). 경계 여유는 월별 곡선 35일(월말 점 간격) · 그 밖 10일(주말·연휴·발표 지연).
 * 형식은 scripts/build_dashboard.py `_LbNav` 참조. node 테스트: web/lbperiod.test.mjs.
 */
(function (root) {
  'use strict';
  const DAY = 86400000;
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const parse = s => Date.parse(String(s).slice(0, 10) + 'T00:00:00Z');
  function addDays(s, n) { return iso(parse(s) + n * DAY); }

  /** 페이로드 → { rows: {이름: {dates, nav, ppy, first, last}}, minStart, maxEnd } */
  function decode(payload) {
    const cals = {};
    for (const [k, c] of Object.entries((payload && payload.cal) || {})) {
      const dd = c.dd || [], dates = new Array(dd.length);
      let t = parse(c.d0);
      for (let i = 0; i < dd.length; i++) { t += dd[i] * DAY; dates[i] = iso(t); }
      cals[k] = { dates, ppy: c.ppy || 12 };
    }
    const rows = {};
    let minStart = null, maxEnd = null;
    for (const [name, r] of Object.entries((payload && payload.rows) || {})) {
      const cal = cals[r.c]; if (!cal || !Array.isArray(r.v)) continue;
      const dates = cal.dates.slice(r.i, r.i + r.v.length);
      if (dates.length !== r.v.length) continue;          // 깨진 행은 버린다(기간 모드에서 '데이터 없음'으로 빠짐)
      let first = null, last = null;
      for (let i = 0; i < r.v.length; i++) if (r.v[i] != null) { if (first === null) first = dates[i]; last = dates[i]; }
      if (first === null) continue;
      rows[name] = { dates, nav: r.v, ppy: cal.ppy, first, last };
      if (minStart === null || first < minStart) minStart = first;
      if (maxEnd === null || last > maxEnd) maxEnd = last;
    }
    return { rows, minStart, maxEnd };
  }

  /** 이 전략 데이터가 [s, e] 를 다 덮는가(경계 여유 포함). */
  function covers(row, s, e) {
    const tol = row.ppy <= 12 ? 35 : 10;
    return row.first <= addDays(s, tol) && row.last >= addDays(e, -tol);
  }

  /** [s, e] 구간 지표 — 다 덮지 못하면 null. 결과는 computeMetrics 키 + period('첫날~끝날'). */
  function windowMetrics(row, s, e, computeMetrics) {
    if (!row || !covers(row, s, e)) return null;
    const dW = [], nW = [];
    for (let i = 0; i < row.dates.length; i++) {
      const d = row.dates[i], v = row.nav[i];
      if (v != null && d >= s && d <= e) { dW.push(d); nW.push(v); }
    }
    if (dW.length < 3) return null;
    const m = computeMetrics(dW, nW, row.ppy);
    m.period = dW[0] + '~' + dW[dW.length - 1];
    return m;
  }

  /** 'YYYY-MM-DD~YYYY-MM-DD' 기간 문자열들의 공통 구간 → {lo, hi} | null(겹치지 않음). */
  function commonWindow(periods) {
    let lo = null, hi = null;
    for (const p of periods) {
      const m = /^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/.exec(String(p || ''));
      if (!m) return null;
      if (lo === null || m[1] > lo) lo = m[1];
      if (hi === null || m[2] < hi) hi = m[2];
    }
    return lo && hi && lo < hi ? { lo, hi } : null;
  }

  /** 두 날짜 사이 연수(소수 1자리 표시용). */
  function years(s, e) { return (parse(e) - parse(s)) / DAY / 365.25; }

  const API = { decode, covers, windowMetrics, commonWindow, addDays, years };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.LBP = API;
})(typeof window !== 'undefined' ? window : globalThis);
