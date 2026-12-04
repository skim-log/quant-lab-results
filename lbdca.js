/**
 * 🏆 랭킹 — 적립식 다시 계산(2026-12-03 사용자 요청: "적립식은 왜 시작·종료를 고를 수 없고, 공통 구간·선택 비교도 없나",
 * "자산배분·주식·적립식을 모두 합쳐서도 볼 수 있을까? 적립식은 거치식과 다른데 함께 비교할 수 있나").
 *
 * 1) build(ctx, S, opts) — 적립식 탭 표를 **기간별로** 다시 계산. src/strategies/us/dca_ranking.build 미러
 *    (같은 전략·같은 이름·같은 조건 — 각 서브탭의 엔진 web/dca.js 를 그대로 부른다). 패리티: web/lbdca.test.mjs.
 *    opts: {cur, start, end, tax(기본 true), real(기본 true), series(기본 false)}.
 * 2) navDca(dates, nav, s, e, amount) — 거치식 전략의 곡선에 **매달 같은 금액을 넣었다면**(매달 첫 데이터 날짜에 매수).
 *    '🌐 전체 합쳐 보기 > 적립식 기준'에서 거치식 전략을 적립식 전략과 같은 잣대(XIRR)에 세우는 길.
 * 3) flowMetrics(S, ser) — 위 두 경로를 **같은 식**으로 재는 지표(XIRR·평가액 MDD·원금 밑돈 최장(달력 일수)·넣은 돈 대비).
 *
 * 왜 거치식과 적립식을 그냥 한 줄에 세우면 안 되나: 거치식 CAGR 은 '처음 넣은 1원이 몇 %씩 불었나'(시간가중),
 * 적립식 XIRR 은 '매달 넣은 돈 전체가 평균 몇 %로 불었나'(금액가중)라 같은 자산이라도 숫자가 다르다(늦게 넣은 돈은
 * 짧게 굴러서). 같은 잣대로 세우려면 **돈을 넣는 방식을 하나로 맞춰야** 한다 — 그래서 합쳐 보기는 '거치식 기준'(거치식
 * 전략만, CAGR)과 '적립식 기준'(모든 전략에 매달 같은 금액, XIRR) 두 가지로 보여 준다. 적립식 기준은 거치식 곡선에서 세금을
 * 계산할 수 없어서 모두 **세전**, 물가 자료가 없는 옛 구간 전략이 있어 모두 **명목 고정(매달 같은 금액)**으로 맞춘다.
 */
