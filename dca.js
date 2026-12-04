/* web/dca.js — 적립식(DCA) 시뮬레이터 클라이언트 계산 엔진.
 *
 * Python src/strategies/us/dca_sim.py 미러(패리티 테스트 web/dca.test.mjs 가 강제).
 * dca.json 에 임베드된 마스터 날짜축 + family 일간수익 + 실제 ETF 일간수익 + 금리 + 환율에서
 * 임의의 월적립금·기간·종목·레버리지로 평가액·XIRR·낙폭·L 스윕을 브라우저에서 즉석 재계산한다.
 *
 * 레버리지 일간수익:  r_L = L·u − (L−1)·rf/dpy − expense/dpy − L·spread/dpy   (하한 −0.99 클립)
 * 적립식:            매월 첫 거래일에 monthly(적립통화) 납입 → 그날 환율로 USD 환전 → 수수료 차감 후 매수
 * 거치식(일시불):     같은 총액(monthly × 매수횟수)을 첫 매수일에 한 번에 → 같은 규약으로 보유(lumpSum)
 *
 * 비교 기준 3택(화면 토글과 1:1, dca_sim.py 헤더와 같은 규약):
 *   ① 명목 고정  simulate()                 매달 같은 명목 금액 — 순수 '시점 효과'
 *   ② 실질 고정  simulate({scale: CPI}) 기본  매달 같은 구매력(A_t = monthly × CPI_t / CPI_첫매수일).
 *                                           거치식 투입액은 monthly × 매수횟수 로 불변 → 같은 구매력 비교.
 *   ③ 현금 이자  cashGlide()                미투입분을 단기금리로 굴린다(적립식이 주식+예금 배분이 된다)
 *   ②와 ③은 상호배타 — lumpSum·cashGlide 는 scale 을 명시적으로 벗긴다.
 *
 * ※ 파이썬과 어긋나기 쉬운 지점(패리티 테스트가 지키는 계약):
 *   - 매수일 = '연*100+월'이 바뀌는 첫 인덱스 (월 1일이 휴장이면 그 달 첫 거래일)
 *   - 수수료는 매수금액에서 차감(주수 = 금액×(1−fee)/가격), 매도 없음
 *   - 평가액 = 주수 × 가격 × 그날 환율 (환율은 마스터 축에 이미 ffill 되어 들어온다)
 *   - XIRR 은 이분법 200회 고정(연율 365.25일 기준), 부호는 납입=음수·최종평가액=양수
 *   - 1x 자산의 'family ETF 구간'에서는 운용보수를 다시 빼지 않는다(수정종가가 이미 실비용 반영)
 */
