/* 한국어 / English (2026-12-03 사용자 요청: "토글로 영어를 선택할 수 있게, 사이트도 영어로").
 *
 * 언어는 index.html <head> 의 인라인 스크립트가 CSS·본문보다 먼저 정해 <html lang> 에 둔다
 * (주소의 ?lang= > 저장값 ql-lang > 브라우저 언어 — ko 가 하나라도 있으면 한국어, 아니면 영어).
 * 토글을 누르면 저장하고 다시 불러온다(화면마다 글을 다시 그리는 것보다 확실하다).
 *
 * 번역 방식(1단계 — 메뉴·제목·버튼·표 머리글·용어·전략 이름): 화면에 그려진 글자를 사전(i18n_en.js)으로 바꾼다.
 *   ① 통째 일치(exact) → ② ' · ' / ' + ' 로 이은 이름은 조각마다(seg, 숫자 섞인 조각은 RULES) → ③ 셋 다 실패하면 한국어 그대로.
 *   굵은 글씨·링크가 섞인 index.html 고정 안내문은 html(선택자 → 영어 HTML)로 통째, app.js 가 만드는 그런 문장은 app.js _L(ko, en).
 *   긴 설명문은 다음 단계에서 코드에 L(ko, en) 으로 넣는다(조각만 바꾸면 문장이 깨지므로 1단계는 건드리지 않는다).
 * 대상: 본문 텍스트 노드 · title/placeholder/aria-label · Plotly 그림(이름·축·주석 — 그리기 **전에** 바꿔야 범례 폭이 맞다).
 * 한국어 모드에선 아무것도 하지 않는다(L 은 ko 를 그대로 돌려줌) → 기존 화면에 영향 없음.
 * 사전 형식·검사: web/i18n_en.js, tests/test_i18n.py · web/i18n.test.mjs.
 */
