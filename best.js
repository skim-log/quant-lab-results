/* web/best.js — "어떤 전략이 제일 좋은가"를 한눈에 보이게 하는 순수 계산 함수(브라우저·node 공용).
 *
 * 2026-12-02 사용자 요청: "다양한 비교군 중에서 가장 좋은 전략이 무엇인지 확 눈에 들어오면 좋겠다."
 * '최고'는 기준마다 다르므로 하나로 정하지 않고 네 가지를 겹쳐 보여 준다(app.js 가 그린다).
 *   ① 기준별 승자 카드  — winners()
 *   ② 효율선            — efficientFrontier(): 점들을 왼쪽 위에서 감싸는 경계(2026-12-03 — 그 전엔 파레토 점을 잇는 선)
 *   ③ 열별 1등·꼴찌 칸  — columnExtremes() + COL_DIR(열 이름 → 좋은 방향)
 *   ④ 두 기간 모두 효율선 위 — frontierFromMetrics() 를 실제·합성 각각에 적용해 교집합
 * 테스트: node web/best.test.mjs
 */
(function (root) {
  'use strict';

  /** 열 이름 → 좋은 방향(+1 = 클수록 좋음, −1 = 작을수록 좋음). 목록에 없는 열은 칠하지 않는다. */
  const COL_DIR = {
    'CAGR': 1, 'MDD': 1 /* 음수 — 0 에 가까울수록(클수록) 좋음 */, 'Sharpe': 1, 'Sortino': 1, 'Calmar': 1,
    '총수익': 1, '승률': 1, '연변동성': -1,
    'XIRR(USD)': 1, 'XIRR(KRW)': 1, 'XIRR(KRW)세후': 1,
  };

  const ok = v => v != null && typeof v === 'number' && isFinite(v);

  /**
   * 효율선(파레토 경계) — 위험(작을수록 좋음)·수익(클수록 좋음) 두 축에서 다른 점에 '둘 다 같거나 낫고 하나는
   * 확실히 나은' 점이 없는 점들. points = [{name, risk, ret}] → 경계 위 이름의 Set.
   * 값이 없는 점은 경계에 들지 않고, 다른 점을 지배하지도 않는다.
   */
  function paretoFrontier(points) {
    const pts = (points || []).filter(p => p && ok(p.risk) && ok(p.ret));
    const out = new Set();
    for (const p of pts) {
      const dominated = pts.some(q => q !== p && q.risk <= p.risk && q.ret >= p.ret && (q.risk < p.risk || q.ret > p.ret));
      if (!dominated) out.add(p.name);
    }
    return out;
  }

  /** 경계 위 점들을 위험 오름차순으로 — 효율선을 그릴 때 잇는 순서. */
  function frontierPath(points, frontier) {
    return (points || []).filter(p => frontier.has(p.name) && ok(p.risk) && ok(p.ret))
      .sort((a, b) => a.risk - b.risk || a.ret - b.ret);
  }

  /** '사실상 같다'의 폭 — 수익(또는 낙폭) 차이가 0.5%p 미만이면 같은 것으로 본다(비용·데이터 가정 차이 수준). */
  const SAME_EPS = 0.005;

  /**
   * 효율선(2026-12-03 사용자 요청: "파레토 점을 이어 버리니 수익은 비슷한데 낙폭 차이가 큰 전략도 같은 선에 묶인다 —
   * 진짜 효율선이 어디인지 그려 달라"). 점들을 왼쪽 위에서 감싸는 볼록 경계다.
   *
   * 축을 x = −ln(1 − 낙폭), y = ln(1 + 연수익) 으로 바꿔 위쪽 볼록 껍질을 구한다. 이 축에선 두 전략을 매일 같은 비율로
   * 섞은 결과가 두 점을 잇는 선분보다 **항상 같거나 위·왼쪽**이다 — 하루 수익의 로그가 오목하므로(Jensen) 섞은 쪽의
   * 어느 구간 로그 수익도 두 전략 로그 수익의 가중 평균 이상 → 연수익은 그 이상, 최대 낙폭은 그 이하. 그래서
   * **선 아래 점 = 선 위 두 전략을 섞으면 같은 낙폭에서 더 벌 수 있는 전략**이다(같은 기간·비용 무시 기준. 적립식
   * XIRR 이나 기간이 서로 다른 랭킹 '전체'에선 근사).
   * 끝 다듬기: 가장 많이 버는 점까지 가되, 최고 수익과 SAME_EPS 안으로 버는 점 중 가장 덜 빠지는 점에서 멈추고
   * (수익이 사실상 같으면 덜 빠지는 쪽), 시작도 최소 낙폭과 SAME_EPS 안인 점 중 가장 많이 버는 점에서 시작한다.
   *
   * points = [{name, risk(낙폭 크기 ≥ 0), ret}], opts.unit = 값의 단위(1 = 비율, 100 = %), opts.eps(기본 SAME_EPS, 비율).
   * → { set: 효율선 위 이름 Set, path: [{risk, ret}] 그림용 곡선(같은 단위), vertices: 꼭짓점 점들(낙폭 오름차순),
   *     at(risk): 그 낙폭에서 효율선의 수익(범위 밖이면 null) }
   */
  function efficientFrontier(points, opts) {
    const o = opts || {}, u = o.unit || 1, eps = o.eps != null ? o.eps : SAME_EPS;
    const tx = r => -Math.log(1 - Math.min(Math.max(r / u, 0), 0.9999)), ty = c => Math.log(1 + Math.max(c / u, -0.9999));
    const P = (points || []).filter(p => p && ok(p.risk) && ok(p.ret))
      .map(p => ({ p, x: tx(p.risk), y: ty(p.ret) })).sort((a, b) => a.x - b.x || b.y - a.y);
    const empty = { set: new Set(), path: [], vertices: [], at: () => null };
    if (!P.length) return empty;
    let H = [];                                         // 위쪽 볼록 껍질(단조 사슬) — 같은 낙폭이면 더 버는 점만
    for (const q of P) {
      if (H.length && q.x === H[H.length - 1].x) continue;
      while (H.length >= 2) {
        const a = H[H.length - 2], b = H[H.length - 1];
        if ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) >= 0) H.pop(); else break;
      }
      H.push(q);
    }
    let k = 0;
    H.forEach((h, i) => { if (h.y > H[k].y) k = i; });
    H = H.slice(0, k + 1);                              // 최고 수익 뒤는 더 빠지고 덜 버는 내리막
    const top = H[H.length - 1].p.ret / u;
    H = H.slice(0, H.findIndex(h => h.p.ret / u >= top - eps) + 1);
    const low = H[0].p.risk / u;
    let st = 0;
    H.forEach((h, i) => { if (h.p.risk / u <= low + eps) st = i; });
    H = H.slice(st);
    const yAt = x => {
      if (x < H[0].x - 1e-12 || x > H[H.length - 1].x + 1e-12) return null;
      for (let i = 0; i < H.length - 1; i++) {
        const a = H[i], b = H[i + 1];
        if (x <= b.x + 1e-12) return a.y + (b.y - a.y) * (Math.min(Math.max(x, a.x), b.x) - a.x) / ((b.x - a.x) || 1);
      }
      return H[H.length - 1].y;
    };
    const set = new Set();
    for (const q of P) { const y = yAt(q.x); if (y != null && q.y >= y - 1e-9) set.add(q.p.name); }
    const back = (x, y) => ({ risk: (1 - Math.exp(-x)) * u, ret: (Math.exp(y) - 1) * u });
    const path = [];
    for (let i = 0; i < H.length; i++) {
      if (i === 0) { path.push(back(H[0].x, H[0].y)); continue; }
      const a = H[i - 1], b = H[i];
      for (let t = 1; t <= 16; t++) path.push(back(a.x + (b.x - a.x) * t / 16, a.y + (b.y - a.y) * t / 16));
    }
    const at = risk => { const y = ok(risk) ? yAt(tx(risk)) : null; return y == null ? null : (Math.exp(y) - 1) * u; };
    return { set, path, vertices: H.map(h => h.p), at };
  }

  /** 지표 객체 {name: {CAGR, mdd}} → 효율선 위 이름 Set(MDD 는 음수 — 크기를 위험으로). */
  function frontierFromMetrics(byName) {
    return efficientFrontier(Object.entries(byName || {}).map(([name, m]) =>
      ({ name, risk: m && ok(m.mdd) ? Math.abs(m.mdd) : null, ret: m ? m.CAGR : null }))).set;
  }

  /**
   * 열별 1등·꼴찌 값. names × cols 의 값을 valFn(name, col) 로 읽어 COL_DIR 방향으로 고른다.
   * 값이 2개 미만이거나 전부 같은 열은 칠하지 않는다(1등이 의미 없음). → {col: {best, worst}}
   */
  function columnExtremes(names, cols, valFn, dirs) {
    const D = dirs || COL_DIR, out = {};
    for (const col of cols) {
      const dir = D[col];
      if (!dir) continue;
      const vs = names.map(n => valFn(n, col)).filter(ok);
      if (vs.length < 2) continue;
      const hi = Math.max(...vs), lo = Math.min(...vs);
      if (hi === lo) continue;
      out[col] = dir > 0 ? { best: hi, worst: lo } : { best: lo, worst: hi };
    }
    return out;
  }

  /**
   * 기준별 승자. criteria = [{key, dir}], valFn(name, key) → [{key, winner, value, runner, runnerValue}].
   * 값이 하나도 없는 기준은 winner = null.
   */
  function winners(names, criteria, valFn) {
    return criteria.map(c => {
      const ranked = names.map(n => ({ n, v: valFn(n, c.key) })).filter(x => ok(x.v))
        .sort((a, b) => (c.dir || 1) * (b.v - a.v));
      const w = ranked[0], r = ranked[1];
      return { key: c.key, winner: w ? w.n : null, value: w ? w.v : null,
               runner: r ? r.n : null, runnerValue: r ? r.v : null };
    });
  }

  const API = { COL_DIR, SAME_EPS, paretoFrontier, frontierPath, efficientFrontier, frontierFromMetrics, columnExtremes, winners };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.BEST = API;
})(typeof window !== 'undefined' ? window : globalThis);