'use strict';
(function (root) {
  const PLAIN = ['qqq', 'qld', 'tqqq', 'spy', 'sso', 'upro', 'schd', 'vti', 'jepi', 'soxx', 'soxl'];
  const UNDER = { qld: 'qqq', tqqq: 'qqq', sso: 'spy', upro: 'spy', soxl: 'soxx' };
  const SWITCH = ['qld', 'tqqq'];
  const SIG = ['qld', 'tqqq'];
  const DEFENSE = ['qld', 'tqqq', 'sso', 'upro', 'soxl'];
  const MONTHLY = { krw: 1000000, usd: 1000 };
  const DEF_LABEL = { ma200: '200일선', mv15: '관리 변동성 15%', mv20: '관리 변동성 20%', combo: '200일선 + 관리 변동성 20%' };
  const TOL_DAYS = 35;                 // dca_ranking.TOL_DAYS — 적립은 달 단위라 한 달 남짓 늦은 시작까지 같은 기간
  const NO_TAX = { cgt_rate: 0, interest_tax: 0 };
  const DAY = 86400000;

  const parse = s => Date.parse(s + 'T00:00:00Z');
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const addDays = (s, n) => iso(parse(s) + n * DAY);
  const tick = a => String(a.label).split(' ·')[0].trim();
  /** np.argmax(pred) — 하나도 없으면 0(파이썬과 같은 퇴각). */
  function firstIdx(arr, pred) { for (let i = 0; i < arr.length; i++) if (pred(arr[i], i)) return i; return 0; }

  /** dca.json 한 번만 준비 — 자산별 일간수익(마스터 축 전체)·신호·방어 비중. 기간·통화를 바꿔도 재사용한다. */
  function prepare(p, S) {
    const by = {};
    for (const a of p.assets) by[a.key] = a;
    const n = p.dates.length, dpy = p.dpy || 252;
    const rets = {};
    for (const k of Object.keys(by)) rets[k] = S.assetReturns(p, by[k], 0, n - 1, 'mixed').ret;
    const price = {};
    for (const k of ['qqq', 'spy', 'soxx']) if (by[k]) price[k] = S.priceFromReturns(rets[k], by[k].hist_start_idx);
    const qOn = price.qqq ? S.maSignal(price.qqq, 200) : null;
    const sigLo = qOn ? firstIdx(qOn, v => v === v) : 0;
    const bond = (p.bond && p.bond.length) ? Float64Array.from(p.bond, v => (v == null ? NaN : v)) : null;
    const bLo = bond ? firstIdx(bond, v => v !== 0) : 0;
    const weights = {}, wLo = {};
    for (const k of DEFENSE) {
      const a = by[k], u = UNDER[k];
      if (!a || !price[u]) continue;
      weights[k] = S.defenseWeights(price[u], +a.leverage, { dpy });
      wLo[k] = firstIdx(weights[k].ma200, (v, i) => v === v && weights[k].mv20[i] === weights[k].mv20[i]);
    }
    return { p, by, n, dpy, rets, qOn, sigLo, bond, bLo, weights, wLo };
  }

  /** 적립식 탭 행 — dca_ranking.build 와 같은 이름·순서·지표(키도 같다). opts.series 면 평가액 경로를 붙인다. */
  function build(ctx, S, opts) {
    const o = opts || {}, cur = o.cur || 'krw', krw = cur === 'krw';
    const { p, by, n, dpy, rets, qOn, sigLo, bond, bLo, weights, wLo } = ctx;
    const dates = p.dates;
    let hi = n - 1;
    if (o.end) while (hi >= 0 && dates[hi] > o.end) hi--;
    let sIdx = 0, limit = null;
    if (o.start) { while (sIdx < n && dates[sIdx] < o.start) sIdx++; limit = addDays(o.start, TOL_DAYS); }
    const costs = o.tax === false ? NO_TAX : undefined;
    const cpi = o.real === false ? null : (krw ? p.cpi_krw : p.cpi_usd);
    const scale = (cpi && cpi.length) ? cpi : null;
    const monthly = MONTHLY[cur];
    const base = { rf: p.rf, krw, scale, dpy, costs };
    const rows = [], out = [];
    const ok = (lo0, names) => {                    // 기간 안의 실제 시작 — 다 덮지 못하면 null(빠진 행 이름은 out 에)
      if (limit !== null && dates[lo0] > limit) { out.push(...[].concat(names)); return null; }
      const lo = Math.max(lo0, sIdx);
      return lo < hi ? lo : null;
    };
    const push = (name, group, a, tab, sim, lo) => {
      const m = S.switchMetrics(dates, sim);
      if (!m) return;
      const r = { name, group, asset: tick(a), cur, tab, xirr: m.xirr, mdd: m.mdd, under_days: m.underDays,
        multiple: m.multiple, final: m.final, total_cost: m.totalCost, tax: m.taxTotal, period: `${m.start}~${m.end}` };
      if (o.series) {
        r.series = { dates: dates.slice(lo, hi + 1), value: sim.equity, cost: sim.cost,
          flows: sim.flows.map(f => [f[0] - lo, f[1]]) };
      }
      rows.push(r);
    };
    const sub = (arr, lo) => arr.subarray(lo, hi + 1);
    // 그냥 적립
    for (const k of PLAIN) {
      const a = by[k]; if (!a) continue;
      const name = `${tick(a)} 그냥 적립`, lo = ok(a.real_start_idx, name); if (lo === null) continue;
      const buy = S.monthFirstIndices(dates, lo, hi);
      push(name, '그냥 적립', a, 'us_dca',
        S.defenseSimulate(dates, sub(rets[k], lo), p.fx, buy, monthly, null, Object.assign({ offset: lo }, base)), lo);
    }
    // ③ 이평 필터 전환(QQQ 200일선 · 안전자산 QQQ)
    if (qOn) {
      for (const k of SWITCH) {
        const a = by[k], q = by.qqq; if (!a || !q) continue;
        for (const [mode, lab] of [['all', '전량 전환'], ['new', '신규분만']]) {
          const name = `${tick(a)} · 200일선 이평 전환(${lab}↔QQQ)`;
          const lo = ok(Math.max(a.real_start_idx, q.real_start_idx, sigLo), name); if (lo === null) continue;
          const buy = S.monthFirstIndices(dates, lo, hi);
          push(name, '이평 필터 전환', a, 'dca_switch', S.switchSimulate(dates, sub(rets[k], lo), sub(rets.qqq, lo), p.fx, buy,
            monthly, Object.assign({ offset: lo, on: qOn, mode, safe: 'asset' }, base)), lo);
        }
      }
    }
    // ④ 9-Sig(채권 레그)
    if (bond) {
      for (const k of SIG) {
        const a = by[k]; if (!a) continue;
        const name = `${tick(a)} · 9-Sig(채권)`, lo = ok(Math.max(a.real_start_idx, bLo), name); if (lo === null) continue;
        const buy = S.monthFirstIndices(dates, lo, hi);
        push(name, '9-Sig', a, 'dca_sig', S.sigSimulate(dates, sub(rets[k], lo), sub(bond, lo), p.fx, buy, monthly,
          Object.assign({ offset: lo, mode: 'sig', safe: 'asset' }, base)), lo);
      }
    }
    // ⑥ MDD 방어(계좌 전체 / 기존분만) — 규칙 8개를 한 번에(compareDefense)
    for (const k of DEFENSE) {
      const a = by[k], u = by[UNDER[k]]; if (!a || !u || !weights[k]) continue;
      const names = [];
      for (const rule of Object.keys(DEF_LABEL)) names.push(`${tick(a)} · ${DEF_LABEL[rule]}`, `${tick(a)} · ${DEF_LABEL[rule]} · 기존분만`);
      const lo = ok(Math.max(a.real_start_idx, u.real_start_idx, wLo[k]), names); if (lo === null) continue;
      const buy = S.monthFirstIndices(dates, lo, hi);
      const cmp = S.compareDefense(dates, sub(rets[k], lo), sub(rets[UNDER[k]], lo), p.fx, buy, monthly, weights[k],
        Object.assign({ offset: lo }, base));
      for (const rule of Object.keys(DEF_LABEL)) {
        push(`${tick(a)} · ${DEF_LABEL[rule]}`, 'MDD 방어', a, 'dca_defense', cmp.sims[rule], lo);
        push(`${tick(a)} · ${DEF_LABEL[rule]} · 기존분만`, 'MDD 방어 · 기존분만', a, 'dca_defense', cmp.sims[rule + '_keep'], lo);
      }
    }
    return { rows, out };
  }

  /** 이 페이로드에서 적립식 전략이 가능한 [가장 이른 시작, 끝] — 기간 칸의 최소·최대. */
  function span(ctx) {
    const { p, by } = ctx;
    let lo = Infinity;
    for (const k of PLAIN) if (by[k]) lo = Math.min(lo, by[k].real_start_idx);
    return { minStart: p.dates[isFinite(lo) ? lo : 0], maxEnd: p.dates[p.dates.length - 1] };
  }

  /** 거치식 곡선에 매달 같은 금액(amount, 명목) — 매달 첫 데이터 날짜에 그날 NAV 로 산다. 빈 값(null)은 건너뛴다. */
  function navDca(dates, nav, s, e, amount) {
    const amt = amount || 1;
    let lo = 0, hi = dates.length - 1;
    if (s) while (lo <= hi && dates[lo] < s) lo++;
    if (e) while (hi >= lo && dates[hi] > e) hi--;
    const D = [], value = [], cost = [], flows = [];
    let units = 0, paid = 0, prev = '';
    for (let i = lo; i <= hi; i++) {
      const v = nav[i];
      if (v == null || !(v > 0)) continue;
      const ym = dates[i].slice(0, 7);
      if (ym !== prev) { units += amt / v; paid += amt; flows.push([D.length, -amt]); prev = ym; }
      D.push(dates[i]); value.push(units * v); cost.push(paid);
    }
    return { dates: D, value, cost, flows };
  }

  /** 적립 경로 → 지표. XIRR(금액가중, 끝날 평가액으로 청산) · 평가액 MDD · 원금 밑돈 최장(달력 일수) · 넣은 돈 대비. */
  function flowMetrics(S, ser) {
    const { dates, value, cost, flows } = ser || {};
    const n = value ? value.length : 0;
    if (n < 2 || !(cost[n - 1] > 0)) return null;
    let peak = -Infinity, mdd = 0, under = -1, best = 0;
    for (let i = 0; i < n; i++) {
      if (value[i] > peak) peak = value[i];
      if (peak > 0) { const d = value[i] / peak - 1; if (d < mdd) mdd = d; }
      if (value[i] < cost[i]) {
        if (under < 0) under = i;
        const days = (parse(dates[i]) - parse(dates[under])) / DAY;
        if (days > best) best = days;
      } else under = -1;
    }
    return { xirr: S.xirr(dates, flows, n - 1, value[n - 1]), mdd, under_cal: best, multiple: value[n - 1] / cost[n - 1],
      period: `${dates[0]}~${dates[n - 1]}` };
  }

  const API = { PLAIN, UNDER, SWITCH, SIG, DEFENSE, MONTHLY, DEF_LABEL, TOL_DAYS, prepare, build, span, navDca, flowMetrics };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.LBDCA = API;
})(typeof window !== 'undefined' ? window : globalThis);