(function (root) {
  'use strict';
  const HAN = /[가-힣]/;

  // 숫자가 섞인 조각 — 사전에 하나하나 넣지 않아도 되게(조각 전체가 맞을 때만).
  const RULES = [
    [/^(\d+)일선$/, '$1-day MA'],
    [/^(\d+)일선 추세 필터$/, '$1-day MA trend filter'],
    [/^(\d+)일선 ±(\d+)% 밴드$/, '$1-day MA ±$2% band'],
    [/^관리 변동성 (\d+)%$/, 'Managed volatility $1%'],
    [/^변동성 (\d+)%$/, 'Volatility $1%'],
    [/^밴드 (\d+)%$/, 'Band $1%'],
    [/^현금 (\d+)%$/, 'Cash $1%'],
    [/^최근 (\d+)년$/, 'Last $1 yrs'],
    [/^(\d+)년$/, '$1 yrs'],
    [/^(\d+(?:\.\d+)?)년$/, '$1 yrs'],
    [/^(\d+)개월$/, '$1 mo'],
    [/^(\d+(?:\.\d+)?)배$/, '$1x'],
    [/^(\d+)분할$/, '$1 splits'],
    [/^(\d{4})~$/, '$1~'],
    [/^(\d+)개$/, '$1'],
    [/^(\d{1,2})월$/, m => MONTHS[+m[1] - 1] || null],
    [/^(\d+)일$/, '$1-day'],
    [/^(\d+)위$/, '#$1'],
    [/^(\d+)개 창$/, '$1 windows'],
    [/^([A-Z][A-Z0-9]*) 평가액$/, '$1 value'],
    [/^전체 (\d+)개 순위 보기 \(전문가용\) →$/, 'See all $1 ranks (Expert view) →'],
    [/^(\d+)개월 적립$/, '$1 months of DCA'],
    [/^([A-Z][A-Z0-9]*) 월 적립$/, '$1 monthly DCA'],
    [/^(\d+)\/(\d+)개$/, '$1/$2'],
    [/^(\d+)개 표시$/, '$1 shown'],
    [/^상위 (\d+)개$/, 'Top $1'],
    [/^변형 (\d+)개 숨김$/, '$1 variants hidden'],
    [/^기간 밖 (\d+)개 제외$/, '$1 outside the period left out'],
    [/^화면 (\d+)개 →$/, '$1 screens →'],
    [/^화면 (\d+)개$/, '$1 screens'],
    [/^전략 (\d+)개$/, '$1 strategies'],
    [/^(\d{4}-\d{2}(?:-\d{2})?) ?부터$/, 'from $1'],
    [/^(\d{4}-\d{2}(?:-\d{2})?) ?부터 지금까지$/, 'from $1 to now'],
    [/^(\d{4}-\d{2}(?:-\d{2})?) ~ 현재$/, '$1 ~ present'],
    [/^(\d{4}-\d{2}) 정기 (\d+)%$/, '$1 scheduled $2%'],
    [/^(\d{4}-\d{2}) 밴드 (\d+)%$/, '$1 band $2%'],
    [/^생성일 (\S+)$/, 'Generated $1'],
    [/^(\d{4}-\d{2}(?:-\d{2})?) 기준$/, 'As of $1'],
    [/^(\d+)년 롤링$/, '$1-yr rolling'],
    [/^(\d+)년 롤링 CAGR \(창 종료일 기준\)$/, '$1-yr rolling CAGR (by window end date)'],
    [/^(\d+)개월$/, '$1 months'],
    [/^매월 (\S+) 가정$/, 'Assuming $1 per month'],
    [/^약 ([\d.]+)배 축소$/, '≈$1× understated'],
    [/^목표 ([\d.]+)%$/, 'Target $1%'],
    [/^(\d+)~(\d+)일$/, '$1–$2 days'],
    [/^공통 구간 (\S+)$/, 'Common range $1'],
    [/^(\d+)건$/, '$1'],
    [/^기본 시작 (\d{4})년\(기간 '전체' = (\d{4})년~\)$/, "Default start $1 ('All' period = $2~)"],
    [/^공제 ([\d,.]+)만\/년$/, m => `allowance ${_won(m[1], 1e4)}/yr`],
    [/^(\S+) × (\d+)회$/, '$1 × $2'],
    [/^(\d+)개 전략$/, '$1 strategies'],
    [/^교체 ([\d.]+)회\/년$/, 'Switches $1×/yr'],
    [/^([\d.]+)년 창 (\d+)개 중 (\d+)개$/, '$3 of $2 windows of $1 yrs'],
    [/^(\d+)개월마다 시작$/, 'starting every $1 months'],
    [/^같은 구매력 기준 ([\d.]+)배$/, '$1× in equal purchasing power'],
    [/^연 ([\d.]+)회$/, '$1×/yr'],
    [/^(.+) 보유 ([\d.]+)%의 날$/, '$1 held on $2% of days'],
    [/^위험자산 우위 ([\d.]+)%의 날$/, 'risky asset ahead on $1% of days'],
    [/^30-down 스킵 (\d+)회$/, '30-down skips: $1'],
    [/^(\d+)개월 중 (\d+)개월 '안전'$/, "$2 of $1 months 'safe'"],
    [/^이 구간은 거치식 대비 (\S+)$/, 'This range: $1 vs lump sum'],
    [/^창 (\d+)개 중 적립식에 유리한 쪽 기준$/, 'among $1 windows, on the side favorable to DCA'],
    [/^(\d+)회$/, '$1×'],
    [/^([\d,.]+)만$/, m => _won(m[1], 1e4)],
    [/^([\d,.]+)억$/, m => _won(m[1], 1e8)],
    [/^(\d+)창$/, '$1 windows'],
    [/^(\d+)개월마다$/, 'every $1 months'],
    [/^\+(\d+)일$/, '+$1 days'],
    [/^(\d+)칸$/, '$1 cells'],
    [/^([\d.]+)~([\d.]+)배$/, '$1–$2×'],
    [/^(\d+)\/(\d+)개 시작 시점$/, '$1/$2 start dates'],
    [/^(\d+)년 거치식 CAGR$/, '$1-yr lump-sum CAGR'],
    [/^(\d+)년 적립 XIRR$/, '$1-yr DCA XIRR'],
    [/^(\d+)년 창$/, '$1-yr windows'],
    [/^시작 (\d{4}-.+)$/, 'Starts $1'],
    [/^(\d{4}-\d{2}(?:-\d{2})?) 시점 기준$/, 'As of $1'],
    [/^([\d+\-]+) (\d+)개$/, '$1: $2'],
    [/^(\d+)거래일 연속 손실 상태$/, '$1 trading days in a row underwater'],
    [/^(\d+)% 마이너스$/, '$1% negative'],
    [/^(\d+)개월\+ 미회복$/, '$1+ months, not recovered'],
    [/^(\d+)년 최악$/, 'Worst $1 yrs'],
    [/^(\d+)년 추세 차트$/, '$1-yr trend chart'],
    [/^([\d.]+)회\/년$/, '$1×/yr'],
    [/^(.+) → 합성 (\d)배$/, '$1 → synthetic $2×'],
    [/^거치식 최적 ([\d.]+)배$/, 'Lump-sum optimum $1×'],
    [/^적립식 최적 ([\d.]+)배$/, 'DCA optimum $1×'],
    [/^상위 (\d+)%$/, 'Top $1%'],
    [/^선택 종목 (\d+)개 기준$/, 'Based on $1 chosen tickers'],
    [/^선택 종목 공통 가용: (.+)$/, 'Common availability of chosen tickers: $1'],
    [/^원금의 ([\d.]+)배$/, '$1× principal'],
    [/^(\d+)개 시리즈 오버레이$/, '$1 series overlaid'],
    [/^사후 최고 단일: (.+)$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `Best single in hindsight: ${a}`; }],
    [/^사후 최고: (.+)$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `Best in hindsight: ${a}`; }],
    [/^(.+) 그냥 보유$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} plain hold`; }],
    [/^(.+) 거치식$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} lump sum`; }],
    [/^경고 \((\d+)\)$/, 'Warnings ($1)'],
    [/^(\d+)년~$/, '$1~'],
    [/^(\d+(?:\.\d+)?)년$/, '$1 yrs'],
    [/^(.+) (\d+)위$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} #${m[2]}`; }],
    [/^(.+) 매수후보유$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} buy & hold`; }],
    [/^(.+) 보유$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} hold`; }],
    [/^(.+) 그냥 적립$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} plain DCA`; }],
    [/^(USD|KRW|원화|달러) 기준$/, (m, seg) => `in ${seg(m[1])}`],
    [/^(.+) 기준$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} basis`; }],
    [/^(.+) 직전$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `Before ${a}`; }],
    // 이름 + 숫자(카드·범례: 'BTC 매수후보유 26.4%', '변동성 11.7%', '무필터 MDD -21%') — 맨 끝(구체 규칙이 먼저)
    [/^(.+?) ([−+-]?[$₩]?\d[\d.,]*[%KMB]?p?)$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} ${m[2]}`; }],
    [/^(.+?) ([\d.]+)배$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} ${m[2]}×`; }],
    [/^(.+?) ([\d.]+)년$/, (m, seg) => { const a = seg(m[1]); return a == null ? null : `${a} ${m[2]} yrs`; }],
  ];
  /** '250만' · '13.4억'(원 단위 금액) → '2.5M' · '1.34B'. */
  function _won(s, mul) {
    const v = parseFloat(String(s).replace(/,/g, '')) * mul;
    if (!isFinite(v)) return null;
    return v >= 1e9 ? `${+(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : v.toLocaleString('en-US');
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // 글 **통째** 규칙 — ' · ' 로 나누기 전에(이름이 ' · ' 를 품은 문장틀). (m, tr) => 영어 | null.
  const WHOLE = [
    // 데이터셋 제목 꼬리 '— USD 기준' / '— KRW 환산' / '· KRW 환산' — 어느 쪽이든 'in USD|KRW' 로 통일
    [/^(.+?) ([—·]) (USD|KRW) (기준|환산)$/, (m, tr) => `${tr(m[1])} ${m[2]} in ${m[3]}`],
    [/^2등 (.+) (\S+)$/, (m, tr) => `Runner-up ${tr(m[1])} ${tr(m[2])}`],
    [/^1등 (.+) (\S+)$/, (m, tr) => `Best ${tr(m[1])} ${tr(m[2])}`],
    [/^\((\d+)개월 × (.+)\)$/, m => `(${m[1]} months × ${m[2]})`],
    // 적립식 화면 '시작 월별 (세후) 성과비 (N년 적립 · 1.0 위 = X 승)' — 기간 N 은 사용자가 고른다
    [/^시작 월별 (세후 )?성과비 \((\d+)년 적립 · 1\.0 위 = (필터|전략|신호|적립식) 승\)$/,
      m => `${m[1] ? 'After-tax p' : 'P'}erformance ratio by start month (${m[2]}-yr DCA · above 1.0 = ${({ 필터: 'filter', 전략: 'strategy', 신호: 'signal', 적립식: 'DCA' })[m[3]]} wins)`],
    [/^(\S+) ~ ([\d.]+)배$/, m => `${m[1]} ~ ${m[2]}×`],
    [/^(.+) 비교 선택$/, (m, tr) => `Select to compare: ${tr(m[1])}`],
    [/^— (.+) \(선택 구간 재계산\)$/, (m, tr) => `— ${tr(m[1])} (recomputed for the selected range)`],
    [/^(\d+)개 · ((?:원화|달러) 기준.*)$/, (m, tr) => `${m[1]} strategies · ${tr(m[2])}`],
    [/^(\d+)일 이동평균선 추세 — (달러|원화) 가격이 \d+일선 위면 100% 보유, 아래면 현금\(신호는 (?:달러|원화) 기준\)\.$/,
      m => `${m[1]}-day MA trend — hold 100% while the ${m[2] === '달러' ? 'USD' : 'KRW'} price is above its ${m[1]}-day MA, otherwise cash (signal in ${m[2] === '달러' ? 'USD' : 'KRW'}).`],
    [/^(Sharpe 가|수익\(CAGR\)이) 높은 전략 (\d+)\/(\d+)개$/,
      m => `${m[1].startsWith('Sharpe') ? 'Higher Sharpe' : 'Higher return (CAGR)'}: ${m[2]} of ${m[3]} strategies`],
    [/^주소의 화면\((.+)\)을 찾지 못했습니다 — .*$/, m => `The screen in the address (${m[1]}) was not found — it was renamed or removed. Pick one from the menu on the left.`],
    [/^기본 시작 (\d{4})년\(기간 '전체' = (\d{4})년~\)$/, m => `Default start ${m[1]} ('All' period = ${m[2]}~)`],
    [/^(.+): (.+) — (\d{4}-\d{2}-\d{2}) 부터 지금까지$/, (m, tr) => `${tr(m[1])}: ${tr(m[2])} — from ${m[3]} to now`],
    [/^💥 (.+)\((.+)\) — 고점 직전 달 말\(가장 나쁜 때\)에 시작해 지금까지\.$/,
      (m, tr) => `💥 ${tr(m[1])} (${tr(m[2])}) — starts at the month-end just before the peak (the worst moment) and runs to now.`],
    [/^\((\d+)개월\)$/, m => `(${m[1]} months)`],
    [/^(.+) — 누르면 성과표를 이 기준으로 정렬$/, (m, tr) => `${tr(m[1])} — click to sort the table by it`],
    [/^⚠️ 전략마다 시작일이 다릅니다\((.+)\) — .*$/,
      m => `⚠️ Strategies start on different dates (${m[1]}) — returns and drawdowns over different periods are hard to compare directly. Align the period (date picker above) and look again.`],
    [/^— (.+)$/, (m, tr) => `— ${tr(m[1])}`],
    [/^← (.+)$/, (m, tr) => `← ${tr(m[1])}`],
    [/^\((.+)\)$/, (m, tr) => `(${tr(m[1])})`],
    [/^🧪 실험실 · 전략 로테이션 \(전략 (\d+)개 · 생성일 (\S+)\)$/, m => `🧪 Lab · Strategy rotation (${m[1]} strategies · generated ${m[2]})`],
    [/^가용: (\S+) ~ (\S+)(?: \((.+)\))?$/, (m, tr) => `Available: ${m[1]} ~ ${m[2]}` + (m[3] ? ` (${tr(m[3])})` : '')],
    [/^같은 구매력\(시작시점 (\S+)\)의 최종 평가액$/, m => `Final value for the same purchasing power (${m[1]} at start)`],
    [/^첫 달 (\S+)~ \(물가 연동\) \(실선=적립식 · 점선=거치식\)$/, m => `first month ${m[1]}~ (inflation-linked) (solid = DCA · dotted = lump sum)`],
    [/^매달 (\S+) \(실선=적립식 · 점선=거치식\)$/, m => `${m[1]} every month (solid = DCA · dotted = lump sum)`],
    [/^첫 달 (\S+)~ \(물가 연동\)$/, m => `first month ${m[1]}~ (inflation-linked)`],
    [/^매달 (\S+)$/, m => `${m[1]} every month`],
    [/^그냥 (보유|적립)(?:는|은) (\S+) · 총 납입 (\S+)$/, m => `Plain ${m[1] === '보유' ? 'hold' : 'DCA'}: ${m[2]} · total contributed ${m[3]}`],
    [/^적립식 명목 납입 (\S+) = 시작시점 (\S+) = 거치식 1회 납입액$/, m => `DCA nominal contributions ${m[1]} = ${m[2]} at start = the lump-sum one-off amount`],
    [/^🛡️ 「(\d+)일 이동평균선\(MA200\) 필터」 — 큰 하락을 피하는 추세 필터$/, m => `🛡️ “${m[1]}-day moving average filter” — a trend filter that sidesteps big declines`],
  ];

  /** 사전 → 번역 함수. 테스트(node)도 같은 함수를 쓴다. */
  function make(dict) {
    const D = dict || {};
    const EXACT = D.exact || {}, SEG = D.seg || {};
    const PHR = (D.phrases || []).slice().sort((a, b) => b[0].length - a[0].length);   // 긴 것부터
    const cache = new Map();
    const norm = s => String(s).replace(/\s+/g, ' ').trim();

    function seg(g) {
      if (!HAN.test(g)) return g;
      let r = EXACT[g]; if (r != null) return r;
      r = SEG[g]; if (r != null) return r;
      for (const [rx, f] of RULES) {
        const m = rx.exec(g); if (!m) continue;
        const v = typeof f === 'function' ? f(m, seg) : g.replace(rx, f);
        if (v != null && !HAN.test(v)) return v;
      }
      // 'A + B'(결합 전략) · 'A (B)'(괄호 보충) — 각 부분이 다 번역될 때만
      if (g.includes(' + ')) {
        const ps = g.split(' + ').map(seg);
        if (ps.every(x => x != null)) return ps.join(' + ');
      }
      const pm = /^(.*?)\s*\(([^()]*)\)$/.exec(g);
      if (pm) {
        const b = seg(pm[2]);
        if (!pm[1] && b != null) return `(${b})`;
        const a = pm[1] ? seg(pm[1]) : null;
        if (a != null && b != null) return `${a} (${b})`;
      }
      return null;
    }
    /** 통째 → ' · ' 조각 → ' — ' 앞뒤. 못 하면 원문. */
    function tr(s) {
      if (s == null) return s;
      if (typeof s === 'string' && s.includes('\n') && s.trim().includes('\n')) {
        return s.split('\n').map(x => (x.trim() ? tr(x) : x)).join('\n');
      }
      const k = norm(s);
      if (!k || !HAN.test(k)) return s;
      if (cache.has(k)) return cache.get(k);
      let r = EXACT[k];
      if (r == null) {
        cache.set(k, k);                                   // 순환 방지(규칙이 자기 자신을 다시 부를 때)
        for (const [rx, f] of WHOLE) {
          const m = rx.exec(k); if (!m) continue;
          const v = f(m, tr);
          if (v != null && !HAN.test(v)) { r = v; break; }
        }
      }
      if (r == null) {
        const parts = k.split(' · ');
        const out = parts.map(seg);
        if (out.every(x => x != null)) r = out.join(' · ');
      }
      if (r == null && k.includes(' — ')) {
        const parts = k.split(' — ').map(x => tr(x));
        if (parts.every(x => !HAN.test(x))) r = parts.join(' — ');
      }
      if (r == null) r = k;
      cache.set(k, r);
      return r;
    }
    // 호버 서식 꼬리 — '%{y:,.0f}원' · '%{x}배' · '%{y:.1f}년' (Plotly 자리표시자 뒤에 붙은 단위)
    const HOV_UNIT = [[/(%\{[^}]*\})원/g, '₩$1'], [/(%\{[^}]*\})배/g, '$1×'], [/(%\{[^}]*\})개월/g, '$1 mo'],
      [/(%\{[^}:]*\})년/g, '$1'], [/(%\{[^}]*\})년/g, '$1 yrs'], [/(%\{[^}]*\})일/g, '$1 days'], [/(%\{[^}]*\})건/g, '$1']];
    /** 호버 한 조각 — '이름 값'(예: '변동성 %{x:.1f}%') · '값 이름'(예: '%{x}× 적립식') 을 이름만 옮긴다. */
    function trHovSeg(g) {
      if (!HAN.test(g)) return g;
      const a = /^([^%]*?)\s*([−+-]?[$₩]?%\{[\s\S]*)$/.exec(g);
      if (a && a[1]) { const n = tr(a[1]); if (!HAN.test(n)) return `${n} ${a[2]}`; }
      const b = /^((?:[−+-]?[$₩]?%\{[^}]*\}\S*\s+)+)(\S[\s\S]*)$/.exec(g);
      if (b) { const n = tr(b[2]); if (!HAN.test(n)) return b[1] + n; }
      return tr(g);
    }
    /** 그림 글자 한 줄 — '값<extra>이름</extra>' 은 둘을 따로, '%{x}배 적립식' 은 값 머리와 이름을 따로 옮긴다. */
    function trPart(p) {
      if (!HAN.test(p)) return p;
      const ex = /^([\s\S]*?)<extra>([\s\S]*)<\/extra>$/.exec(p);
      if (ex) return trPart(ex[1]) + '<extra>' + trPart(ex[2]) + '</extra>';
      let t = tr(p);
      if (!HAN.test(t)) return t;
      t = p;
      for (const [rx, to] of HOV_UNIT) t = t.replace(rx, to);
      if (t.includes('%{')) {
        const segs = t.split(' · ').map(trHovSeg);
        if (segs.every(x => !HAN.test(x))) return segs.join(' · ');
      }
      if (HAN.test(t)) t = tr(t);
      if (HAN.test(t)) for (const [ko, en] of PHR) if (t.includes(ko)) t = t.split(ko).join(en);
      return t;
    }
    /** 그림 글자 — '<br>' 로 나눈 줄마다 trPart, 그래도 남은 한글은 짧은 구절 사전(phrases)으로(축·호버 전용). */
    function trLabel(s) {
      if (typeof s !== 'string' || !HAN.test(s)) return s;
      return s.split(/(<br\s*\/?>)/i).map(p => (!HAN.test(p) || /^<br/i.test(p)) ? p : trPart(p)).join('');
    }
    return { tr, trLabel, seg };
  }

  const doc = root.document;
  const LANG = doc && doc.documentElement && doc.documentElement.lang === 'en' ? 'en' : 'ko';
  const EN = LANG === 'en';
  const T = make(root.I18N_EN);
  const L = (ko, en) => (EN && en != null ? en : ko);

  // ---- 화면 글자 바꾸기(영어 모드만) ---------------------------------------------------------
  const SKIP_TAG = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const skipEl = el => !el || SKIP_TAG.has(el.tagName) || (el.closest && el.closest('.notranslate,[translate="no"]'));

  function trText(node) {
    const v = node.nodeValue;
    if (!v || !HAN.test(v)) return;
    const p = node.parentElement;
    if (p && skipEl(p)) return;
    const k = v.replace(/\s+/g, ' ').trim();
    const t = T.tr(k);
    if (t !== k) node.nodeValue = (v.match(/^\s*/)[0] ? ' ' : '') + t + (v.match(/\s*$/)[0] ? ' ' : '');
  }
  function trAttrs(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v && HAN.test(v)) { const t = T.tr(v); if (t !== v && t !== v.replace(/\s+/g, ' ').trim()) el.setAttribute(a, t); }
    }
  }
  // ---- 문단 통째(blocks) — 굵은 글씨·링크가 섞인 긴 설명은 조각으로 나누면 문장이 깨진다 ---------------------
  // 키 = 문단(p · li · summary · h* · td · th · dt · dd · label · figcaption · caption · legend · 잎 div)의 한국어 글자 전체(공백 정규화),
  // 값 = 영어 HTML. 정적 마크업 · explain.js 설명 · app.js 가 넣는 고정 문단 모두 같은 사전으로(그려질 때 MutationObserver 가 잡는다).
  // 입력·버튼·그림·id 붙은 요소를 품은 문단: 첫 적용(app.js init 전 — 아직 아무것도 붙잡지 않음)에서만, 영어 HTML 이 그 id 와
  // 입력 요소 수를 그대로 가질 때 바꾼다. 나중에 그려진 것(MutationObserver)은 app.js 가 이미 붙잡았을 수 있어 바꾸지 않는다.
  const BLK = 'p, li, summary, h1, h2, h3, h4, h5, h6, td, th, dt, dd, label, figcaption, caption, legend, div';
  const LEAFX = 'div, p, ul, ol, table, section, details, li, h1, h2, h3, h4, h5, h6';
  const UNSAFE = 'input, select, textarea, button, canvas, svg, [id]';
  const BLOCKS = (root.I18N_EN && root.I18N_EN.blocks) || {};
  let nBlocks = 0; for (const k in BLOCKS) { nBlocks++; break; }
  const blockKey = s => (s || '').replace(/\s+/g, ' ').trim();
  const keepsControls = (el, v) => {
    for (const d of el.querySelectorAll('[id]')) if (v.indexOf('id="' + d.id + '"') < 0) return false;
    for (const tg of ['input', 'select', 'textarea', 'button', 'canvas', 'svg']) {
      if ((v.match(new RegExp('<' + tg + '\\b', 'g')) || []).length !== el.querySelectorAll(tg).length) return false;
    }
    return true;
  };
  function trBlock(el, initial) {
    if (!el || el.nodeType !== 1 || !el.matches(BLK) || skipEl(el)) return;
    if (el.tagName === 'DIV' && el.querySelector(LEAFX)) return;
    const k = blockKey(el.textContent);
    if (!k || !HAN.test(k)) return;
    const v = BLOCKS[k];
    if (v == null) return;
    if (el.querySelector(UNSAFE) && !(initial && keepsControls(el, v))) return;
    el.innerHTML = v;
  }
  function applyBlocks(rootNode, initial) {
    if (!EN || !nBlocks || !rootNode || (rootNode.nodeType !== 1 && rootNode.nodeType !== 9 && rootNode.nodeType !== 11)) return;
    if (rootNode.nodeType === 1) trBlock(rootNode, initial);
    if (rootNode.querySelectorAll) rootNode.querySelectorAll(BLK).forEach(el => trBlock(el, initial));
  }
  function apply(rootNode) {
    if (!EN || !rootNode) return;
    if (rootNode.nodeType === 3) { trText(rootNode); return; }
    if (rootNode.nodeType !== 1 && rootNode.nodeType !== 9 && rootNode.nodeType !== 11) return;
    if (rootNode.nodeType === 1) { if (skipEl(rootNode)) return; trAttrs(rootNode); }
    const w = doc.createTreeWalker(rootNode, 1 | 4, {
      acceptNode: n => (n.nodeType === 1 && SKIP_TAG.has(n.tagName)) ? 2 : 1,   // 2 = REJECT(자식까지 건너뜀)
    });
    let n;
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) trText(n);
      else trAttrs(n);
    }
  }

  // ---- Plotly — 그리기 전에 이름·축·주석을 바꾼다(그린 뒤에 바꾸면 범례 칸 폭이 어긋난다) -----------
  function trTrace(t) {
    if (!t || typeof t !== 'object') return t;
    const o = Object.assign({}, t);
    if (typeof o.name === 'string') o.name = T.trLabel(o.name);
    if (Array.isArray(o.text)) o.text = o.text.map(x => (typeof x === 'string' ? T.trLabel(x) : x));
    else if (typeof o.text === 'string') o.text = T.trLabel(o.text);
    if (typeof o.hovertemplate === 'string') o.hovertemplate = T.trLabel(o.hovertemplate);
    else if (Array.isArray(o.hovertemplate)) o.hovertemplate = o.hovertemplate.map(x => T.trLabel(x));
    if (o.legendgrouptitle && o.legendgrouptitle.text) o.legendgrouptitle = Object.assign({}, o.legendgrouptitle, { text: T.trLabel(o.legendgrouptitle.text) });
    if (Array.isArray(o.labels)) o.labels = o.labels.map(x => (typeof x === 'string' ? T.trLabel(x) : x));
    if (Array.isArray(o.x) && o.type === 'bar' && o.x.some(x => typeof x === 'string' && HAN.test(x))) o.x = o.x.map(x => (typeof x === 'string' ? T.trLabel(x) : x));
    if (Array.isArray(o.y) && o.type === 'bar' && o.y.some(x => typeof x === 'string' && HAN.test(x))) o.y = o.y.map(x => (typeof x === 'string' ? T.trLabel(x) : x));
    return o;
  }
  function trTitle(t) {
    if (typeof t === 'string') return T.trLabel(t);
    if (t && typeof t === 'object' && typeof t.text === 'string') return Object.assign({}, t, { text: T.trLabel(t.text) });
    return t;
  }
  function trLayout(l) {
    if (!l || typeof l !== 'object') return l;
    const o = Object.assign({}, l);
    if (o.title) o.title = trTitle(o.title);
    for (const k of Object.keys(o)) {
      if (/^[xy]axis\d*$/.test(k) && o[k] && typeof o[k] === 'object') {
        const ax = Object.assign({}, o[k]);
        if (ax.title) ax.title = trTitle(ax.title);
        if (Array.isArray(ax.ticktext)) ax.ticktext = ax.ticktext.map(x => (typeof x === 'string' ? T.trLabel(x) : x));
        o[k] = ax;
      }
    }
    if (Array.isArray(o.annotations)) o.annotations = o.annotations.map(a => (a && typeof a.text === 'string' ? Object.assign({}, a, { text: T.trLabel(a.text) }) : a));
    if (o.legend && o.legend.title) o.legend = Object.assign({}, o.legend, { title: trTitle(o.legend.title) });
    return o;
  }
  function wrapPlotly() {
    const P = root.Plotly;
    if (!EN || !P || P.__i18n) return;
    for (const fn of ['newPlot', 'react']) {
      const orig = P[fn];
      if (typeof orig !== 'function') continue;
      P[fn] = function (gd, data, layout, config) {
        if (data && !Array.isArray(data) && typeof data === 'object' && data.data) {      // newPlot(gd, {data, layout, config})
          return orig.call(this, gd, Object.assign({}, data, { data: (data.data || []).map(trTrace), layout: trLayout(data.layout) }));
        }
        return orig.call(this, gd, Array.isArray(data) ? data.map(trTrace) : data, trLayout(layout), config);
      };
    }
    P.__i18n = true;
  }

  // ---- 토글 -----------------------------------------------------------------------------
  /** 저장하고 다시 불러온다. 주소의 ?lang 은 지운다(저장값이 이기게) — 저장이 막힌 브라우저면 주소에 남겨 이번 이동만이라도. */
  function setLang(l) {
    let saved = false;
    try { localStorage.setItem('ql-lang', l); saved = localStorage.getItem('ql-lang') === l; } catch (e) { /* 사생활 보호 모드 등 */ }
    const u = new URL(root.location.href);
    u.searchParams.delete('lang');
    if (!saved) u.searchParams.set('lang', l);
    if (u.pathname + u.search === root.location.pathname + root.location.search) root.location.reload();
    else root.location.replace(u.pathname + u.search + u.hash);
  }
  function wireToggle() {
    // 정적 글 링크(소개 · 개인정보처리방침): 영어 모드면 en/ 쪽으로 — 언어를 바꾸면 페이지를 다시 불러오므로 한 번이면 된다.
    if (LANG === 'en') doc.querySelectorAll('a[data-href-en]').forEach(a => a.setAttribute('href', a.dataset.hrefEn));
    const box = doc.getElementById('lang-toggle');
    if (box) box.querySelectorAll('button[data-lang]').forEach(b => {
      const on = b.dataset.lang === LANG;
      b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // 헤더 토글 + 휴대폰 ☰ 메뉴 안 토글([data-lang-box], app.js 가 메뉴를 다시 그릴 때마다 새로 생김) — 위임으로 한 번에
    doc.addEventListener('click', e => {
      const b = e.target && e.target.closest && e.target.closest('#lang-toggle button[data-lang], [data-lang-box] button[data-lang]');
      if (b && b.dataset.lang !== LANG) setLang(b.dataset.lang);
    });
  }

  function start() {
    wireToggle();
    if (!EN) return;
    wrapPlotly();
    if (doc.title && HAN.test(doc.title)) doc.title = T.tr(doc.title);
    const md = doc.querySelector('meta[name="description"]');
    if (md && root.I18N_EN && root.I18N_EN.meta_description) md.setAttribute('content', root.I18N_EN.meta_description);
    // 굵은 글씨·링크가 섞인 고정 안내문(index.html)은 통째로 바꾼다 — 조각 번역으로는 문장이 깨진다.
    const HTML = (root.I18N_EN && root.I18N_EN.html) || {};
    for (const sel of Object.keys(HTML)) doc.querySelectorAll(sel).forEach(el => { el.innerHTML = HTML[sel]; });
    applyBlocks(doc.body, true);
    apply(doc.body);
    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'childList') {
          // app.js 가 문단 안을 다시 채웠으면 그 문단 전체로 다시 맞춰 본다(새로 넣은 조각만 보면 문단 키가 안 맞는다)
          if (nBlocks && m.target.nodeType === 1 && m.target.closest) trBlock(m.target.closest(BLK));
          m.addedNodes.forEach(n => { applyBlocks(n); apply(n); });
        }
        else if (m.type === 'characterData') trText(m.target);
        else if (m.type === 'attributes') trAttrs(m.target);
      }
    }).observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  const API = { lang: LANG, en: EN, L, tr: T.tr, trLabel: T.trLabel, make, apply, RULES, WHOLE, blockKey };
  root.I18N = API;
  root.L = L;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (doc && doc.body) start();
  else if (doc) doc.addEventListener('DOMContentLoaded', start);
})(typeof window !== 'undefined' ? window : globalThis);