'use strict';
(function (root) {
  const DPY = 252;
  const CLIP = -0.99;

  // ── 기간 슬라이스 ──────────────────────────────────────────────────────────
  /** 정렬된 ISO 날짜 배열에서 [start,end] 포함 인덱스 범위 [lo,hi]. 비면 null. */
  function sliceRange(dates, start, end) {
    let lo = 0, hi = dates.length - 1;
    if (start) { while (lo <= hi && dates[lo] < start) lo++; }
    if (end) { while (hi >= lo && dates[hi] > end) hi--; }
    if (lo > hi) return null;
    return [lo, hi];
  }

  /** 매월 첫 거래일의 위치 인덱스(dates 는 'YYYY-MM-DD'). dca_sim.month_first_indices 미러. */
  function monthFirstIndices(dates, lo, hi) {
    lo = lo || 0; hi = (hi == null ? dates.length - 1 : hi);
    const out = [];
    let prev = '';
    for (let i = lo; i <= hi; i++) {
      const ym = dates[i].slice(0, 7);
      if (ym !== prev) { out.push(i); prev = ym; }
    }
    return out;
  }

  // ── 수익률 조립 ────────────────────────────────────────────────────────────
  /** 상수 레버리지 일간수익. u/rf 동일 길이 배열. */
  function leverReturns(u, rf, L, opts) {
    opts = opts || {};
    const dpy = opts.dpy || DPY, exp = opts.expense || 0, spr = opts.spread || 0;
    const drag = exp / dpy;
    const out = new Float64Array(u.length);
    for (let i = 0; i < u.length; i++) {
      const r = L * u[i] - (L - 1) * (rf[i] || 0) / dpy - drag - L * spr / dpy;
      out[i] = r < CLIP ? CLIP : r;
    }
    return out;
  }

  /**
   * 자산 하나의 일간수익을 마스터 축 [lo,hi] 구간에 대해 조립.
   * d: dca.json, asset: assets[] 원소, source: 'mixed'(합성+실제) | 'real'(실제만)
   * 반환 {ret: Float64Array, lo, hi} — ret[0] 이 마스터 인덱스 lo 에 대응.
   */
  function assetReturns(d, asset, lo, hi, source) {
    const fam = d.families[asset.family];
    const famStart = fam.start_idx, famRet = fam.ret;
    const real = asset.real ? d.reals[asset.real] : null;
    const n = hi - lo + 1;
    const out = new Float64Array(n);
    const dpy = d.dpy || DPY;
    const exp = asset.expense || 0, spr = asset.spread || 0, L = asset.leverage;
    // 실제 데이터가 시작되는 마스터 인덱스: 별도 실제 시리즈가 있으면 그 시작, 없으면 family ETF 상장
    const realIdx = real ? real.start_idx : fam.etf_start_idx;
    for (let i = 0; i < n; i++) {
      const m = lo + i;                        // 마스터 인덱스
      const fi = m - famStart;                 // family 배열 인덱스
      const u = (fi >= 0 && fi < famRet.length) ? famRet[fi] : 0;
      const rfv = (d.rf[m] || 0) / dpy;
      let r;
      if (real && m >= real.start_idx) {
        const ri = m - real.start_idx;
        r = ri < real.ret.length ? real.ret[ri] : 0;          // ③ 실제 펀드 수익률(실비용 반영)
      } else if (L === 1 && m >= fam.etf_start_idx) {
        // ② family 가 이미 실제 1x ETF(수정종가=실비용 반영) → 운용보수를 다시 빼지 않는다.
        //    VOO·VTI 처럼 별도 실제 시리즈가 있는 1x 도 그 상장 이전 구간은 여기로 온다
        //    (SPY 수익률에 VOO 보수를 덧씌우면 이중부과가 된다).
        r = u;
      } else {
        r = L * u - (L - 1) * rfv - exp / dpy - L * spr / dpy;  // ① 합성 확장 구간
        if (r < CLIP) r = CLIP;
      }
      out[i] = r;
    }
    return { ret: out, lo, hi, realIdx };
  }

  // ── 적립식 시뮬레이션 ──────────────────────────────────────────────────────
  /**
   * ret(일간수익), fx(마스터 축 전체), buyIdx(마스터 인덱스 배열) → 평가액·납입원금 경로.
   * offset = ret[0] 에 대응하는 마스터 인덱스(=lo). currency='usd' 면 fx 를 1 로 취급.
   *
   * opts.scale — **물가지수 배열(마스터 축 전체**, fx·rfCash 와 같은 규약). 주면 납입액이 명목
   * 고정이 아니라 **실질 고정**이 된다: A_t = monthly × scale[t] / scale[첫 매수일].
   * 재기준화(÷ 첫 매수일 값)를 **이 함수 안에서** 하는 것이 dca_sim.simulate 와의 계약이다 —
   * rollingStarts 는 창마다 시작이 다른데, 호출부가 각자 재기준화하면 파이썬과 어긋난다.
   * null 이면 기존 명목 고정 동작과 완전히 동일하다.
   */
  function simulate(ret, fx, buyIdx, monthly, opts) {
    opts = opts || {};
    const fee = opts.fee || 0, offset = opts.offset || 0, useFx = opts.useFx !== false;
    const scale = opts.scale || null;
    const n = ret.length;
    const nav = new Float64Array(n);
    let v = 1.0;
    for (let i = 0; i < n; i++) { v *= (1 + ret[i]); nav[i] = v; }
    const buy = new Uint8Array(n);
    // 축 밖 매수일은 버린다 — 파이썬 simulate 도 같은 규약(0 <= i < n)으로 거른다.
    let firstBuy = -1;
    for (const b of buyIdx) {
      const j = b - offset;
      if (j >= 0 && j < n) { buy[j] = 1; if (firstBuy < 0 || j < firstBuy) firstBuy = j; }
    }
    // 재기준화 기준값 = **첫 매수일**의 물가지수. 0/결측이면 명목 고정으로 안전 퇴각.
    let base = 1;
    if (scale && firstBuy >= 0) {
      const v0 = scale[offset + firstBuy];
      base = (v0 > 0) ? v0 : 1;
    }

    const equity = new Float64Array(n), cost = new Float64Array(n), costReal = new Float64Array(n);
    let units = 0, paid = 0, spentUsd = 0, nBuys = 0;
    const flows = [];            // [마스터인덱스, 금액(음수)]
    const buyPrices = [];
    for (let i = 0; i < n; i++) {
      const f = useFx ? (fx[offset + i] || 0) : 1;
      if (buy[i]) {
        // 적립통화 기준 납입액 — 실질 고정이면 물가만큼 증액된 **명목** 금액
        const amt = scale ? monthly * (scale[offset + i] / base) : monthly;
        const amtUsd = f ? amt / f : 0;
        units += amtUsd * (1 - fee) / nav[i];
        spentUsd += amtUsd;
        paid += amt;
        nBuys++;
        flows.push([offset + i, -amt]);
        buyPrices.push(nav[i]);
      }
      equity[i] = units * nav[i] * f;
      cost[i] = paid;
      // 각 납입의 시작시점 가치는 정의상 정확히 monthly → 부동소수 오차 없이 monthly × 횟수.
      costReal[i] = monthly * nBuys;
    }
    const avgCost = units > 1e-15 ? spentUsd / units : NaN;
    return { equity, cost, costReal, nav, units, flows, avgCost, buyPrices, offset };
  }

  /**
   * 거치식(일시불) — 적립식과 **같은 총액을 첫 매수일에 한 번에** 넣고 끝까지 보유.
   * dca_sim.lump_simulate 미러. simulate 를 그대로 재사용하므로(매수 1회·금액=총액)
   * 수수료·환전·가격 프록시 규약이 적립식과 완전히 같다 — 차이는 '언제 넣었는가'뿐.
   * 반환 형태가 simulate 와 같아 dcaMetrics 를 그대로 태울 수 있다.
   */
  function lumpSum(ret, fx, buyIdx, monthly, opts) {
    // 실질 모드에서도 거치식 투입액은 monthly × 매수횟수 로 **불변**이다(= 적립 흐름을 첫 매수일
    // 가치로 환산한 합, simulate 의 costReal 마지막 값). scale 을 명시적으로 벗겨 규약을 못박는다
    // — 넘겨도 첫 매수일 배수는 1.0 이라 결과는 같지만, 미러 드리프트를 원천 차단한다.
    const o = Object.assign({}, opts || {}, { scale: null });
    if (!buyIdx || !buyIdx.length) return simulate(ret, fx, [], 0, o);
    // opts.total 을 주면 monthly × 매수횟수 대신 그 금액을 첫날 넣는다 — 현금풀(poolSimulate)의
    // 시드 때문에 총 유입이 늘어난 경우에도 '같은 총액' 비교를 유지하기 위해서다.
    const amt = (o.total != null) ? o.total : monthly * buyIdx.length;
    return simulate(ret, fx, [buyIdx[0]], amt, o);
  }

  // ── VIX 연동 적립 — 배수 스케줄 ────────────────────────────────────────────
  /**
   * 확장창 백분위 순위 — p[i] = #{j < i : v[j] < v[i]} / i. 앞부분(minObs 미달)은 NaN.
   * dca_sim.expanding_pct_rank 미러(펜윅 트리 O(n log n), 동률은 세지 않는다).
   *
   * 고정 임계(VIX 20·30)가 아니라 이걸 정본으로 두는 이유: "VIX 30이면 공포"라는 감각은 VIX 의
   * 장기 분포를 **지나고 나서** 알기 때문에 생긴 것이라 그 자체가 룩어헤드다. 확장창 백분위는
   * 그 시점까지 관측된 VIX 만 쓴다.
   */
  function expandingPctRank(v, minObs) {
    minObs = (minObs == null) ? 252 : minObs;
    const n = v.length;
    const out = new Float64Array(n).fill(NaN);
    if (!n) return out;
    // rank compression — np.unique + searchsorted(side='left') 미러.
    const sorted = Array.from(v).sort((a, b) => a - b);
    const uniq = [];
    for (let i = 0; i < sorted.length; i++) if (i === 0 || sorted[i] !== sorted[i - 1]) uniq.push(sorted[i]);
    const k = uniq.length;
    const lowerBound = x => {            // 첫 uniq[m] >= x 의 위치
      let lo = 0, hi = k;
      while (lo < hi) { const m = (lo + hi) >> 1; if (uniq[m] < x) lo = m + 1; else hi = m; }
      return lo;
    };
    const tree = new Int32Array(k + 1);
    const add = i => { for (; i <= k; i += i & (-i)) tree[i]++; };
    const sum = i => { let s = 0; for (; i > 0; i -= i & (-i)) s += tree[i]; return s; };
    for (let i = 0; i < n; i++) {
      const code = lowerBound(v[i]) + 1;
      if (i >= minObs) out[i] = sum(code - 1) / i;
      add(code);
    }
    return out;
  }

  /**
   * VIX → 그날 매수 배수 배열(입력과 같은 길이, 마스터 축). dca_sim.vix_multiplier 미러.
   *
   * opts.mode  'pct'(확장창 백분위, 정본) | 'level'(고정 임계, 대조군) | 'off'(전부 1.0)
   * opts.edges 구간 경계, opts.mults 배수(길이 = edges+1). **경계값은 위 버킷**(searchsorted right).
   * opts.lag   기본 1 = **전일 종가**로 정한다. 매수는 그날 종가 체결이라 당일 VIX 를 쓰면
   *            장 마감을 미리 아는 셈이 된다. lag=1 은 실제로 가능한 행동이다.
   * VIX 가 0(관측 없음)인 구간·lag 로 음수 인덱스가 되는 앞부분·백분위 minObs 미달 구간은
   * 전부 배수 1.0 — 데이터가 없으면 조용히 고정 적립으로 퇴각한다(신호를 지어내지 않는다).
   */
  function vixMultiplier(vix, opts) {
    opts = opts || {};
    const n = vix ? vix.length : 0;
    const m = new Float64Array(n).fill(1);
    if (!n || opts.mode === 'off' || !opts.mode) return m;
    const edges = opts.edges || [], mults = opts.mults || [1];
    const lag = (opts.lag == null) ? 1 : opts.lag;
    if (mults.length !== edges.length + 1) throw new Error('mults 는 edges 보다 하나 많아야 한다');
    const sig = new Float64Array(n).fill(NaN);
    if (opts.mode === 'pct') {
      const idx = [];
      for (let i = 0; i < n; i++) if (vix[i] > 0) idx.push(i);
      if (!idx.length) return m;
      const obs = new Float64Array(idx.length);
      for (let i = 0; i < idx.length; i++) obs[i] = vix[idx[i]];
      const p = expandingPctRank(obs, opts.minObs);
      for (let i = 0; i < idx.length; i++) sig[idx[i]] = p[i];
    } else {
      for (let i = 0; i < n; i++) if (vix[i] > 0) sig[i] = vix[i];
    }
    for (let i = 0; i < n; i++) {
      const j = i - lag;
      if (j < 0) continue;
      const s = sig[j];
      if (!isFinite(s)) continue;
      let b = 0;                                 // searchsorted(edges, s, side='right')
      while (b < edges.length && edges[b] <= s) b++;
      m[i] = mults[b];
    }
    return m;
  }

  /**
   * 현금풀 적립 — 매달 같은 금액이 풀로 들어오고 `monthly × 배수` 만큼 꺼내 산다.
   * dca_sim.pool_simulate 미러. **총 유입을 늘리지 않고** "공포에 더 사기"를 구현하는 장치다
   * (그냥 곱하면 돈을 더 넣은 것이라 최종 평가액을 나란히 놓을 수 없다).
   *
   * 하루 순서: ① 매수일이면 monthly 유입(+첫 매수일엔 시드) ② want = monthly×배수, 실제 투입은
   * min(want, 잔고) — **풀은 마이너스가 될 수 없다** ③ 매수 ④ 그날 말 잔액에 하루치 이자
   * ⑤ 총 부 = 주식 평가액 + 남은 현금.
   * cost/flows 는 **지갑에서 나간 금액**(유입)이지 주식에 들어간 금액이 아니다 — 그래야 XIRR 이
   * 고정 적립·거치식과 같은 축에 놓인다.
   *
   * mult/rfCash 는 **마스터 축 전체** 배열(fx 와 같은 규약). mult 가 null 이면 전 구간 1.0 이고
   * 그 결과는 simulate() 와 완전히 같다(풀 잔고가 항상 0).
   */
  function poolSimulate(ret, fx, buyIdx, monthly, mult, rfCash, opts) {
    opts = opts || {};
    const fee = opts.fee || 0, off = opts.offset || 0, useFx = opts.useFx !== false;
    const dpy = opts.dpy || DPY, seedMonths = opts.seedMonths || 0;
    const scale = opts.scale || null, budget = !!opts.budget;
    const n = ret.length;
    const nav = new Float64Array(n);
    let v = 1.0;
    for (let i = 0; i < n; i++) { v *= (1 + ret[i]); nav[i] = v; }
    const isBuy = new Uint8Array(n);
    // 매수 순번(몇 번째 매수인가)을 미리 매긴다 — 예산 모드가 '남은 횟수'를 알아야 한다.
    const rank = new Int32Array(n).fill(-1);
    const sorted = [];
    for (const b of buyIdx) {
      const j = b - off;
      if (j >= 0 && j < n) { isBuy[j] = 1; sorted.push(j); }
    }
    sorted.sort((a, b) => a - b);
    for (let k = 0; k < sorted.length; k++) rank[sorted[k]] = k;
    const nBuysTotal = sorted.length;
    const first = nBuysTotal ? sorted[0] : -1;
    // 물가 재기준화 — 첫 매수일이 1.0. 0/결측이면 명목으로 안전 퇴각(simulate 와 같은 규약).
    let sbase = 1;
    if (scale && first >= 0) {
      const v0 = scale[off + first];
      sbase = (v0 > 0) ? v0 : 1;
    }
    const sAt = (i) => {
      if (!scale) return 1;
      const x = scale[off + i];
      return (x > 0) ? x / sbase : 1;
    };
    const seed = monthly * seedMonths;
    // 주식 예산(실질) — 예산 모드에서만 의미가 있다. 시드는 예산이 아니라 초기 탄약이다.
    const budgetReal = monthly * nBuysTotal;
    const equity = new Float64Array(n), cost = new Float64Array(n), cashPath = new Float64Array(n);
    const costReal = new Float64Array(n);
    const flows = [], buyPrices = [], buyAmts = [], buyScales = [];
    let units = 0, cash = 0, inflow = 0, invested = 0, investedReal = 0, spentUsd = 0, starved = 0;
    let multTargetSum = 0, nBuys = 0, seedReal = 0;
    for (let i = 0; i < n; i++) {
      const f = useFx ? (fx[off + i] || 0) : 1;
      if (isBuy[i]) {
        const si = sAt(i);
        buyScales.push(si);
        nBuys++;
        if (i === first) seedReal = seed;   // 시드는 첫 매수일 투입이라 실질 가치 = 명목 그대로
        const add = monthly * si + (i === first ? seed : 0);
        cash += add; inflow += add;
        flows.push([off + i, -add]);
        const m = mult ? (mult[off + i] == null ? 1 : mult[off + i]) : 1;
        multTargetSum += m;
        let want;
        if (budget) {
          const left = nBuysTotal - rank[i];        // 이번 것 포함 남은 매수 횟수
          let rem = budgetReal - investedReal;
          if (rem < 0) rem = 0;
          want = (left <= 1) ? rem * si             // 마지막 — 배수 무시하고 소진
                             : (rem / left) * si * m;
        } else {
          want = monthly * si * m;
        }
        const amt = (want <= cash) ? want : cash;
        if (want > cash + 1e-12) starved++;
        if (amt > 0) {
          cash -= amt; invested += amt; investedReal += amt / si;
          const amtUsd = f ? amt / f : 0;
          units += amtUsd * (1 - fee) / nav[i];
          spentUsd += amtUsd;
          buyPrices.push(nav[i]);
        }
        buyAmts.push(amt);
      }
      const rr = rfCash ? (rfCash[off + i] || 0) : 0;
      cash *= 1 + rr / dpy;
      cashPath[i] = cash;
      equity[i] = units * nav[i] * f + cash;
      cost[i] = inflow;
      // 실질 납입원금 — 각 유입(monthly × 물가배수)의 첫 매수일 가치는 정의상 정확히 monthly 다.
      costReal[i] = monthly * nBuys + seedReal;
    }
    return {
      equity, cost, costReal, nav, units, flows, buyPrices, offset: off,
      avgCost: units > 1e-15 ? spentUsd / units : NaN,
      cash: cashPath, buyAmts, invested, starved,
      investRate: inflow ? invested / inflow : NaN,
      leftoverCash: n ? cashPath[n - 1] : 0,
      totalInflow: inflow,
      investedReal, budgetReal, buyScales,
      fillRate: budgetReal ? investedReal / budgetReal : NaN,
      // 실제 실현 배수 — 물가를 걷어낸 기준액(monthly × 그날 물가배수) 대비 실제 투입.
      multMean: (buyAmts.length && monthly)
        ? buyAmts.reduce((s2, a, k) => s2 + a / (monthly * buyScales[k]), 0) / buyAmts.length : NaN,
      // 규칙이 지시한 배수의 평균 — 실현치와의 간격이 곧 '고갈로 못 산 몫'이다.
      multTargetMean: buyAmts.length ? multTargetSum / buyAmts.length : NaN,
    };
  }

  /**
   * **같은 총액** 위의 3파전 — VIX 연동 현금풀 / 단순 고정 적립 / 거치식.
   * dca_sim.compare_funding_modes 미러. 세 방식의 총 유입이 `monthly × 매수횟수 + 시드` 로
   * 정확히 같아 최종 평가액을 그대로 나란히 놓을 수 있다. 다만 거치식은 그 돈을 t=0 에 이미
   * 갖고 있어야 하므로 **t=0 부(富)가 다르다** — 화면이 그 차이를 문구로 밝혀야 한다.
   * fixed 를 simulate 가 아니라 poolSimulate(null) 로 도는 건 회계 규약을 한 글자도 안 어긋나게
   * 하기 위해서다(두 결과가 같다는 건 파이썬 테스트가 강제한다).
   */
  // ── flex 적립 — 현금풀을 없애고 매달 전액을 주식에 넣는다(금액만 VIX 로 변조) ────────────
  /**
   * dca_sim.flex_amounts 미러 — 매수일별 **실질 납입액** 스케줄. 합계는 정확히 monthly × 매수횟수.
   * 현금 제약이 없다는 점만 예산 모드(poolSimulate budget=true)와 다르다: 그달 지갑에서 더 내면
   * 되므로 '평소에 아껴 두지 않으면 고VIX 에 더 못 산다'는 제약이 사라진다(대신 유동성이 든다).
   */
  function flexAmounts(multAtBuys, monthly) {
    const N = multAtBuys.length;
    const out = new Float64Array(N);
    const budget = monthly * N;
    let spent = 0;
    for (let k = 0; k < N; k++) {
      const left = N - k;
      let rem = budget - spent;
      if (rem < 0) rem = 0;
      let a;
      if (left <= 1) {
        a = rem;                                  // 마지막 — 배수 무시하고 소진
      } else {
        a = (rem / left) * multAtBuys[k];
        if (a > rem) a = rem;                     // 예산 초과 불가(신용이 아니다)
        if (a < 0) a = 0;
      }
      out[k] = a;
      spent += a;
    }
    return out;
  }

  /**
   * dca_sim._amount_simulate 미러 — **실질 금액 스케줄을 그대로** 매수. flex 와 그 대조군의 공통 회계.
   * simulate 와 회계 규약이 한 글자도 다르지 않아야 비교가 성립한다. 현금을 들지 않으므로
   * 평가액에 현금 항이 없다(cash 는 형태 호환용 0 배열).
   */
  function amountSimulate(ret, fx, sortedJ, reals, opts) {
    opts = opts || {};
    const fee = opts.fee || 0, off = opts.offset || 0, useFx = opts.useFx !== false;
    const scale = opts.scale || null;
    const n = ret.length;
    const nav = new Float64Array(n);
    let v = 1.0;
    for (let i = 0; i < n; i++) { v *= (1 + ret[i]); nav[i] = v; }
    const rank = new Int32Array(n).fill(-1);
    for (let k = 0; k < sortedJ.length; k++) rank[sortedJ[k]] = k;
    const first = sortedJ.length ? sortedJ[0] : -1;
    let sbase = 1;
    if (scale && first >= 0) { const v0 = scale[off + first]; sbase = (v0 > 0) ? v0 : 1; }
    const sAt = (i) => { if (!scale) return 1; const x = scale[off + i]; return (x > 0) ? x / sbase : 1; };
    const equity = new Float64Array(n), cost = new Float64Array(n), costReal = new Float64Array(n);
    const cashPath = new Float64Array(n);
    const flows = [], buyPrices = [], buyAmts = [], buyScales = [];
    let units = 0, paid = 0, paidReal = 0, spentUsd = 0;
    for (let i = 0; i < n; i++) {
      const f = useFx ? (fx[off + i] || 0) : 1;
      if (rank[i] >= 0) {
        const si = sAt(i);
        const wr = reals[rank[i]] || 0;
        const amt = wr * si;
        if (amt > 0) {
          const amtUsd = f ? amt / f : 0;
          units += amtUsd * (1 - fee) / nav[i];
          spentUsd += amtUsd;
          buyPrices.push(nav[i]);
        }
        paid += amt; paidReal += wr;
        flows.push([off + i, -amt]);
        buyAmts.push(amt); buyScales.push(si);
      }
      equity[i] = units * nav[i] * f;
      cost[i] = paid;
      costReal[i] = paidReal;
    }
    return {
      equity, cost, costReal, nav, units, flows, buyPrices, offset: off,
      avgCost: units > 1e-15 ? spentUsd / units : NaN,
      cash: cashPath, buyAmts, buyScales, buyReals: Array.from(reals.slice(0, buyAmts.length)),
      invested: paid, investedReal: paidReal, starved: 0, leftoverCash: 0,
      totalInflow: paid, investRate: 1,
    };
  }

  /**
   * dca_sim.dollar_weighted_years 미러 — 납입액 가중 평균 보유기간(년).
   * flex 는 고VIX 달에 앞당겨 넣으므로 총액이 같아도 **돈이 일한 기간**이 늘어난다. 그 이득은
   * 'VIX 를 봐서'가 아니라 '앞당겨서' 생긴 것이라, 이 값을 맞춘 대조군과 비교하기 전에는
   * 전략 효과라고 말할 수 없다.
   */
  function dollarWeightedYears(sortedJ, reals, n, dpy) {
    let sw = 0, swt = 0;
    const k = Math.min(sortedJ.length, reals.length);
    for (let i = 0; i < k; i++) { const w = reals[i]; sw += w; swt += w * (n - 1 - sortedJ[i]) / dpy; }
    return sw > 0 ? swt / sw : NaN;
  }

  /** dca_sim.flex_simulate 미러 — 현금풀 없는 VIX 연동 적립. 현금 0·고갈 0·달성률 1.0. */
  function flexSimulate(ret, fx, buyIdx, monthly, mult, opts) {
    opts = opts || {};
    const off = opts.offset || 0, dpy = opts.dpy || DPY, n = ret.length;
    const sortedJ = [];
    for (const b of buyIdx) { const j = b - off; if (j >= 0 && j < n) sortedJ.push(j); }
    sortedJ.sort((a, b) => a - b);
    const m = new Float64Array(sortedJ.length);
    for (let k = 0; k < sortedJ.length; k++) {
      const x = mult ? mult[off + sortedJ[k]] : 1;
      m[k] = (x == null) ? 1 : x;
    }
    const reals = flexAmounts(m, monthly);
    const out = amountSimulate(ret, fx, sortedJ, reals, opts);
    let mx = NaN, mn = NaN, sum = 0, tsum = 0;
    for (let k = 0; k < reals.length; k++) {
      const r = monthly ? reals[k] / monthly : NaN;
      if (!(mx >= r)) mx = r;
      if (!(mn <= r)) mn = r;
      sum += r; tsum += m[k];
    }
    out.budgetReal = monthly * sortedJ.length;
    let tot = 0; for (let k = 0; k < reals.length; k++) tot += reals[k];
    out.fillRate = out.budgetReal ? tot / out.budgetReal : NaN;
    out.maxRatio = mx; out.minRatio = mn;
    out.multMean = reals.length ? sum / reals.length : NaN;
    out.multTargetMean = m.length ? tsum / m.length : NaN;
    out.dwYears = dollarWeightedYears(sortedJ, reals, n, dpy);
    return out;
  }

  /** dca_sim.tilt_amounts 미러 — a_k ∝ exp(lam × (N−1−k)/N), 합계 monthly × N 로 정규화. */
  function tiltAmounts(nBuys, lam, monthly) {
    const out = new Float64Array(nBuys);
    if (nBuys <= 0) return out;
    let tot = 0;
    for (let k = 0; k < nBuys; k++) { out[k] = Math.exp(lam * (nBuys - 1 - k) / nBuys); tot += out[k]; }
    if (!isFinite(tot) || tot <= 0) { for (let k = 0; k < nBuys; k++) out[k] = 1; tot = nBuys; }
    const target = monthly * nBuys;
    for (let k = 0; k < nBuys; k++) out[k] = out[k] / tot * target;
    return out;
  }

  /**
   * dca_sim.time_tilt_simulate 미러 — **시간기울기 대조군**. VIX 를 안 보면서 달러가중 보유기간만
   * 목표치에 맞춘 스케줄. flex 의 "고정적립 대비 +x%" 에 섞여 있는 '그냥 앞당겨서' 몫을 상쇄한다.
   * lam 은 이분법 80회(파이썬과 동일 횟수)로 찾는다 — 보유기간은 lam 에 대해 단조증가.
   */
  function timeTiltSimulate(ret, fx, buyIdx, monthly, targetYears, opts) {
    opts = opts || {};
    const off = opts.offset || 0, dpy = opts.dpy || DPY, n = ret.length;
    const sortedJ = [];
    for (const b of buyIdx) { const j = b - off; if (j >= 0 && j < n) sortedJ.push(j); }
    sortedJ.sort((a, b) => a - b);
    const N = sortedJ.length;
    let lo = -40, hi = 40;
    if (N && isFinite(targetYears)) {
      for (let it = 0; it < 80; it++) {
        const mid = 0.5 * (lo + hi);
        const y = dollarWeightedYears(sortedJ, tiltAmounts(N, mid, monthly), n, dpy);
        if (!isFinite(y)) break;
        if (y < targetYears) lo = mid; else hi = mid;
      }
    }
    const lam = N ? 0.5 * (lo + hi) : 0;
    const reals = tiltAmounts(N, lam, monthly);
    const out = amountSimulate(ret, fx, sortedJ, reals, opts);
    let mx = NaN, mn = NaN, sum = 0;
    for (let k = 0; k < reals.length; k++) {
      const r = monthly ? reals[k] / monthly : NaN;
      if (!(mx >= r)) mx = r;
      if (!(mn <= r)) mn = r;
      sum += r;
    }
    out.budgetReal = monthly * N; out.fillRate = 1; out.lam = lam;
    out.maxRatio = mx; out.minRatio = mn;
    out.multMean = reals.length ? sum / reals.length : NaN;
    out.dwYears = dollarWeightedYears(sortedJ, reals, n, dpy);
    out.targetYears = targetYears;
    return out;
  }

  /**
   * dca_sim.signal_bucket_forward 미러 — 매수시점 신호 버킷별 **이후 수익률**.
   * "VIX 몇이면 더 넣을까"에 전략 껍데기 없이 답한다. n_episodes(60거래일 이상 떨어진 덩어리 수)를
   * 같이 내는 것이 핵심이다 — 겹치는 월 표본을 독립 관측으로 착각하면 결론이 과장된다.
   */
  function signalBucketForward(signal, ret, buyIdx, opts) {
    opts = opts || {};
    const off = opts.offset || 0, dpy = opts.dpy || DPY, lag = opts.lag == null ? 1 : opts.lag;
    const edges = opts.edges || [20, 30], horizons = opts.horizons || [1, 3, 5];
    const n = ret.length;
    const nav = new Float64Array(n);
    let v = 1.0;
    for (let i = 0; i < n; i++) { v *= (1 + ret[i]); nav[i] = v; }
    const nb = edges.length + 1;
    const labels = opts.labels || edges.map((e, k) => k === 0 ? ('<' + e) : (edges[k - 1] + '-' + e)).concat([edges[edges.length - 1] + '+']);
    const hits = [], fwd = [];
    for (let b = 0; b < nb; b++) { hits.push([]); fwd.push(horizons.map(() => [])); }
    const sortedJ = [];
    for (const b of buyIdx) { const j = b - off; if (j >= 0 && j < n) sortedJ.push(j); }
    sortedJ.sort((a, b) => a - b);
    for (const i of sortedJ) {
      const s = signal[off + i - lag];
      if (s == null || !isFinite(s) || s <= 0) continue;
      let b = 0;
      while (b < edges.length && s >= edges[b]) b++;      // 경계값은 위 버킷(searchsorted right)
      hits[b].push(i);
      horizons.forEach((h, hi2) => {
        const k = i + Math.round(h * dpy);
        if (k < n && nav[i] > 0) fwd[b][hi2].push(Math.pow(nav[k] / nav[i], 1 / h) - 1);
      });
    }
    const med = (a) => {
      if (!a.length) return NaN;
      const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
      return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
    };
    return hits.map((idx, b) => {
      let ep = 0, prev = null;
      for (const i of idx) { if (prev === null || i - prev > 60) ep++; prev = i; }
      const row = { label: labels[b], n: idx.length, nEpisodes: ep, fwd: {} };
      horizons.forEach((h, hi2) => {
        const a = fwd[b][hi2];
        row.fwd[h] = { n: a.length, median: med(a), mean: a.length ? a.reduce((s2, x) => s2 + x, 0) / a.length : NaN,
                       worst: a.length ? Math.min.apply(null, a) : NaN, best: a.length ? Math.max.apply(null, a) : NaN };
      });
      return row;
    });
  }

  /**
   * dca_sim.threshold_grid 미러 — `VIX ≥ T 면 k배` 격자. **두 대조군을 같이** 낸다.
   * vsFixed 만 보면 "임계는 낮을수록·배수는 클수록 좋다"가 되는데, 그건 전략이 아니라 예산을
   * 앞으로 당겨 거치식에 가까워진 것이다. vsTilt(같은 보유기간 무정보 스케줄 대비)가 그걸 걷어낸다.
   */
  function thresholdGrid(ret, fx, buyIdx, monthly, vix, opts) {
    opts = opts || {};
    const off = opts.offset || 0, lag = opts.lag == null ? 1 : opts.lag;
    const thresholds = opts.thresholds || [20, 25, 30, 35, 40];
    const mults = opts.mults || [1.5, 2, 3, 5];
    const n = ret.length;
    const fix = flexSimulate(ret, fx, buyIdx, monthly, null, opts);
    const fixFinal = n ? fix.equity[n - 1] : NaN;
    const rows = [];
    const sortedJ = [];
    for (const b of buyIdx) { const j = b - off; if (j >= 0 && j < n) sortedJ.push(j); }
    for (const t of thresholds) {
      let nHigh = 0;
      for (const j of sortedJ) {
        const s = vix[off + j - lag];
        if (s != null && isFinite(s) && s > 0 && s >= t) nHigh++;
      }
      for (const k of mults) {
        const m = vixMultiplier(vix, { mode: 'level', edges: [t], mults: [1, k], lag });
        const sim = flexSimulate(ret, fx, buyIdx, monthly, m, opts);
        const tilt = timeTiltSimulate(ret, fx, buyIdx, monthly, sim.dwYears, opts);
        const fin = n ? sim.equity[n - 1] : NaN;
        const tFin = n ? tilt.equity[n - 1] : NaN;
        rows.push({ threshold: t, mult: k, nHigh, final: fin,
                    vsFixed: fixFinal ? fin / fixFinal : NaN,
                    vsTilt: tFin ? fin / tFin : NaN,
                    dwYears: sim.dwYears, maxRatio: sim.maxRatio });
      }
    }
    return { fixedFinal: fixFinal, fixedDwYears: fix.dwYears, thresholds, mults, rows };
  }

  function idleCashPath(n, rfCash, cash0, first, off, dpy) {
    // dca_sim._idle_cash_path 미러 — 예산 모드에서 거치식이 시드를 '투자하지 않고 이자만' 받게 한다.
    const out = new Float64Array(n);
    let c = 0;
    for (let i = 0; i < n; i++) {
      if (i === first) c += cash0;
      const rr = rfCash ? (rfCash[off + i] || 0) : 0;
      c *= 1 + rr / dpy;
      out[i] = c;
    }
    return out;
  }

  function compareFundingModes(dates, ret, fx, buyIdx, monthly, mult, rfCash, opts) {
    opts = opts || {};
    const buy = Array.from(buyIdx).map(Number).sort((a, b) => a - b);
    const off = opts.offset || 0, dpy = opts.dpy || DPY;
    // basis 미지정이면 구버전 budget 플래그 동작 그대로(파이썬 compare_funding_modes 와 같은 규약).
    const basis = opts.basis || (opts.budget ? 'budget' : 'inflow');
    const n = ret.length;

    if (basis === 'flex') {
      // 현금풀이 없다 → 시드·현금이자는 정의상 의미가 없어 무시된다.
      const vixSim = flexSimulate(ret, fx, buy, monthly, mult, opts);
      const fixSim = flexSimulate(ret, fx, buy, monthly, null, opts);
      const lmpSim = lumpSum(ret, fx, buy, monthly, Object.assign({}, opts, { total: monthly * buy.length }));
      const tiltSim = timeTiltSimulate(ret, fx, buy, monthly, vixSim.dwYears, opts);
      const vm = dcaMetrics(dates, vixSim), fm = dcaMetrics(dates, fixSim);
      const lm = dcaMetrics(dates, lmpSim), tm = dcaMetrics(dates, tiltSim);
      return {
        vix: vm, fixed: fm, lump: lm, tilt: tm,
        pool: {
          basis, budget: true, investRate: 1, starved: 0, leftoverCash: 0,
          invested: vixSim.invested, totalInflow: vixSim.totalInflow,
          investedReal: vixSim.investedReal, budgetReal: vixSim.budgetReal,
          fillRate: vixSim.fillRate, investedFixed: fixSim.invested,
          investedRealFixed: fixSim.investedReal,
          multMean: vixSim.multMean, multTargetMean: vixSim.multTargetMean,
          // flex 전용 — 유동성 요구와 '앞당김' 진단
          maxRatio: vixSim.maxRatio, minRatio: vixSim.minRatio,
          dwYears: vixSim.dwYears, dwYearsFixed: fixSim.dwYears,
          dwYearsTilt: tiltSim.dwYears, tiltLam: tiltSim.lam,
        },
        vsFixed: compareDcaLump(vm, fm), vsLump: compareDcaLump(vm, lm),
        vsTilt: compareDcaLump(vm, tm),
        sims: { vix: vixSim, fixed: fixSim, lump: lmpSim, tilt: tiltSim },
      };
    }

    const budget = basis === 'budget';
    const popts = Object.assign({}, opts, { budget });
    const seedCash = monthly * (opts.seedMonths || 0);
    // 거치식이 첫날 넣는 주식 금액 — 예산 모드면 시드를 빼고 그 시드는 현금으로 들고 있는다.
    const total = monthly * buy.length + (budget ? 0 : seedCash);
    const vixSim = poolSimulate(ret, fx, buy, monthly, mult, rfCash, popts);
    const fixSim = poolSimulate(ret, fx, buy, monthly, null, rfCash, popts);
    let lmpSim = lumpSum(ret, fx, buy, monthly, Object.assign({}, opts, { total }));
    let firstJ = -1;
    for (const b of buy) { const j = b - off; if (j >= 0 && j < n && (firstJ < 0 || j < firstJ)) firstJ = j; }
    if (budget && seedCash > 0 && firstJ >= 0) {
      const idle = idleCashPath(n, rfCash, seedCash, firstJ, off, dpy);
      const eq = new Float64Array(n), ct = new Float64Array(n), cr = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const step = i >= firstJ ? seedCash : 0;
        eq[i] = lmpSim.equity[i] + idle[i];
        ct[i] = lmpSim.cost[i] + step;
        cr[i] = lmpSim.costReal[i] + step;
      }
      lmpSim = Object.assign({}, lmpSim, {
        equity: eq, cost: ct, costReal: cr,
        flows: lmpSim.flows.concat([[off + firstJ, -seedCash]]),
      });
    }
    const vm = dcaMetrics(dates, vixSim), fm = dcaMetrics(dates, fixSim), lm = dcaMetrics(dates, lmpSim);
    const multMean = vixSim.multMean;
    return {
      vix: vm, fixed: fm, lump: lm,
      pool: {
        investRate: vixSim.investRate, starved: vixSim.starved,
        leftoverCash: vixSim.leftoverCash, invested: vixSim.invested,
        totalInflow: vixSim.totalInflow, multMean,
        multTargetMean: vixSim.multTargetMean,
        investedReal: vixSim.investedReal, budgetReal: vixSim.budgetReal,
        fillRate: vixSim.fillRate, investedFixed: fixSim.invested,
        investedRealFixed: fixSim.investedReal, budget, basis,
      },
      vsFixed: compareDcaLump(vm, fm), vsLump: compareDcaLump(vm, lm),
      sims: { vix: vixSim, fixed: fixSim, lump: lmpSim },
    };
  }

  /**
   * **미투입 현금에 이자를 주는** 적립식 — 거치식과 t=0 부를 같게 맞춘 공정 비교판.
   * dca_sim.cash_glide 미러. simulate() 는 안 넣은 돈을 장롱 현금(이자 0)으로 두는데, 거치식은
   * t=0 에 전액을 넣으므로 그대로 비교하면 적립식만 수십 년의 현금 이자를 잃는 편향이 생긴다.
   *
   * 규약: t=0 에 총액을 적립통화 현금으로 보유 → 매수일마다 monthly 를 꺼내 매수 →
   *       **그날 말** 잔액에 하루치 이자. 현금은 환전이 없다(적립통화로 놀기 때문).
   * 반환 형태가 simulate 와 같아 dcaMetrics 를 그대로 태울 수 있고, 현금흐름이 t=0 1건이라
   * 이 모드에서는 적립식도 **거치식과 완전히 같은 축**에 놓인다(XIRR = CAGR).
   *
   * rfCash 는 **마스터 축 전체** 배열(적립통화 기준 연율). null 이면 이자 0(회계는 동일).
   */
  function cashGlide(ret, fx, buyIdx, monthly, rfCash, opts) {
    // 실질 고정(scale)과 상호배타 — 둘 다 t=0 기준을 건드려 섞으면 '총 투자원금'의 정의가 모호해진다.
    opts = Object.assign({}, opts || {}, { scale: null });
    const sim = simulate(ret, fx, buyIdx, monthly, opts);
    const n = sim.equity.length, off = sim.offset || 0;
    const dpy = opts.dpy || DPY;
    const buy = Array.from(buyIdx).map(Number).sort((a, b) => a - b);
    const total = monthly * buy.length;
    const isBuy = new Uint8Array(n);
    for (const b of buy) { const j = b - off; if (j >= 0 && j < n) isBuy[j] = 1; }
    const cashPath = new Float64Array(n), equity = new Float64Array(n), cost = new Float64Array(n);
    const costReal = new Float64Array(n);
    let cash = total;
    for (let i = 0; i < n; i++) {
      if (isBuy[i]) cash -= monthly;
      const rr = rfCash ? (rfCash[off + i] || 0) : 0;
      cash *= 1 + rr / dpy;
      cashPath[i] = cash;
      equity[i] = sim.equity[i] + cash;
      cost[i] = total;                                  // t=0 에 이미 총액을 갖고 있었다
      costReal[i] = total;                              // 명목=실질(물가 연동을 쓰지 않는 모드)
    }
    return Object.assign({}, sim, {
      equity, cost, costReal, cash: cashPath,
      flows: buy.length ? [[buy[0], -total]] : [],
    });
  }

  /**
   * 배수가 **최고 버킷**에 들어간 구간 = '공포 사건'. dca_sim.vix_episodes 미러.
   * 이 실험의 진짜 한계는 데이터 시작일이 아니라 **사건의 개수**다 — VIX 최상위 구간은
   * 1990~현재를 다 써도 1998·2001-02·2008-09·2011·2020·2022 정도에 뭉쳐 있어, 수천 거래일처럼
   * 보여도 독립 관측은 사실상 그 사건 수다. gap 거래일 이내로 떨어진 구간은 한 사건으로 잇는다.
   */
  function vixEpisodes(vix, mult, opts) {
    opts = opts || {};
    const gap = opts.gap == null ? 60 : opts.gap, minDays = opts.minDays == null ? 3 : opts.minDays;
    const n = mult ? mult.length : 0;
    if (!n) return [];
    let top = -Infinity;
    for (let i = 0; i < n; i++) if (mult[i] > top) top = mult[i];
    if (!(top > 1)) return [];
    const runs = [];
    for (let i = 0; i < n; i++) {
      if (mult[i] < top - 1e-12) continue;
      if (runs.length && i - runs[runs.length - 1][1] <= gap) runs[runs.length - 1][1] = i;
      else runs.push([i, i]);
    }
    const out = [];
    for (const [lo, hi] of runs) {
      if (hi - lo + 1 < minDays) continue;
      let peak = NaN;
      for (let i = lo; i <= hi; i++) if (vix[i] > 0 && !(vix[i] <= peak)) peak = vix[i];
      out.push({ lo, hi, days: hi - lo + 1, peakVix: peak });
    }
    return out;
  }

  /**
   * 사건을 **하나씩 빼고**(그 구간만 배수 1.0) 다시 돌려 성과비가 얼마나 남는지.
   * dca_sim.leave_one_episode_out 미러. 성과비 1.05 가 2008 을 빼면 1.00 이 된다면 그 전략의
   * 근거는 "고VIX 에 더 사기"가 아니라 **2008 한 번**이다 — 화면은 이 표를 숨기지 않는다.
   */
  function leaveOneEpisodeOut(dates, ret, fx, buyIdx, monthly, mult, rfCash, episodes, opts) {
    const base = compareFundingModes(dates, ret, fx, buyIdx, monthly, mult, rfCash, opts);
    const baseRatio = base.vsFixed.finalRatio;
    const baseTilt = base.vsTilt ? base.vsTilt.finalRatio : NaN;
    return episodes.map(ep => {
      const m2 = Float64Array.from(mult);
      for (let i = ep.lo; i <= ep.hi; i++) m2[i] = 1;
      const c = compareFundingModes(dates, ret, fx, buyIdx, monthly, m2, rfCash, opts);
      const r = c.vsFixed.finalRatio;
      const rt = c.vsTilt ? c.vsTilt.finalRatio : NaN;
      return {
        lo: ep.lo, hi: ep.hi, days: ep.days, peakVix: ep.peakVix,
        start: dates[ep.lo], end: dates[ep.hi], ratioWithout: r,
        share: Math.abs(baseRatio - 1) > 1e-12 ? (baseRatio - r) / (baseRatio - 1) : NaN,
        // flex 모드 전용 — 시간기울기 대조군 대비 초과분의 사건 의존도(고정적립 대비만 보면 과소평가된다)
        ratioWithoutTilt: rt,
        shareTilt: (isFinite(baseTilt) && Math.abs(baseTilt - 1) > 1e-12) ? (baseTilt - rt) / (baseTilt - 1) : NaN,
      };
    });
  }

  /** 적립식 vs 거치식 대조 요약 — dca_sim.compare_dca_lump 미러. */
  function compareDcaLump(dm, lm) {
    if (!dm || !lm) return null;
    return {
      finalRatio: lm.final ? dm.final / lm.final : NaN,
      finalGap: dm.final - lm.final,
      xirrGap: dm.xirr - lm.xirr,
      mddGap: dm.mdd - lm.mdd,
      underGap: dm.underDays - lm.underDays,
      dcaWins: dm.final > lm.final,
    };
  }

  /** 이분법 XIRR — dca_sim._xirr 미러(200회 고정, 365.25일 연율). */
  function xirr(dates, flows, finalIdx, finalVal) {
    const cfs = flows.map(f => [dates[f[0]], f[1]]);
    cfs.push([dates[finalIdx], finalVal]);
    if (cfs.length < 2) return NaN;
    let pos = false, neg = false;
    for (const c of cfs) { if (c[1] > 0) pos = true; if (c[1] < 0) neg = true; }
    if (!(pos && neg)) return NaN;
    const t0 = Date.parse(cfs[0][0]);
    const times = cfs.map(c => (Date.parse(c[0]) - t0) / 86400000 / 365.25);
    const amts = cfs.map(c => c[1]);
    const npv = rate => {
      let s = 0;
      for (let i = 0; i < amts.length; i++) s += amts[i] / Math.pow(1 + rate, times[i]);
      return s;
    };
    let lo = -0.9999, hi = 10.0;
    const fLo = npv(lo), fHi = npv(hi);
    if (!isFinite(fLo) || !isFinite(fHi) || fLo * fHi > 0) return NaN;
    for (let k = 0; k < 200; k++) {
      const mid = 0.5 * (lo + hi);
      if (npv(mid) * fLo > 0) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  /** 적립식 지표 — dca_sim.dca_metrics 미러. dates 는 마스터 축 전체(ISO). */
  function dcaMetrics(dates, sim) {
    const eq = sim.equity, cost = sim.cost, n = eq.length, off = sim.offset;
    if (!n || cost[n - 1] <= 0) return null;
    let peak = -Infinity, mdd = 0, maxLoss = Infinity;
    let run = 0, best = 0, total = 0;
    for (let i = 0; i < n; i++) {
      if (eq[i] > peak) peak = eq[i];
      if (peak > 0) { const dd = eq[i] / peak - 1; if (dd < mdd) mdd = dd; }
      const gap = eq[i] - cost[i];
      if (gap < maxLoss) maxLoss = gap;
      if (eq[i] < cost[i]) { run++; total++; if (run > best) best = run; } else run = 0;
    }
    let bpSum = 0;
    for (const p of sim.buyPrices) bpSum += p;
    const meanPrice = sim.buyPrices.length ? bpSum / sim.buyPrices.length : NaN;
    const endMs = Date.parse(dates[off + n - 1]);
    const cutMs = endMs - 5 * 365.25 * 86400000;
    let last5 = 0;
    for (const f of sim.flows) if (Date.parse(dates[f[0]]) >= cutMs) last5 += -f[1];
    return {
      totalCost: cost[n - 1], final: eq[n - 1], multiple: eq[n - 1] / cost[n - 1],
      profit: eq[n - 1] - cost[n - 1],
      xirr: xirr(dates, sim.flows, off + n - 1, eq[n - 1]),
      mdd, maxLoss, underDays: best, underTotal: total, months: sim.flows.length,
      avgCost: sim.avgCost, meanPrice, cheapness: meanPrice / sim.avgCost - 1,
      last5yShare: last5 / cost[n - 1],
      // 실질 고정 모드용 — 시작시점 가치로 환산한 납입 합계(= 거치식 투입액)와 첫/마지막 달 납입액.
      realCost: sim.costReal ? sim.costReal[n - 1] : cost[n - 1],
      firstAmt: sim.flows.length ? -sim.flows[0][1] : NaN,
      lastAmt: sim.flows.length ? -sim.flows[sim.flows.length - 1][1] : NaN,
      start: dates[off], end: dates[off + n - 1],
    };
  }

  /** 같은 기간 일시불 기준선(총수익·MDD·CAGR) — 적립식 최적 L 과 대조용. */
  function lumpMetrics(ret, dates, off) {
    const n = ret.length;
    let v = 1, peak = 1, mdd = 0;
    for (let i = 0; i < n; i++) { v *= (1 + ret[i]); if (v > peak) peak = v; const dd = v / peak - 1; if (dd < mdd) mdd = dd; }
    const days = (Date.parse(dates[off + n - 1]) - Date.parse(dates[off])) / 86400000;
    const years = Math.max(days / 365.25, 1e-9);
    return { navEnd: v, total: v - 1, mdd, cagr: Math.pow(v, 1 / years) - 1 };
  }

  /**
   * 레버리지 격자 스윕 — 적립식·일시불 동시. dca_sim.sweep 미러.
   * famRet 은 이미 [lo,hi] 로 슬라이스된 기초 일간수익, rf/fx 는 마스터 축 전체.
   */
  function sweep(dates, famRet, rf, fx, lo, hi, lGrid, opts) {
    opts = opts || {};
    const monthly = opts.monthly || 1, fee = opts.fee || 0;
    const useFx = opts.useFx !== false;
    const rfSeg = new Float64Array(famRet.length);
    for (let i = 0; i < famRet.length; i++) rfSeg[i] = rf[lo + i] || 0;
    const buy = monthFirstIndices(dates, lo, hi);
    const out = { L: [], dca_final: [], dca_xirr: [], dca_mdd: [], dca_multiple: [], dca_under_days: [], lump_cagr: [], lump_mdd: [], lump_final: [], lump_final_amt: [], lump_xirr: [], lump_mdd_amt: [], lump_under_days: [], dca_calmar: [] };
    // opts.rfCash 를 주면 적립식이 '미투입 현금에 이자를 받는' 회계로 바뀐다(거치식과 t=0 부 동일).
    // 그때 dca_* 는 주식 계좌가 아니라 **총 부** 기준이 된다.
    const rfCash = opts.rfCash || null;
    // opts.scale(물가지수, 마스터 축)을 주면 적립식이 '실질 고정'이 된다. rfCash 와 상호배타.
    const scale = opts.scale || null;
    for (const L of lGrid) {
      const r = leverReturns(famRet, rfSeg, L, { dpy: opts.dpy || DPY, expense: opts.expense, spread: opts.spread });
      const simOpt = { fee, offset: lo, useFx, dpy: opts.dpy || DPY, scale };
      const sim = rfCash ? cashGlide(r, fx, buy, monthly, rfCash, simOpt)
        : simulate(r, fx, buy, monthly, simOpt);
      const m = dcaMetrics(dates, sim);
      const lm = lumpMetrics(r, dates, lo);
      // 거치식(같은 총액을 첫 매수일에) — 적립식과 같은 축에 놓고 비교하기 위한 금액 기준선
      const lsim = lumpSum(r, fx, buy, monthly, { fee, offset: lo, useFx });
      const lmA = dcaMetrics(dates, lsim);
      out.L.push(L);
      out.dca_final.push(m ? m.final : null);
      out.dca_xirr.push(m ? m.xirr : null);
      out.dca_mdd.push(m ? m.mdd : null);
      out.dca_multiple.push(m ? m.multiple : null);
      out.dca_under_days.push(m ? m.underDays : null);
      out.lump_cagr.push(lm.cagr); out.lump_mdd.push(lm.mdd); out.lump_final.push(lm.navEnd);
      out.lump_final_amt.push(lmA ? lmA.final : null);
      out.lump_xirr.push(lmA ? lmA.xirr : null);
      out.lump_mdd_amt.push(lmA ? lmA.mdd : null);
      out.lump_under_days.push(lmA ? lmA.underDays : null);
      // 위험조정은 낙폭 기준(Calmar) — Sharpe 는 레버리지에 거의 불변이라 이 문제에 못 쓴다
      // (초과수익·변동성이 같은 배수로 늘어 비용 탓에 단조 감소만 → 최적 L≈0 이라는 무의미한 답).
      out.dca_calmar.push(m && isFinite(m.xirr) && isFinite(m.mdd) && Math.abs(m.mdd) > 1e-9
        ? m.xirr / Math.abs(m.mdd) : null);
    }
    return out;
  }

  /**
   * **견딜 수 있는 범위**의 최적 레버리지 — |평가액 MDD| ≤ maxMdd 격자점 중 key 최대.
   * dca_sim.constrained_optimal 미러. maxMdd 는 양수 비율(0.5 = −50%까지 허용).
   * 무제약 최적은 대개 −95~−99% 낙폭을 동반하므로, 이 함수가 그 경고를 숫자로 만든다.
   */
  function constrainedOptimal(sw, maxMdd, key) {
    key = key || 'dca_final';
    const vals = sw[key], mdds = sw.dca_mdd;
    let bi = -1, bv = -Infinity;
    for (let i = 0; i < vals.length; i++) {
      const m = mdds[i], v = vals[i];
      if (m == null || v == null || !isFinite(m) || !isFinite(v)) continue;
      if (Math.abs(m) <= maxMdd + 1e-12 && v > bv) { bv = v; bi = i; }
    }
    if (bi < 0) return { feasible: false, maxMdd };
    return {
      feasible: true, maxMdd, L: sw.L[bi], idx: bi, value: bv,
      dca_mdd: sw.dca_mdd[bi], dca_under_days: sw.dca_under_days[bi],
      dca_xirr: sw.dca_xirr[bi], dca_calmar: sw.dca_calmar ? sw.dca_calmar[bi] : null,
      lump_final_amt: sw.lump_final_amt ? sw.lump_final_amt[bi] : null,
    };
  }

  /** 스윕에서 적립식 최종평가액 최대 L / 적립식 XIRR 최대 L / 일시불 CAGR 최대 L. */
  function optimal(sw) {
    const am = vals => {
      let bi = -1, bv = -Infinity;
      for (let i = 0; i < vals.length; i++) if (vals[i] != null && isFinite(vals[i]) && vals[i] > bv) { bv = vals[i]; bi = i; }
      return bi;
    };
    const pick = (i) => i < 0 ? null : {
      L: sw.L[i], idx: i, dca_mdd: sw.dca_mdd[i], dca_under_days: sw.dca_under_days[i], lump_mdd: sw.lump_mdd[i],
      // 같은 L 의 거치식 값 — 화면이 격자를 다시 뒤지지 않고 마커를 찍을 수 있게
      lump_final_amt: sw.lump_final_amt ? sw.lump_final_amt[i] : null,
      lump_xirr: sw.lump_xirr ? sw.lump_xirr[i] : null,
    };
    const res = {};
    const f = am(sw.dca_final), x = am(sw.dca_xirr), c = am(sw.lump_cagr);
    if (f >= 0) res.dca_final = Object.assign(pick(f), { value: sw.dca_final[f] });
    if (x >= 0) res.dca_xirr = Object.assign(pick(x), { value: sw.dca_xirr[x] });
    if (c >= 0) res.lump_cagr = Object.assign(pick(c), { value: sw.lump_cagr[c] });
    if (sw.dca_calmar) {
      const k = am(sw.dca_calmar);
      if (k >= 0) res.dca_calmar = Object.assign(pick(k), { value: sw.dca_calmar[k] });
    }
    return res;
  }

  /** 표시용 다운샘플 인덱스(차트 점 수 제한). leverage.js 와 동일. */
  function downsampleIdx(n, maxPts) {
    if (n <= maxPts) { const a = []; for (let i = 0; i < n; i++) a.push(i); return a; }
    const step = (n - 1) / (maxPts - 1), a = [];
    for (let k = 0; k < maxPts; k++) a.push(Math.round(k * step));
    a[a.length - 1] = n - 1;
    return a;
  }

  /**
   * 롤링 N년 적립 결과 분포 — "언제 시작했느냐"의 민감도. 시작 월을 opts.step 개월씩 밀며 반복.
   * dca_sim.rolling_starts 미러. 각 창마다 **같은 총액을 창 첫달에 한 번에** 넣은 거치식도 같이
   * 계산해 승패를 붙인다(opts.withLump !== false). 창마다 조건이 완전히 동일하므로
   * '적립식이 거치식을 이긴 비율'이 시작 시점 운을 배제한 정직한 비교가 된다.
   *
   * monthly 는 비·승률을 바꾸지 않는다(둘 다 monthly 에 선형이라 약분) → 화면은 monthly=1 로
   * 계산해 적립금 변경 시에도 캐시를 재사용한다.
   */
  function rollingStarts(dates, ret, fx, lo, hi, years, monthly, opts) {
    opts = opts || {};
    const fee = opts.fee || 0, useFx = opts.useFx !== false, withLump = opts.withLump !== false;
    const step = Math.max(1, opts.step || 1);
    // opts.rfCash(마스터 축 전체)를 주면 창마다 적립식이 미투입 현금 이자를 받는 회계로 바뀐다
    const rfCash = opts.rfCash || null;
    // opts.scale(마스터 축 전체)을 주면 창마다 '실질 고정' 적립이 된다. simulate 가 창의 첫 매수일로
    // 자동 재기준화하므로 어느 창에서든 첫 달 납입액은 정확히 monthly 다 — 창끼리 비교가 성립한다.
    const scale = opts.scale || null;
    let starts = monthFirstIndices(dates, lo, hi);
    if (step > 1) starts = starts.filter((_, i) => i % step === 0);
    const winDays = Math.round(years * 365.25);
    const out = [];
    for (const s of starts) {
      const startMs = Date.parse(dates[s]);
      const endMs = startMs + winDays * 86400000;
      // 이력이 창을 다 못 채우면 제외 — 잘린 창(예: 4년짜리)이 '10년 적립' 분포에 섞이면
      // 승률·분위수가 오염된다. 200거래일 하한도 유지.
      if (Date.parse(dates[hi]) < endMs) continue;
      let e = s;
      while (e + 1 <= hi && Date.parse(dates[e + 1]) <= endMs) e++;
      if (e - s < 200) continue;
      const seg = ret.subarray(s - lo, e - lo + 1);
      const buy = monthFirstIndices(dates, s, e);
      const simOpt = { fee, offset: s, useFx, dpy: opts.dpy || DPY, scale };
      const sim = rfCash ? cashGlide(seg, fx, buy, monthly, rfCash, simOpt)
        : simulate(seg, fx, buy, monthly, simOpt);
      const m = dcaMetrics(dates, sim);
      if (!m || !isFinite(m.multiple)) continue;
      const row = { start: dates[s], end: dates[e], multiple: m.multiple, xirr: m.xirr, mdd: m.mdd, underDays: m.underDays };
      if (withLump) {
        const lsim = lumpSum(seg, fx, buy, monthly, { fee, offset: s, useFx });
        const lm = dcaMetrics(dates, lsim);
        if (lm && isFinite(lm.multiple)) {
          // 창 시작 +365일 시점의 거치식 원금 대비 손익 — 승패의 메커니즘(초기 하락)
          const y1 = startMs + 365 * 86400000;
          let k = 0;
          while (s + k + 1 <= e && Date.parse(dates[s + k + 1]) <= y1) k++;
          const total = lsim.cost[lsim.cost.length - 1];
          row.lumpMultiple = lm.multiple; row.lumpXirr = lm.xirr; row.lumpMdd = lm.mdd;
          row.lumpUnderDays = lm.underDays; row.dcaWins = m.final > lm.final;
          row.finalRatio = lm.final ? m.final / lm.final : NaN;
          row.firstYear = total ? lsim.equity[k] / total - 1 : NaN;
        }
      }
      out.push(row);
    }
    return out;
  }

  /** rollingStarts 요약 — dca_sim.sensitivity_summary 미러(분위수는 최근접 순위). */
  function sensitivitySummary(rows, currentRatio) {
    const rs = rows.filter(r => r.finalRatio != null && isFinite(r.finalRatio));
    if (!rs.length) return null;
    const ratios = rs.map(r => r.finalRatio).sort((a, b) => a - b);
    const wins = rs.filter(r => r.dcaWins);
    const q = p => ratios[Math.min(ratios.length - 1, Math.max(0, Math.round(p * (ratios.length - 1))))];
    const fyWins = wins.filter(r => r.firstYear != null && isFinite(r.firstYear));
    const out = {
      n: rs.length, wins: wins.length, winRate: wins.length / rs.length,
      ratioP10: q(0.10), ratioP50: q(0.50), ratioP90: q(0.90),
      ratioMin: ratios[0], ratioMax: ratios[ratios.length - 1],
      negFirstYearShare: fyWins.length ? fyWins.filter(r => r.firstYear < 0).length / fyWins.length : NaN,
    };
    // 상관은 ln(비)로 — 비 자체는 소각 종목에서 수만 배까지 벌어져 선형상관이 무의미해진다.
    const pairs = rs.filter(r => r.firstYear != null && isFinite(r.firstYear) && r.finalRatio > 0)
      .map(r => [r.firstYear, Math.log(r.finalRatio)]);
    if (pairs.length >= 3) {
      const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
      const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
      let cov = 0, vx = 0, vy = 0;
      for (const p of pairs) { const dx = p[0] - mx, dy = p[1] - my; cov += dx * dy; vx += dx * dx; vy += dy * dy; }
      const sx = Math.sqrt(vx / pairs.length), sy = Math.sqrt(vy / pairs.length);
      out.corrFirstYear = (sx > 1e-15 && sy > 1e-15) ? (cov / pairs.length) / (sx * sy) : NaN;
    }
    if (currentRatio != null && isFinite(currentRatio)) {
      out.currentPct = ratios.filter(v => v < currentRatio).length / ratios.length;
    }
    return out;
  }

  // ── 이평 필터 전환(③) · 9-Sig(④) — src/strategies/us/dca_switch.py · dca_sig.py 미러 ──────────
  // 위 엔진들과 달리 **매도·세금이 있다**. 규약(신호 시점·비용·양도세·세후 청산가치)은 파이썬
  // 모듈 독스트링이 정본이고, 여기서는 연산 순서까지 그대로 따라간다(패리티 테스트가 강제).
  // 회계는 makeLedger(파이썬 _Ledger 미러) 한 곳에만 있고 ③·④ 드라이버가 공유한다.
  const SWITCH_COSTS = {
    commission: 0.001, slippage: 0.0005, sec_fee: 0.0000206, fx_spread: 0.0005,
    cgt_rate: 0.22, exemption_krw: 2500000, pay_month: 5, interest_tax: 0.154,
  };
  const SWITCH_STRATEGIES = ['hold_risk', 'hold_safe', 'all', 'new'];
  const SIG_STRATEGIES = ['hold_risk', 'hold_safe', 'fixed', 'sig'];
  // 30-down 규칙 상수 — dca_sig.py 와 동일
  const DOWN30 = { lookback: 504, drawdown: 0.70, skips: 2, maxQuarters: 8 };

  /** on[i] = price[i−1] > SMA_w(price)[i−1]. 판정 불가면 NaN. dca_switch.ma_signal 미러(순차 합산). */
  function maSignal(price, w) {
    const n = price.length, out = new Float64Array(n).fill(NaN);
    let run = 0, valid = 0;
    for (let j = 0; j < n; j++) {
      if (price[j] > 0) { run += price[j]; valid++; }
      if (j - w >= 0 && price[j - w] > 0) { run -= price[j - w]; valid--; }
      if (j + 1 < n && valid === w) out[j + 1] = price[j] > run / w ? 1 : 0;
    }
    return out;
  }

  /**
   * 엔벨로프(버퍼) 삼값 신호 — 1: 전일가 > SMA×(1+band) · 0: < SMA×(1−band) · NaN: 밴드 안(직전 유지).
   * dca_switch.ma_band_signal 미러. band=0 은 maSignal 이 정본(동률 처리 차이 — 기존 결과 보존).
   */
  function maBandSignal(price, w, band) {
    const n = price.length, out = new Float64Array(n).fill(NaN);
    let run = 0, valid = 0;
    for (let j = 0; j < n; j++) {
      if (price[j] > 0) { run += price[j]; valid++; }
      if (j - w >= 0 && price[j - w] > 0) { run -= price[j - w]; valid--; }
      if (j + 1 < n && valid === w) {
        const m = run / w;
        if (price[j] > m * (1 + band)) out[j + 1] = 1;
        else if (price[j] < m * (1 - band)) out[j + 1] = 0;
      }
    }
    return out;
  }

  /** 일간수익(마스터 축) → 가격 프록시. start 이전은 0(= 신호 판정 불가). */
  function priceFromReturns(ret, start) {
    const out = new Float64Array(ret.length);
    let v = 1;
    for (let i = start || 0; i < ret.length; i++) { v *= 1 + ret[i]; out[i] = v; }
    return out;
  }

  /** 두 자산의 가격 프록시 — dca_switch.build_navs 미러(순차 곱). */
  function buildNavs(retR, retS, cashMode) {
    const n = retR.length, navR = new Float64Array(n), navS = new Float64Array(n);
    let vr = 1, vs = 1;
    for (let i = 0; i < n; i++) {
      vr *= 1 + retR[i];
      vs *= 1 + ((retS && !cashMode) ? retS[i] : 0);
      navR[i] = vr; navS[i] = vs;
    }
    return { navR, navS };
  }

  /**
   * 세후 회계 원장 — dca_switch._Ledger 미러. fD(i)/fT(i)는 창 내부 인덱스 i 의 표시/실제 환율.
   * ③(switchSimulate)과 ④(sigSimulate)가 공유한다 — 회계 규약은 여기 한 곳에만 존재한다.
   */
  function makeLedger(navR, navS, fD, fT, c, safe, dpy) {
    const cashMode = safe === 'cash';
    const buyCost = c.commission + c.slippage, sellCost = c.commission + c.slippage + c.sec_fee;
    const fxs = c.fx_spread, rate = c.cgt_rate, ex = c.exemption_krw;
    const payM = c.pay_month | 0, itax = c.interest_tax;
    const L = {
      u: { R: 0, S: 0 }, b: { R: 0, S: 0 }, cash: 0,
      fees: 0, taxPaid: 0, realized: 0, liab: 0, exUsed: 0, sells: 0, harvests: 0, byYear: [],
      cashMode, sellCost, fxs, payM, ex,
      nav(side, i) { return side === 'R' ? navR[i] : navS[i]; },
      buy(side, usd, i) {
        if (usd <= 0) return;
        if (side === 'S' && cashMode) { L.cash += usd; return; }
        const nav = L.nav(side, i);
        L.u[side] += usd * (1 - buyCost) / nav;
        L.b[side] += usd * fT(i);                 // 취득가액(원화) = 총매수금액 × 매수일 환율
        L.fees += usd * buyCost * fD(i);
      },
      sell(side, frac, i) {
        if (frac <= 0) return 0;
        if (side === 'S' && cashMode) { const amt = L.cash * frac; L.cash -= amt; return amt; }
        const u = L.u[side];
        if (u <= 0) return 0;
        const nav = L.nav(side, i);
        const units = u * frac, gross = units * nav, net = gross * (1 - sellCost);
        const basis = L.b[side] * frac;
        L.realized += net * fT(i) - basis;
        L.u[side] = frac < 1 ? u - units : 0;
        L.b[side] = frac < 1 ? L.b[side] - basis : 0;
        L.fees += gross * sellCost * fD(i);
        L.sells++;
        return net;
      },
      valueUsd(i) {
        const cs = cashMode ? L.cash : 0;
        return [L.u.R * navR[i], L.u.S * navS[i] + cs];
      },
      interest(i, rfAnn) {                        // 드라이버가 i>0 에서만 부른다
        if (cashMode && L.cash > 0) L.cash *= 1 + (rfAnn / dpy) * (1 - itax);
      },
      yearClose(year) {
        const g = L.realized, tax = Math.max(0, g - ex) * rate;
        L.exUsed += Math.min(Math.max(g, 0), ex);
        L.byYear.push({ year, realized: g, tax });
        L.liab += tax; L.realized = 0;
      },
      payTax(i) {
        const needKrw = L.liab;
        let needUsd = needKrw / (fT(i) * (1 - fxs));
        if (cashMode) { const take = Math.min(L.cash, needUsd); L.cash -= take; needUsd -= take; }
        if (needUsd > 0) {
          const vR = L.u.R * navR[i], vS = cashMode ? 0 : L.u.S * navS[i];
          const netAll = (vR + vS) * (1 - sellCost);
          const frac = netAll <= needUsd ? 1 : needUsd / netAll;
          if (vR > 0) L.sell('R', frac, i);
          if (vS > 0) L.sell('S', frac, i);
        }
        L.fees += (needKrw / (1 - fxs)) * fxs * (fD(i) / fT(i));
        L.taxPaid += needKrw * (fD(i) / fT(i));
        L.liab = 0;
      },
      harvest(i) {
        let room = ex - L.realized;
        for (const side of ['R', 'S']) {
          if (room <= 0 || (side === 'S' && cashMode)) continue;
          const u = L.u[side];
          if (u <= 0) continue;
          const nav = L.nav(side, i);
          const gainAll = u * nav * (1 - sellCost) * fT(i) - L.b[side];
          if (gainAll <= 0) continue;
          const frac = Math.min(1, room / gainAll);
          const before = L.realized;
          const net = L.sell(side, frac, i);
          L.buy(side, net, i);
          room -= L.realized - before;
          L.harvests++;
        }
      },
      liqGain(i) {                                // (netR, netS, 오늘 전부 팔았을 때 손익·원화)
        const vR = L.u.R * navR[i];
        const netR = vR * (1 - sellCost);
        const netS = L.u.S * navS[i] * (1 - sellCost) + (cashMode ? L.cash : 0);
        let gain = L.realized;
        if (L.u.R > 0) gain += netR * fT(i) - L.b.R;
        if (L.u.S > 0) gain += L.u.S * navS[i] * (1 - sellCost) * fT(i) - L.b.S;
        return [netR, netS, gain];
      },
      liqValue(i, krw) {
        const [netR, netS, gain] = L.liqGain(i);
        const owedKrw = L.liab + Math.max(0, gain - ex) * rate;
        const krwOut = (netR + netS) * fT(i) * (1 - fxs) - owedKrw;
        return krw ? krwOut : krwOut * (fD(i) / fT(i));
      },
      terminal(i) {
        const [, , gLast] = L.liqGain(i);
        return [gLast, Math.max(0, gLast - ex) * rate];
      },
    };
    return L;
  }

  /** 매수일 정리 + 실질 고정 기준값(첫 매수일 물가) — dca_switch._buy_setup 미러. */
  function buySetup(buyIdx, n, off, scale) {
    const buy = new Uint8Array(n);
    let firstBuy = -1;
    for (const b of buyIdx) {
      const j = b - off;
      if (j >= 0 && j < n) { buy[j] = 1; if (firstBuy < 0 || j < firstBuy) firstBuy = j; }
    }
    let base = 1;
    if (scale && firstBuy >= 0) { const v0 = scale[off + firstBuy]; base = v0 > 0 ? v0 : 1; }
    return { buy, base };
  }

  /**
   * 전환 적립 한 경로 — dca_switch.switch_simulate 미러.
   * retR/retS 는 창 [offset, offset+n) 의 일간수익, 나머지 배열은 마스터 축 전체.
   * opts: {offset, on, mode:'hold'|'all'|'new', safe:'asset'|'cash', rf, krw, costs, scale, harvest, dpy}
   * on: 1=위험 · 0=안전 · NaN=**직전 목표 유지**(엔벨로프 밴드 안 / 판정 불가. 초기 목표는 위험자산).
   */
  function switchSimulate(dates, retR, retS, fx, buyIdx, monthly, opts) {
    opts = opts || {};
    const c = Object.assign({}, SWITCH_COSTS, opts.costs || {});
    const off = opts.offset || 0, mode = opts.mode || 'hold', safe = opts.safe || 'asset';
    const krw = opts.krw !== false, dpy = opts.dpy || DPY, harvest = !!opts.harvest;
    const on = opts.on || null, rf = opts.rf || null, scale = opts.scale || null;
    const n = retR.length;
    const { navR, navS } = buildNavs(retR, retS, safe === 'cash');
    const { buy, base } = buySetup(buyIdx, n, off, scale);
    const F = i => (krw ? fx[off + i] : 1), FT = i => fx[off + i];
    const led = makeLedger(navR, navS, F, FT, c, safe, dpy);
    const fxs = led.fxs, payM = led.payM;

    let holding = 'R', lastTgt = 'R', riskDays = 0, paid = 0, switches = 0;
    const equity = new Float64Array(n), liq = new Float64Array(n), cost = new Float64Array(n);
    const flows = [];
    let curYear = n ? +dates[off].slice(0, 4) : 0;

    for (let i = 0; i < n; i++) {
      const iso = dates[off + i];
      const y = +iso.slice(0, 4), mth = +iso.slice(5, 7);
      if (y !== curYear) { led.yearClose(curYear); curYear = y; }
      if (i > 0) led.interest(i, rf ? rf[off + i] : 0);
      if (led.liab > 0 && mth >= payM) led.payTax(i);
      if (buy[i]) {
        if (mode !== 'hold' && on) {
          const v = on[off + i];
          if (v === 0) lastTgt = 'S';
          else if (v === 1) lastTgt = 'R';
        }
        const tgt = mode !== 'hold' ? lastTgt : 'R';
        if (mode === 'all' && tgt !== holding) {
          const net = led.sell(holding, 1, i);
          led.buy(tgt, net, i);
          holding = tgt;
          if (net > 0) switches++;   // 빈 계좌의 '전환'은 거래가 아니다
        }
        const amt = scale ? monthly * (scale[off + i] / base) : monthly;
        let usd;
        if (krw) { usd = F(i) ? amt / F(i) * (1 - fxs) : 0; led.fees += amt * fxs; }
        else usd = amt;
        led.buy(mode === 'all' ? holding : tgt, usd, i);
        paid += amt;
        flows.push([off + i, -amt]);
      }
      if (harvest && i + 1 < n && dates[off + i + 1].slice(0, 4) !== iso.slice(0, 4)) led.harvest(i);
      const [vR, vS] = led.valueUsd(i);
      equity[i] = (vR + vS) * F(i);
      cost[i] = paid;
      if (vR > vS) riskDays++;
      liq[i] = led.liqValue(i, krw);
    }
    const [gLast, taxTermKrw] = n ? led.terminal(n - 1) : [0, 0];
    const toDisp = (n && !krw) ? F(n - 1) / FT(n - 1) : 1;
    led.byYear.push({ year: curYear, realized: gLast, tax: taxTermKrw, terminal: true });
    return {
      equity, liq, cost, flows, offset: off,
      fees: led.fees, taxPaid: led.taxPaid, taxTerminal: (taxTermKrw + led.liab) * toDisp,
      exUsed: led.exUsed + Math.min(Math.max(gLast, 0), led.ex),
      switches, harvests: led.harvests, sells: led.sells,
      riskShare: n ? riskDays / n : NaN, byYear: led.byYear,
    };
  }

  /**
   * 9-Sig / 60·40 고정비중 분기 리밸 한 경로 — dca_sig.sig_simulate 미러.
   * opts: switchSimulate 와 동일 + {mode:'sig'|'fixed', growth, contribWeight, down30, alloc}
   * 시그널·리밸 계산 통화는 USD(원전략과 동일 — 미국 계좌). target/riskUsd 도 USD 다.
   */
  function sigSimulate(dates, retR, retS, fx, buyIdx, monthly, opts) {
    opts = opts || {};
    const c = Object.assign({}, SWITCH_COSTS, opts.costs || {});
    const off = opts.offset || 0, mode = opts.mode || 'sig', safe = opts.safe || 'asset';
    const krw = opts.krw !== false, dpy = opts.dpy || DPY;
    const growth = opts.growth == null ? 0.09 : opts.growth;
    const cw = opts.contribWeight == null ? 0.5 : opts.contribWeight;
    const down30 = opts.down30 !== false, alloc = opts.alloc == null ? 0.60 : opts.alloc;
    const rf = opts.rf || null, scale = opts.scale || null;
    const n = retR.length;
    const { navR, navS } = buildNavs(retR, retS, safe === 'cash');
    const { buy, base } = buySetup(buyIdx, n, off, scale);
    const F = i => (krw ? fx[off + i] : 1), FT = i => fx[off + i];
    const led = makeLedger(navR, navS, F, FT, c, safe, dpy);
    const fxs = led.fxs, payM = led.payM;

    const equity = new Float64Array(n), liq = new Float64Array(n), cost = new Float64Array(n);
    const targetPath = new Float64Array(n), riskPath = new Float64Array(n), sharePath = new Float64Array(n);
    const trades = [], flows = [];
    let paid = 0, riskDays = 0, rebalances = 0;
    let target = 0, qContrib = 0, lastQ = null, started = false;
    let skips = 0, downQ = 0, armed = true;
    let curYear = n ? +dates[off].slice(0, 4) : 0;

    for (let i = 0; i < n; i++) {
      const iso = dates[off + i];
      const y = +iso.slice(0, 4), mth = +iso.slice(5, 7);
      if (y !== curYear) { led.yearClose(curYear); curYear = y; }
      if (i > 0) led.interest(i, rf ? rf[off + i] : 0);
      if (led.liab > 0 && mth >= payM) led.payTax(i);
      if (buy[i]) {
        const q = y * 4 + ((mth - 1) / 3 | 0);
        const amt = scale ? monthly * (scale[off + i] / base) : monthly;
        let usd;
        if (krw) { usd = F(i) ? amt / F(i) * (1 - fxs) : 0; led.fees += amt * fxs; }
        else usd = amt;
        if (!started) {
          led.buy('R', usd * alloc, i);
          led.buy('S', usd * (1 - alloc), i);
          target = usd * alloc;
          started = true;
        } else {
          led.buy('S', usd, i);                    // 신규 자금은 안전자산 사이드로
          qContrib += usd;
          if (q !== lastQ) {                       // ── 분기 첫 매수일 = 판정일 ──
            const vR = led.u.R * navR[i];
            if (mode === 'fixed') {
              const vAll = led.valueUsd(i);
              target = alloc * (vR + vAll[1]);
              qContrib = 0;
            } else {
              target = target * (1 + growth) + cw * qContrib;
              qContrib = 0;
              if (down30) {                        // 30-down 상태 갱신(전일 종가·직전 8분기 최고)
                const prev = i > 0 ? navR[i - 1] : navR[i];
                let hi = navR[i];
                if (i > 0) { hi = -Infinity; for (let j = Math.max(0, i - DOWN30.lookback); j < i; j++) if (navR[j] > hi) hi = navR[j]; }
                const thr = DOWN30.drawdown * hi;
                if (skips > 0) {
                  downQ++;
                  if (prev > thr || downQ >= DOWN30.maxQuarters) skips = 0;
                }
                if (prev > thr) armed = true;
                else if (armed && skips === 0) { skips = DOWN30.skips; downQ = 0; armed = false; }
              }
            }
            const diff = vR - target;
            if (diff > 0) {
              if (mode === 'sig' && skips > 0) { skips--; trades.push([off + i, 'skip', diff]); }
              else {
                const net = led.sell('R', diff / vR, i);
                led.buy('S', net, i);
                trades.push([off + i, 'sell', diff]);
                rebalances++;
              }
            } else if (diff < 0) {
              const need = -diff;
              const avail = led.cashMode ? led.cash : led.u.S * navS[i] * (1 - led.sellCost);
              if (avail > 0) {
                const frac = Math.min(1, need / avail);
                const net = led.sell('S', frac, i);
                led.buy('R', net, i);
                trades.push([off + i, 'buy', Math.min(need, avail)]);
                rebalances++;
              }
            }
          }
        }
        lastQ = q;
        paid += amt;
        flows.push([off + i, -amt]);
      }
      const [vR, vS] = led.valueUsd(i);
      equity[i] = (vR + vS) * F(i);
      cost[i] = paid;
      if (vR > vS) riskDays++;
      targetPath[i] = target;
      riskPath[i] = vR;
      sharePath[i] = (vR + vS) > 0 ? vS / (vR + vS) : 0;
      liq[i] = led.liqValue(i, krw);
    }
    const [gLast, taxTermKrw] = n ? led.terminal(n - 1) : [0, 0];
    const toDisp = (n && !krw) ? F(n - 1) / FT(n - 1) : 1;
    led.byYear.push({ year: curYear, realized: gLast, tax: taxTermKrw, terminal: true });
    return {
      equity, liq, cost, flows, offset: off,
      fees: led.fees, taxPaid: led.taxPaid, taxTerminal: (taxTermKrw + led.liab) * toDisp,
      exUsed: led.exUsed + Math.min(Math.max(gLast, 0), led.ex),
      switches: rebalances, harvests: led.harvests, sells: led.sells,
      riskShare: n ? riskDays / n : NaN, byYear: led.byYear,
      target: targetPath, riskUsd: riskPath, safeShare: sharePath, trades,
    };
  }

  /** dca_switch.switch_metrics 미러. dates 는 마스터 축 전체. ④(sigSimulate 반환)도 그대로 태운다. */
  function switchMetrics(dates, sim) {
    const eq = sim.equity, liq = sim.liq, cost = sim.cost, n = eq.length, off = sim.offset;
    if (!n || cost[n - 1] <= 0) return null;
    let peak = -Infinity, mdd = 0, run = 0, best = 0;
    for (let i = 0; i < n; i++) {
      if (eq[i] > peak) peak = eq[i];
      if (peak > 0) { const dd = eq[i] / peak - 1; if (dd < mdd) mdd = dd; }
      if (eq[i] < cost[i]) { run++; if (run > best) best = run; } else run = 0;
    }
    return {
      totalCost: cost[n - 1], finalPre: eq[n - 1], final: liq[n - 1], multiple: liq[n - 1] / cost[n - 1],
      xirr: xirr(dates, sim.flows, off + n - 1, liq[n - 1]),
      xirrPre: xirr(dates, sim.flows, off + n - 1, eq[n - 1]),
      mdd, underDays: best, fees: sim.fees, taxPaid: sim.taxPaid, taxTerminal: sim.taxTerminal,
      taxTotal: sim.taxPaid + sim.taxTerminal, exUsed: sim.exUsed,
      switches: sim.switches, harvests: sim.harvests, sells: sim.sells, riskShare: sim.riskShare,
      months: sim.flows.length, start: dates[off], end: dates[off + n - 1],
    };
  }

  /** ③ 4파전 — dca_switch.compare_switch 미러. hold_safe = 신호가 늘 '안전'인 new. */
  function compareSwitch(dates, retR, retS, fx, buyIdx, monthly, on, opts) {
    const base = Object.assign({}, opts || {});
    const zeros = new Float64Array(fx.length);
    const sims = {
      hold_risk: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'hold', on: null })),
      hold_safe: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'new', on: zeros })),
      all: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'all', on })),
      new: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'new', on })),
    };
    const metrics = {};
    for (const k of SWITCH_STRATEGIES) metrics[k] = switchMetrics(dates, sims[k]);
    return { sims, metrics };
  }

  /** ④ 4파전 — dca_sig.compare_sig 미러. hold_risk/hold_safe 는 ③과 같은 엔진(숫자 일치). */
  function compareSig(dates, retR, retS, fx, buyIdx, monthly, opts) {
    const base = Object.assign({}, opts || {});
    const zeros = new Float64Array(fx.length);
    const sims = {
      hold_risk: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'hold', on: null })),
      hold_safe: switchSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'new', on: zeros })),
      fixed: sigSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'fixed' })),
      sig: sigSimulate(dates, retR, retS, fx, buyIdx, monthly, Object.assign({}, base, { mode: 'sig' })),
    };
    const metrics = {};
    for (const k of SIG_STRATEGIES) metrics[k] = switchMetrics(dates, sims[k]);
    return { sims, metrics };
  }

  /**
   * ③ 롤링 창 — dca_switch.rolling_switch 미러(창 규약은 rollingStarts 와 동일).
   * retR/retS 는 [lo,hi] 창 수익, 나머지는 마스터 축 전체. monthly 가 결과를 바꾼다(고정 공제 때문).
   */
  function rollingSwitch(dates, retR, retS, fx, lo, hi, on, years, monthly, opts) {
    opts = opts || {};
    const step = Math.max(1, opts.step || 1);
    let starts = monthFirstIndices(dates, lo, hi);
    if (step > 1) starts = starts.filter((_, i) => i % step === 0);
    const winDays = Math.round(years * 365.25);
    const out = [];
    for (const s of starts) {
      const endMs = Date.parse(dates[s]) + winDays * 86400000;
      if (Date.parse(dates[hi]) < endMs) continue;
      let e = s;
      while (e + 1 <= hi && Date.parse(dates[e + 1]) <= endMs) e++;
      if (e - s < 200) continue;
      const segR = retR.subarray(s - lo, e - lo + 1);
      const segS = retS ? retS.subarray(s - lo, e - lo + 1) : null;
      const buy = monthFirstIndices(dates, s, e);
      const cmp = compareSwitch(dates, segR, segS, fx, buy, monthly, on, Object.assign({}, opts, { offset: s }));
      const m = cmp.metrics;
      if (!SWITCH_STRATEGIES.every(k => m[k])) continue;
      const b = m.hold_risk.final;
      const row = { start: dates[s], end: dates[e] };
      for (const k of SWITCH_STRATEGIES) { row[k + '_final'] = m[k].final; row[k + '_mdd'] = m[k].mdd; }
      row.all_vs_risk = b > 0 ? m.all.final / b : NaN;
      row.new_vs_risk = b > 0 ? m.new.final / b : NaN;
      row.safe_vs_risk = b > 0 ? m.hold_safe.final / b : NaN;
      out.push(row);
    }
    return out;
  }

  /** ④ 롤링 창 — dca_sig.rolling_sig 미러. 신호가 창 내부 상태뿐이라 on 배열이 없다. */
  function rollingSig(dates, retR, retS, fx, lo, hi, years, monthly, opts) {
    opts = opts || {};
    const step = Math.max(1, opts.step || 1);
    let starts = monthFirstIndices(dates, lo, hi);
    if (step > 1) starts = starts.filter((_, i) => i % step === 0);
    const winDays = Math.round(years * 365.25);
    const out = [];
    for (const s of starts) {
      const endMs = Date.parse(dates[s]) + winDays * 86400000;
      if (Date.parse(dates[hi]) < endMs) continue;
      let e = s;
      while (e + 1 <= hi && Date.parse(dates[e + 1]) <= endMs) e++;
      if (e - s < 200) continue;
      const segR = retR.subarray(s - lo, e - lo + 1);
      const segS = retS ? retS.subarray(s - lo, e - lo + 1) : null;
      const buy = monthFirstIndices(dates, s, e);
      const cmp = compareSig(dates, segR, segS, fx, buy, monthly, Object.assign({}, opts, { offset: s }));
      const m = cmp.metrics;
      if (!SIG_STRATEGIES.every(k => m[k])) continue;
      const b = m.hold_risk.final;
      const row = { start: dates[s], end: dates[e] };
      for (const k of SIG_STRATEGIES) { row[k + '_final'] = m[k].final; row[k + '_mdd'] = m[k].mdd; }
      row.sig_vs_risk = b > 0 ? m.sig.final / b : NaN;
      row.fixed_vs_risk = b > 0 ? m.fixed.final / b : NaN;
      row.safe_vs_risk = b > 0 ? m.hold_safe.final / b : NaN;
      out.push(row);
    }
    return out;
  }

  /** dca_switch.rolling_summary 미러(최근접 순위 분위수). keys 로 ③·④ 공용. */
  function rollingSwitchSummary(rows, keys) {
    keys = keys || ['all_vs_risk', 'new_vs_risk', 'safe_vs_risk'];
    const out = { n: rows.length };
    for (const key of keys) {
      const v = rows.map(r => r[key]).filter(x => isFinite(x)).sort((a, b) => a - b);
      if (!v.length) continue;
      const q = p => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
      out[key] = { win_rate: v.filter(x => x > 1).length / v.length, p10: q(0.10), p50: q(0.50), p90: q(0.90) };
    }
    return out;
  }
  function rollingSigSummary(rows) {
    return rollingSwitchSummary(rows, ['sig_vs_risk', 'fixed_vs_risk', 'safe_vs_risk']);
  }

  // ── ⑤ 신호 연동 적립 — dca_signal.py 미러 ───────────────────────────────────
  // 신호 4종을 '공포 깊이'(클수록 무서움)로 통일 → 구간 배수(전일 종가 판단). 매도 없음 —
  // 네 다리(전략·단순·같은총액·시간대조군)를 전부 amountSimulate 한 회계로 돌린다.
  const SIGNAL_KINDS = ['vix', 'drawdown', 'ma_gap', 'crash'];
  const SIGNAL_DEFAULTS = {
    vix: { edges: [30, 40], mults: [1, 1.5, 2] },
    drawdown: { edges: [0.2, 0.4], mults: [1, 1.4, 1.8] },
    ma_gap: { edges: [0, 0.1], mults: [1, 1.5, 2] },
    crash: { edges: [0.03], mults: [1, 3] },
  };
  const SIGNAL_LAG = 1, SIGNAL_MA_WINDOW = 200;
  const SIGNAL_LEGS = ['strat', 'plain', 'same', 'tilt'];

  /** VIX 수준(0 = 관측 없음 → NaN). */
  function depthVix(vix) {
    const n = vix.length, out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = vix[i] > 0 ? vix[i] : NaN;
    return out;
  }
  /** start 부터 쌓은 가격의 '그때까지 최고점' 대비 낙폭(0~1). 이전은 NaN. */
  function depthDrawdown(ret, start) {
    const n = ret.length, out = new Float64Array(n).fill(NaN);
    let v = 1, peak = 1;
    for (let i = Math.max(0, start || 0); i < n; i++) {
      v *= 1 + ret[i];
      if (v > peak) peak = v;
      out[i] = 1 - v / peak;
    }
    return out;
  }
  /** 1 − P/SMA_w(P) (그날 종가 기준). 순차 합산 루프 — dca_switch.ma_signal 과 같은 부동소수 순서. */
  function depthMaGap(ret, start, w) {
    w = w || SIGNAL_MA_WINDOW;
    const n = ret.length, out = new Float64Array(n).fill(NaN), p = new Float64Array(n);
    let v = 1;
    for (let i = Math.max(0, start || 0); i < n; i++) { v *= 1 + ret[i]; p[i] = v; }
    let run = 0, valid = 0;
    for (let j = 0; j < n; j++) {
      if (p[j] > 0) { run += p[j]; valid++; }
      if (j - w >= 0 && p[j - w] > 0) { run -= p[j - w]; valid--; }
      if (valid === w && p[j] > 0) out[j] = 1 - p[j] / (run / w);
    }
    return out;
  }
  /** 그날 하락률 −r (start 이전 NaN). */
  function depthCrash(ret, start) {
    const n = ret.length, out = new Float64Array(n).fill(NaN);
    for (let i = Math.max(0, start || 0); i < n; i++) out[i] = -ret[i];
    return out;
  }
  /** 공포 깊이 → 배수. m[i] = mults[#{edge ≤ depth[i−lag]}] · 관측 없음/i<lag 는 1. */
  function tierMultiplier(depth, edges, mults, lag) {
    lag = (lag == null) ? SIGNAL_LAG : lag;
    if (mults.length !== edges.length + 1) throw new Error('mults 는 edges 보다 하나 많아야 한다');
    const n = depth.length, m = new Float64Array(n).fill(1);
    for (let i = lag; i < n; i++) {
      const s = depth[i - lag];
      if (!isFinite(s)) continue;
      let b = 0;
      for (const e of edges) if (e <= s) b++;
      m[i] = mults[b];
    }
    return m;
  }
  /** 매수일(마스터 인덱스) — 'M' 매월 첫 거래일 · 'D' 매 거래일. */
  function signalBuyIdx(dates, lo, hi, freq) {
    if (freq === 'D') { const out = []; for (let i = lo; i <= hi; i++) out.push(i); return out; }
    return monthFirstIndices(dates, lo, hi);
  }
  function perBuyBase(monthly, freq, dpy) { return freq === 'D' ? monthly * 12 / (dpy || DPY) : monthly; }

  function signalLegMetrics(dates, sim, sortedJ, dpy) {
    const m = dcaMetrics(dates, sim);
    if (!m) return null;
    let worst = 0;
    for (let i = 0; i < sim.equity.length; i++) {
      if (sim.cost[i] > 0) { const g = sim.equity[i] / sim.cost[i] - 1; if (g < worst) worst = g; }
    }
    m.minPnl = worst;
    m.dwYears = dollarWeightedYears(sortedJ, sim.buyReals, sim.equity.length, dpy);
    return m;
  }
  function signalMaxMonth(dates, off, sortedJ, amts) {
    let best = 0, key = null, cur = 0;
    for (let k = 0; k < sortedJ.length; k++) {
      const ym = dates[off + sortedJ[k]].slice(0, 7);
      if (ym !== key) { if (cur > best) best = cur; key = ym; cur = 0; }
      cur += amts[k];
    }
    return Math.max(best, cur);
  }

  /**
   * dca_signal.signal_compare 미러. ret = 창 [lo,hi] 수익, buyIdx·mult·fx·scale = 마스터 축 규약(offset=lo).
   * opts: { offset, freq:'M'|'D', basis:'extra'|'flex', fee, scale, dpy, useFx }
   */
  function signalCompare(dates, ret, fx, buyIdx, monthly, mult, opts) {
    opts = opts || {};
    const off = opts.offset || 0, dpy = opts.dpy || DPY, n = ret.length;
    const freq = opts.freq || 'M', basis = opts.basis || 'extra';
    const sortedJ = [];
    for (const b of buyIdx) { const j = b - off; if (j >= 0 && j < n) sortedJ.push(j); }
    sortedJ.sort((a, b) => a - b);
    const nb = sortedJ.length, base = perBuyBase(monthly, freq, dpy);
    const mk = new Float64Array(nb);
    for (let k = 0; k < nb; k++) { const x = mult ? mult[off + sortedJ[k]] : 1; mk[k] = (x == null) ? 1 : x; }
    let reals;
    if (basis === 'extra') { reals = new Float64Array(nb); for (let k = 0; k < nb; k++) reals[k] = base * mk[k]; }
    else reals = flexAmounts(mk, base);
    let tot = 0; for (let k = 0; k < nb; k++) tot += reals[k];
    const even = nb ? tot / nb : 0;
    const so = { offset: off, fee: opts.fee || 0, scale: opts.scale || null, useFx: opts.useFx };
    const sims = {
      strat: amountSimulate(ret, fx, sortedJ, reals, so),
      plain: amountSimulate(ret, fx, sortedJ, new Float64Array(nb).fill(base), so),
      same: amountSimulate(ret, fx, sortedJ, new Float64Array(nb).fill(even), so),
    };
    const target = dollarWeightedYears(sortedJ, reals, n, dpy);
    sims.tilt = timeTiltSimulate(ret, fx, buyIdx, even, target, Object.assign({}, so, { dpy }));
    const metrics = {};
    for (const k of SIGNAL_LEGS) metrics[k] = signalLegMetrics(dates, sims[k], sortedJ, dpy);
    const st = metrics.strat, pl = metrics.plain;
    const ratio = (a, b) => (a && b && b.final > 0) ? a.final / b.final : NaN;
    let boost = 0, cut = 0;
    for (let k = 0; k < nb; k++) { if (mk[k] > 1 + 1e-12) boost++; if (mk[k] < 1 - 1e-12) cut++; }
    const summary = {
      nBuys: nb, base, mult: mk,
      boostShare: nb ? boost / nb : NaN, cutShare: nb ? cut / nb : NaN,
      extraRatio: (st && pl && pl.totalCost > 0) ? st.totalCost / pl.totalCost - 1 : NaN,
      maxMonth: signalMaxMonth(dates, off, sortedJ, sims.strat.buyAmts),
      plainMaxMonth: signalMaxMonth(dates, off, sortedJ, sims.plain.buyAmts),
      vsPlain: ratio(st, pl), vsSame: ratio(st, metrics.same), vsTilt: ratio(st, metrics.tilt),
      dxirr: (st && pl) ? st.xirr - pl.xirr : NaN,
      dmdd: (st && pl) ? st.mdd - pl.mdd : NaN,
      tiltLam: sims.tilt.lam,
    };
    return { sims, metrics, summary };
  }

  /** dca_signal.rolling_signal 미러. ret = 창 [lo,hi] 수익, mult·fx·scale = 마스터 축. */
  function rollingSignal(dates, ret, fx, lo, hi, mult, years, monthly, opts) {
    opts = opts || {};
    const step = Math.max(1, opts.step || 1), freq = opts.freq || 'M';
    let starts = monthFirstIndices(dates, lo, hi);
    if (step > 1) starts = starts.filter((_, i) => i % step === 0);
    const winDays = Math.round(years * 365.25);
    const out = [];
    for (const s of starts) {
      const endMs = Date.parse(dates[s]) + winDays * 86400000;
      if (Date.parse(dates[hi]) < endMs) continue;
      let e = s;
      while (e + 1 <= hi && Date.parse(dates[e + 1]) <= endMs) e++;
      if (e - s < 200) continue;
      const seg = ret.subarray(s - lo, e - lo + 1);
      const cmp = signalCompare(dates, seg, fx, signalBuyIdx(dates, s, e, freq), monthly, mult,
        Object.assign({}, opts, { offset: s }));
      const m = cmp.metrics, sm = cmp.summary;
      if (!SIGNAL_LEGS.every(k => m[k])) continue;
      out.push({ start: dates[s], end: dates[e], vs_tilt: sm.vsTilt, vs_same: sm.vsSame, vs_plain: sm.vsPlain,
        dxirr: sm.dxirr, dmdd: sm.dmdd, extra_ratio: sm.extraRatio, boost_share: sm.boostShare });
    }
    return out;
  }
  function rollingSignalSummary(rows) { return rollingSwitchSummary(rows, ['vs_tilt', 'vs_same', 'vs_plain']); }

  // ── 낙폭 방어 적립(⑥) — src/strategies/us/dca_defense.py 미러 ────────────────────────────────
  // 레버리지 ETF 적립 + '레버리지 + 낙폭 방어'의 방어 규칙(200일선·관리 변동성·결합)을 계좌 전체에 **매일** 적용.
  // 회계는 makeLedger(safe='cash') 그대로. 연산 순서까지 파이썬과 같다(패리티 테스트가 강제).
  const DEFENSE_RULES = ['ma200', 'mv15', 'mv20', 'combo'];
  // *_keep = 같은 규칙을 기존 적립분에만(새 적립금은 늘 전액 매수, 목표가 바뀔 때만 방어 매매) — dca_defense 독스트링
  const DEFENSES = ['hold_risk', 'hold_under', ...DEFENSE_RULES, ...DEFENSE_RULES.map(k => k + '_keep')];
  const DEFENSE_BAND = 0.05;

  /** 관리 변동성 목표 비중 — dca_defense.vol_weight 미러(직전 lookback 일 모집단 σ̂ × √dpy, 순차 합산). */
  function volWeight(price, targetVol, lev, opts) {
    opts = opts || {};
    const lb = opts.lookback || 20, lMax = opts.lMax == null ? 3 : opts.lMax, dpy = opts.dpy || DPY;
    const n = price.length, r = new Float64Array(n).fill(NaN), out = new Float64Array(n).fill(NaN);
    for (let j = 1; j < n; j++) if (price[j - 1] > 0 && price[j] > 0) r[j] = price[j] / price[j - 1] - 1;
    const sq = Math.sqrt(dpy);
    for (let i = lb + 1; i < n; i++) {
      let ok = true, s = 0;
      for (let j = i - lb; j < i; j++) { const v = r[j]; if (v !== v) { ok = false; break; } s += v; }
      if (!ok) continue;
      const mu = s / lb;
      let ss = 0;
      for (let j = i - lb; j < i; j++) { const d = r[j] - mu; ss += d * d; }
      const sig = Math.sqrt(ss / lb) * sq;
      const levt = sig <= 0 ? lMax : Math.min(lMax, Math.max(0, targetVol / sig));
      out[i] = Math.min(1, levt / lev);
    }
    return out;
  }

  /** 방어 규칙별 목표 비중(마스터 축) — dca_defense.defense_weights 미러. */
  function defenseWeights(price, lev, opts) {
    opts = opts || {};
    const on = maSignal(price, opts.window || 200);
    const mv15 = volWeight(price, 0.15, lev, opts), mv20 = volWeight(price, 0.20, lev, opts);
    const combo = new Float64Array(price.length);
    for (let i = 0; i < combo.length; i++) combo[i] = (on[i] !== on[i] || mv20[i] !== mv20[i]) ? NaN : mv20[i] * on[i];
    return { ma200: on, mv15, mv20, combo };
  }

  /**
   * 방어 적립 한 경로 — dca_defense.defense_simulate 미러. retR 는 창 수익, w·fx·rf·scale 은 마스터 축 전체(offset).
   * opts: {offset, rf, krw, costs, scale, harvest, band, dpy, newMoney:'target'|'buy'}. w=null 이면 늘 1(그냥 적립).
   */
  function defenseSimulate(dates, retR, fx, buyIdx, monthly, w, opts) {
    opts = opts || {};
    const c = Object.assign({}, SWITCH_COSTS, opts.costs || {});
    const off = opts.offset || 0, krw = opts.krw !== false, dpy = opts.dpy || DPY, harvest = !!opts.harvest;
    const band = opts.band == null ? DEFENSE_BAND : opts.band;
    const keep = opts.newMoney === 'buy';
    const rf = opts.rf || null, scale = opts.scale || null;
    const n = retR.length;
    const { navR, navS } = buildNavs(retR, null, true);
    const { buy, base } = buySetup(buyIdx, n, off, scale);
    const F = i => (krw ? fx[off + i] : 1), FT = i => fx[off + i];
    const led = makeLedger(navR, navS, F, FT, c, 'cash', dpy);
    const fxs = led.fxs, payM = led.payM;
    let tgt = 1, wRef = -1, wsum = 0, paid = 0, trades = 0;
    const equity = new Float64Array(n), liq = new Float64Array(n), cost = new Float64Array(n), wpath = new Float64Array(n);
    const flows = [];
    let curYear = n ? +dates[off].slice(0, 4) : 0;
    for (let i = 0; i < n; i++) {
      const iso = dates[off + i];
      const y = +iso.slice(0, 4), mth = +iso.slice(5, 7);
      if (y !== curYear) { led.yearClose(curYear); curYear = y; }
      if (i > 0) led.interest(i, rf ? rf[off + i] : 0);
      if (led.liab > 0 && mth >= payM) led.payTax(i);
      if (w) { const v = w[off + i]; if (v === v) tgt = v > 1 ? 1 : (v < 0 ? 0 : v); }
      if (buy[i]) {
        const amt = scale ? monthly * (scale[off + i] / base) : monthly;
        let usd;
        if (krw) { usd = F(i) ? amt / F(i) * (1 - fxs) : 0; led.fees += amt * fxs; }
        else usd = amt;
        if (keep) led.buy('R', usd, i);
        else { led.buy('R', usd * tgt, i); led.buy('S', usd * (1 - tgt), i); }
        paid += amt;
        flows.push([off + i, -amt]);
      }
      if (keep) {
        // 목표가 바뀐 날만 — 줄면 보유분 전체를 목표로, 늘면 현금 재투입(새 돈 때문에 오른 비중은 팔지 않는다)
        const [vR, vC] = led.valueUsd(i);
        const tot = vR + vC;
        let go = false;
        if (wRef < 0) wRef = tgt;
        else if (tgt < wRef - band || (tgt === 0 && wRef > 0)) { wRef = tgt; go = tot > 0 && vR / tot > tgt; }
        else if (tgt > wRef + band || (tgt === 1 && wRef < 1)) { wRef = tgt; go = tot > 0 && vR / tot < tgt; }
        if (go) {
          const cur = vR / tot;
          if (cur > tgt) {
            const net = led.sell('R', (cur - tgt) / cur, i);
            led.buy('S', net, i);
            trades++;
          } else if (vC > 0) {
            const frac = Math.min(1, (tgt - cur) * tot / vC);
            const usd = led.sell('S', frac, i);
            led.buy('R', usd, i);
            trades++;
          }
        }
      } else {
        const [vR, vC] = led.valueUsd(i);
        const tot = vR + vC;
        if (tot > 0) {
          const cur = vR / tot;
          if (Math.abs(cur - tgt) > band || (tgt === 0 && vR > 0)) {
            if (cur > tgt) {
              const net = led.sell('R', (cur - tgt) / cur, i);
              led.buy('S', net, i);
              trades++;
            } else if (vC > 0) {
              const frac = Math.min(1, (tgt - cur) * tot / vC);
              const usd = led.sell('S', frac, i);
              led.buy('R', usd, i);
              trades++;
            }
          }
        }
      }
      if (harvest && i + 1 < n && dates[off + i + 1].slice(0, 4) !== iso.slice(0, 4)) led.harvest(i);
      const [vR, vC] = led.valueUsd(i);
      equity[i] = (vR + vC) * F(i);
      cost[i] = paid;
      const tv = vR + vC;
      wpath[i] = tv > 0 ? vR / tv : 0;
      if (tv > 0) wsum += vR / tv;
      liq[i] = led.liqValue(i, krw);
    }
    const [gLast, taxTermKrw] = n ? led.terminal(n - 1) : [0, 0];
    const toDisp = (n && !krw) ? F(n - 1) / FT(n - 1) : 1;
    led.byYear.push({ year: curYear, realized: gLast, tax: taxTermKrw, terminal: true });
    return {
      equity, liq, cost, flows, offset: off, wpath,
      fees: led.fees, taxPaid: led.taxPaid, taxTerminal: (taxTermKrw + led.liab) * toDisp,
      exUsed: led.exUsed + Math.min(Math.max(gLast, 0), led.ex),
      switches: trades, harvests: led.harvests, sells: led.sells,
      riskShare: n ? wsum / n : NaN, byYear: led.byYear,
    };
  }

  /** ⑥ 6파전 — dca_defense.compare_defense 미러. weights 는 defenseWeights 결과(마스터 축). */
  function compareDefense(dates, retR, retU, fx, buyIdx, monthly, weights, opts) {
    const sims = {
      hold_risk: defenseSimulate(dates, retR, fx, buyIdx, monthly, null, opts),
      hold_under: defenseSimulate(dates, retU, fx, buyIdx, monthly, null, opts),
    };
    for (const k of DEFENSE_RULES) sims[k] = defenseSimulate(dates, retR, fx, buyIdx, monthly, weights[k], opts);
    for (const k of DEFENSE_RULES) sims[k + '_keep'] = defenseSimulate(dates, retR, fx, buyIdx, monthly, weights[k],
      Object.assign({}, opts || {}, { newMoney: 'buy' }));
    const metrics = {};
    for (const k of DEFENSES) metrics[k] = switchMetrics(dates, sims[k]);
    return { sims, metrics };
  }

  const API = { DPY, CLIP, sliceRange,
    SIGNAL_KINDS, SIGNAL_DEFAULTS, SIGNAL_LAG, SIGNAL_MA_WINDOW, SIGNAL_LEGS,
    depthVix, depthDrawdown, depthMaGap, depthCrash, tierMultiplier, signalBuyIdx, perBuyBase,
    signalCompare, rollingSignal, rollingSignalSummary,
    SWITCH_COSTS, SWITCH_STRATEGIES, SIG_STRATEGIES, maSignal, maBandSignal, priceFromReturns,
    DEFENSES, DEFENSE_RULES, DEFENSE_BAND, volWeight, defenseWeights, defenseSimulate, compareDefense,
    switchSimulate, switchMetrics, compareSwitch, rollingSwitch, rollingSwitchSummary,
    sigSimulate, compareSig, rollingSig, rollingSigSummary, monthFirstIndices, leverReturns, assetReturns, simulate, lumpSum, cashGlide, compareDcaLump, xirr, dcaMetrics, lumpMetrics, sweep, optimal, constrainedOptimal, downsampleIdx, rollingStarts, sensitivitySummary, expandingPctRank, vixMultiplier, poolSimulate, compareFundingModes, vixEpisodes, leaveOneEpisodeOut,
    flexAmounts, flexSimulate, dollarWeightedYears, tiltAmounts, timeTiltSimulate, signalBucketForward, thresholdGrid };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.DCASIM = API;
})(typeof window !== 'undefined' ? window : globalThis);
