/* 쇼미더퀀트(Show Me the Quant) 백테스트 대시보드 — 정적 클라이언트(저장소 이름 quant-lab).
 *
 * 데이터는 data/manifest.json + data/dashboard_*.json (파이썬 webexport.py 가 생성).
 * 서버 없이 브라우저에서 차트를 그리고, 기간을 바꾸면 NAV 시계열을 그 시점 기준으로
 * 재정규화해 구간 지표를 metrics.py 와 동일한 공식으로 다시 계산한다.
 *
 * 지표 공식(반드시 src/common/metrics.py 와 일치):
 *  - 수익률 r_i = nav_i / nav_{i-1} - 1
 *  - _years = (마지막일 - 첫일).days / 365.25
 *  - 변동성 = popStd(r) * sqrt(ppy)        (모집단 표준편차, ddof=0)
 *  - Sharpe = mean(r) / popStd(r) * sqrt(ppy)        (rf=0)
 *  - Sortino = mean(r) / popStd(r<0) * sqrt(ppy)      (분모는 음수수익만)
 *  - MDD = min(nav/cummax - 1),  Calmar = CAGR / |MDD|
 *  - 승률 = #(r>0)/#r,  총수익 = nav_last/nav_first - 1
 */
'use strict';

// 전략 곡선 팔레트 — 라이트/다크 양쪽에서 식별 가능한 채도(Tailwind 500–600 계열).
// 비교 오버레이(최대 17개)에서 색 충돌을 줄이려 18색으로 확장.
const PALETTE = ['#2563eb', '#10b981', '#dc2626', '#ea580c', '#9333ea', '#0891b2',
                 '#ca8a04', '#db2777', '#65a30d', '#0d9488', '#7c3aed', '#e11d48',
                 '#0284c7', '#d97706', '#4f46e5', '#059669', '#c026d3', '#84cc16'];
// 자산군 색 — 리밸런서 팔레트 정합(static 8자산 + 현금). 동적 전략의 계기자산(티커)은 PALETTE 폴백.
const CAT_COLOR = { us_stock: '#2563eb', kr_stock: '#10b981', cn_stock: '#dc2626',
  in_stock: '#ea580c', gold: '#ca8a04', silver: '#94a3b8', us_bond: '#0891b2',
  kr_bond: '#9333ea', cash: '#9ca3af', commodities: '#a16207',
  re_kr: '#92400e', re_seoul: '#e11d48' };
const FONT = '"Pretendard Variable",Pretendard,"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif';

// 언어(web/i18n.js — app.js 보다 먼저 실행). 영어 모드: 기본 통화 달러 · 국내 부동산 영역 숨김(2026-12-03 사용자 결정).
const IS_EN = !!(window.I18N && window.I18N.en);
const DEF_CCY = IS_EN ? 'usd' : 'krw';
/** 화면마다 정한 기본 통화 — 영어 모드면 달러가 이긴다. */
const _defCcy = c => (IS_EN ? 'usd' : (c || 'krw'));
/** 굵은 글씨 등 HTML 이 섞인 안내문 — 사전(조각 번역)으로는 문장이 깨지므로 코드에서 두 언어를 함께 쓴다. */
const _L = (ko, en) => (IS_EN && en != null ? en : ko);
const _tr = s => (IS_EN && window.I18N ? window.I18N.tr(s) : s);   // 이름 · 문구를 영어 사전으로(한국어 모드는 그대로)
const state = {
  manifest: [],
  data: null,        // 현재 데이터셋 JSON
  colorOf: {},       // name -> color
  colToMetric: {},   // 표시컬럼 -> metrics_raw 키 (재계산 가능 컬럼 식별)
  globalStart: '',   // 데이터셋 전체 최소 날짜 (ISO)
  globalEnd: '',     // 데이터셋 전체 최대 날짜 (ISO)
  nav: { super: '', category: '', group: '', currency: '' },  // 4축 네비(대분류→소분류→그룹→통화)
  _navToken: 0,      // 내비게이션 레이스 가드 — 최신 요청만 렌더(비동기 fetch 응답 순서 뒤섞임 방지)
  _navSilent: false, // true면 set*가 UI·상태만 갱신하고 로드 생략(gotoDataset 이 1회만 로드하도록)
  _urlId: null,      // 주소창에 맞춘 화면 id(첫 화면은 URL_HOME) — 화면 주소(#/id), _syncUrl
  _urlReplace: false, // true면 _syncUrl 이 기록을 쌓지 않고 대체(첫 진입·뒤로가기·주소 직접 입력)
  playground: false, panel: null, _pgWired: false,  // 플레이그라운드 상태
  analyticsActive: false, analyticsPayload: null, _analyticsCur: null,   // 정량분석 기간조절 재계산(월수익 행렬 보관)
  explorerCtx: null, explorer: null, _expWired: false,   // 전략 탐색기(위험성향 슬라이더·내 비중 점)
  selectedAssets: [], _assetWired: false,                // 정량분석 분석 자산 선택(부분집합)
  allocCtx: null, panelCache: null,                      // 정적 리밸런싱 셀렉터(즉석 재계산)
  rolling: { years: 0 }, topddCurve: null,               // 롤링 수익률 창·낙폭표 곡선 선택
  sweep: null, sweepMetric: 'CAGR',                      // 리밸런싱 민감도 스윕 결과·지표
  paraMode: 'det', mcBoot: null,                         // 낙원계산기 모드(결정론/몬테카를로)·부트스트랩 캐시
  blendCcy: DEF_CCY, blendMode: 'lump', blendCache: null, _blendWired: false,  // 전략 블렌딩·적립식
  sort: { col: null, dir: -1 },  // 성과표 리더보드 정렬(열 클릭). dir: -1=내림차순
  laoerView: 'core',             // 라오어 탭 보기: core(핵심 비교 — 거치식 5곡선 + 월 적립 패널) | full(전체 버전)
  laoerDcaReal: true,            // 라오어 월 적립 납입 기준: true = 실질 고정(물가만큼 증액, 적립식 시뮬레이터 기본값) | false = 명목 고정
  apt: { index: null, bundles: {}, txCache: {},          // 단지 조회(molit_apt) — 구별 번들 레이지 캐시
         txFail: {}, _inflight: {},                      // 거래상세 실패 표시·중복 fetch 방지
         sel: { sgg: '', ci: -1, band: null, startMi: null },
         preselect: null, _wired: false },
};

// ---------------------------------------------------------------------------
// 수치 유틸 (metrics.py 미러링)
// ---------------------------------------------------------------------------
function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; }
function popStd(a) {
  if (!a.length) return NaN;
  const mu = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - mu) * (x - mu), 0) / a.length);
}
function pctChanges(nav) {
  const r = [];
  for (let i = 1; i < nav.length; i++) {
    if (nav[i - 1] != null && nav[i] != null) r.push(nav[i] / nav[i - 1] - 1);
  }
  return r;
}
function yearsBetween(d0, d1) {
  return Math.max((new Date(d1) - new Date(d0)) / 86400000 / 365.25, 1e-9);
}
function drawdownSeries(nav) {
  let peak = -Infinity;
  return nav.map(v => { if (v == null) return null; if (v > peak) peak = v; return v / peak - 1; });
}
function maxDrawdown(nav) {
  let peak = -Infinity, mdd = 0;
  for (const v of nav) { if (v == null) continue; if (v > peak) peak = v; const dd = v / peak - 1; if (dd < mdd) mdd = dd; }
  return mdd;
}

/** window 슬라이스(raw nav)에서 8개 지표 재계산. metrics_raw 와 동일 키. */
function computeMetrics(datesW, navW, ppy) {
  const r = pctChanges(navW);
  const first = navW[0], last = navW[navW.length - 1];
  const yrs = yearsBetween(datesW[0], datesW[datesW.length - 1]);
  const cagr = Math.pow(last / first, 1 / yrs) - 1;
  const sd = popStd(r);
  const downside = r.filter(x => x < 0);
  const dd = popStd(downside);
  const mdd = maxDrawdown(navW);
  return {
    CAGR: cagr,
    ann_vol: sd * Math.sqrt(ppy),
    sharpe: sd > 0 ? mean(r) / sd * Math.sqrt(ppy) : NaN,
    sortino: dd > 0 ? mean(r) / dd * Math.sqrt(ppy) : NaN,
    mdd: mdd,
    calmar: mdd !== 0 ? cagr / Math.abs(mdd) : NaN,
    win_rate: r.length ? r.filter(x => x > 0).length / r.length : NaN,
    total: last / first - 1,
  };
}

// ---------------------------------------------------------------------------
// 날짜/윈도우 헬퍼 (ISO 문자열 비교)
// ---------------------------------------------------------------------------
function isoMinusYears(iso, years) {
  const d = new Date(iso);
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}
function sliceWindow(series, s, e) {
  // series.dates 는 정렬된 ISO 문자열 → 문자열 비교로 슬라이스
  const dW = [], nW = [];
  for (let i = 0; i < series.dates.length; i++) {
    const d = series.dates[i];
    if (d >= s && d <= e && series.nav[i] != null) { dW.push(d); nW.push(series.nav[i]); }
  }
  return { dates: dW, nav: nW };
}

// ---------------------------------------------------------------------------
// 포맷
// ---------------------------------------------------------------------------
function fmtPct(v) { return (v == null || !isFinite(v)) ? '—' : (v * 100).toFixed(2) + '%'; }
function fmtPctScaled(v) { return (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(2) + '%'; } // 이미 ×100 된 값
function fmtRatio(v) { return (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(2); }
function fmtPlain(v) { return (v == null) ? '—' : v; }

// ---------------------------------------------------------------------------
// 렌더링
// ---------------------------------------------------------------------------
function checkedNames() {
  return Array.from(document.querySelectorAll('#strategy-list input:checked')).map(c => c.value);
}
function currentWindow() {
  const s = document.getElementById('start').value || state.globalStart;
  const e = document.getElementById('end').value || state.globalEnd;
  return { s, e };
}
function isFullPeriod(s, e) { return s <= state.globalStart && e >= state.globalEnd; }

// ---------------------------------------------------------------------------
// 전략 설명 (설명 패널 + 체크박스 툴팁). 동적전략은 JSON description(상세) 우선.
// ---------------------------------------------------------------------------
const STRAT_DESC = {
  '매수후보유': '시작 시점에 전액 매수해 끝까지 보유(벤치마크).',
  'DCA (월적립)': '매월 일정액 분할 매수(정액적립식, 물가 미반영) — 진입 타이밍 분산. 수익곡선(TWR)·CAGR은 자산 수익률이라 매수후보유와 거의 같아 표에서 가렸습니다 — 적립 효과는 표의 XIRR 열(전문가용은 아래 적립식 패널)로 본다.',
  'TQQQ 매수후보유': 'TQQQ(나스닥100 3배 레버리지) 매수후보유 — 변동성·낙폭 매우 큼.',
  'QQQ 매수후보유': 'QQQ(나스닥100) 매수후보유.',
  'QLD 매수후보유': 'QLD(나스닥100 2배 레버리지) 매수후보유 — QQQ와 TQQQ의 중간. 실제 탭은 QLD(2006 상장), 합성 탭은 QQQ 2배 합성(보수 0.95%·차입).',
  'S&P500 매수후보유': 'S&P500 매수후보유(저변동 기준선).',
  'DCA(TQQQ,월적립)': 'TQQQ 월 정액적립(매달 같은 금액, 물가 미반영). 수익곡선(TWR)·CAGR은 매수후보유와 거의 같아 표에서 가렸습니다 — 적립 수익은 표의 XIRR 열로 보세요.',
  'LRS(QQQ200일,TQQQ)': 'QQQ가 200일선 위면 TQQQ 100%, 아래면 현금(추세추종 레버리지 로테이션).',
  '밸류 리밸런싱(VR)': '목표 밸류라인 대비 부족분 매수·초과분 매도(밸류 애버리징).',
  '라오어 무한매수법 V1': '40분할 정액 매수 + +10% 익절 사이클(라오어 무한매수법 V1).',
  '라오어 무한매수법 V2': '무한매수법 V2 — 상단 LOC 매수·후반 분할 익절.',
  '무한매수법 V2.0 (40분할)': '무한매수법 V2.0 — 40분할. 전반전 ½ 평단 LOC + ½ 평단+5% LOC 매수, 전량 +10% 지정가 익절 / 후반전 평단 LOC 매수, ½ +5%·½ +10% 분할 익절.',
  '무한매수법 V2.1 (40분할)': '무한매수법 V2.1 — V2.0 매수 그대로, 매도 2단(전반 ¼ +5% LOC·¾ +10%)·3단(후반 ½ +10%·¼ +5%·¼ 평단).',
  '무한매수법 V2.2 (40분할)': '무한매수법 V2.2 — 별%(=10−T/2, SOXL 12−0.6T) 도입. ¼ 별지점 LOC + ¾ +10%(SOXL +12%) 지정가, T>39 쿼터손절.',
  '무한매수법 V3.0 (20분할)': '무한매수법 V3.0 — 20분할, 별% 15−1.5T(SOXL 20−2T), 익절 +15%(SOXL +20%), T>19 쿼터모드(¼ MOC), 반복리(수익 절반을 1회매수금에 반영).',
  '무한매수법 V4.0 (20분할)': '무한매수법 V4.0 — 1회매수금 = 잔금/(20−T), T 가산식. 소진 시 리버스모드(5일 평균 기준 ⅒ 매도·잔금/4 매수, 평단 −15% 회복 시 복귀).',
  '무한매수법 V4.0 (40분할)': '무한매수법 V4.0 40분할 — 별% 15−0.75T(SOXL 20−T), 1회매수금 = 잔금/(40−T), 리버스 매도 1/20.',
  'VR 5.0 (거치식 G10)': '밸류 리밸런싱 5.0(거치식) — 2주마다 V←V+Pool/10, 평가금이 V±15% 밴드를 벗어나면 밴드까지 매수(Pool 50% 한도)·매도.',
  'VR 5.0 (거치식 G10→연+1)': 'VR 5.0 거치식 + G 상향 — G를 /10에서 시작해 1년마다 /11, /12 …로 올림(V 상승 속도를 늦춰 Pool을 더 쌓음).',
  'VR 5.0 (적립식 G10)': 'VR 5.0 적립식 — 2주마다 적립금을 Pool에 넣고 V←V+Pool/10+적립금. 매수 한도는 적립 후 Pool의 75%. 같은 입금의 "2주 적립 매수"와 XIRR로 비교.',
  'VR 5.0 (적립식 G10→연+1)': 'VR 5.0 적립식 + G 상향(1년마다 G+1).',
  'TQQQ 2주 적립 매수': 'VR 적립식과 같은 날·같은 금액을 입금해 TQQQ를 사서 보유(매도 없음) — 적립식 VR의 공정 비교군(XIRR로 비교).',
  'SOXL 2주 적립 매수': 'VR 적립식과 같은 날·같은 금액을 입금해 SOXL을 사서 보유(매도 없음) — 적립식 VR의 공정 비교군(XIRR로 비교).',
  'SOXL 매수후보유': 'SOXL(반도체 3배 레버리지) 매수후보유 — 변동성·낙폭이 TQQQ보다도 큼.',
};
const CAT_BLURB = {
  dynamic: '신호(모멘텀·추세)로 매달 비중을 바꾸는 동적 자산배분.',
  static: '고정 비중 정적 자산배분(주기 리밸런싱 + 표류 밴드).',
  momentum: '추세·모멘텀 — 한 시장(미국 지수 · 한국 대형주)을 이동평균 추세·모멘텀 신호로 들고 빠지는 전략 비교(위험=TWR, 수익=XIRR).',
  lev: '레버리지 ETF — TQQQ 를 그냥 들고 있을 때 · 매달 적립 · 200일선(LRS) · VR · 무한매수법 기본 비교, 주식 · 장기채 3배 고정 배분(HFEA), 지수 × L배 최적 레버리지(이론).',
  dca: '미국 ETF(QQQ·QLD·TQQQ·SPY·SCHD 등)에 매달 일정액을 넣었다면? 서브탭 6개 — ① 기본 적립(즉석 재계산 + 적립식 기준 최적 레버리지) ② VIX 연동 적립(금액 조절 — 공포에 더 사면?) ③ 이평 필터 전환(추세 필터 — 이평선 아래면 QQQ/현금으로) ④ 9-Sig(분기 리밸런싱 — 목표액 맞춰 사고팔기) ⑤ 신호 연동 적립(VIX·낙폭·200일선·급락일 × 매일/매월 — 무서울 때 더 넣기) ⑥ 낙폭 방어 적립(레버리지 ETF 적립 + 200일선·관리 변동성 방어). ③·④·⑥은 수수료·양도세 반영 세후 비교.',
  laoer: '레버리지 + 낙폭 방어 — 레버리지 ETF(TQQQ·QLD·S&P 3배 UPRO·2배 SSO·SOXL)로 수익을 키우되 큰 낙폭을 막는 방법들을 같은 조건(시드·비용·현금 이자·체결·원화·세후)으로 비교: 라오어 무한매수법·VR, 200·60일선 추세 필터, 터틀(돈치안 돌파), 관리 변동성 15·20%, 절대 모멘텀, 결합, 정기 리밸런싱(TQQQ+현금·9-Sig·TQQQ+TMF). ‘무한매수법·VR 상세’ 화면에서 라오어의 무한매수법·VR 전 버전과 사이클 진단(TQQQ·SOXL).',
  crypto: '개별 코인(BTC·ETH·XRP) 전략: 매수후보유·DCA·이동평균선 추세(20/60/120/200일 × 달러·원화 신호). 곡선=TWR(위험비교), 적립 수익=XIRR.',
  crypto_def: '코인 + 낙폭 방어: 주식 \'레버리지 + 낙폭 방어\'의 전략(200·60일선 추세 필터·±3% 밴드·터틀·12개월 모멘텀·관리 변동성·200일선+관리 변동성·50%+현금·9-Sig·라오어 무한매수법·VR)을 BTC·ETH·XRP 현물에 같은 조건(시드·편도 0.1%·세금·현금 이자 없음)으로. 위험-수익 점그래프·규칙·평균 노출·비트코인 하락장 4번 성적표.',
  crypto_mix: '코인 포트폴리오: BTC·ETH·XRP 를 5:3:2 등 비율로 나눠 사고 월·분기마다 되돌리면? 10% 단위 66개 비율을 모두 돌려 위험-수익 점그래프·비율 지도·기간별 최적 비율로 보여 주고, 개별 코인 매수후보유와 같은 구간에서 비교.',
  analytics: '8자산 월수익 기반 정량분석 — 상관·효율적 프론티어·리스크패리티·위험수익(무위험 2%).',
  guru_buffett: '버핏의 알파 — 버크셔 해서웨이의 성과를 팩터(시장 · 가치 · 저베타 · 우량 등)로 분해한 논문(Frazzini · Kabiller · Pedersen, 2018)을 재현하고, 같은 레시피를 발표 뒤 미국과 일본에 적용했다. 롱숏 · 비용 제외 이론값.',
  compare: '여러 전략을 한 곡선에 오버레이 비교(통화 토글 + 지표 열 클릭 정렬 리더보드).',
  re_index: '국내 아파트 지수(한국부동산원·KB) 기반 — 매수후보유·전세vs매매·갭투자(정적·갭×추세·매크로 레짐 게이트)·지역 모멘텀. 월간·비유동 자료라 지수 평활로 변동성·Sharpe 해석에 주의.',
};
const MA_SUFFIX = ' · MA200';   // Python 곡선명 접미사(f"{name} · MA200")와 동일
function stratDesc(name) {
  if (!name) return '';
  if (STRAT_DESC[name]) return _tr(STRAT_DESC[name]);
  if (name.endsWith(MA_SUFFIX)) {
    const base = stratDesc(name.slice(0, -MA_SUFFIX.length));
    return _L('200일 이동평균선 필터 — 자산별 월말 가격이 200일선 위일 때만 보유, 아래면 그 자산 비중은 '
      + '현금(0%·무이자)으로 이동. 판단은 리밸 주기와 무관하게 매월, 돌파한 달에 전체 리밸런싱.',
      '200-day moving-average filter — each asset is held only while its month-end price is above its 200-day line; below it, '
      + 'the weight of that asset moves to cash (0% · no interest). Checked monthly regardless of the rebalancing frequency, with a full rebalance in the month of a crossing.')
      + (base ? ' ' + base : '');
  }
  const m = name.match(/^(\d+)일선 · (달러|원화)신호$/);
  if (m) { const c = m[2] === '달러' ? 'USD' : 'KRW';
    return _L(`${m[1]}일 이동평균선 추세 — ${m[2]} 가격이 ${m[1]}일선 위면 100% 보유, 아래면 현금(신호는 ${m[2]} 기준).`,
      `${m[1]}-day moving-average trend — 100% held while the ${c} price is above the ${m[1]}-day line, cash below (signal in ${c}).`); }
  if (name.includes('매수후보유')) return _L('매수 후 보유(벤치마크).', 'Buy & hold (benchmark).');
  if (name.includes('DCA')) return _L('정액 분할 매수(DCA).', 'Fixed-amount split buying (DCA).');
  return '';
}
const REBAL_KOR = { never: '없음(Buy&Hold)', monthly: '월', quarterly: '분기', semiannual: '반기', yearly: '연' };
const REBAL_EN = { never: 'none (buy & hold)', monthly: 'monthly', quarterly: 'quarterly', semiannual: 'semiannual', yearly: 'yearly' };
const _rebalLab = k => (IS_EN ? REBAL_EN : REBAL_KOR)[k] || k;   // 설명 줄의 리밸런싱 주기(영어 모드는 영어)
function renderDescription() {
  const el = document.getElementById('strategy-desc');
  if (!el) return;
  const d = state.data;
  let txt = '';
  if (d && d.kind === 'analytics') txt = _tr(CAT_BLURB.analytics);
  else if (d && d.description) txt = _tr(d.description);   // 동적/정적: JSON 상세 설명(영어 모드는 사전 통째 일치)
  else txt = stratDesc(state.nav.group) || _tr(CAT_BLURB[state.nav.category] || '');
  // 리밸런싱 주기 표기 — 동적=신호 기반 매월, 정적/플레이그라운드=주기(+밴드)
  if (d) {
    if (d.kind === 'dynamic') txt += (txt ? ' · ' : '') + _L('신호 기반 매월 리밸런싱', 'signal-based monthly rebalancing');
    else if (d.rebalance) txt += (txt ? ' · ' : '') + `${_L('리밸런싱', 'Rebalancing')}: ${
      // 사전계산 반기 곡선이 있으면 위 '리밸런싱 주기' 버튼 선택을 따른다(분기 / 반기 / 분기·반기)
      (d.extra_rebalance && !state.compareCtx && state.rebalView !== 'quarterly')
        ? (state.rebalView === 'semiannual' ? _rebalLab(d.extra_rebalance)
          : `${_rebalLab(d.rebalance)}·${_rebalLab(d.extra_rebalance)}`)
        : _rebalLab(d.rebalance)}`
      + (d.band_ratio != null ? (d.band_ratio > 0 ? ` (${_L('밴드', 'band')} ±${(d.band_ratio * 100).toFixed(0)}%)` : _L(' (밴드 없음)', ' (no band)')) : '');
    if (d.ma_on) txt += (txt ? ' · ' : '') + _L('200일선 필터 ON', '200-day filter ON');
  }
  // (가) 데이터 신선도: 현 데이터셋 시계열의 최신 끝날짜 + 빌드 생성일 표기 → 갱신이 멈추면(stale) 눈에 띔.
  if (d && Array.isArray(d.series) && d.series.length) {
    let last = '';
    for (const ser of d.series) {
      const end = (ser.period || '').split('~')[1];
      if (end && end > last) last = end;
    }
    if (last) txt += (txt ? ' · ' : '') + `📅 ${_L('데이터 기준', 'data as of')} ${last}`
      + (d.generated_at ? ` (${_L('갱신', 'updated')} ${d.generated_at})` : '');
  }
  el.textContent = txt;
  el.classList.toggle('hidden', !txt);
}

// ── 초보자용 상세 설명 (explain.js 의 EXPLAIN 콘텐츠를 유형·개별·기능 3계층으로 조립) ──────
// 백테스트 전략 뷰에서만 표시. 분석/도구 모드는 render()를 안 거치므로 CSS로도 숨김(style.css).
const _EXPLAIN_SKIP = new Set(['analytics', 'compare', 'blend', 'paradise', 'sentiment',
  'trend', 'reliability', 'reco', 'guide', 'lab_rotation', 'lab_rebal', 'lab_blend',
  'lab_dailyrisk', 'molit_explore', 'molit_apt']);
function _explainTypeKey(d, cat, sel) {
  if (cat && cat.indexOf('re') === 0 && cat !== 'reco' && cat !== 'reliability') return 'realestate';
  if (cat === 'static') return 'static';
  if (cat === 'dynamic') return 'dynamic';
  if (cat === 'crypto') return 'crypto';
  if (cat === 'laoer') return 'laoer';
  if (cat === 'lev') return 'leverage';
  if (cat === 'momentum') {
    const lev = /HFEA|UPRO|TMF|TQQQ|3[xX]|LRS|레버리지/;
    if ((d && d.kind === 'allocation') || sel.some(n => lev.test(n)) ||
        (state.nav.group && lev.test(state.nav.group))) return 'leverage';
    return 'momentum';
  }
  return null;
}
function _explainBaseId() {
  try {
    const e = resolveEntry(state.nav.category, state.nav.group, state.nav.currency);
    let id = e && e.id ? e.id.replace(/_(krw|usd)$/, '') : '';
    if (id.indexOf('re_molit_') === 0) {          // 도시 무관 접미사 키로 정규화
      const m = id.match(/_(timing|select|explore|apt)$/);
      id = 're_molit_' + (m ? m[1] : 'sale');
    }
    return id;
  } catch (_) { return ''; }
}
function _explainMaWindow(sel) {
  for (const n of sel) { const m = n.match(/(\d+)\s*일선/); if (m) return m[1]; }
  return '200';
}
function _explainUsesMa(d, sel) {
  if (d && (d.ma_on || d.ma_ab)) return true;   // 필터 ON 이거나 MA200 A/B 변형이 있는 배분(정적)
  if (d && Array.isArray(d.series) && d.series.some(s => (s.name || '').endsWith(' · MA200'))) return true;
  return sel.some(n => /(\d+)\s*일선|· MA200|LRS|추세추종/.test(n));
}
function _explainFill(sec, vars) {
  if (!sec) return sec;
  let title = sec.title, body = sec.body;
  for (const k in vars) {
    const re = new RegExp('\\{\\{' + k + '\\}\\}', 'g');
    title = title.replace(re, vars[k]); body = body.replace(re, vars[k]);
  }
  return { title, body };
}
function _explainBlock(sec) { return sec ? `<h4 class="explain-h">${sec.title}</h4>${sec.body}` : ''; }
// 영어 모드: explain_en.js(EXPLAIN_EN)의 같은 키 항목으로 갈아끼운다 — 없는 항목은 한국어 원문(i18n 이 조각만 번역).
function _explainSrc() {
  const K = window.EXPLAIN, E = IS_EN && window.EXPLAIN_EN;
  if (!K || !E) return K;
  const out = {};
  for (const g of Object.keys(K)) out[g] = Object.assign({}, K[g], E[g] || {});
  return out;
}
function renderStrategyExplainer() {
  const host = document.getElementById('strategy-explainer');
  if (!host) return;
  const EX = _explainSrc();
  const d = state.data, cat = state.nav.category;
  if (!EX || !d || _EXPLAIN_SKIP.has(cat) ||
      document.body.classList.contains('analytics-mode') ||
      document.body.classList.contains('tools-mode'))
    return setHidden('strategy-explainer', true);
  const sel = checkedNames();
  const parts = [];
  const tk = _explainTypeKey(d, cat, sel);                 // A. 유형
  if (tk && EX.type[tk]) parts.push(_explainBlock(EX.type[tk]));
  let spec = null;                                          // B. 개별 (복수곡선은 선택 곡선 우선)
  const multi = !d.kind && (cat === 'momentum' || cat === 'lev' || cat === 'crypto' || cat === 'laoer');
  if (multi && sel.length === 1) {
    spec = EX.specific[sel[0]];
    if (!spec) { const sd = (typeof stratDesc === 'function') ? stratDesc(sel[0]) : ''; if (sd) spec = { title: sel[0], body: `<p>${sd}</p>` }; }
  }
  if (!spec) spec = EX.specific[_explainBaseId()];
  if (spec) parts.push(_explainBlock(spec));
  if (_explainUsesMa(d, sel) && EX.feature.ma200)          // C. 기능
    parts.push(_explainBlock(_explainFill(EX.feature.ma200, { MA_WINDOW: _explainMaWindow(sel) })));
  if (d.kind === 'allocation' && d.band_ratio > 0 && EX.feature.band)
    parts.push(_explainBlock(_explainFill(EX.feature.band, { BAND_PCT: Math.round(d.band_ratio * 100) })));
  if (!parts.length) return setHidden('strategy-explainer', true);
  host.querySelector('.theory-body').innerHTML = parts.join('');
  host.open = false;
  setHidden('strategy-explainer', false);
}

function render() {
  if (!state.data) return;
  if (!_hasCryptoMa(state.data)) setHidden('crypto-ma-section', true);   // 코인 아닌 뷰(블렌드·플레이그라운드 등)에선 숨김
  const { s, e } = currentWindow();
  const names = checkedNames();
  const ppy = state.data.periods_per_year;
  const logscale = document.getElementById('logscale').checked;

  // 각 전략별 윈도우 슬라이스 + 재정규화
  const rows = [];
  for (const name of names) {
    const ser = state.data.series.find(x => x.name === name);
    if (!ser) continue;
    const w = sliceWindow(ser, s, e);
    if (w.nav.length < 2) continue; // 윈도우에 데이터 없음 → 제외
    const base = w.nav[0];
    const rebased = w.nav.map(v => v / base);
    rows.push({ name, dates: w.dates, nav: w.nav, rebased,
                metrics: computeMetrics(w.dates, w.nav, ppy),
                period: `${w.dates[0]}~${w.dates[w.dates.length - 1]}` });
  }

  renderEquity(rows, logscale);
  renderDrawdown(rows);
  renderAnnual(rows);
  const laoerDca = laoerDcaResults(s, e);   // 라오어 '핵심 비교': 월 적립 3종(성과표 행 + 아래 패널이 공유)
  renderTable(rows.concat(laoerDcaTableRows(laoerDca)), isFullPeriod(s, e));
  renderBestCards(rows, isFullPeriod(s, e));   // 레버리지 + 낙폭 방어: 기준별 승자 카드(① · ④)
  renderExtras(rows, s, e);   // 글로벌 자산배분 전용 패널(데이터셋에 해당 필드가 있을 때만)
  renderRolling(rows);        // 분석 강화(모든 백테스트 뷰): 롤링 수익률
  state._lastRows = rows;     //   (곡선 선택 변경 시 낙폭표·히트맵만 다시 그리는 데 재사용)
  renderTopDD(rows);          //   최대 낙폭 Top-N
  renderMonthlyHeatmap(rows); //   월별 수익률 히트맵
  renderCryptoDca(rows);      //   코인 전용: 적립식(DCA) 납입 vs 평가액·XIRR (TWR 곡선이 겹치는 이유 해설)
  renderLaoer(rows, s, e);    //   라오어 탭 전용: 사이클·소진모드·현금비중 진단
  renderLaoerDca(laoerDca);   //   라오어 '핵심 비교': QQQ·QLD·TQQQ 월 적립(평가액 vs 납입·XIRR)
  renderLaoerLessons();       //   라오어 탭 교훈(정적 문장 + 지금 탭 전체 기간 숫자)
  renderLevdef(rows);         //   레버리지 + 낙폭 방어 · 전략 비교(위험-수익·규칙·노출·위기별 성적표)
  renderCoinmix();            //   코인 포트폴리오 · 비율 탐색(66개 비율 × 리밸런싱)
  renderGuru();               //   거장 > 버핏의 알파: 회귀(알파가 남는가) · 레시피 · 기여도

  const note = isFullPeriod(s, e)
    ? _L(`전체 기간 (${state.globalStart} ~ ${state.globalEnd})`, `Full period (${state.globalStart} ~ ${state.globalEnd})`)
    : _L(`선택 구간 (${s} ~ ${e}) · 재정규화된 뷰 — 전체기간 전용 지표는 "—"`,
      `Selected range (${s} ~ ${e}) · renormalized view — full-period-only metrics show "—"`);
  document.getElementById('period-note').textContent = note;
  renderFreqNote();
  renderDescription();
  renderStrategyExplainer();   // 초보자용 상세 설명(유형·개별·MA200/밴드) — 브리프 설명 아래 아코디언
}

// 데이터 주기(월봉/일봉) 안내 — 데이터셋 freq 필드 기반(수익곡선·낙폭 차트 아래 + 성과표 아래에 자동 표기).
// 월봉(freq≠'D')이면 월말 종가라 장중 급락이 눌려 MDD·변동성이 실제보다 축소될 수 있음을 명시한다.
// 크립토는 일별(freq='D')이라 경고를 낮추고, 블렌드·플레이그라운드 synth 데이터셋은 freq='M'(월봉).
function renderFreqNote() {
  const daily = !!(state.data && state.data.freq === 'D');
  const txt = daily
    ? _L('📅 <strong>일별(日) 종가</strong> 기준 백테스트 — 장중 저점까지는 반영되지 않습니다.',
      '📅 Backtest on <strong>daily closes</strong> — intraday lows are not reflected.')
    : _L('⚠️ <strong>월말(月末) 종가</strong> 기준 백테스트 — MDD·연변동성 등 위험지표는 장중 실제 낙폭보다 '
      + '<strong>축소</strong>될 수 있습니다 (예: 코로나 2020-03 — 월말 −20% vs 장중 −34%).',
      '⚠️ Backtest on <strong>month-end closes</strong> — risk metrics such as MDD and annual volatility can be <strong>understated</strong> '
      + 'versus real intraday drawdowns (e.g. COVID 2020-03 — month-end −20% vs intraday −34%).');
  ['freq-note-dd', 'freq-note-table'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = txt;
    el.classList.toggle('freq-note-warn', !daily);   // 월봉일 때만 강조(왼쪽 액센트)
    el.classList.remove('hidden');
  });
}

// 코인 적립식(DCA) — 매월 동일액 적립 시 납입누계 vs 평가액 + XIRR(금액가중). 메인 곡선은 TWR(현금흐름
// 중립)이라 매수후보유와 DCA가 겹쳐 보이는데, 적립의 실제 효과를 금액가중으로 보완 표시(순수 클라이언트).
// 라오어 탭 전용 패널 — 데이터셋 extras.laoer(run_laoer.py)의 전략별 통계(전체기간) + 주간 현금비중 차트(구간 슬라이스).
function renderLaoer(rows, s, e) {
  const sec = document.getElementById('laoer-section');
  if (!sec) return;
  const L = state.data && state.data.laoer;
  if (state.nav.category !== 'laoer' || !L || !L.stats) { sec.classList.add('hidden'); return; }
  const sel = new Set(rows.map(r => r.name));
  const names = Object.keys(L.stats).filter(n => sel.has(n));
  const pct = v => (v == null || !isFinite(v)) ? '—' : (v * 100).toFixed(1) + '%';
  const num = (v, d = 0) => (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(d);
  const sw = n => `<span style="display:inline-block;width:.7em;height:.7em;border-radius:2px;margin-right:.35em;background:${state.colorOf[n] || 'var(--muted)'}"></span>`;
  const ib = names.filter(n => L.stats[n].kind === 'infinite');
  const vrs = names.filter(n => L.stats[n].kind === 'vr');
  const H = cols => '<thead><tr>' + cols.map((c, i) => `<th${i ? '' : ' class="name"'}>${c}</th>`).join('') + '</tr></thead>';
  const td = (lab, v, cls) => `<td data-label="${lab}"${cls ? ` class="${cls}"` : ''}>${v}</td>`;
  const ibCols = ['전략', '완료 사이클', '평균 사이클', '최장 사이클', '사이클 평균수익', '사이클 승률', '소진모드 진입', '소진모드 일수', '평균 현금비중', '거래일/년'];
  const ibBody = ib.map(n => {
    const x = L.stats[n];
    return `<tr><td class="name" data-label="전략">${sw(n)}${n}</td>` +
      td('완료 사이클', _L(`${x.cycles_done}회`, `${x.cycles_done}`) + (x.cycles_open ? _L(' <span class="muted">(+진행 1)</span>', ' <span class="muted">(+1 ongoing)</span>') : '')) +
      td('평균 사이클', x.cycle_days_avg != null ? num(x.cycle_days_avg) + _L('일', ' days') : '—') +
      (() => {   // 진행 중(미완료) 사이클이 완료 최장보다 길면 그걸 표시 — 잔금 소진 후 수년간 '물린' 상태
        const mx = x.cycle_days_max || 0, op = x.cycle_open_days || 0;
        const v = op > mx ? op.toLocaleString() + _L('일 <span class="muted">(진행 중)</span>', ' days <span class="muted">(ongoing)</span>') : (mx ? mx.toLocaleString() + _L('일', ' days') : '—');
        return td('최장 사이클', v, Math.max(mx, op) > 365 ? 'neg' : '');
      })() +
      td('사이클 평균수익', pct(x.cycle_ret_avg)) +
      td('사이클 승률', pct(x.cycle_win)) +
      td('소진모드 진입', _L(`${x.exhaust_mode} ${x.exhaust_entries}회`, `${_tr(x.exhaust_mode)} ${x.exhaust_entries}×`)) +
      td('소진모드 일수', pct(x.exhaust_days_pct)) +
      td('평균 현금비중', pct(x.cash_avg)) +
      td('거래일/년', num(x.trade_days_per_year)) + '</tr>';
  }).join('');
  document.getElementById('laoer-table').innerHTML = ib.length ? H(ibCols) + '<tbody>' + ibBody + '</tbody>' : '';
  const vrCols = ['전략', '유형', 'G (시작→끝)', '적립 누계', '사이클(2주)', '매수한 날', '매도한 날', '하단 이탈·한도 소진일', '평균 현금(Pool)비중', '거래일/년'];
  const vrBody = vrs.map(n => {
    const x = L.stats[n];
    const g = x.G0 != null ? (x.G_final !== x.G0 ? `/${x.G0} → /${x.G_final}` : `/${x.G0}`) : '—';
    const dep = x.deposits_total ? `$${Math.round(x.deposits_total).toLocaleString()} <span class="muted">(2주 $${Math.round(x.contribution).toLocaleString()})</span>` : '—';
    return `<tr><td class="name" data-label="전략">${sw(n)}${n}</td>` + td('유형', x.mode || '—') + td('G (시작→끝)', g) +
      td('적립 누계', dep) + td('사이클(2주)', x.cycles + '회') +
      td('매수한 날', x.buy_days + '일') + td('매도한 날', x.sell_days + '일') +
      td('하단 이탈·한도 소진일', x.pool_exhausted_days + '일') + td('평균 현금(Pool)비중', pct(x.cash_avg)) +
      td('거래일/년', num(x.trade_days_per_year)) + '</tr>';
  }).join('');
  document.getElementById('laoer-vr-table').innerHTML = vrs.length ? H(vrCols) + '<tbody>' + vrBody + '</tbody>' : '';
  const meta = document.getElementById('laoer-meta');
  if (meta) meta.textContent = IS_EN
    ? ` Seed $${Number(L.seed_usd || 0).toLocaleString()} · fees + slippage ${((L.fee_side || 0) * 100).toFixed(2)}% each way · `
      + `${L.kind === 'synth' ? 'synthetic (index × 3, 1999~)' : 'actual ETF'} · table covers the full period.`
    : ` 시드 $${Number(L.seed_usd || 0).toLocaleString()} · 수수료+슬리피지 편도 ${((L.fee_side || 0) * 100).toFixed(2)}% · `
    + `${L.kind === 'synth' ? '합성(기초지수×3, 1999~)' : '실제 ETF'} · 표는 전체 기간 기준.`;
  // 현금비중 차트(선택 구간)
  const C = L.cash || {};
  const traces = [];
  if (C.dates && C.series) {
    const idx = [];
    C.dates.forEach((d, i) => { if (d >= s && d <= e) idx.push(i); });
    for (const n of names) {
      const arr = C.series[n];
      if (!arr) continue;
      traces.push({ type: 'scatter', mode: 'lines', name: n, x: idx.map(i => C.dates[i]),
        y: idx.map(i => arr[i] == null ? null : arr[i] * 100),
        line: { width: 1.3, color: state.colorOf[n] }, hovertemplate: '%{y:.1f}%<extra>' + n + '</extra>' });
    }
  }
  const show = ib.length || vrs.length;
  sec.classList.toggle('hidden', !show);
  if (traces.length) {
    const lay = baseLayout('현금 비중 (계좌 중 현금 %, 주간)', '현금 비중 (%)');
    lay.yaxis.range = [0, 100];
    setHidden('chart-laoer-cash', false);
    Plotly.react('chart-laoer-cash', traces, lay, PLOTCFG);
  } else setHidden('chart-laoer-cash', true);
}

// 라오어 탭 보기 — 'core'(핵심 비교): 데이터셋 extras.laoer.core.lump 곡선만 체크(거치식 비교) + 아래 월 적립 패널,
// 'full'(전체 버전): 모든 곡선 체크(버전별 진단 포함). 곡선 체크박스는 전문가용에서만 보이므로 보기 버튼이 초보자용 진입점.
function applyLaoerView(rerender) {
  const row = document.getElementById('laoer-view-row');
  const L = state.data && state.data.laoer;
  const core = L && L.core && (L.core.lump || []).length ? L.core : null;
  const on = state.nav.category === 'laoer' && !!core;
  if (row) row.classList.toggle('hidden', !on);
  if (!on) return;
  const want = state.laoerView === 'core' ? new Set(core.lump) : null;
  document.querySelectorAll('#strategy-list input').forEach(c => { c.checked = want ? want.has(c.value) : true; });
  document.querySelectorAll('#laoer-view button').forEach(b => b.classList.toggle('active', b.dataset.view === state.laoerView));
  if (rerender) render();
}

/**
 * 월 적립 시뮬 — 가격 곡선(nav, 현재 통화)에서 매월 첫 거래일에 amount 납입 → 편도 fee 차감 후 매수 → 끝까지 보유(세전).
 * 적립식 시뮬레이터(dca.js dcaMetrics)와 같은 정의: XIRR = 금액가중 연율, MDD = 평가액의 고점 대비 낙폭(납입 포함),
 * underDays = 평가액이 납입원금보다 적었던 최장 연속 거래일. 구간 첫날은 그 달 첫 매수일로 본다.
 * cpi({"YYYY-MM": 물가지수}, 선택) — 주면 **실질 고정**: 납입액 = amount × CPI(그 달) / CPI(첫 달), 즉 매달 같은 구매력.
 *   적립식 시뮬레이터 기본값('비교 기준 = 실질 고정', dca.js simulate opts.scale)과 같은 규약. 없으면 명목 고정(매달 같은 금액).
 */
function laoerDcaSim(dates, nav, amount, fee, cpi) {
  const n = nav.length, value = new Array(n), invested = new Array(n), flows = [];
  let units = 0, cost = 0, lastMo = '', peak = -Infinity, mdd = 0, run = 0, best = 0, runFrom = -1, bestFrom = -1, bestTo = -1;
  // 물가지수 조회 — 그 달 값이 없으면 가장 가까운 이전 달(발표 전 꼬리), 그보다 이르면 첫 값
  const keys = cpi ? Object.keys(cpi).sort() : [];
  const cpiAt = mo => {
    if (!keys.length) return 1;
    if (cpi[mo] != null) return cpi[mo];
    let v = cpi[keys[0]];
    for (const k of keys) { if (k > mo) break; v = cpi[k]; }
    return v;
  };
  const base = cpiAt(dates[0].slice(0, 7));
  let firstAmt = null, lastAmt = null;
  for (let t = 0; t < n; t++) {
    const mo = dates[t].slice(0, 7);
    if (mo !== lastMo) {
      lastMo = mo;
      const amt = keys.length ? amount * cpiAt(mo) / base : amount;
      if (firstAmt == null) firstAmt = amt;
      lastAmt = amt;
      units += amt * (1 - fee) / nav[t];
      cost += amt;
      flows.push([dates[t], -amt]);
    }
    const v = units * nav[t];
    value[t] = v; invested[t] = cost;
    if (v > peak) peak = v;
    if (peak > 0) { const dd = v / peak - 1; if (dd < mdd) mdd = dd; }
    if (v < cost) {
      if (run === 0) runFrom = t;
      run++;
      if (run > best) { best = run; bestFrom = runFrom; bestTo = t; }
    } else run = 0;
  }
  const final = value[n - 1];
  const flowsIn = flows.slice();
  // 원금 밑돈 최장 구간의 실제 날짜(표시용 — '10거래일' 대신 달력 기간과 날짜 범위로 보여 준다)
  const under = best ? { from: dates[bestFrom], to: dates[bestTo], ongoing: bestTo === n - 1 } : null;
  flows.push([dates[n - 1], final]);
  return { dates, value, invested, final, cost, multiple: final / cost, months: flows.length - 1,
           xirr: xirr(flows), flowsIn, mdd, underDays: best, under, firstAmt, lastAmt, real: keys.length > 0 };
}

// 원화 탭 월 적립 세후 XIRR — fx_tax.korean_cgt(include_terminal) 와 같은 가정: 말일 전량 청산,
// (평가액 − 납입원금 − 연 250만원 공제) × 22%를 익년 5월 말에 납부. 원화 고정 적립이라 원가 = 납입 원화.
const KOR_CGT_RATE = 0.22, KOR_CGT_EXEMPT_KRW = 2500000;
function laoerDcaAfterTaxXirr(m) {
  const end = m.dates[m.dates.length - 1];
  const tax = KOR_CGT_RATE * Math.max(0, m.final - m.cost - KOR_CGT_EXEMPT_KRW);
  return xirr([...m.flowsIn, [end, m.final], [`${+end.slice(0, 4) + 1}-05-31`, -tax]]);
}

// 월 적립 납입 기준의 물가지수 — 실질 고정(기본)이고 이 데이터셋에 그 통화 CPI 가 있으면 {"YYYY-MM": 값}, 아니면 null(명목 고정).
function laoerDcaCpi() {
  const c = state.data && state.data.laoer && state.data.laoer.cpi;
  const bm = c && c.by_month;
  return (state.laoerDcaReal && bm && Object.keys(bm).length) ? bm : null;
}

// 라오어 '핵심 비교' — QQQ·QLD·TQQQ 매수후보유 곡선(선택 구간·현재 통화)으로 월 적립을 즉석 계산.
// 적립식 패널과 성과표(월 적립 행)가 같은 결과를 쓴다. 핵심 비교 보기가 아니면 [] (anyView=true 면 보기 무관 — 교훈 패널용).
function laoerDcaResults(s, e, anyView) {
  const L = state.data && state.data.laoer;
  const spec = L && L.core && L.core.dca;
  if (state.nav.category !== 'laoer' || (!anyView && state.laoerView !== 'core') || !spec || !spec.length) return [];
  const ccy = state.nav.currency || 'usd';
  const amt = ccy === 'usd' ? 1000 : 1000000;
  const fee = L.fee_side || 0;
  const ppy = state.data.periods_per_year;
  const res = [];
  for (const x of spec) {
    const ser = state.data.series.find(z => z.name === x.curve);
    if (!ser) continue;
    const w = sliceWindow(ser, s, e);
    if (w.nav.length < 2) continue;
    const sim = laoerDcaSim(w.dates, w.nav, amt, fee, laoerDcaCpi());
    if (ccy !== 'usd') sim.xirrPost = laoerDcaAfterTaxXirr(sim);
    res.push({ label: x.label, curve: x.curve, sim, lump: computeMetrics(w.dates, w.nav, ppy) });
  }
  return res;
}

// 성과표용 월 적립 행 — 열 정의를 거치식과 맞춘다(거치식은 돈이 한 번만 들어와 두 정의가 같다):
//   XIRR = 금액가중 연수익률, MDD = 계좌 평가액의 고점 대비 낙폭, 총수익 = 평가액 ÷ 납입원금 − 1.
//   CAGR·Sharpe 등 시간가중(TWR) 지표는 '—'. 그래프에는 넣지 않는다(위 곡선은 TWR).
function laoerDcaTableRows(res) {
  return res.map(r => {
    const m = r.sim;
    return { name: `${r.label} 월 적립`, curve: r.curve,
             period: `${m.dates[0]}~${m.dates[m.dates.length - 1]}`,
             dca: { xirr: m.xirr, xirr_post: m.xirrPost == null ? null : m.xirrPost, mdd: m.mdd, total: m.multiple - 1 } };
  });
}

// 라오어 '핵심 비교' — 적립식 패널(표 + 평가액 vs 납입 원금 그래프).
// 같은 구간의 거치식 CAGR(= 거치식 XIRR)을 옆에 둬서 '한 번에 넣기 vs 나눠 넣기'를 한 줄에서 견준다.
function renderLaoerDca(res) {
  const sec = document.getElementById('laoer-dca-section');
  if (!sec) return;
  if (!res || !res.length) { sec.classList.add('hidden'); return; }
  const L = state.data.laoer;
  const ccy = state.nav.currency || 'usd';
  const amt = ccy === 'usd' ? 1000 : 1000000;
  const fee = L.fee_side || 0;
  const money = v => _moneyCompact(v, ccy);
  // 원금 밑돈 최장 기간 — 달력 기준 길이 + 실제 날짜 범위(거래일 수는 헷갈려서 쓰지 않는다)
  const underTxt = u => {
    if (!u) return _L('없음', 'none');
    const days = Math.round((Date.parse(u.to) - Date.parse(u.from)) / 86400000) + 1;
    const len = days >= 365 ? (days / 365.25).toFixed(1) + _L('년', ' yrs') : days >= 60 ? Math.round(days / 30.44) + _L('개월', ' months')
      : days >= 14 ? Math.round(days / 7) + _L('주', ' weeks') : days + _L('일', ' days');
    const ymd = s => s.replace(/-/g, '.');
    return `${_L('약 ', 'about ')}${len}<br><span class="muted" style="font-size:.8em">${ymd(u.from)}~${ymd(u.to)}${u.ongoing ? _L(' (진행 중)', ' (ongoing)') : ''}</span>`;
  };
  const sw = n => `<span class="swatch" style="background:${state.colorOf[n] || 'var(--muted)'}"></span>`;
  // 월 납입액은 반올림 없이 — $1.0K 같은 축약은 물가 증액분(예 $1,000 → $2,027)을 지운다
  const moneyExact = v => ccy === 'usd' ? '$' + Math.round(v).toLocaleString('en-US') : (v / 1e4).toFixed(1).replace(/\.0$/, '') + '만원';
  const real = res[0].sim.real;
  const lastMo = res[0].sim.flowsIn.length ? res[0].sim.flowsIn[res[0].sim.flowsIn.length - 1][0].slice(0, 7).replace('-', '.') : '';
  const amtTxt = m => real
    ? `${moneyExact(m.firstAmt)} → <b>${moneyExact(m.lastAmt)}</b>`
    : `${moneyExact(m.firstAmt)} <span class="muted">${_L('(매달 같음)', '(same every month)')}</span>`;
  const amtHead = real ? _L(`월 납입액 (첫 달 → ${lastMo})`, `Monthly amount (first month → ${lastMo})`) : _L('월 납입액', 'Monthly amount');
  const H = ['자산', '적립식 XIRR', '거치식 CAGR', '납입 원금', amtHead, '최종 평가액', '평가액 ÷ 원금', '평가액 최대 낙폭', '원금 밑돈 최장 기간'];
  const HT = { '원금 밑돈 최장 기간': '평가액이 그때까지 넣은 원금보다 적었던 가장 긴 연속 기간(달력 기준). 괄호는 그 기간의 시작~끝 날짜.',
               '평가액 최대 낙폭': '계좌 평가액(넣은 돈 포함)이 직전 고점보다 가장 많이 줄었던 비율.',
               '납입 원금': '지갑에서 실제로 나간 돈의 합계(명목). 실질 고정이면 뒤로 갈수록 월 납입액이 커져 합계도 커집니다.',
               [amtHead]: '실질 고정: 첫 달 금액을 물가만큼 늘려 매달 같은 구매력을 넣습니다 — 오른쪽 굵은 값이 마지막 달(지금) 넣는 금액. 명목 고정: 매달 같은 금액.' };
  const thead = '<thead><tr>' + H.map((c, i) => `<th${i ? '' : ' class="name"'}${HT[c] ? ` class="has-tip" title="${HT[c]}"` : ''}>${c}</th>`).join('') + '</tr></thead>';
  const body = res.map(r => {
    const m = r.sim;
    const td = (lab, v, cls) => `<td data-label="${lab}"${cls ? ` class="${cls}"` : ''}>${v}</td>`;
    return `<tr><td class="name" data-label="자산">${sw(r.curve)}${_L(`${r.label} 월 적립`, `${r.label} monthly DCA`)}</td>` +
      td('적립식 XIRR', fmtPct(m.xirr), m.xirr < 0 ? 'neg' : '') +
      td('거치식 CAGR', fmtPct(r.lump.CAGR), r.lump.CAGR < 0 ? 'neg' : '') +
      td('납입 원금', money(m.cost) + `<br><span class="muted" style="font-size:.8em">${m.months}${_L('개월', ' months')}</span>`) +
      td(amtHead, amtTxt(m)) +
      td('최종 평가액', money(m.final)) +
      td('평가액 ÷ 원금', m.multiple.toFixed(2) + _L('배', '×'), m.multiple < 1 ? 'neg' : '') +
      td('평가액 최대 낙폭', fmtPct(m.mdd)) +
      td('원금 밑돈 최장 기간', underTxt(m.under)) + '</tr>';
  }).join('');
  document.getElementById('laoer-dca-table').innerHTML = thead + '<tbody>' + body + '</tbody>';
  const meta = document.getElementById('laoer-dca-meta');
  const cpiInfo = L.cpi || {};
  if (meta && IS_EN) meta.textContent = (real
      ? ` Fixed in real terms — the first month’s ${moneyExact(amt)} grows with inflation (${_tr(cpiInfo.label || 'CPI')}${cpiInfo.last_obs ? ', released through ' + cpiInfo.last_obs.slice(0, 7) : ''}), paid on the first trading day of each month`
      : ` Fixed nominal — ${moneyExact(amt)} on the first trading day of each month`)
    + ` · fees + slippage ${(fee * 100).toFixed(2)}% each way · pre-tax · `
    + `${res[0].sim.dates[0]} ~ ${res[0].sim.dates[res[0].sim.dates.length - 1]} (follows the period picked above).`;
  else if (meta) meta.textContent = (real
      ? ` 실질 고정 — 첫 달 ${moneyExact(amt)}을 물가(${cpiInfo.label || 'CPI'}, ${cpiInfo.last_obs ? cpiInfo.last_obs.slice(0, 7) + '까지 발표분' : ''})만큼 늘려 매월 첫 거래일 납입`
      : ` 명목 고정 — 매월 첫 거래일 ${moneyExact(amt)}`)
    + ` · 수수료+슬리피지 편도 ${(fee * 100).toFixed(2)}% · 세전 · `
    + `${res[0].sim.dates[0]} ~ ${res[0].sim.dates[res[0].sim.dates.length - 1]} (위 기간 선택을 따름).`;
  // 납입 기준 버튼 — 이 데이터셋에 물가지수가 없으면 실질 고정을 잠그고 명목으로 계산했음을 밝힌다
  const hasCpi = !!(cpiInfo.by_month && Object.keys(cpiInfo.by_month).length);
  document.querySelectorAll('#laoer-dca-basis button').forEach(b => {
    const isReal = b.dataset.real === '1';
    b.classList.toggle('active', isReal === real);
    if (isReal) { b.disabled = !hasCpi; b.title = hasCpi ? (cpiInfo.label || '') : '이 데이터셋에 물가지수가 없어 명목 고정으로 계산합니다'; }
  });
  const hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const traces = res.map(r => ({ type: 'scatter', mode: 'lines', name: `${r.label} 평가액`, x: r.sim.dates, y: r.sim.value,
    line: { width: 1.6, color: state.colorOf[r.curve] }, hovertemplate: hov + `<extra>${r.label}</extra>` }));
  traces.push({ type: 'scatter', mode: 'lines', name: '납입 원금 누계', x: res[0].sim.dates, y: res[0].sim.invested,
    line: { width: 1.4, color: cssVar('--chart-muted'), dash: 'dot' }, hovertemplate: hov + '<extra>납입 원금</extra>' });
  const lay = baseLayout('월 적립 — 평가액 vs 납입 원금 누계', `금액 (${ccy === 'usd' ? '$' : '₩'})`);
  lay.yaxis.type = document.getElementById('logscale').checked ? 'log' : 'linear';
  sec.classList.remove('hidden');
  // 높이를 CSS(#chart-laoer-dca: 340px, 640px 이하 280px)와 같은 값으로 레이아웃에도 준다 — 배포 직후 브라우저가
  // 옛 style.css 를 캐시에 들고 있으면 높이 규칙이 없어 그래프가 18px 로 납작해지던 것을 막는다.
  lay.height = window.matchMedia('(max-width: 640px)').matches ? 280 : 340;
  Plotly.react('chart-laoer-dca', traces, lay, PLOTCFG);
}

// 라오어 탭 '교훈' 패널 — 문장은 index.html 에 정적으로 두고(8개 데이터셋·주간 갱신에도 성립하는 방향성만),
// 항목별 회색 줄(data-num)만 지금 탭의 **전체 기간** 숫자로 채운다. 원화 탭은 세후 XIRR, 달러 탭은 XIRR.
// 위험(낙폭, 왼쪽이 작음)-수익(위가 큼) 점그래프의 '좋은 방향' 표시 — 그림 영역 왼쪽 위 모서리를 가리키는 화살표.
// 화살표 꼬리(글자)는 모서리에서 오른쪽 아래로 비켜 두어 점·이름표를 덜 가린다. 레버리지 + 낙폭 방어 · 전체 전략 랭킹 공용.
function _goodArrow() {
  const c = cssVar('--pos-fg') || '#16a34a';
  return { xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'top', ax: 78, ay: 46,
    showarrow: true, arrowhead: 2, arrowsize: 1.3, arrowwidth: 2, arrowcolor: c, standoff: 2,
    text: '좋음 ↖<br><span style="font-size:10px">덜 빠지고 더 벌기</span>', align: 'left',
    font: { size: 11, color: c }, bgcolor: cssVar('--card') || 'rgba(255,255,255,0.8)', borderpad: 2, opacity: 0.95 };
}

/** 효율선 한 줄 설명(점그래프 안내 · 표 머리글 공용). 정의는 web/best.js efficientFrontier. */
const EFF_TIP = _L('효율선 = 점들을 왼쪽 위에서 감싸는 경계 — 선 아래 전략은 선 위 두 전략을 섞으면 같은 낙폭에서 더 벌 수 있습니다(수익 차이 0.5%p 미만은 같다고 보고 덜 빠지는 쪽만)',
  'efficiency line = the boundary wrapping the dots from the upper left — a strategy below it could earn more at the same drawdown by mixing two strategies on the line (return gaps under 0.5%p count as equal; only the shallower one is kept)');
/** 점그래프 효율선 점선 트레이스(X·Y 는 % 값). 꼭짓점이 2개 미만이면 null.
 *  2026-12-03: 파레토 점을 모두 잇던 선 → 점들을 감싸는 경계(BEST.efficientFrontier) — 선 아래 = 두 전략을 섞어 이길 수 있음.
 *  맨 끝에 붙인다 — _placeScatterLabels 의 restyle 은 앞 트레이스부터 배열을 나눠 주고, 선 트레이스엔 글자가 안 보인다. */
function _frontierLine(pts, X, Y) {
  if (!window.BEST || !pts || pts.length < 3) return null;
  const f = window.BEST.efficientFrontier(pts.map((r, i) => ({ name: i, risk: X(r), ret: Y(r) })), { unit: 100 });
  if (f.vertices.length < 2) return null;
  return { type: 'scatter', mode: 'lines', name: '효율선', x: f.path.map(p => p.risk), y: f.path.map(p => p.ret),
    line: { color: cssVar('--pos') || '#15803d', width: 2, dash: 'dot' }, hoverinfo: 'skip' };
}

// 점그래프 이름표 겹침 피하기(레버리지 + 낙폭 방어 · 전체 전략 랭킹 공용) — 한 번 그린 뒤 Plotly 의 실제 축 좌표(px)와 브라우저가 잰 글자 폭으로
// 이름표 상자를 만들고, 다른 이름표·점·그림 가장자리와 덜 부딪히는 자리(위 → 아래 → 오른쪽 → 왼쪽)를 고른다(탐욕 배치).
function _placeScatterLabels(el, groupsRows, X, Y, lbl) {
  const fl = el && el._fullLayout; if (!fl || !fl.xaxis || !fl.xaxis.l2p) return;
  const xa = fl.xaxis, ya = fl.yaxis, W = xa._length, H = ya._length;
  const ctx = (_placeScatterLabels._c = _placeScatterLabels._c || document.createElement('canvas')).getContext('2d');
  ctx.font = `10px ${(fl.font && fl.font.family) || 'sans-serif'}`;
  const TH = 12, GAP = 7, R = 6;
  const all = [], text = groupsRows.map(rs => rs.map(lbl));
  groupsRows.forEach((rs, ti) => rs.forEach((r, i) => all.push({ ti, i, px: xa.l2p(X(r)), py: ya.l2p(Y(r)) })));
  const placed = all.map(o => [o.px - R, o.px + R, o.py - R, o.py + R]);     // 점(표식)도 가리지 않게
  const heads = [];                                // 거의 같은 자리의 점(예: VR 거치식 ≈ TQQQ 보유)은 이름표 하나로 합친다
  for (const o of all) {
    if (!text[o.ti][o.i]) continue;                // 이름표 없는 점(랭킹 — 고른 것만 표시)은 장애물로만
    const h = heads.find(q => Math.hypot(q.px - o.px, q.py - o.py) < 4);   // 4px 안 = 사실상 같은 점
    if (h) { text[h.ti][h.i] += ' · ' + text[o.ti][o.i]; text[o.ti][o.i] = ''; } else heads.push(o);
  }
  for (const o of heads) o.w = ctx.measureText(text[o.ti][o.i]).width;
  const box = (o, p) => {
    const c = { 'top center': [o.px, o.py - GAP - TH / 2], 'bottom center': [o.px, o.py + GAP + TH / 2],
      'middle right': [o.px + GAP + o.w / 2, o.py], 'middle left': [o.px - GAP - o.w / 2, o.py] }[p];
    return [c[0] - o.w / 2, c[0] + o.w / 2, c[1] - TH / 2, c[1] + TH / 2];
  };
  const hit = (a, b) => a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3];
  const inside = b => b[0] >= -4 && b[1] <= W + 4 && b[2] >= -4 && b[3] <= H + 4;
  const pos = groupsRows.map(rs => rs.map(() => 'top center'));
  for (const o of [...heads].sort((a, b) => a.py - b.py)) {                 // 위쪽 점부터
    let best = null, bestScore = Infinity;
    for (const p of ['top center', 'bottom center', 'middle right', 'middle left']) {
      const bx = box(o, p);
      const sc = (inside(bx) ? 0 : 100) + placed.filter(q => hit(bx, q)).length;
      if (sc < bestScore) { best = [p, bx]; bestScore = sc; }
      if (sc === 0) break;
    }
    placed.push(best[1]); pos[o.ti][o.i] = best[0];
  }
  Plotly.restyle(el, { textposition: pos, text });
}

// 코인 포트폴리오 · 비율 탐색 — extras.coinmix(scripts/crypto/run_portfolio.py). BTC·ETH·XRP 10% 단위 66개 조합 × 리밸런싱 3종.
// 2026-12-02 사용자 요청: "5:3:2 로 샀을 때 + 이 비율을 어떻게 하면 좋은지, 개별 코인과 비교".
function _cmKey(r) { return `${r.b}|${r.e}|${r.x}`; }
function _cmLabel(r) {
  const p = [['BTC', r.b], ['ETH', r.e], ['XRP', r.x]].filter(([, v]) => v > 0);
  return p.length === 1 ? `${p[0][0]} 100%` : p.map(([c, v]) => `${c} ${v}`).join('·');
}
function renderCoinmix() {
  const sec = document.getElementById('coinmix-section'); if (!sec) return;
  const C = state.data && state.data.coinmix;
  if (!C) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  state.cmRebal = state.cmRebal || 'monthly';
  const won = state.data.title && state.data.title.includes('KRW');
  document.getElementById('coinmix-intro').innerHTML = IS_EN
    ? `Buys BTC · ETH · XRP by ratio and <strong>resets to the starting ratio on set dates</strong> (rebalancing). It uses only the ` +
      `<strong>common period ${_esc(C.start)}~${_esc(C.end)}</strong> when all three coins exist, recomputing each coin’s buy &amp; hold over the same period alongside. ` +
      `Costs are ${(C.fee_side * 100).toFixed(2)}% each way, as on the single-coin screens; no tax or cash interest` + (won ? ' (KRW = converted at the KRW/USD rate).' : '.')
    : `BTC·ETH·XRP 를 비율대로 나눠 사고 <strong>정해진 날마다 처음 비율로 되돌리는</strong>(리밸런싱) 경우입니다. 세 코인이 모두 있는 ` +
    `<strong>공통 구간 ${_esc(C.start)}~${_esc(C.end)}</strong>만 쓰고, 개별 코인 매수후보유도 이 구간으로 다시 계산해 나란히 놓았습니다. ` +
    `비용은 개별 코인 화면과 같은 편도 ${(C.fee_side * 100).toFixed(2)}%, 세금·현금 이자는 없습니다` + (won ? '(원화 = 원/달러 환율로 환산).' : '.');
  const le = document.getElementById('coinmix-links');
  le.innerHTML = _L('개별 코인 화면(전략 16종): ', 'Single-coin screens (16 strategies): ') + (C.coins || []).map(c =>
    `<a href="#" data-goto-id="${_esc((C.coin_links || {})[c] || '')}">${_esc(c)} →</a>`).join(' · ');
  const rb = document.getElementById('coinmix-rebal');
  if (!rb.dataset.wired) {
    rb.addEventListener('click', e => {
      const b = e.target.closest('button[data-rb]'); if (!b) return;
      state.cmRebal = b.dataset.rb; renderCoinmix();
    });
    rb.dataset.wired = '1';
  }
  rb.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.rb === state.cmRebal));
  const grid = (C.grid || {})[state.cmRebal] || [];
  if (!grid.length) return;
  const main = grid.find(r => r.b === C.main[0] && r.e === C.main[1] && r.x === C.main[2]);
  const bySh = [...grid].sort((a, b) => b.sharpe - a.sharpe);
  const best = bySh[0], minDd = [...grid].sort((a, b) => b.mdd - a.mdd)[0], maxCg = [...grid].sort((a, b) => b.cagr - a.cagr)[0];
  const singles = grid.filter(r => [r.b, r.e, r.x].filter(v => v === 100).length === 1);
  const rankOf = r => 1 + grid.filter(q => q.sharpe > r.sharpe).length;
  const pct = v => (v * 100).toFixed(1) + '%';
  // ① 위험-수익 점그래프 — 66점(색 = BTC 비중), 주요 비율에 이름
  if (typeof Plotly !== 'undefined') {
    const hi = new Map();
    const tag = (r, t) => { if (r) hi.set(_cmKey(r), (hi.get(_cmKey(r)) ? hi.get(_cmKey(r)) + ' · ' : '') + t); };
    tag(main, `5:3:2`); tag(best, '최고 Sharpe'); tag(minDd, '최소 낙폭'); tag(maxCg, '최고 수익');
    singles.forEach(r => tag(r, _cmLabel(r)));
    const X = r => Math.abs(r.mdd) * 100, Y = r => r.cagr * 100;
    const base = {
      type: 'scatter', mode: 'markers', name: '비율 66개(색 = BTC 비중)', x: grid.map(X), y: grid.map(Y),
      customdata: grid.map(r => [_cmLabel(r), r.sharpe]),
      marker: { size: 8, color: grid.map(r => r.b), colorscale: 'Blues', cmin: 0, cmax: 100, opacity: 0.85,
        colorbar: { title: { text: 'BTC %' }, thickness: 10, len: 0.6 }, line: { width: 0.5, color: cssVar('--border') || '#cbd5e1' } },
      hovertemplate: '%{customdata[0]}<br>최대 낙폭 −%{x:.1f}% · 연수익 %{y:.1f}% · Sharpe %{customdata[1]:.2f}<extra></extra>' };
    const marks = grid.filter(r => hi.has(_cmKey(r)));
    const lab = r => hi.get(_cmKey(r));
    const over = {
      type: 'scatter', mode: 'markers+text', name: '주요 비율', x: marks.map(X), y: marks.map(Y), text: marks.map(lab),
      textposition: 'top center', textfont: { size: 10 }, customdata: marks.map(r => [_cmLabel(r), r.sharpe]),
      marker: { size: marks.map(r => (r === main ? 15 : 11)), symbol: marks.map(r => (r === main ? 'star' : 'circle-open')),
        color: marks.map(r => (r === main ? '#ea580c' : '#0f172a')), line: { width: 2, color: marks.map(r => (r === main ? '#ea580c' : '#0f172a')) } },
      hovertemplate: '%{customdata[0]}<br>최대 낙폭 −%{x:.1f}% · 연수익 %{y:.1f}% · Sharpe %{customdata[1]:.2f}<extra></extra>' };
    const lay = baseLayout('', '연수익 CAGR %');
    lay.height = 420; lay.hovermode = 'closest'; lay.showlegend = true;
    lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.2 });
    lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: '최대 낙폭 % (왼쪽일수록 덜 빠짐)' }, type: 'linear', zeroline: false });
    lay.annotations = [_goodArrow()];
    const el = document.getElementById('coinmix-scatter');
    const narrow = (el.clientWidth || 800) < 560;
    if (narrow) over.mode = 'markers';
    const fl = _frontierLine(grid, X, Y);
    const drawn = Plotly.react(el, fl ? [base, over, fl] : [base, over], lay, PLOTCFG);
    if (!narrow && drawn && drawn.then) drawn.then(() => _placeScatterLabels(el, [[], marks], X, Y, lab));
    // ② 비율 지도(삼각형) — 꼭짓점 = 한 코인 100%, 색 = Sharpe
    const tern = {
      type: 'scatterternary', mode: 'markers', a: grid.map(r => r.b), b: grid.map(r => r.e), c: grid.map(r => r.x),
      customdata: grid.map(r => [_cmLabel(r), r.cagr * 100, r.mdd * 100, r.sharpe]),
      marker: { size: 13, symbol: 'hexagon', color: grid.map(r => r.sharpe), opacity: 0.95,
        colorscale: [[0, '#dc2626'], [0.5, '#facc15'], [1, '#16a34a']],   // 낮음 빨강 → 높음 초록(내장 RdYlGn 은 방향이 반대)
        colorbar: { title: { text: 'Sharpe' }, thickness: 10, len: 0.6 }, line: { width: 0 } },
      hovertemplate: '%{customdata[0]}<br>연수익 %{customdata[1]:.1f}% · 최대 낙폭 %{customdata[2]:.1f}% · Sharpe %{customdata[3]:.2f}<extra></extra>', name: '비율' };
    const star = main ? [{ type: 'scatterternary', mode: 'markers+text', a: [main.b], b: [main.e], c: [main.x], text: ['5:3:2'],
      textposition: 'top center', marker: { size: 16, symbol: 'star', color: '#ea580c', line: { width: 1, color: '#111827' } },
      hoverinfo: 'skip', name: '5:3:2' }] : [];
    const tl = baseLayout('', '');
    const axis = t => ({ title: { text: t }, min: 0, ticksuffix: '%', linecolor: cssVar('--border') || '#cbd5e1', gridcolor: cssVar('--chart-grid') || '#e5e7eb' });
    tl.ternary = { sum: 100, aaxis: axis('BTC'), baxis: axis('ETH'), caxis: axis('XRP'), bgcolor: 'rgba(0,0,0,0)' };
    tl.height = 440; tl.showlegend = false; tl.margin = { l: 50, r: 50, t: 30, b: 40 };
    delete tl.xaxis; delete tl.yaxis;
    Plotly.react('coinmix-ternary', [tern, ...star], tl, PLOTCFG);
  }
  // ③ 표 — 5:3:2 · Sharpe 상위 5 · 최소 낙폭 · 최고 수익 · 한 코인 100%
  const seen = new Set(), rowsT = [];
  const add = (r, why) => { if (!r || seen.has(_cmKey(r))) return; seen.add(_cmKey(r)); rowsT.push([r, why]); };
  add(main, '물어본 비율'); bySh.slice(0, 5).forEach((r, i) => add(r, `Sharpe ${i + 1}위`)); add(minDd, '최소 낙폭'); add(maxCg, '최고 수익');
  singles.forEach(r => add(r, '한 코인만'));
  document.getElementById('coinmix-table').innerHTML =
    '<thead><tr><th class="name">비율 (BTC·ETH·XRP)</th><th>왜 표에</th><th>연수익 CAGR</th><th>최대 낙폭</th><th>Sharpe</th><th>Calmar</th><th>Sharpe 순위</th><th>매매한 날</th></tr></thead><tbody>' +
    rowsT.map(([r, why]) => `<tr${r === main ? ' class="lb-picked"' : ''}><td class="name">${_esc(_cmLabel(r))}</td><td class="muted">${why}</td>` +
      `<td>${pct(r.cagr)}</td><td>${pct(r.mdd)}</td><td>${r.sharpe.toFixed(2)}</td><td>${isFinite(r.calmar) ? r.calmar.toFixed(2) : '—'}</td>` +
      `<td>${rankOf(r)} / ${grid.length}</td><td>${r.trades.toLocaleString()}</td></tr>`).join('') + '</tbody>';
  // ④ 기간별 '최적' — 사후 최적이 얼마나 흔들리는지(월 리밸)
  const P = C.periods || [];
  document.getElementById('coinmix-periods').innerHTML =
    '<thead><tr><th class="name">구간</th><th>그 구간 최고 Sharpe 비율</th><th>그 비율 연수익 / Sharpe</th><th>5:3:2 연수익 / Sharpe (순위)</th>' +
    '<th>BTC 보유</th><th>ETH 보유</th><th>XRP 보유</th></tr></thead><tbody>' +
    P.map(p => `<tr><td class="name">${_esc(p.label)}<br><span class="muted">${_esc(p.start)}~${_esc(p.end)}</span></td>` +
      `<td><strong>${_esc(_cmLabel(p.best))}</strong></td><td>${pct(p.best.cagr)} / ${p.best.sharpe.toFixed(2)}</td>` +
      `<td>${pct(p.main.cagr)} / ${p.main.sharpe.toFixed(2)} (${p.main.rank}/${p.main.of})</td>` +
      ['BTC', 'ETH', 'XRP'].map(c => `<td>${pct(p.coins[c].cagr)}</td>`).join('') + '</tr>').join('') + '</tbody>';
  // ⑤ 판정 문장
  const g = C.grid || {}, mm = k => (g[k] || []).find(r => r.b === C.main[0] && r.e === C.main[1] && r.x === C.main[2]);
  const btc = grid.find(r => r.b === 100);
  document.getElementById('coinmix-verdict').innerHTML = main && btc && IS_EN ?
    `<b>5:3:2</b> (${_tr(REBAL_TXT[state.cmRebal])}) returns <b>${pct(main.cagr)}</b> a year · max drawdown <b>${pct(main.mdd)}</b> · Sharpe ${main.sharpe.toFixed(2)} — ` +
    `Sharpe rank <b>#${rankOf(main)}</b> of 66 ratios. Versus holding BTC only (${pct(btc.cagr)} · ${pct(btc.mdd)}), the return is ${main.cagr > btc.cagr ? 'higher' : 'lower'} and the drawdown ${main.mdd > btc.mdd ? 'smaller' : 'similar or bigger'}.` +
    `<div class="lab-verdict-sub">Rebalancing makes a bigger difference than the ratio — the same 5:3:2 gives monthly ${mm('monthly') ? pct(mm('monthly').cagr) : '—'} · quarterly ${mm('quarterly') ? pct(mm('quarterly').cagr) : '—'} · ` +
    `none ${mm('none') ? pct(mm('none').cagr) : '—'}. Coins crash together, so even mixed the max drawdown stays around −80%. ` +
    `The “best Sharpe ratio” is picked after seeing this whole period, and it changes a lot from period to period, as the table below shows.</div>`
    : main && btc ?
    `<b>5:3:2</b>(${REBAL_TXT[state.cmRebal]})는 연 <b>${pct(main.cagr)}</b> · 최대 낙폭 <b>${pct(main.mdd)}</b> · Sharpe ${main.sharpe.toFixed(2)} — ` +
    `66개 비율 중 Sharpe <b>${rankOf(main)}위</b>. BTC 만 보유(${pct(btc.cagr)} · ${pct(btc.mdd)})보다 수익은 ${main.cagr > btc.cagr ? '높고' : '낮고'} 낙폭은 ${main.mdd > btc.mdd ? '작습니다' : '비슷하거나 큽니다'}.` +
    `<div class="lab-verdict-sub">리밸런싱이 비율보다 더 큰 차이를 만듭니다 — 같은 5:3:2 라도 월 ${mm('monthly') ? pct(mm('monthly').cagr) : '—'} · 분기 ${mm('quarterly') ? pct(mm('quarterly').cagr) : '—'} · ` +
    `안 함 ${mm('none') ? pct(mm('none').cagr) : '—'}. 코인끼리는 같이 폭락해서 섞어도 최대 낙폭은 −80% 대로 남습니다. ` +
    `'최고 Sharpe 비율'은 이 구간을 다 보고 고른 값이고, 아래 표처럼 구간마다 크게 바뀝니다.</div>` : '';
}
const REBAL_TXT = { monthly: '월 리밸런싱', quarterly: '분기 리밸런싱', none: '리밸런싱 없음' };

// 레버리지 + 낙폭 방어 · 전략 비교 — extras.levdef(run_leverage_defense.py). 라오어와 낙폭 방어 방법을 같은 조건으로.
const LEVDEF_GROUP_COLOR = { '기준선': '#64748b', '라오어': '#9333ea', '추세 필터': '#2563eb', '모멘텀': '#0891b2',
  '관리 변동성': '#16a34a', '결합': '#ea580c', '정기 리밸런싱': '#ca8a04' };
// ── '최고 전략' 한눈에 보기(2026-12-02 사용자 요청 — 레버리지 + 낙폭 방어에서 시작해 모든 백테스트 탭으로 확장).
//    ① 기준별 승자 카드(#best-section) ② 효율선(점그래프 + 성과표 '효율' 표시) ③ 성과표 열별 1등·꼴찌 칸
//    ④ 실제·합성 두 기간 모두 효율선 위 배지(짝 데이터셋이 있는 곳 — 전략 비교·무한매수법·VR 상세).
//    순수 계산은 web/best.js(BEST), 짝 기간 지표는 빌드가 끼워 넣는 d.sibling(build_dashboard._attach_siblings).
//    규칙: 적립식 행(돈이 중간에 들어옴)은 CAGR·MDD·Sharpe·Calmar 로 줄 세우지 않고 XIRR 카드에서만 겨룬다 ·
//          매수후보유(벤치마크)도 경쟁에 넣고 표시 · 비교할 거치식 전략 3개 미만이면 숨김 · 월별 데이터면 MDD 경고.
const BEST_CRITERIA = [
  { key: 'CAGR', icon: '🏆', title: '최고 수익', sub: '연수익 CAGR' },
  { key: 'mdd', icon: '🛡️', title: '최소 낙폭', sub: '최대 낙폭 MDD · 가장 덜 빠짐' },
  { key: 'sharpe', icon: '⚖️', title: '위험 대비 수익', sub: 'Sharpe · 흔들림 1 당 수익' },
  { key: 'calmar', icon: '📉', title: '낙폭 대비 수익', sub: 'Calmar = CAGR ÷ |MDD|' },
];
const BENCH_RE = /매수후보유|Buy\s*&\s*Hold|B&H|벤치|KOSPI\s*200|KS200/i;
const _KIND_LABEL = k => (k === 'real' ? '실제' : k === 'synth' ? '합성' : k || '');
const _yr = s => (s || '').slice(0, 4);
/** 승자 카드·셀 색을 붙일 화면인가 — 백테스트 성과표가 있는 화면만(정량분석·플레이그라운드·블렌딩·도구·홈 제외). */
function _bestEligible(d) {
  if (!d || !d.table_display || d.kind === 'analytics' || state.playground || !window.BEST) return false;
  const b = document.body.classList;
  return !['blend-mode', 'analytics-mode', 'tools-mode', 'home-mode'].some(c => b.contains(c));
}
/** 적립식 행 이름 — 라오어는 데이터셋이 명시(flow_names), 그 밖은 이름('DCA … 월적립')으로. renderTable 과 공용. */
function _flowNames(d) {
  return new Set(_isLaoer() ? ((d.laoer && d.laoer.flow_names) || [])
    : Object.keys(d.table_display || {}).filter(n => FLOW_ROW_RE.test(n)));
}
/** 지표 값 — 전체 기간이면 성과표와 같은 원천(metrics_raw), 구간이면 그 구간 재계산값. */
function _bestMetric(r, key, full) {
  const raw = full && state.data.metrics_raw && state.data.metrics_raw[r.name];
  const v = raw && raw[key] != null ? raw[key] : (r.metrics ? r.metrics[key] : null);
  return (v == null || !isFinite(v)) ? null : +v;
}
/** 짝 기간 요약(실제 ↔ 합성) — 빌드가 붙인 d.sibling(예전 게시본은 levdef.sibling). */
function _sibling(d) { return (d && (d.sibling || (d.levdef && d.levdef.sibling))) || null; }
/** 효율선 집합들: here/sib = 이 화면·짝 화면의 전체 기간(적립식 행 제외). */
function _bestFrontiers(d) {
  const B = window.BEST, flow = _flowNames(d), si = _sibling(d);
  const lump = o => Object.fromEntries(Object.entries(o || {}).filter(([n]) => !flow.has(n)));
  return { here: B.frontierFromMetrics(lump(d.metrics_raw)), sib: si && si.metrics ? B.frontierFromMetrics(lump(si.metrics)) : null,
           sibInfo: si, kind: (d.levdef && d.levdef.kind) || (d.laoer && d.laoer.kind) || (si ? (si.kind === 'real' ? 'synth' : 'real') : '') };
}
/** 지금 기간·보이는 거치식 행의 효율선(성과표 '효율' 표시·점그래프). */
function _nowFrontier(rows, full) {
  return window.BEST.efficientFrontier(rows.map(r => {
    const m = _bestMetric(r, 'mdd', full);
    return { name: r.name, risk: m == null ? null : Math.abs(m), ret: _bestMetric(r, 'CAGR', full) };
  })).set;
}
const _bestPct = v => (v == null ? '—' : (v * 100).toFixed(Math.abs(v) >= 0.995 && Math.abs(v) < 1 ? 2 : 1).replace('-', '−') + '%');

function renderBestCards(rows, full) {
  const sec = document.getElementById('best-section'); if (!sec) return;
  const d = state.data;
  const flow = d ? _flowNames(d) : new Set();
  const lump = (rows || []).filter(r => !flow.has(r.name));
  if (!_bestEligible(d) || lump.length < 3) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  const L = d.levdef || null, groups = (L && L.groups) || {};
  const fr = _bestFrontiers(d), si = fr.sibInfo;
  const m2c = d.metric_to_col || {}, cols = new Set(d.table_columns || []);
  const monthly = d.freq !== 'D';
  const crit = BEST_CRITERIA.map(c => ({ ...c, col: m2c[c.key], pool: lump,
    sub: c.key === 'mdd' && monthly ? c.sub + ' · ⚠️ 월말 종가 기준이라 실제 낙폭보다 작게 나올 수 있음' : c.sub }));
  // XIRR 카드 — 적립식 행이 있거나(거치식 XIRR = CAGR 이라 함께 겨룰 수 있음) 원화 세후 열이 있으면. 전체 기간에서만 값이 있다.
  const xcol = cols.has('XIRR(KRW)세후') ? 'XIRR(KRW)세후' : [...cols].find(c => c.startsWith('XIRR'));
  if (full && xcol && (flow.size || xcol.includes('세후'))) {
    crit.push(xcol.includes('세후')
      ? { key: 'xirr', icon: '💰', title: '세후 실수령', sub: `${xcol} · 양도세까지 낸 뒤${flow.size ? ' · 적립식 포함' : ''}`, col: xcol, pool: rows }
      : { key: 'xirr', icon: '💰', title: '금액가중 수익', sub: `${xcol} · 적립식 포함(거치식은 CAGR 과 같음)`, col: xcol, pool: rows });
  }
  const byName = Object.fromEntries(rows.map(r => [r.name, r]));
  const val = (n, k, col) => {
    if (k === 'xirr') { const v = (d.table_display[n] || {})[col]; return v == null || !isFinite(v) ? null : v / 100; }
    return _bestMetric(byName[n], k, full);
  };
  const fmt = (k, v) => (k === 'sharpe' || k === 'calmar') ? (v == null ? '—' : v.toFixed(2)) : _bestPct(v);
  const gcol = g => LEVDEF_GROUP_COLOR[g] || 'var(--muted)';
  const tag = n => groups[n] ? `<span class="lv-badge" style="border-color:${gcol(groups[n])};color:${gcol(groups[n])}">${_esc(groups[n])}</span>`
    : BENCH_RE.test(n) ? '<span class="lv-badge best-bench">벤치마크</span>' : flow.has(n) ? '<span class="lv-badge best-bench">적립식</span>' : '';
  const hereLab = _L(`${_KIND_LABEL(fr.kind)}(${_yr((L && L.start) || (rows[0] && rows[0].dates[0]))}~)`,
    `${_tr(_KIND_LABEL(fr.kind))} (${_yr((L && L.start) || (rows[0] && rows[0].dates[0]))}~)`);
  const sibLab = si ? _L(`${_KIND_LABEL(si.kind)}(${_yr(si.start)}~)`, `${_tr(_KIND_LABEL(si.kind))} (${_yr(si.start)}~)`) : '';
  // ④ 승자가 짝 기간에서도 효율선 위였나 — 실제에서 1등이 합성(닷컴·금융위기 포함)에선 무너지는지 바로 보이게.
  const robust = n => {
    if (!fr.sib || flow.has(n)) return '';
    const sm = si.metrics[n];
    if (!sm || sm.CAGR == null) return `<div class="best-flag muted">${_L(`${sibLab}엔 이 전략 없음`, `Not in ${sibLab}`)}</div>`;
    const tail = `CAGR ${_bestPct(sm.CAGR)} · MDD ${_bestPct(sm.mdd)}`;
    if (fr.sib.has(n) && fr.here.has(n)) return `<div class="best-flag ok" title="${sibLab} ${tail}">✅ ${_L(`${hereLab}·${sibLab} 모두 효율선 위`, `On the efficiency line in both ${hereLab} · ${sibLab}`)}</div>`;
    if (!fr.sib.has(n)) return `<div class="best-flag warn" title="${_L(`${sibLab}에서는 같은 낙폭에 더 버는 전략(또는 두 전략을 섞은 조합)이 있었습니다`, `In ${sibLab} another strategy (or a mix of two) earned more at the same drawdown`)}">⚠️ ${_L(`${sibLab}엔 효율선 아래`, `Below the efficiency line in ${sibLab}`)} — ${tail}</div>`;
    return `<div class="best-flag" title="${sibLab} ${tail}">${_L(`${sibLab}엔 효율선 위 · ${hereLab} 전체 기간엔 아래`, `On the line in ${sibLab} · below it over the full ${hereLab} period`)}</div>`;
  };
  const cards = crit.map(c => {
    const w = window.BEST.winners(c.pool.map(r => r.name), [{ key: c.key, dir: 1 }], (n, k) => val(n, k, c.col))[0];
    if (!w.winner) return '';
    const gap = w.runner ? `2등 ${_esc(w.runner)} ${fmt(c.key, w.runnerValue)}` : '';
    const can = c.col && cols.has(c.col);
    return `<button type="button" class="best-card${state.bestFocus === w.winner && state.sort.col === c.col ? ' active' : ''}"` +
      (can ? ` data-col="${_esc(c.col)}" data-name="${_esc(w.winner)}"` : ' disabled') + ` title="${_esc(c.sub)}${can ? ' — 누르면 성과표를 이 기준으로 정렬' : ''}">` +
      `<div class="best-h"><span class="best-ic">${c.icon}</span>${c.title}</div>` +
      `<div class="best-name">${_esc(w.winner)}</div>` +
      `<div class="best-val">${fmt(c.key, w.value)} ${tag(w.winner)}</div>` +
      `<div class="best-sub">${_esc(c.sub)}</div>` +
      (gap ? `<div class="best-sub">${gap}</div>` : '') + robust(w.winner) + '</button>';
  });
  document.getElementById('best-cards').innerHTML = cards.join('');
  // 아래 한 줄들: 두 기간 배지 · 벤치마크를 이긴 전략 수 · 기간 불일치 경고.
  const foot = [];
  if (fr.sib) {
    const both = Object.keys(d.metrics_raw || {}).filter(n => !flow.has(n) && fr.here.has(n) && fr.sib.has(n));
    foot.push(both.length
      ? _L(`<span class="best-both">✅ ${hereLab}·${sibLab} <strong>두 기간 모두 효율선 위</strong>: ${both.map(n => `<strong>${_esc(n)}</strong>`).join(' · ')}</span> ` +
        `<span class="muted">— 닷컴 붕괴·금융위기가 들어가도 '같은 낙폭에 더 버는 전략이나 두 전략 조합'이 없었던 전략입니다. 한 기간의 1등은 그 기간을 다 보고 고른 값이라, 두 기간 모두 버틴 쪽이 더 믿을 만합니다.</span>`,
        `<span class="best-both">✅ ${hereLab} · ${sibLab} <strong>on the efficiency line in both periods</strong>: ${both.map(n => `<strong>${_esc(_tr(n))}</strong>`).join(' · ')}</span> ` +
        `<span class="muted">— even with the dot-com crash and the financial crisis included, no strategy (or mix of two) earned more at the same drawdown. A single period's winner is picked with hindsight, so one that holds up in both is more trustworthy.</span>`)
      : _L(`<span class="muted">${hereLab}·${sibLab} 두 기간 모두 효율선 위에 있는 전략은 없습니다 — 기간에 따라 좋은 전략이 바뀝니다.</span>`,
        `<span class="muted">No strategy is on the efficiency line in both ${hereLab} and ${sibLab} — the best strategy changes with the period.</span>`));
  }
  const bench = lump.filter(r => BENCH_RE.test(r.name) || groups[r.name] === '기준선');
  const cand = lump.filter(r => !bench.includes(r));
  if (bench.length && cand.length) {
    const beat = key => {
      const bb = bench.reduce((a, r) => { const v = _bestMetric(r, key, full); return v != null && (a == null || v > a.v) ? { r, v } : a; }, null);
      if (!bb) return null;
      const n = cand.filter(r => { const v = _bestMetric(r, key, full); return v != null && v > bb.v; }).length;
      return { bb, n };
    };
    const c = beat('CAGR'), s = beat('sharpe');
    if (c && s && IS_EN) foot.push(`📏 Versus the best benchmark: <strong>${c.n}/${cand.length} strategies have a higher return (CAGR)</strong>` +
      ` <span class="muted">(${_esc(_tr(c.bb.r.name))} ${_bestPct(c.bb.v)})</span> · <strong>${s.n}/${cand.length} have a higher Sharpe</strong>` +
      ` <span class="muted">(${_esc(_tr(s.bb.r.name))} ${s.bb.v.toFixed(2)})</span>` +
      (c.n === 0 && s.n === 0 ? ' — <strong>no strategy beat the benchmark</strong>. “No real edge” is a valid result too.' : ''));
    else if (c && s) foot.push(`📏 가장 좋은 벤치마크보다 <strong>수익(CAGR)이 높은 전략 ${c.n}/${cand.length}개</strong>` +
      ` <span class="muted">(${_esc(c.bb.r.name)} ${_bestPct(c.bb.v)})</span> · <strong>Sharpe 가 높은 전략 ${s.n}/${cand.length}개</strong>` +
      ` <span class="muted">(${_esc(s.bb.r.name)} ${s.bb.v.toFixed(2)})</span>` +
      (c.n === 0 && s.n === 0 ? ' — <strong>벤치마크를 이긴 전략이 없습니다</strong>. "별 우위 없음"도 유효한 결과입니다.' : ''));
  }
  const starts = lump.map(r => r.dates[0]).sort();
  if (starts.length && (new Date(starts[starts.length - 1]) - new Date(starts[0])) / 864e5 > 45)
    foot.push(`<span class="best-flag warn" style="display:inline-block">` + _L(`⚠️ 전략마다 시작일이 다릅니다(${starts[0]} ~ ${starts[starts.length - 1]}) — 기간이 다르면 수익·낙폭을 그대로 견주기 어렵습니다. 기간을 맞춰(위 날짜 선택) 다시 보세요.`,
      `⚠️ Strategies start on different dates (${starts[0]} ~ ${starts[starts.length - 1]}) — with different periods, returns and drawdowns are hard to compare directly. Align the period (date picker above) and look again.`) + '</span>');
  if (flow.size) { const fl = [...flow].filter(n => byName[n]).map(n => _esc(_tr(n))).join(' · ') || '—';
    foot.push(`<span class="muted">` + _L(`적립식 행(${fl})은 CAGR·낙폭으로 겨루지 않고 XIRR 카드에서만 비교합니다.`,
      `DCA rows (${fl}) are not ranked by CAGR or drawdown — they are compared only on the XIRR card.`) + '</span>'); }
  document.getElementById('best-foot').innerHTML = foot.map(x => `<span class="best-line">${x}</span>`).join('');
  document.getElementById('best-meta').textContent = (full ? _L('(전체 기간', '(full period') : _L('(선택한 구간', '(selected range')) + (L ? _L(' · 세전)', ' · pre-tax)') : ')');
  const host = document.getElementById('best-cards');
  if (!host.dataset.wired) {
    host.addEventListener('click', e => {
      const b = e.target.closest('button.best-card[data-col]'); if (!b) return;
      state.sort = { col: b.dataset.col, dir: -1 }; state._sortByCompare = false;
      state.bestFocus = b.dataset.name;
      // 초보자용은 핵심 열만 보인다(Calmar 등 없음) — 그 열로 정렬하려면 전문가용으로 올리고 알린다.
      if (!document.querySelector(`#metrics-table th[data-col="${CSS.escape(b.dataset.col)}"]`) && typeof applyLevel === 'function') {
        applyLevel('expert', true);
        setStatus(`'${b.dataset.col}' 열은 전문가용 성과표에 있습니다 — 모드를 전환했습니다.`);
      }
      render();
      const t = document.getElementById('metrics-table');
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    host.dataset.wired = '1';
  }
}

/** 점그래프 아래 한 줄: 효율선 위 전략 + 흐린 점이 '왜 아래인지' 예시(라오어·기준선 먼저, 최대 3개).
 *  fr = BEST.efficientFrontier(…, {unit: 100}). 이유는 넷 중 하나 — ① 선 위 한 전략이 덜 빠지고 더 벌었다
 *  ② 선 위 두 전략을 섞으면 같은 낙폭에서 더 번다(선 아래) ③ 수익이 사실상 같은데(0.5%p 미만) 더 빠진다(오른쪽 끝 너머)
 *  ④ 낙폭이 사실상 같은데 덜 번다(왼쪽 끝 앞). */
function _levdefFrontierNote(pts, fr, X, Y, lbl, L) {
  const el = document.getElementById('levdef-frontier-note'); if (!el) return;
  if (!pts.length) { el.innerHTML = ''; return; }
  const front = fr.set;
  const on = pts.filter(r => front.has(r.name)).sort((a, b) => X(a) - X(b));
  const pri = g => ({ '라오어': 0, '기준선': 1 }[g] ?? 2);
  const off = pts.filter(r => !front.has(r.name)).sort((a, b) => pri(L.groups[a.name]) - pri(L.groups[b.name]));
  const pp = v => v.toFixed(1);
  const nmL = r => _esc(_tr(lbl(r)));
  const ex = off.slice(0, 3).map(r => {
    const nm = `<strong>${nmL(r)}</strong>`;
    const by = on.find(q => X(q) <= X(r) && Y(q) >= Y(r));       // ① 낙폭이 가장 작은 '이긴' 전략
    if (by) return _L(`${nm} — <strong>${_esc(lbl(by))}</strong>보다 수익은 낮고(${pp(Y(r))}% vs ${pp(Y(by))}%) 낙폭은 큼(−${pp(X(r))}% vs −${pp(X(by))}%)`,
      `${nm} — lower return than <strong>${nmL(by)}</strong> (${pp(Y(r))}% vs ${pp(Y(by))}%) and a bigger drawdown (−${pp(X(r))}% vs −${pp(X(by))}%)`);
    const y = fr.at(X(r));
    const lo = on.filter(q => X(q) <= X(r)).pop(), hi = on.find(q => X(q) > X(r));
    if (y != null && lo && hi) return _L(`${nm} — 같은 낙폭(−${pp(X(r))}%)이면 <strong>${_esc(lbl(lo))}</strong>와 <strong>${_esc(lbl(hi))}</strong>를 섞어 ` +
      `연 ${pp(y)}% 이상(이 전략 ${pp(Y(r))}%)`,
      `${nm} — at the same drawdown (−${pp(X(r))}%), mixing <strong>${nmL(lo)}</strong> and <strong>${nmL(hi)}</strong> earns ` +
      `${pp(y)}% a year or more (this strategy ${pp(Y(r))}%)`);
    const last = on.length ? on[on.length - 1] : null;               // ③ 오른쪽 끝 너머
    if (last && X(r) > X(last)) return _L(`${nm} — <strong>${_esc(lbl(last))}</strong>와 수익은 거의 같은데(${pp(Y(r))}% vs ${pp(Y(last))}%) 낙폭이 큼(−${pp(X(r))}% vs −${pp(X(last))}%)`,
      `${nm} — about the same return as <strong>${nmL(last)}</strong> (${pp(Y(r))}% vs ${pp(Y(last))}%) but a bigger drawdown (−${pp(X(r))}% vs −${pp(X(last))}%)`);
    const first = on[0];                                             // ④ 왼쪽 끝 앞
    return first ? _L(`${nm} — <strong>${_esc(lbl(first))}</strong>와 낙폭은 거의 같은데(−${pp(X(r))}% vs −${pp(X(first))}%) 수익이 낮음(${pp(Y(r))}% vs ${pp(Y(first))}%)`,
      `${nm} — about the same drawdown as <strong>${nmL(first)}</strong> (−${pp(X(r))}% vs −${pp(X(first))}%) but a lower return (${pp(Y(r))}% vs ${pp(Y(first))}%)`) : '';
  }).filter(Boolean);
  el.innerHTML = IS_EN
    ? `<strong>Green dotted line = efficient frontier</strong> — the boundary wrapping the dots from the upper left. The bold dots (${on.map(nmL).join(' · ')}) form the boundary; ` +
      `faded dots are strategies where <strong>a single strategy on the line, or a mix of two, earns more at the same drawdown</strong> (return differences under 0.5 percentage points count as equal, keeping only the one that falls less).` +
      (ex.length ? ' E.g. ' + ex.join('; ') + '.' : '') +
      ' <span class="muted">Mixing = splitting money between two strategies and resetting to the same ratio daily — the line is the minimum you get that way. Which point on the line to pick depends on the drawdown you can bear (left = defense, right = return).</span>'
    : `<strong>초록 점선 = 효율선</strong> — 점들을 왼쪽 위에서 감싸는 경계입니다. 진한 점(${on.map(r => _esc(lbl(r))).join(' · ')})이 경계를 이루고, ` +
    `흐린 점은 <strong>선 위 전략 하나, 또는 둘을 섞은 조합이 같은 낙폭에서 더 버는</strong> 전략입니다(수익 차이 0.5%p 미만은 같다고 보고 덜 빠지는 쪽만 남김).` +
    (ex.length ? ' 예: ' + ex.join('; ') + '.' : '') +
    ' <span class="muted">섞는다 = 두 전략에 돈을 나눠 매일 같은 비율로 맞추기 — 선은 그렇게 했을 때의 최소치입니다. 선 위에서 무엇을 고를지는 견딜 수 있는 낙폭에 달렸습니다(왼쪽 = 방어, 오른쪽 = 수익).</span>';
}

// ---------------------------------------------------------------------------
// 거장 > 버핏의 알파 전용 패널(extras.guru — scripts/guru/buffett_alpha.py, 2026-12-05)
//   ① 회귀: 버크셔 초과수익을 CAPM · 4팩터 · 6팩터로 설명하면 알파가 남는가(전체 · 발표 전 · 발표 뒤)
//   ② 레시피: 2012년까지 추정한 6팩터 노출 · 변동성 맞춤 배수 · 시장 노출(배)
//   ③ 기여도: 연 산술평균 수익 = 무위험 + Σ 배수 × 노출 × 팩터 평균(미국 · 일본, 전체 · 2013~)
// 글자는 모두 여기서 _L(한, 영)으로 만든다(사전 불필요). 숫자는 데이터셋에서 — 매달 갱신돼도 문장이 맞는다.
// ---------------------------------------------------------------------------
const GURU_FACTORS = [['MKT', '시장', 'Market'], ['SMB', '소형', 'Size'], ['HML', '가치', 'Value'], ['UMD', '모멘텀', 'Momentum'],
  ['BAB', '저베타', 'Low beta (BAB)'], ['QMJ', '우량', 'Quality (QMJ)']];
// 거장 화면 공통 '이 거장은 무엇을 보나 — 퀀트로 읽기'(2026-12-05 사용자 요청: 거장마다 퀀트 입장에서 어떤 숫자를 중점적으로 보는지).
//   지표형(버핏 · 그레이엄 · 그린블라트 · 오닐 · 피오트로스키): 지표 | 계산 | 거장의 기준 · 왜 보나 + 팩터로 말하면 + 이 화면에서 쓴 것.
//   13F 거장: 방식 · 보는 것 · 13F 로 보이는 성향(이 화면 숫자) · 13F 에 안 보이는 것.
// 숫자 기준은 책 · 논문 원문(버핏 1989 주주 서한 · 『현명한 투자자』 14장 · 『주식시장을 이기는 작은 책』 · IBD CAN SLIM · Piotroski 2000).
const GURU_LENS = {
  buffett: {
    idea: ['훌륭한 사업을 적당한 가격에 사서 아주 오래 들고 간다 — "적당한 가격의 훌륭한 회사가 훌륭한 가격의 적당한 회사보다 훨씬 낫다"(1989 주주 서한).',
      'Buy wonderful businesses at sensible prices and hold them for a very long time — “far better to buy a wonderful company at a fair price than a fair company at a wonderful price” (1989 shareholder letter).'],
    rows: [
      [['자기자본이익률 (ROE)', 'Return on equity (ROE)'], ['순이익 ÷ 자기자본', 'net income ÷ shareholders’ equity'],
        ['높고 해마다 꾸준해야 한다(빚으로 부풀리지 않고). 경쟁자가 따라오지 못하는 \'해자\'의 흔적', 'high and steady year after year, without leaning on debt — the footprint of a “moat” competitors cannot cross']],
      [['이익 안정성 · 부채', 'Earnings stability · debt'], ['이익의 변동 · 부채 비율', 'swings in earnings · debt ratio'],
        ['이익이 꾸준하고 빚이 적은 회사 — 나쁜 해에도 버틴다', 'steady earnings and little debt — the business survives bad years']],
      [['가격 (PER · PBR)', 'Price (P/E · P/B)'], ['주가 ÷ 이익 · 주가 ÷ 장부가', 'price ÷ earnings · price ÷ book value'],
        ['훌륭한 회사라도 너무 비싸면 사지 않는다', 'even a great company is not bought at any price']],
      [['베타', 'Beta'], ['시장이 1% 움직일 때 주가가 움직이는 정도', 'how much the stock moves when the market moves 1%'],
        ['버크셔가 산 주식은 시장보다 덜 흔들렸다(논문의 발견)', 'Berkshire’s stocks swung less than the market (the paper’s finding)']],
      [['레버리지', 'Leverage'], ['자기 돈 대비 투자 금액', 'amount invested per dollar of own capital'],
        ['보험 플로트(보험료를 먼저 받고 보험금은 나중에 주는 돈)로 약 1.6배를 국채보다 싸게 빌렸다(논문 추정)', 'insurance float (premiums collected before claims are paid) let Berkshire borrow about 1.6× below T-bill rates (the paper’s estimate)']],
    ],
    factor: ['우량(QMJ — 수익성 · 성장 · 안전) + 저베타(BAB) + 가치(HML), 그리고 약 1.6배 레버리지', 'quality (QMJ — profitable, growing, safe) + low beta (BAB) + value (HML), plus about 1.6× leverage'],
  },
  graham: {
    idea: ['가격과 가치는 다르다. 내재가치보다 한참 싸게 사서 틀려도 덜 잃게 한다(안전마진). 시장(미스터 마켓)의 기분이 아니라 숫자를 본다.',
      'Price is not value. Buy well below intrinsic value so that being wrong costs little (the margin of safety), and follow the numbers, not Mr. Market’s mood.'],
    rows: [
      [['PER', 'P/E'], ['주가 ÷ 주당순이익(지난 3년 평균 이익)', 'price ÷ earnings per share (average of the past 3 years)'],
        ['15배 이하 — 방어적 투자자 기준', '15 or lower — the defensive-investor test']],
      [['PBR', 'P/B'], ['주가 ÷ 주당 장부가(순자산)', 'price ÷ book value (net assets) per share'],
        ['1.5배 이하. 단 PER × PBR ≤ 22.5 이면 허용(\'그레이엄 수\')', '1.5 or lower — or P/E × P/B ≤ 22.5 (the “Graham number”)']],
      [['재무 건전성', 'Financial strength'], ['유동비율(유동자산 ÷ 유동부채) · 장기부채', 'current ratio (current assets ÷ current liabilities) · long-term debt'],
        ['유동비율 2 이상, 장기부채 ≤ 순유동자산', 'current ratio of 2 or more; long-term debt no larger than net current assets']],
      [['이익 · 배당 이력', 'Earnings · dividend record'], ['지난 10년 이익 · 20년 배당', 'past 10 years of earnings · 20 years of dividends'],
        ['10년 내내 흑자, 20년 끊김 없는 배당, 10년간 주당이익 3분의 1 이상 성장', 'profits in each of 10 years, 20 years of unbroken dividends, per-share earnings up at least a third over 10 years']],
      [['순유동자산 (NCAV · 넷넷)', 'Net current assets (NCAV · net-net)'], ['유동자산 − 부채 총계', 'current assets − total liabilities'],
        ['공격적 투자자: 시가총액이 이것의 3분의 2보다 작으면 \'청산해도 남는\' 주식', 'enterprising investor: market cap below two-thirds of this — worth more liquidated than quoted']],
    ],
    factor: ['가치(HML — 싼 주식). 재무 건전성 · 이력 조건은 오늘날의 우량(Quality)에 가깝다', 'value (HML — cheap stocks); the strength and record tests are close to today’s quality factor'],
  },
  greenblatt: {
    idea: ['좋은 회사를 싸게 사라 — 숫자 두 개만 본다: 얼마나 좋은 사업인가(자본수익률)와 얼마나 싼가(이익수익률). 두 순위를 더해 위에서부터 산다.',
      'Buy good companies cheaply — only two numbers matter: how good the business is (return on capital) and how cheap it is (earnings yield). Add the two ranks and buy from the top.'],
    rows: [
      [['자본수익률 (ROC)', 'Return on capital (ROC)'], ['영업이익(EBIT) ÷ (순운전자본 + 순유형자산)', 'operating income (EBIT) ÷ (net working capital + net fixed assets)'],
        ['공장 · 재고에 묶인 돈 1원으로 얼마를 버나 — 높을수록 좋은 사업. ROE와 달리 부채 · 세율 차이를 걷어 낸다', 'what each dollar tied up in plants and inventory earns — higher means a better business; unlike ROE it strips out debt and tax differences']],
      [['이익수익률 (EY)', 'Earnings yield (EY)'], ['영업이익 ÷ 기업가치(EV = 시가총액 + 차입금 − 현금)', 'operating income ÷ enterprise value (EV = market cap + debt − cash)'],
        ['높을수록 싸다. PER을 뒤집어 부채 · 현금까지 넣은 것 — 빚 많은 회사가 PER로만 싸 보이는 함정을 막는다', 'higher means cheaper — P/E turned upside down with debt and cash added, so heavily indebted firms cannot look cheap on P/E alone']],
      [['뺀 업종', 'Excluded sectors'], ['금융 · 유틸리티', 'financials · utilities'],
        ['자본 구조가 달라 ROC · EV를 같은 잣대로 잴 수 없다', 'their capital structures make ROC and EV incomparable']],
      [['크기 · 개수', 'Size · number of stocks'], ['시가총액 하한 · 종목 수', 'minimum market cap · number of holdings'],
        ['시가총액 5천만 달러 이상에서 20~30종목, 2~3달마다 몇 종목씩 나눠 산다', '20–30 stocks above $50 million, bought a few at a time every 2–3 months']],
      [['보유 · 교체', 'Holding period'], ['1년', 'one year'],
        ['1년마다 교체(미국 세금: 손실 종목은 1년 직전, 이익 종목은 1년 직후 판다)', 'replace yearly (US taxes: sell losers just before a year, winners just after)']],
    ],
    factor: ['가치(Value) + 수익성(Quality) — 학계 말로는 Novy-Marx(2013)의 \'수익성 높은 싼 주식\'', 'value + profitability (quality) — in academic terms, Novy-Marx’s (2013) “profitable cheap stocks”'],
  },
  oneil: {
    idea: ['이미 오르기 시작한 주도주를 이익이 빠르게 늘 때 산다. 싸서가 아니라 강해서 산다 — 틀리면 7~8% 손실에서 바로 판다(CAN SLIM 일곱 글자).',
      'Buy the market leaders that are already rising while their earnings grow fast — bought for strength, not cheapness, and sold at a 7–8% loss if wrong (the seven letters of CAN SLIM).'],
    rows: [
      [['C 분기 이익', 'C — current earnings'], ['최근 분기 주당순이익(EPS), 전년 같은 분기 대비', 'latest quarter’s EPS versus the same quarter a year earlier'],
        ['25% 이상 증가(IBD 기준)', 'up 25% or more (IBD’s bar)']],
      [['A 연간 이익', 'A — annual earnings'], ['지난 3년 연간 EPS 성장 · ROE', 'annual EPS growth over 3 years · ROE'],
        ['해마다 25% 안팎 성장, ROE 17% 이상', 'around 25% a year, ROE of 17% or more']],
      [['N 새로운 것', 'N — new'], ['신제품 · 새 경영진 · 신고가', 'new products · new management · new highs'],
        ['바닥을 다진 뒤 신고가를 뚫을 때 산다', 'buy as the stock breaks out to new highs from a sound base']],
      [['S 수급', 'S — supply and demand'], ['거래량 · 유통 주식 수', 'trading volume · shares outstanding'],
        ['오를 때 거래량이 크게 늘어야 한다(큰손이 사고 있다는 뜻)', 'volume should surge on up days (big buyers are at work)']],
      [['L 주도주', 'L — leader'], ['상대강도(RS) — 지난 1년 수익률의 백분위', 'relative strength (RS) — percentile of the past year’s return'],
        ['80 이상, 업종 안 1~2등', '80 or higher, the top one or two in its industry']],
      [['I 기관', 'I — institutional sponsorship'], ['기관 보유 변화', 'change in institutional ownership'],
        ['실력 있는 기관이 늘려 가는 종목', 'held increasingly by capable institutions']],
      [['M 시장 방향', 'M — market direction'], ['지수 추세', 'trend of the major indexes'],
        ['상승장에서만 산다 — 주식 4개 중 3개는 시장을 따라간다', 'buy only in a confirmed uptrend — three of four stocks follow the market']],
    ],
    factor: ['모멘텀(가격) + 이익 모멘텀(실적 놀람)', 'momentum (price) + earnings momentum (earnings surprises)'],
  },
  piotroski: {
    idea: ['장부가보다 싼 주식은 대부분 이유가 있어서 싸다. 그 가운데 재무가 실제로 나아지고 있는 회사만 회계 숫자 9개로 골라낸다.',
      'Most stocks that trade below book value are cheap for a reason. Nine accounting signals pick out the few whose finances are actually improving.'],
    rows: [
      [['가격 (장부가 ÷ 시가총액)', 'Price (book-to-market)'], ['장부가 ÷ 시가총액', 'book value ÷ market cap'],
        ['가장 싼 20% 안에서만 고른다', 'pick only within the cheapest 20%']],
      [['수익성 4점', 'Profitability — 4 points'], ['순이익 > 0 · 영업현금흐름 > 0 · 총자산이익률(ROA) 증가 · 영업현금흐름 > 순이익', 'net income > 0 · operating cash flow > 0 · rising return on assets (ROA) · operating cash flow > net income'],
        ['돈을 벌고 있고, 그 이익이 현금으로 들어오는가(회계 이익 부풀리기 걸러냄)', 'is it making money, and is the profit arriving as cash (filters out accounting gloss)?']],
      [['재무 구조 3점', 'Financial structure — 3 points'], ['장기부채 비율 감소 · 유동비율 증가 · 신주 발행 없음', 'falling long-term debt ratio · rising current ratio · no new shares issued'],
        ['빚을 줄이고, 단기 지급 능력이 늘고, 주주 몫을 묽히지 않는가', 'is it cutting debt, gaining liquidity and not diluting shareholders?']],
      [['운영 효율 2점', 'Operating efficiency — 2 points'], ['매출총이익률 증가 · 자산회전율 증가', 'rising gross margin · rising asset turnover'],
        ['같은 자산으로 더 팔고, 더 남기는가', 'does the same asset base sell more and keep more?']],
      [['합계', 'Total'], ['0~9점', '0–9 points'], ['8~9점이면 산다(논문은 0~1점을 공매도까지)', 'buy at 8–9 (the paper also shorted 0–1)']],
    ],
    factor: ['가치(Value) + 재무 개선(우량의 변화) — 회계 숫자만으로 만드는 대표적인 퀀트 점수', 'value + improving fundamentals (change in quality) — the classic quant score built from accounting data alone'],
  },
};
// 13F 거장: 방식 · 보는 것 · 13F 에 안 보이는 것(공통 사실: 13F = 미국 상장 주식 · ADR · 일부 옵션의 분기 말 롱 포지션 — 현금 · 채권 · 해외 상장 · 공매도는 없다)
const GURU_CLONE_LENS = {
  buffett: [['이해할 수 있는 사업, 오래가는 경쟁우위(해자), 믿을 만한 경영진, 적당한 가격 — 사서 거의 팔지 않는다.', 'Businesses he understands, a durable edge (moat), trustworthy management, a sensible price — bought and rarely sold.'],
    ['ROE와 이익의 꾸준함, 낮은 부채, 자본을 적게 쓰고 현금을 많이 버는 구조, 이익 대비 가격', 'ROE and steady earnings, little debt, businesses that need little capital and throw off cash, price relative to earnings'],
    ['비상장 자회사(보험 · 철도 · 에너지), 현금 · 국채, 해외 상장 주식(일본 상사 등)', 'wholly owned subsidiaries (insurance, railroad, energy), cash and T-bills, foreign-listed shares (e.g. Japan’s trading houses)']],
  klarman: [['『안전마진』(1991)의 저자. 내재가치보다 크게 할인된 자산만 산다 — 남이 어쩔 수 없이 팔아야 하는 상황(파산 · 분할 · 부실채권)을 노린다.', 'Author of Margin of Safety (1991). Buys only assets at a deep discount to intrinsic value, hunting forced sellers (bankruptcies, spin-offs, distressed debt).'],
    ['보수적으로 잡은 자산가치 대비 할인율, 잃을 수 있는 크기, 가치가 드러날 계기(촉매)', 'discount to a conservatively estimated value, how much could be lost, and a catalyst that unlocks the value'],
    ['많을 때가 잦은 현금, 부실채권 · 비상장 투자 · 부동산', 'cash (often large), distressed debt, private deals and real estate']],
  ackman: [['단순하고 예측 가능하며 잉여현금흐름을 내는 대형 우량주 8~12개에 집중하고, 필요하면 경영 개선을 요구한다(행동주의).', 'Concentrates in 8–12 simple, predictable, free-cash-flow-generating large companies and pushes for changes when needed (activism).'],
    ['잉여현금흐름, 진입 장벽 · 가격 결정력, 적은 부채, 경영을 바꾸면 늘어날 가치', 'free cash flow, barriers to entry and pricing power, modest debt, value that better management could unlock'],
    ['신용부도스와프 · 금리 같은 헤지(2020 코로나 헤지가 유명), 해외 상장 주식', 'hedges such as credit default swaps and rates (the 2020 Covid hedge is famous), foreign-listed shares']],
  burry: [['남들이 외면한 소형 · 비인기 주식을 깊이 파는 역발상 가치투자. 2008 서브프라임 공매도로 유명하다.', 'Contrarian deep value in neglected, unloved small companies; famous for shorting subprime in 2008.'],
    ['잉여현금흐름 대비 기업가치(EV), 숨은 자산, 자사주 매입', 'enterprise value against free cash flow, hidden assets, share buybacks'],
    ['공매도, 풋 · 콜 옵션(13F에 나오지만 이 화면은 주식만 따라 샀다), 채권', 'short positions, puts and calls (reported in 13F, but this screen copies shares only), bonds']],
  lilu: [['찰리 멍거가 돈을 맡긴 가치투자자 — 극소수 종목에 집중해 아주 오래 들고 간다(미국 · 중국).', 'The value investor Charlie Munger entrusted with money — a handful of stocks held for a very long time (US and China).'],
    ['오래가는 경쟁우위, 정직한 경영진, 내재가치 대비 큰 할인', 'a lasting competitive edge, honest management, a wide discount to intrinsic value'],
    ['미국 밖 상장 주식(홍콩 · 중국 본토 등)', 'shares listed outside the US (Hong Kong, mainland China, etc.)']],
  tepper: [['부실채권에서 출발한 역발상 — 위기에 남들이 던질 때 크게 산다(2009 은행주). 거시 판단으로 주식 비중을 크게 늘리고 줄인다.', 'A contrarian who started in distressed debt — buys big when others dump in a crisis (bank stocks in 2009) and swings equity exposure on macro calls.'],
    ['정책(중앙은행 · 정부 지원)의 방향, 위기 때 지나친 할인, 경기 회복에 가장 크게 반응할 종목', 'the direction of policy (central bank, government support), crisis-level discounts, the stocks most geared to a recovery'],
    ['채권 · 부실채권, 해외 상장 주식, 현금', 'bonds and distressed debt, foreign-listed shares, cash']],
  druckenmiller: [['조지 소로스와 퀀텀 펀드를 운용한 매크로 투자자 — 위에서 아래로(유동성 · 금리 · 경기) 큰 흐름을 보고, 확신이 서면 크게 집중하고 틀리면 바로 바꾼다.', 'The macro investor who ran Soros’s Quantum Fund — reads the big picture top-down (liquidity, rates, the cycle), concentrates heavily when convinced and changes course fast when wrong.'],
    ['중앙은행 유동성, 이익 전망의 방향, 가격 추세', 'central-bank liquidity, the direction of earnings forecasts, price trends'],
    ['통화 · 채권 · 선물 포지션, 공매도', 'currency, bond and futures positions, short positions']],
  pabrai: [['『단도 투자자』(2007) — \'앞면이면 크게 따고 뒷면이면 조금 잃는\' 내기만 골라 소수에 집중한다. 좋은 아이디어는 다른 거장을 복제(클로닝)하라고 공개적으로 권한다.', 'The Dhandho Investor (2007) — “heads I win, tails I don’t lose much” bets, concentrated in a few names; openly recommends cloning other great investors.'],
    ['청산가치 · 자산 대비 하방, 낮은 PER, 단순한 사업', 'downside against liquidation or asset value, low P/E, simple businesses'],
    ['인도 등 미국 밖 상장 주식', 'shares listed outside the US, such as in India']],
};
// 화면마다 '이 화면에서 쓴 것'
const GURU_LENS_HERE = {
  buffett_alpha: ['종목을 직접 고르지 않는다. 위 숫자들을 팩터(롱숏 포트폴리오)로 바꿔 버크셔 수익을 나눠 보고, 그 노출만 따라 한 \'시스템 버핏\'을 만든다.',
    'No stocks are picked here: the numbers above are turned into factors (long-short portfolios) to split Berkshire’s return, and “Systematic Buffett” copies only those exposures.'],
  graham: ['PER · PBR 기준만 \'시장에서 가장 싼 30%\'로 근사했다 — 재무 건전성 · 이력 조건은 빠져 있다.', 'Only the P/E and P/B tests, approximated as “the cheapest 30% of the market” — the strength and record tests are left out.'],
  greenblatt: ['ROC · EY 대신 장부가 대비 가격과 영업수익성으로 근사했다(학계 정렬 포트폴리오). 책의 숫자 그대로는 \'책 규칙 그대로\' 화면에 있다.', 'ROC and EY are approximated with book-to-market and operating profitability (academic sorted portfolios); the book’s exact numbers are on the “Book rules as written” screen.'],
  oneil: ['L(상대강도)만 떼어 냈다 — 지난 12개월 수익률(최근 1개월 제외) 상위 30% 대형주. 이익 성장 · 신고가 · 손절 규칙은 없다.', 'Only L (relative strength) — the top 30% of large caps by the past 12-month return (skipping the latest month); no earnings-growth, new-high or stop-loss rules.'],
  book_magic: ['책의 두 숫자(ROC · EY)를 SEC 사업보고서로 그대로 계산했다(그 시점 S&P 500 안).', 'The book’s two numbers (ROC and EY) computed as written from SEC annual reports (within the S&P 500 of each date).'],
  book_fscore: ['9개 신호를 SEC 사업보고서로 그대로 계산했다(그 시점 S&P 500 안).', 'All nine signals computed as written from SEC annual reports (within the S&P 500 of each date).'],
  book_ncav: ['순유동자산 기준을 SEC 사업보고서로 그대로 계산했다(그 시점 S&P 500 안).', 'The net-current-asset test computed as written from SEC annual reports (within the S&P 500 of each date).'],
  clone: ['고르는 방식을 흉내 내지 않는다 — 거장이 실제로 산 결과(13F)를 공개 다음 날 그대로 따라 산다.', 'The selection method is not imitated — the investor’s actual reported holdings (13F) are copied the day after they become public.'],
};
function renderGuruLens(G) {
  const $ = id => document.getElementById(id);
  const h = $('guru-lens-h'), tb = $('guru-lens'), nt = $('guru-lens-note');
  if (!h || !tb || !nt) return;
  const L2 = a => _esc(_L(a[0], a[1]));
  const fin = v => v != null && isFinite(v);
  const pct = v => (fin(v) ? Math.round(v * 100) + '%' : '—');
  h.innerHTML = _L('이 거장은 무엇을 보나 — 퀀트로 읽기', 'What this guru looks at — a quant’s reading');
  if (G.kind === 'clone') {
    const C = GURU_CLONE_LENS[G.guru];
    if (!C) { [h, tb, nt].forEach(el => { el.innerHTML = ''; }); return; }
    const k1 = _L('항목', 'Item'), k2 = _L('내용', 'What it means');
    const row = (a, v) => `<tr><td class="name" data-label="${k1}">${a}</td><td class="lens-txt" data-label="${k2}">${v}</td></tr>`;
    tb.innerHTML = `<thead><tr><th class="name">${k1}</th><th class="lens-txt">${k2}</th></tr></thead><tbody>` +
      row(_L('방식', 'Approach'), L2(C[0])) + row(_L('보는 것', 'Looks at'), L2(C[1])) +
      row(_L('13F로 보이는 성향', 'Profile in the 13F'), (fin(G.top_share) && G.top_share >= 0.995
        ? _L(`보고한 종목이 거의 늘 ${G.top_n}개 이하 — 아주 집중`, `almost always ${G.top_n} or fewer holdings — highly concentrated`)
        : _L(`상위 ${G.top_n}종목이 보고 금액의 평균 ${pct(G.top_share)}(높을수록 집중)`, `top ${G.top_n} holdings ≈ ${pct(G.top_share)} of reported value on average (higher = more concentrated)`)) +
        _L(` · 따라 사기 회전율 연 ${pct(G.turnover)}(이 화면 계산)`, ` · copy turnover ${pct(G.turnover)} a year (computed on this screen)`)) +
      row(_L('13F에 안 보이는 것', 'Not in the 13F'), L2(C[2])) + '</tbody>';
    nt.innerHTML = `<strong>${_L('이 화면에서', 'On this screen')}</strong> — ${L2(GURU_LENS_HERE.clone)}`;
    return;
  }
  const key = G.kind === 'buffett_alpha' ? 'buffett' : G.kind === 'factor' ? G.guru
    : G.kind === 'book' ? ({ magic: 'greenblatt', fscore: 'piotroski', ncav: 'graham' }[G.rule]) : null;
  const I = GURU_LENS[key];
  const here = GURU_LENS_HERE[G.kind === 'buffett_alpha' ? 'buffett_alpha' : G.kind === 'book' ? `book_${G.rule}` : key];
  if (!I) { [h, tb, nt].forEach(el => { el.innerHTML = ''; }); return; }
  const c1 = _L('지표', 'Metric'), c2 = _L('계산', 'How it is computed'), c3 = _L('거장의 기준 · 왜 보나', 'The guru’s bar · why it matters');
  tb.innerHTML = `<thead><tr><th class="name">${c1}</th><th class="lens-txt">${c2}</th><th class="lens-txt">${c3}</th></tr></thead><tbody>` +
    I.rows.map(([a, b, c]) => `<tr><td class="name" data-label="${c1}">${L2(a)}</td><td class="lens-txt" data-label="${c2}">${L2(b)}</td><td class="lens-txt" data-label="${c3}">${L2(c)}</td></tr>`).join('') +
    '</tbody>';
  nt.innerHTML = `<strong>${_L('철학', 'Philosophy')}</strong> — ${L2(I.idea)} <strong>${_L('팩터로 말하면', 'In factor terms')}</strong> — ${L2(I.factor)}.` +
    (here ? ` <strong>${_L('이 화면에서', 'On this screen')}</strong> — ${L2(here)}` : '');
}
function renderGuru() {
  const sec = document.getElementById('guru-section'); if (!sec) return;
  const d = state.data, G = d && d.guru;
  if (!G || !['buffett_alpha', 'factor', 'clone', 'book'].includes(G.kind)) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  renderGuruLens(G);
  ['guru-contrib-h', 'guru-contrib'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = ['factor', 'book'].includes(G.kind) ? 'none' : ''; });
  if (G.kind === 'factor') { renderGuruFactor(d, G); return; }
  if (G.kind === 'clone') { renderGuruClone(d, G); return; }
  if (G.kind === 'book') { renderGuruBook(d, G); return; }
  const fin = v => v != null && isFinite(v);
  // 반올림하면 0 인 음수는 부호를 떼고(−0.0% 방지) 음수 기호는 '−'(U+2212)
  const sg = (v, k, plus) => { const a = Math.abs(v).toFixed(k); return (+a === 0 ? (plus ? '±' : '') : v < 0 ? '−' : plus ? '+' : '') + a; };
  const pct = (v, k = 1) => (fin(v) ? sg(v * 100, k) + '%' : '—');
  const pp = v => (fin(v) ? sg(v * 100, 1, true) + (IS_EN ? ' pp' : '%p') : '—');
  const num = (v, k = 2) => (fin(v) ? sg(v, k) : '—');
  const L = fin(G.lev) ? G.lev.toFixed(1) : '1.7';
  const R = G.recipe || {}, B = R.beta || {}, C = G.contrib || {};
  const reg = (p, m) => (G.regression || []).find(r => r.period === p && r.model === m) || {};
  const raw = d.metrics_raw || {};
  const find = re => Object.keys(raw).find(n => re.test(n));
  const cagr = n => (n && raw[n] ? raw[n].CAGR : null), mdd = n => (n && raw[n] ? raw[n].mdd : null);
  const nSys = find(/^시스템 버핏/), nLev = find(/배 \(레버리지만\)$/), nBrk = find(/^버크셔/);
  const nMkt = find(/^(미국|일본) 시장( \(달러\))?$/);
  const set = G.set;
  const $ = id => document.getElementById(id);

  $('guru-title').innerHTML = _L('버핏의 알파 — 논문 재현', "Buffett's Alpha — replicating the paper") +
    ` <span class="muted">(${_esc(_L('Frazzini · Kabiller · Pedersen, 2018 · AQR 팩터 · 미 달러', 'Frazzini · Kabiller · Pedersen, 2018 · AQR factors · USD'))})</span>`;

  // 읽는 법(이 화면의 결론 한 문단) — 숫자는 데이터에서
  const f6 = reg('full', 'ff6'), c1 = reg('full', 'capm'), p6 = reg('post', 'ff6'), cu = C.us_post || {}, cj = C.jp_full || {};
  let intro;
  if (set === 'buffett_post2013') {
    intro = _L(
      `논문이 나온 뒤(2013~) 버크셔 자신의 알파는 어느 모형으로도 0에 가깝습니다(6팩터 ${pct(p6.alpha)}, t ${num(p6.t, 1)}). ` +
      `그런데 <strong>2012년까지의 정보만으로 만든 레시피</strong>는 같은 기간 연 ${pct(cagr(nSys))}로, 시장 ${L}배 레버리지(연 ${pct(cagr(nLev))})를 앞섰습니다. ` +
      `차이는 주로 저베타(${pp(cu.BAB)}) · 우량(${pp(cu.QMJ)}) 기여입니다. 거장의 <strong>방식</strong>은 살아 있고 버크셔라는 <strong>그릇</strong>이 커졌다고 읽을 수 있습니다.`,
      `After the paper came out (2013~), Berkshire’s own alpha is close to zero under every model (6-factor ${pct(p6.alpha)}, t ${num(p6.t, 1)}). ` +
      `Yet the <strong>recipe built only from information up to 2012</strong> earned ${pct(cagr(nSys))} a year over the same stretch, ahead of ${L}× market leverage (${pct(cagr(nLev))} a year). ` +
      `The gap comes mainly from low beta (${pp(cu.BAB)}) and quality (${pp(cu.QMJ)}). The <strong>method</strong> still works; Berkshire, the <strong>vehicle</strong>, simply grew too big.`);
  } else if (set === 'buffett_japan') {
    intro = _L(
      `일본 시장은 이 기간 달러 기준 연 ${pct(cagr(nMkt))}에 그쳐, 시장 ${L}배 레버리지만 쓰면 오히려 연 ${pct(cagr(nLev))}로 낮아졌습니다(최대 낙폭 ${pct(mdd(nLev))}). ` +
      `오른 게 적은 시장에서 변동성만 키운 결과입니다. 같은 레버리지에 미국 레시피의 <strong>종목 고르는 방식</strong>을 더하면 연 ${pct(cagr(nSys))} — ` +
      `가치 ${pp(cj.HML)} · 우량 ${pp(cj.QMJ)} · 저베타 ${pp(cj.BAB)} 기여가 일을 했습니다.`,
      `The Japanese market returned only ${pct(cagr(nMkt))} a year in USD over this period, so ${L}× market leverage alone actually lowered it to ${pct(cagr(nLev))} a year (max drawdown ${pct(mdd(nLev))}) — ` +
      `more volatility in a market that barely rose. Adding the US recipe’s <strong>way of picking stocks</strong> to the same leverage gives ${pct(cagr(nSys))} a year — ` +
      `value ${pp(cj.HML)}, quality ${pp(cj.QMJ)} and low beta ${pp(cj.BAB)} did the work.`);
  } else {
    intro = _L(
      `버크셔의 초과수익을 시장 하나로 설명하면(CAPM) 연 ${pct(c1.alpha)}의 알파가 남지만, 저베타 · 우량을 더한 6팩터로 설명하면 <strong>${pct(f6.alpha)}(t ${num(f6.t, 1)})</strong>로 줄어듭니다. ` +
      `t가 2보다 작으면 우연과 구별되지 않습니다. 버핏 성과의 대부분은 <strong>덜 흔들리는 우량주를 싸게 사서 약 ${num(R.mkt_exposure, 1)}배 레버리지로 들고 간 것</strong>으로 설명된다는 것이 논문의 결론입니다. ` +
      `'시스템 버핏'(연 ${pct(cagr(nSys))})은 그 노출만 따라 한 이론 포트폴리오로, 전체 기간 노출을 써서 미래 정보가 들어 있습니다 — 판단은 '발표 뒤 검증' 화면으로 하세요.`,
      `Explaining Berkshire’s excess return with the market alone (CAPM) leaves ${pct(c1.alpha)} a year of alpha, but a 6-factor model that adds low beta and quality shrinks it to <strong>${pct(f6.alpha)} (t ${num(f6.t, 1)})</strong>. ` +
      `With t below 2 it cannot be told apart from luck. The paper’s conclusion: most of Buffett’s record is explained by <strong>buying cheap, safe, high-quality stocks and holding them with about ${num(R.mkt_exposure, 1)}× leverage</strong>. ` +
      `“Systematic Buffett” (${pct(cagr(nSys))} a year) copies only those exposures; it uses full-period exposures, so it contains future information — judge it on the “out-of-sample” screen.`);
  }
  $('guru-intro').innerHTML = intro;

  // ① 회귀
  const PER = [['full', '전체', 'Full period'], ['pre', '발표 전 (~2012)', 'Before publication (~2012)'], ['post', '발표 뒤 (2013~)', 'After publication (2013~)']];
  const MOD = [['capm', 'CAPM'], ['ff4', _L('4팩터', '4-factor')], ['ff6', _L('6팩터 (+저베타 · 우량)', '6-factor (+low beta · quality)')]];
  $('guru-reg-h').innerHTML = _L('① 알파가 남을까 — 버크셔 초과수익을 팩터로 설명', '① Is there alpha left? — explaining Berkshire’s excess return with factors') +
    ` <span class="muted">(${_esc(_L('연 알파 · 괄호 안 t값 · |t| ≥ 2 굵게', 'annual alpha · t-stat in brackets · bold if |t| ≥ 2'))})</span>`;
  const aCell = r => (fin(r.alpha) ? `<span${Math.abs(r.t) >= 2 ? ' style="font-weight:700"' : ''}>${pct(r.alpha)}</span> <span class="muted">(t ${num(r.t, 1)})</span>` : '—');
  $('guru-reg').innerHTML = `<thead><tr><th class="name">${_L('기간', 'Period')}</th><th>${_L('개월', 'Months')}</th>` +
    MOD.map(([, lab]) => `<th>${_esc(lab)}</th>`).join('') +
    `<th>${_L('6팩터 저베타 · 우량 노출', '6-factor low-beta · quality loading')}</th></tr></thead><tbody>` +
    PER.map(([k, ko, en]) => { const r6 = reg(k, 'ff6');
      const hl = (set === 'buffett_post2013' && k === 'post') || (set === 'buffett_us' && k === 'full');
      return `<tr${hl ? ' class="active-row"' : ''}><td class="name">${hl ? `<strong>${_L(ko, en)}</strong>` : _L(ko, en)}</td><td>${reg(k, 'capm').months || '—'}</td>` +
        MOD.map(([m]) => `<td>${aCell(reg(k, m))}</td>`).join('') + `<td>${num(r6.bab)} · ${num(r6.qmj)}</td></tr>`; }).join('') + '</tbody>';

  // ② 레시피
  $('guru-recipe-h').innerHTML = _L('② 버핏 레시피 — 2012년까지 추정한 팩터 노출', '② The Buffett recipe — factor loadings estimated through 2012') +
    ` <span class="muted">(${_esc(_L('표본 밖 · 일본 화면이 이 숫자를 고정해 쓴다', 'the out-of-sample and Japan screens use these fixed numbers'))})</span>`;
  $('guru-recipe').innerHTML = `<thead><tr>` + GURU_FACTORS.map(([, ko, en]) => `<th>${_esc(_L(ko, en))}</th>`).join('') +
    `<th>${_L('변동성 맞춤 배수', 'Volatility scale')}</th><th>${_L('시장 노출', 'Market exposure')}</th></tr></thead><tbody><tr>` +
    GURU_FACTORS.map(([k]) => `<td>${num(B[k])}</td>`).join('') + `<td>${num(R.scale)}</td><td>${num(R.mkt_exposure)}${_L('배', '×')}</td></tr></tbody>`;

  // ③ 기여도
  const SEG = [['us_full', '미국 전체 (표본 안 레시피)', 'US, full period (in-sample recipe)'], ['us_post', '미국 2013~ (표본 밖)', 'US 2013~ (out-of-sample)'],
    ['jp_full', '일본 전체', 'Japan, full period'], ['jp_post', '일본 2013~', 'Japan 2013~']];
  const mine = { buffett_us: ['us_full'], buffett_post2013: ['us_post'], buffett_japan: ['jp_full', 'jp_post'] }[set] || [];
  $('guru-contrib-h').innerHTML = _L('③ 어디서 벌었나 — 연 수익을 팩터별로 나누면', '③ Where did the return come from? — annual return split by factor') +
    ` <span class="muted">(${_esc(_L('산술평균 기여 = 배수 × 노출 × 팩터 평균 · 지금 화면 줄 강조', 'arithmetic-mean contribution = scale × loading × factor mean · this screen’s rows highlighted'))})</span>`;
  $('guru-contrib').innerHTML = `<thead><tr><th class="name">${_L('구간', 'Segment')}</th><th>${_L('무위험', 'Risk-free')}</th>` +
    GURU_FACTORS.map(([, ko, en]) => `<th>${_esc(_L(ko, en))}</th>`).join('') + `<th>${_L('합계', 'Total')}</th></tr></thead><tbody>` +
    SEG.filter(([k]) => C[k]).map(([k, ko, en]) => `<tr${mine.includes(k) ? ' class="active-row"' : ''}><td class="name">${mine.includes(k) ? `<strong>${_L(ko, en)}</strong>` : _L(ko, en)}</td><td>${pp(C[k].RF)}</td>` +
      GURU_FACTORS.map(([f]) => `<td>${pp(C[k][f])}</td>`).join('') + `<td><strong>${pp(C[k].SUM)}</strong></td></tr>`).join('') + '</tbody>';

  $('guru-note').innerHTML = _L(
    '<strong>한계</strong> — 팩터는 공매도를 포함한 <strong>롱숏</strong> 포트폴리오이고 거래 · 차입 비용이 빠진 <strong>이론값</strong>이라 개인이 그대로 살 수 없습니다' +
    '(버크셔는 보험 플로트로 국채보다 싸게 빌렸습니다). 같은 변동성인데도 낙폭은 버크셔보다 깊습니다. 국가별 수익은 <strong>미 달러 기준</strong>입니다(원화 투자자 수익과 다름). ' +
    `출처: ${_esc(G.source || '')}.`,
    '<strong>Limits</strong> — the factors are <strong>long-short</strong> portfolios (including short selling) with no trading or borrowing costs, so they are <strong>theoretical</strong> and cannot be bought as-is ' +
    '(Berkshire borrowed below T-bill rates through insurance float). Drawdowns are deeper than Berkshire’s at the same volatility. Country returns are <strong>in USD</strong> (not what a KRW investor earns). ' +
    `Source: ${_esc(G.source || '')}.`);
}

// 거장 > 정렬 포트폴리오 화면(extras.guru.kind = 'factor' — scripts/guru/factor_gurus.py, 2026-12-05):
//   읽는 법(숫자는 데이터에서) · ① 시대별 성적표(10년 단위 연복리) · ② 발표 전 · 뒤 · 규칙 근사와 한계.
const GURU_FACTOR_INFO = {
  graham: { t: ['그레이엄 — 싼 주식을 사라', 'Graham — buy cheap stocks'], pub: ['Fama · French 논문(1992)', 'the Fama–French paper (1992)'],
    rule: ['상장 주식을 해마다 PBR(주가 ÷ 장부가) · PER(주가 ÷ 이익) 순으로 줄 세워 가장 싼 30%를 시가총액 비중으로 1년 들고 간다(미국은 6월 말, 일본은 12월 말에 교체). ' +
      '그레이엄의 방어적 투자자 기준(PER 15배 · PBR 1.5배 이하)을 숫자 기준 대신 \'시장에서 가장 싼 쪽\'으로 바꾼 근사다.',
      'Each year, listed stocks are ranked by P/B and P/E and the cheapest 30% are held for a year at market-cap weights (rebalanced at end-June in the US, end-December in Japan). ' +
      'It approximates Graham’s defensive-investor tests (P/E ≤ 15, P/B ≤ 1.5) with “the cheapest part of the market” instead of fixed cut-offs.'],
    src: 'Graham & Dodd (1934); Graham (1949); Fama & French (1992, Journal of Finance)' },
  greenblatt: { t: ['그린블라트 — 좋은 회사를 싸게 사라', 'Greenblatt — buy good companies cheaply'], pub: ['책 『주식시장을 이기는 작은 책』(2005)', 'the book The Little Book That Beats the Market (2005)'],
    rule: ['대형주(시가총액 상위 절반)를 해마다 6월 말 장부가 대비 가격(BM)과 영업수익성(영업이익 ÷ 자본)으로 4등분씩 나눠, 싼 쪽 절반이면서 수익성 높은 쪽 절반인 4칸을 시가총액 비중으로 묶는다. ' +
      '마법공식의 이익수익률(EBIT ÷ EV) · 자본수익률(ROC) 순위 합계를 BM · 영업수익성으로 근사한 것이라 종목이 책과 같지 않다(책은 20~30종목, 여기는 대략 50~80종목).',
      'Each June, large caps (the top half by market cap) are split into quartiles by book-to-market and operating profitability, and the four cells that are both in the cheaper half and the more profitable half are combined at market-cap weights. ' +
      'It approximates the magic formula’s combined rank of earnings yield (EBIT/EV) and return on capital with B/M and operating profitability, so the holdings differ from the book (20–30 stocks there, roughly 50–80 here).'],
    src: 'Greenblatt (2005); Novy-Marx (2013, Journal of Financial Economics); Fama & French (2015)' },
  oneil: { t: ['오닐 — 강한 주식을 사라', 'O’Neil — buy the leaders'], pub: ['Jegadeesh · Titman 논문(1993)', 'the Jegadeesh–Titman paper (1993)'],
    rule: ['대형주(시가총액 상위 절반)를 매달 지난 12개월 수익률(가장 최근 1개월 제외)로 줄 세워 가장 강한 30%를 시가총액 비중으로 들고 가고 매달 바꾼다. ' +
      'CAN SLIM의 L(주도주 — 상대강도 상위)만 떼어 낸 근사로, 이익 성장(C · A) · 신고가 돌파 · 손절 규칙은 들어 있지 않다. 매달 교체라 회전율이 높아 실제로는 거래비용이 수익을 꽤 깎는다.',
      'Each month, large caps (the top half by market cap) are ranked by the past 12-month return (skipping the most recent month) and the strongest 30% are held at market-cap weights, replaced monthly. ' +
      'It isolates only the L (leader — high relative strength) of CAN SLIM; earnings growth (C · A), new-high breakouts and stop-loss rules are not included. Monthly turnover is high, so trading costs would cut real returns noticeably.'],
    src: 'O’Neil (1988); Jegadeesh & Titman (1993, Journal of Finance); Asness (2011, “Momentum in Japan”)' },
};
function renderGuruFactor(d, G) {
  const I = GURU_FACTOR_INFO[G.guru] || GURU_FACTOR_INFO.graham;
  const fin = v => v != null && isFinite(v);
  const sg = (v, k, plus) => { const a = Math.abs(v).toFixed(k); return (+a === 0 ? (plus ? '±' : '') : v < 0 ? '−' : plus ? '+' : '') + a; };
  const pct = (v, k = 1) => (fin(v) ? sg(v * 100, k) + '%' : '—');
  const pp = v => (fin(v) ? sg(v * 100, 1, true) + (IS_EN ? ' pp' : '%p') : '—');
  const $ = id => document.getElementById(id);
  const L2 = a => _L(a[0], a[1]);
  const jp = G.market === 'japan';
  const names = Object.keys(G.full || {});
  const nm = n => _esc(_tr(n));
  const main = G.main, mk = G.mkt, F = G.full || {};
  const pre = (G.split || []).find(x => x.part === 'pre'), post = (G.split || []).find(x => x.part === 'post');
  const dlt = x => (x && fin(x.cagr[main]) && fin(x.cagr[mk]) ? x.cagr[main] - x.cagr[mk] : null);
  const lag = G.lag;

  $('guru-title').innerHTML = _esc(L2(I.t)) +
    ` <span class="muted">(${_esc(_L(jp ? '일본 · Ken French 데이터 · 미 달러' : '미국 · Ken French 데이터 · 미 달러', jp ? 'Japan · Ken French data · USD' : 'US · Ken French data · USD'))})</span>`;
  const lagTxt = lag ? _L(
    `시장보다 뒤처진 가장 긴 구간은 <strong>${lag.start} ~ ${lag.end} (${lag.years}년${lag.recovered ? '' : ', 아직 회복 전'})</strong>이고, 그동안 시장 대비 ${pct(lag.rel_mdd, 0)}까지 밀렸습니다. ` +
    '같은 전략도 이렇게 오래 지는 시기를 견뎌야 했습니다.',
    `The longest stretch behind the market ran <strong>${lag.start} ~ ${lag.end} (${lag.years} years${lag.recovered ? '' : ', not yet recovered'})</strong>, falling as far as ${pct(lag.rel_mdd, 0)} relative to the market. ` +
    'Even a winning idea had to sit through losing spells this long.') : '';
  $('guru-intro').innerHTML = _L(
    `<strong>${nm(main)}</strong>: 전체 기간 연 ${pct(F[main])} — ${nm(mk)} 연 ${pct(F[mk])}보다 해마다 ${pp(fin(F[main]) && fin(F[mk]) ? F[main] - F[mk] : null)}. ` +
    `${_esc(I.pub[0])} 전에는 ${pp(dlt(pre))}, 그 뒤에는 ${pp(dlt(post))}입니다(널리 알려지면 줄어드는지). ` +
    `시장을 이긴 달은 ${pct(G.win_months, 0)}. ` + lagTxt,
    `<strong>${nm(main)}</strong>: ${pct(F[main])} a year over the full period — ${pp(fin(F[main]) && fin(F[mk]) ? F[main] - F[mk] : null)} a year versus the ${nm(mk)} (${pct(F[mk])}). ` +
    `Before ${_esc(I.pub[1])} the edge was ${pp(dlt(pre))}; after it, ${pp(dlt(post))} (does it shrink once it is widely known?). ` +
    `It beat the market in ${pct(G.win_months, 0)} of months. ` + lagTxt);

  // ① 시대별 성적표
  $('guru-reg-h').innerHTML = _L('① 시대별 성적표 — 10년 단위 연복리', '① Decade by decade — annual compound return') +
    ` <span class="muted">(${_esc(_L('대표 전략이 시장을 이긴 10년은 굵게 · 일부만 있는 10년은 개월 수 표시', 'decades where the lead strategy beat the market in bold · partial decades show months'))})</span>`;
  const decLab = x => (IS_EN ? `${x.decade}s` : `${x.decade}년대`) + (x.months < 120 ? ` <span class="muted">(${x.months}${_L('개월', ' mo')})</span>` : '');
  $('guru-reg').innerHTML = `<thead><tr><th class="name">${_L('시대', 'Decade')}</th>` + names.map(n => `<th>${nm(n)}</th>`).join('') +
    `<th>${_L('대표 − 시장', 'Lead − market')}</th></tr></thead><tbody>` +
    (G.decades || []).map(x => { const c = x.cagr, win = fin(c[main]) && fin(c[mk]) && c[main] > c[mk];
      return `<tr><td class="name">${decLab(x)}</td>` + names.map(n => `<td>${n === main && win ? `<strong>${pct(c[n])}</strong>` : pct(c[n])}</td>`).join('') +
        `<td>${pp(fin(c[main]) && fin(c[mk]) ? c[main] - c[mk] : null)}</td></tr>`; }).join('') + '</tbody>';

  // ② 발표 전 · 뒤
  $('guru-recipe-h').innerHTML = _L(`② ${I.pub[0]} 전 · 뒤`, `② Before and after ${I.pub[1]}`) +
    ` <span class="muted">(${_esc(_L('학술지에 실린 전략은 발표 뒤 평균 수익이 약 58% 줄었다 — McLean · Pontiff, 2016', 'strategies published in journals lost about 58% of their average return afterwards — McLean & Pontiff, 2016'))})</span>`;
  $('guru-recipe').innerHTML = `<thead><tr><th class="name">${_L('구간', 'Period')}</th>` + names.map(n => `<th>${nm(n)}</th>`).join('') +
    `<th>${_L('대표 − 시장', 'Lead − market')}</th></tr></thead><tbody>` +
    (G.split || []).map(x => `<tr><td class="name">${x.part === 'pre' ? _L('발표 전', 'Before') : _L('발표 뒤', 'After')} <span class="muted">(${x.start} ~ ${x.end})</span></td>` +
      names.map(n => `<td>${pct(x.cagr[n])}</td>`).join('') + `<td><strong>${pp(dlt(x))}</strong></td></tr>`).join('') + '</tbody>';

  $('guru-note').innerHTML = _L(
    `<strong>규칙(근사)</strong> — ${_esc(I.rule[0])} ` +
    '<strong>한계</strong> — 학계가 기준대로 고른 주식 묶음(공매도 없이 사기만 함)이라 책의 규칙과 같지 않습니다. 상장폐지 종목까지 들어 있어 생존편향은 없지만, ' +
    `거래비용 · 세금 전이고 미 달러 기준입니다${jp && G.guru === 'graham' ? '(일본 PBR · PER 자료는 1년에 한 번 갱신)' : ''}. 출처: ${_esc(I.src)}; ${_esc(G.source || '')}.`,
    `<strong>Rule (approximation)</strong> — ${_esc(I.rule[1])} ` +
    '<strong>Limits</strong> — these are academic stock groupings (long only, no short selling), not the book’s exact rules. Delisted stocks are included, so there is no survivorship bias, ' +
    `but returns are before trading costs and taxes and in USD${jp && G.guru === 'graham' ? ' (the Japan P/B · P/E data are updated once a year)' : ''}. Sources: ${_esc(I.src)}; ${_esc(G.source || '')}.`);
}

// 거장 > 13F 따라 사기(extras.guru.kind = 'clone' — scripts/guru/clone_13f.py, 2026-12-05):
//   읽는 법 · ① 해마다 수익률(+ 가격 있는 비중) · ② 가격이 없어 뺀 큰 종목 · ③ 가장 최근 보고서 상위 종목 · 규칙과 한계.
const GURU_CLONE_NAME = {
  buffett: ['워런 버핏', 'Warren Buffett'], klarman: ['세스 클라만', 'Seth Klarman'], ackman: ['빌 애크먼', 'Bill Ackman'],
  burry: ['마이클 버리', 'Michael Burry'], lilu: ['리루', 'Li Lu'], tepper: ['데이비드 테퍼', 'David Tepper'],
  druckenmiller: ['스탠리 드러켄밀러', 'Stanley Druckenmiller'], pabrai: ['모니시 파브라이', 'Mohnish Pabrai'],
};
function renderGuruClone(d, G) {
  const fin = v => v != null && isFinite(v);
  const sg = (v, k, plus) => { const a = Math.abs(v).toFixed(k); return (+a === 0 ? (plus ? '±' : '') : v < 0 ? '−' : plus ? '+' : '') + a; };
  const pct = (v, k = 1) => (fin(v) ? sg(v * 100, k) + '%' : '—');
  const pp = v => (fin(v) ? sg(v * 100, 1, true) + (IS_EN ? ' pp' : '%p') : '—');
  const $ = id => document.getElementById(id);
  const who = GURU_CLONE_NAME[G.guru] || [G.guru, G.guru];
  const firm = _tr(G.firm || '');
  const nm = n => _esc(_tr(n));
  const main = G.main, hs = G.hindsight, mk = G.mkt, fund = G.fund, F = G.full || {};
  const names = [main, hs, mk].concat(fund ? [fund] : []);
  const C = G.coverage || {};
  const diff = (a, b) => (fin(a) && fin(b) ? a - b : null);

  $('guru-title').innerHTML = _esc(_L(`${who[0]} 따라 사기 — 13F 보유 목록`, `Copying ${who[1]} — 13F holdings`)) +
    ` <span class="muted">(${_esc(_L(`${firm} · SEC 공개 다음 날 매수 · 미 달러`, `${firm} · bought the day after SEC filing · USD`))})</span>`;
  const closed = G.closed ? _L(` 이 펀드는 ${G.last_filed}을 끝으로 13F를 내지 않아 다음 보고 기한(${G.stop})까지만 계산했습니다.`,
    ` The fund stopped filing 13Fs after ${G.last_filed}, so the test runs only to the next filing deadline (${G.stop}).`) : '';
  const fundTxt = fund ? _L(` 버크셔 주식 자체(BRK-B)는 같은 기간 연 ${pct(F[fund])}였습니다.`, ` Berkshire’s own stock (BRK-B) returned ${pct(F[fund])} a year over the same period.`) : '';
  const vsM = diff(F[main], F[mk]), wait = diff(F[main], F[hs]);
  const waitKo = !fin(wait) ? '' : Math.abs(wait) < 0.0005 ? '기다린 비용은 거의 없었습니다.'
    : wait < 0 ? `보고서를 기다리느라(분기 말 → 공개 약 ${G.delay_days}일) 해마다 ${pct(-wait)}씩 덜 벌었습니다.`
    : `보고서를 기다린 쪽(분기 말 → 공개 약 ${G.delay_days}일)이 오히려 해마다 ${pct(wait)} 나았습니다.`;
  const waitEn = !fin(wait) ? '' : Math.abs(wait) < 0.0005 ? 'waiting cost almost nothing.'
    : wait < 0 ? `waiting for the report (about ${G.delay_days} days after quarter-end) cost ${pct(-wait)} a year.`
    : `waiting for the report (about ${G.delay_days} days after quarter-end) actually came out ${pct(wait)} a year ahead.`;
  $('guru-intro').innerHTML = _L(
    `<strong>공개 다음 날 따라 사면</strong> ${G.first_filed ? G.first_filed.slice(0, 4) : ''}년부터 연 ${pct(F[main])} — S&P 500(연 ${pct(F[mk])})과의 차이는 해마다 <strong>${pp(vsM)}</strong>입니다. ` +
    `같은 종목을 분기 말에 바로 샀다면 연 ${pct(F[hs])}이니, ${waitKo}` + fundTxt +
    ` 보고서 ${G.n_filings}개, 보고 금액 중 상위 ${G.top_n}종목 비중은 평균 ${pct(G.top_share, 0)}, 그 가운데 주가가 있어 그대로 따라 산 비중은 평균 ${pct(C.mean, 0)}(최저 ${pct(C.min, 0)}, 나머지는 S&P 500)입니다. ` +
    `회전율 연 ${pct(G.turnover, 0)}.` + closed,
    `<strong>Buying the day after each filing</strong> earned ${pct(F[main])} a year from ${G.first_filed ? G.first_filed.slice(0, 4) : ''} — <strong>${pp(vsM)}</strong> a year versus the S&P 500 (${pct(F[mk])}). ` +
    `Buying the same stocks right at quarter-end would have earned ${pct(F[hs])}, so ${waitEn}` + fundTxt +
    ` ${G.n_filings} reports; the top ${G.top_n} holdings made up ${pct(G.top_share, 0)} of the reported value on average, and the stocks with price data — the ones actually copied — covered ${pct(C.mean, 0)} of that (lowest ${pct(C.min, 0)}; the rest went into the S&P 500). ` +
    `Turnover ${pct(G.turnover, 0)} a year.` + closed);

  // ① 해마다 수익률
  $('guru-reg-h').innerHTML = _L('① 해마다 수익률', '① Year by year') +
    ` <span class="muted">(${_esc(_L('따라 사기가 S&P 500을 이긴 해는 굵게 · 가격 있는 비중 = 그해 보고서들의 평균(보고서가 없던 해는 앞 보고서 종목을 그대로 들고 있었다)', 'years where copying beat the S&P 500 in bold · price coverage = average over that year’s reports (in years with no report, the previous holdings were kept)'))})</span>`;
  const by = C.by_year || {};
  $('guru-reg').innerHTML = `<thead><tr><th class="name">${_L('연도', 'Year')}</th>` + names.map(n => `<th>${nm(n)}</th>`).join('') +
    `<th>${_L('따라 사기 − S&P 500', 'Copy − S&P 500')}</th><th>${_L('가격 있는 비중', 'Price coverage')}</th></tr></thead><tbody>` +
    (G.years || []).map(x => { const r = x.ret, win = fin(r[main]) && fin(r[mk]) && r[main] > r[mk];
      return `<tr><td class="name">${x.year}${x.partial ? ` <span class="muted">(${_L('일부', 'partial')})</span>` : ''}</td>` +
        names.map(n => `<td>${n === main && win ? `<strong>${pct(r[n])}</strong>` : pct(r[n])}</td>`).join('') +
        `<td>${pp(diff(r[main], r[mk]))}</td><td>${by[x.year] != null ? pct(by[x.year], 0) : `<span class="muted">${_L('보고서 없음', 'no report')}</span>`}</td></tr>`; }).join('') + '</tbody>';

  // ② 가격이 없어 뺀 큰 종목
  const miss = G.missing_top || [];
  $('guru-recipe-h').innerHTML = _L('② 주가가 없어 따라 사지 못한 큰 종목', '② Large holdings left out for lack of price data') +
    ` <span class="muted">(${_esc(_L('상장폐지 · 합병 · 증권 코드 변경 — 무료 데이터에 없음. 이 몫은 S&P 500(SPY)으로 채웠다', 'delisted · merged · identifier changed — not in free data; their share was put in the S&P 500 (SPY)'))})</span>`;
  $('guru-recipe').innerHTML = miss.length
    ? `<thead><tr><th class="name">${_L('종목(보고서 이름)', 'Holding (as reported)')}</th><th>${_L('최대 비중', 'Largest weight')}</th><th>${_L('보고 구간', 'Reported')}</th></tr></thead><tbody>` +
      miss.map(x => `<tr><td class="name">${_esc(x.name)}</td><td>${pct(x.max_w, 1)}</td><td>${x.first} ~ ${x.last}</td></tr>`).join('') + '</tbody>'
    : `<tbody><tr><td class="name">${_L('없음 — 상위 종목 모두 주가가 있었습니다.', 'None — every top holding had price data.')}</td></tr></tbody>`;

  // ③ 가장 최근 보고서
  const lt = G.latest || [];
  $('guru-contrib-h').innerHTML = _L(`③ 가장 최근 보고서의 상위 종목 (분기 말 ${G.last_period} · ${G.last_filed} 공개)`, `③ Top holdings in the latest report (quarter-end ${G.last_period} · filed ${G.last_filed})`) +
    ` <span class="muted">(${_esc(_L('공개 자료를 옮긴 기록일 뿐 매수 추천이 아닙니다 · 상위 종목 금액 안의 비중', 'a record of public filings, not a recommendation · weights within the top holdings’ value'))})</span>`;
  const fillTh = fin(G.latest_fill) && G.latest_fill > 0.0005 ? `<th>${_L('주가 없음 → S&P 500', 'No price → S&P 500')}</th>` : '';
  const fillTd = fillTh ? `<td>${pct(G.latest_fill, 1)}</td>` : '';
  $('guru-contrib').innerHTML = `<thead><tr>` + lt.map(x => `<th>${_esc(x.ticker)}</th>`).join('') + fillTh + `</tr></thead><tbody><tr>` +
    lt.map(x => `<td>${pct(x.w, 1)}</td>`).join('') + fillTd + '</tr></tbody>';

  $('guru-note').innerHTML = _L(
    `<strong>규칙</strong> — 운용 규모 1억 달러가 넘는 미국 기관은 분기가 끝나고 45일 안에 미국 주식 보유 목록(13F)을 SEC에 냅니다. 그 원본이 올라온 다음 거래일 종가에 ` +
    `금액 상위 ${G.top_n}종목을 보고 금액 비중대로 사고, 다음 보고서가 나올 때까지 둡니다(옵션 · 채권 · 해외 상장 주식은 13F에 없거나 뺐습니다). 거래비용은 사고판 금액의 ${pct(G.cost, 1)}, 배당은 재투자. ` +
    '<strong>한계</strong> — 13F는 분기 말 한 시점의 롱 포지션만 보여 줍니다(공매도 · 현금 · 분기 중 매매는 안 보임). 비공개 처리를 허락받아 나중에 공개한 종목은 원본에 없으니 따라 살 수 없었던 것으로 봅니다. ' +
    `주가가 없는 종목의 몫은 S&P 500(SPY)을 샀다고 쳤으므로, 그 종목이 시장과 다르게 움직인 만큼(인수 프리미엄 · 파산 등) 결과가 실제와 다릅니다. 출처: ${_esc(G.source || '')}; Martin & Puthenpurackal (2008).`,
    `<strong>Rule</strong> — US institutions managing more than $100 million must file their US stock holdings (Form 13F) with the SEC within 45 days of quarter-end. At the close of the trading day after each original filing appears, ` +
    `the top ${G.top_n} holdings are bought at their reported weights and held until the next report (options, bonds and foreign-listed shares are not in 13F or were left out). Trading cost is ${pct(G.cost, 1)} of the amount traded; dividends are reinvested. ` +
    '<strong>Limits</strong> — a 13F shows only long positions at one moment, quarter-end (short positions, cash and trades within the quarter are invisible). Holdings granted confidential treatment and disclosed later are not in the original filing, so they are treated as impossible to copy at the time. ' +
    `The share of holdings without price data is treated as bought in the S&P 500 (SPY), so results differ from reality by however much those stocks moved differently from the market (takeover premiums, bankruptcies). Sources: ${_esc(G.source || '')}; Martin & Puthenpurackal (2008).`);
}

// 거장 > 책 규칙 그대로(extras.guru.kind = 'book' — scripts/guru/book_rules.py, 2026-12-05):
//   읽는 법(생존 편향 눈금 = 같은 종목 목록 동일가중 − RSP) · ① 해마다 수익률 + 종목 수 · 고를 수 있던 비중 · ② 가장 최근에 고른 종목 · 규칙과 한계.
const GURU_BOOK_INFO = {
  magic: { t: ['그린블라트 마법공식 — 책 규칙 그대로', 'Greenblatt’s magic formula — the book’s rules as written'],
    rule: ['금융 · 유틸리티를 뺀 S&P 500 종목을 자본수익률(영업이익 ÷ (순운전자본 + 순유형자산))과 이익수익률(영업이익 ÷ 기업가치, 기업가치 = 시가총액 + 차입금 − 현금) ' +
      '두 순위의 합으로 줄 세워 상위 30종목을 똑같은 비중으로 1년 들고 간다. 책은 소형주까지 포함한 미국 전체(시가총액 5천만 달러 이상)에서 고르고, 2~3달마다 몇 종목씩 나눠 사라고 한다 — 여기서는 S&P 500 안에서, 석 달마다 네 묶음 중 하나를 새로 짠다.',
      'S&P 500 stocks excluding financials and utilities are ranked by return on capital (operating income ÷ (net working capital + net fixed assets)) and earnings yield (operating income ÷ enterprise value, where EV = market cap + debt − cash); ' +
      'the 30 with the best combined rank are held for a year at equal weights. The book picks from all US stocks above $50 million (small caps included) and buys a few at a time every 2–3 months — here the pool is the S&P 500, and one of four sleeves is rebuilt every quarter.'],
    src: 'Greenblatt (2005, 2010)' },
  fscore: { t: ['피오트로스키 F-Score — 논문 규칙 그대로', 'Piotroski F-Score — the paper’s rules as written'],
    rule: ['그 시점 S&P 500에서 장부가 ÷ 시가총액이 가장 높은(가장 싼) 20% 가운데 재무 신호 9개 중 8~9개를 채운 종목을 똑같은 비중으로 1년 들고 간다. ' +
      '9개 = 순이익 > 0 · 영업현금흐름 > 0 · 총자산이익률 증가 · 영업현금흐름 > 순이익 · 장기부채 비율 감소 · 유동비율 증가 · 주식 수 안 늘어남 · 매출총이익률 증가 · 자산회전율 증가(앞 해 사업보고서와 비교). ' +
      '9개를 다 셀 수 없는 회사(은행 · 보험 등)는 빠진다. 논문은 상장 주식 전체의 싼 20%(소형주가 대부분)였다.',
      'Within the cheapest 20% of the S&P 500 by book-to-market at the time, stocks scoring 8–9 of 9 financial signals are held for a year at equal weights. ' +
      'The 9 = net income > 0 · operating cash flow > 0 · rising return on assets · operating cash flow > net income · falling long-term debt ratio · rising current ratio · no increase in shares · rising gross margin · rising asset turnover (versus the prior annual report). ' +
      'Companies for which all nine cannot be computed (banks, insurers, etc.) drop out. The paper used the cheapest 20% of all listed stocks (mostly small caps).'],
    src: 'Piotroski (2000, Journal of Accounting Research)' },
  ncav: { t: ['그레이엄 NCAV — 책 규칙 그대로', 'Graham’s net-net (NCAV) — the book’s rule as written'],
    rule: ['시가총액이 순유동자산(유동자산 − 부채 총계)의 3분의 2보다 작은 종목을 똑같은 비중으로 1년 들고 간다. 해당 종목이 없으면 그 묶음은 S&P 500(SPY)을 산다. ' +
      '그레이엄이 대공황 뒤에 쓴 기준이라 오늘날 대형주에서는 거의 나오지 않는다 — 이 화면은 그 사실 자체를 보여 준다.',
      'Stocks whose market cap is below two-thirds of net current assets (current assets − total liabilities) are held for a year at equal weights; when none qualify, that sleeve buys the S&P 500 (SPY). ' +
      'Graham wrote the rule after the Depression, and it almost never fires among today’s large caps — this screen shows exactly that.'],
    src: 'Graham (1949, The Intelligent Investor); Oppenheimer (1986, Financial Analysts Journal)' },
};
function renderGuruBook(d, G) {
  const I = GURU_BOOK_INFO[G.rule] || GURU_BOOK_INFO.magic;
  const fin = v => v != null && isFinite(v);
  const sg = (v, k, plus) => { const a = Math.abs(v).toFixed(k); return (+a === 0 ? (plus ? '±' : '') : v < 0 ? '−' : plus ? '+' : '') + a; };
  const pct = (v, k = 1) => (fin(v) ? sg(v * 100, k) + '%' : '—');
  const pp = v => (fin(v) ? sg(v * 100, 1, true) + (IS_EN ? ' pp' : '%p') : '—');
  const $ = id => document.getElementById(id);
  const nm = n => _esc(_tr(n));
  const main = G.main, mk = G.mkt, rsp = G.rsp, ew = G.ew, F = G.full || {}, D = G.mdd || {};
  const names = [main, mk, rsp, ew];
  const C = G.coverage || {};
  const diff = (a, b) => (fin(a) && fin(b) ? a - b : null);
  const y0 = (G.start || '').slice(0, 4);

  $('guru-title').innerHTML = _esc(_L(I.t[0], I.t[1])) +
    ` <span class="muted">(${_esc(_L('S&P 500 · 그 시점 편입 종목 · SEC 사업보고서 · 미 달러', 'S&P 500 · members at the time · SEC annual reports · USD'))})</span>`;
  const zero = G.picks_zero ? _L(` 고른 종목이 하나도 없던 분기가 ${G.picks_zero}번 있었고, 그때는 S&P 500을 샀습니다.`,
    ` In ${G.picks_zero} quarters nothing qualified, and the S&P 500 was bought instead.`) : '';
  $('guru-intro').innerHTML = _L(
    `<strong>${y0}년부터 연 ${pct(F[main])}</strong> — S&P 500(SPY) 연 ${pct(F[mk])}, 동일가중 S&P 500(RSP) 연 ${pct(F[rsp])}. ` +
    `같은 종목 목록을 모두 똑같은 비중으로 산 기준선은 연 ${pct(F[ew])}입니다. 이 기준선과 실제 동일가중 ETF(RSP)의 차이 <strong>${pp(diff(F[ew], F[rsp]))}</strong>가 ` +
    `이 화면 데이터에 남은 생존 편향의 눈금이고, 규칙이 보탠 몫은 기준선 대비 <strong>${pp(diff(F[main], F[ew]))}</strong>입니다. ` +
    `최대 낙폭 ${pct(D[main], 0)}(S&P 500 ${pct(D[mk], 0)}), 분기마다 고른 종목 평균 ${G.picks_mean}개, 회전율 연 ${pct(G.turnover, 0)}.${zero} ` +
    `그 시점 편입 종목 가운데 재무 · 주가가 있어 고를 수 있던 비중은 평균 ${pct(C.mean, 0)}(최저 ${pct(C.min, 0)})입니다.`,
    `<strong>${pct(F[main])} a year from ${y0}</strong> — versus ${pct(F[mk])} for the S&P 500 (SPY) and ${pct(F[rsp])} for the equal-weight S&P 500 (RSP). ` +
    `A baseline that buys every stock on the same list at equal weights earned ${pct(F[ew])}. The gap between that baseline and the real equal-weight ETF (RSP), <strong>${pp(diff(F[ew], F[rsp]))}</strong>, ` +
    `gauges the survivorship bias left in this screen’s data; the rule itself added <strong>${pp(diff(F[main], F[ew]))}</strong> over the baseline. ` +
    `Max drawdown ${pct(D[main], 0)} (S&P 500 ${pct(D[mk], 0)}), ${G.picks_mean} stocks picked per quarter on average, turnover ${pct(G.turnover, 0)} a year.${zero} ` +
    `Of the index members at each date, those with both financial and price data — the ones that could be picked — averaged ${pct(C.mean, 0)} (lowest ${pct(C.min, 0)}).`);

  // ① 해마다 수익률
  const by = G.by_year || {};
  $('guru-reg-h').innerHTML = _L('① 해마다 수익률', '① Year by year') +
    ` <span class="muted">(${_esc(_L('규칙이 S&P 500을 이긴 해는 굵게 · 고른 종목 수 · 고를 수 있던 비중 = 그해 분기마다의 평균', 'years where the rule beat the S&P 500 in bold · stocks picked and pickable share = average over that year’s quarters'))})</span>`;
  $('guru-reg').innerHTML = `<thead><tr><th class="name">${_L('연도', 'Year')}</th>` + names.map(n => `<th>${nm(n)}</th>`).join('') +
    `<th>${_L('규칙 − S&P 500', 'Rule − S&P 500')}</th><th>${_L('고른 종목 수', 'Stocks picked')}</th><th>${_L('고를 수 있던 비중', 'Pickable share')}</th></tr></thead><tbody>` +
    (G.years || []).map(x => { const r = x.ret, win = fin(r[main]) && fin(r[mk]) && r[main] > r[mk], b = by[x.year] || {};
      return `<tr><td class="name">${x.year}${x.partial ? ` <span class="muted">(${_L('일부', 'partial')})</span>` : ''}</td>` +
        names.map(n => `<td>${n === main && win ? `<strong>${pct(r[n])}</strong>` : pct(r[n])}</td>`).join('') +
        `<td>${pp(diff(r[main], r[mk]))}</td><td>${fin(b.picks) ? (Number.isInteger(b.picks) ? b.picks : b.picks.toFixed(1)) : '—'}</td><td>${pct(b.cov, 0)}</td></tr>`; }).join('') + '</tbody>';

  // ② 가장 최근에 고른 종목
  const lt = G.latest || [];
  const head = G.rule === 'ncav'
    ? _L(`② 조건에 가장 가까웠던 5종목 (${G.latest_date})`, `② The five closest to qualifying (${G.latest_date})`)
    : _L(`② 가장 최근에 고른 종목 (${G.latest_date} · ${lt.length}개)`, `② Latest picks (${G.latest_date} · ${lt.length} stocks)`);
  const sub = G.rule === 'ncav'
    ? _L('시가총액 ÷ 순유동자산 — 0.67 아래여야 조건 통과, 음수 · 무한대는 순유동자산이 0 이하', 'market cap ÷ net current assets — must be below 0.67; infinite means net current assets ≤ 0')
    : _L('규칙이 그날 고른 종목을 옮긴 기록일 뿐 매수 추천이 아닙니다', 'a record of what the rule picked that day, not a recommendation');
  $('guru-recipe-h').innerHTML = head + ` <span class="muted">(${_esc(sub)})</span>`;
  const cols = { magic: [['roc', _L('자본수익률', 'Return on capital')], ['ey', _L('이익수익률', 'Earnings yield')]],
    fscore: [['f', _L('F 점수', 'F-score')], ['bm', _L('장부가 ÷ 시총', 'Book-to-market')]],
    ncav: [['ratio', _L('시총 ÷ 순유동자산', 'Market cap ÷ NCAV')]] }[G.rule] || [];
  const cell = (k, v) => (!fin(v) ? '∞' : k === 'f' ? v : k === 'ratio' || k === 'bm' ? v.toFixed(2) : pct(v, 0));
  $('guru-recipe').innerHTML = lt.length
    ? `<thead><tr><th class="name">${_L('종목', 'Stock')}</th>` + cols.map(([, l]) => `<th>${_esc(l)}</th>`).join('') + `</tr></thead><tbody>` +
      lt.map(x => `<tr><td class="name">${_esc(x.ticker)} <span class="muted">${_esc(x.name || '')}</span></td>` + cols.map(([k]) => `<td>${cell(k, x[k])}</td>`).join('') + '</tr>').join('') + '</tbody>'
    : `<tbody><tr><td class="name">${_L('없음 — 이 날은 조건을 채운 종목이 없어 S&P 500을 샀습니다.', 'None — nothing qualified that day, so the S&P 500 was bought.')}</td></tr></tbody>`;

  $('guru-note').innerHTML = _L(
    `<strong>규칙</strong> — ${_esc(I.rule[0])} 1 · 4 · 7 · 10월 첫 거래일 종가에 네 묶음 가운데 하나를 새로 짜 묶음마다 1년씩 보유(시작 달 운을 줄임), 거래비용 ${pct(G.cost, 1)}(한쪽), 배당 재투자. ` +
    '재무는 SEC에 낸 사업보고서(10-K)의 처음 공시된 값을 공시 다음 날부터 썼고, 시가총액 = 그날 종가 × 보고서 표지의 주식 수입니다. ' +
    '<strong>한계</strong> — 무료 주가(Yahoo)에는 인수 · 파산으로 상장폐지된 회사가 없어, 그런 회사는 시가총액을 몰라 고를 수 없었습니다. 보유 중 주가가 끊기면(인수 등) 그 돈은 S&P 500에 넣었다고 봤습니다. ' +
    `재무 항목 이름이 회사마다 달라 일부는 근사입니다. 출처: ${_esc(I.src)}; ${_esc(_tr(G.source || ''))}.`,
    `<strong>Rule</strong> — ${_esc(I.rule[1])} At the close of the first trading day of January, April, July and October one of four sleeves is rebuilt, each held for a year (less luck from the starting month); trading cost ${pct(G.cost, 1)} each way; dividends reinvested. ` +
    'Financials come from the annual reports (10-K) filed with the SEC — the first-reported values, used from the day after filing — and market cap = that day’s close × shares on the report cover. ' +
    '<strong>Limits</strong> — free price data (Yahoo) lacks companies delisted after takeovers or bankruptcy, so those could not be picked (no market cap). If a holding’s price stops (e.g. a takeover), the money is treated as moved into the S&P 500. ' +
    `Line items are tagged differently from company to company, so some are approximations. Sources: ${_esc(I.src)}; ${_esc(_tr(G.source || ''))}.`);
}

function renderLevdef(rows) {
  const sec = document.getElementById('levdef-section'); if (!sec) return;
  const L = state.data && state.data.levdef;
  if (!L) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');
  const gcol = g => LEVDEF_GROUP_COLOR[g] || 'var(--muted)';
  const badge = g => `<span class="lv-badge" style="border-color:${gcol(g)};color:${gcol(g)}">${_esc(g)}</span>`;
  const won = state.data.title && state.data.title.includes('KRW');
  const T = L.asset || 'TQQQ', U = L.underlying || '나스닥100', LX = L.lev || 3;
  const coin = L.market === 'crypto';                  // 코인 + 낙폭 방어(scripts/crypto/run_coin_defense.py, 2026-12-03) — 같은 화면, 문구만 코인
  const tt = document.getElementById('levdef-title'); if (tt) tt.textContent = coin ? '코인 + 낙폭 방어 — 같은 조건 비교' : '레버리지 + 낙폭 방어 — 같은 조건 비교';
  const ae = document.getElementById('levdef-asset'); if (ae) ae.textContent = coin ? _L(`(${T} 현물 · 레버리지 없음)`, `(${T} spot · no leverage)`) : `(${T} 기준 · ${U} ${LX}배)`;
  const sh = document.getElementById('levdef-scatter-sub');
  if (sh) sh.textContent = `(지금 선택한 기간 · ${coin ? '세금 없음' : '세전'} — 수수료만 반영 · 왼쪽 위일수록 좋음)`;
  const ne = document.getElementById('levdef-note');
  if (ne && coin && IS_EN) ne.innerHTML =
    `Average exposure = the average share invested in ${_esc(T)} (${_esc(T)} 100% = 1×, cash 100% = 0×). Strategies that keep a lot of cash look like they earn less, so ` +
    `read them together with drawdown and return per risk. The settings (200 days · 15% · 20% etc.) are <strong>the same values as the stock screens</strong> and were not picked after seeing results. ` +
    `Signals use the ${_esc(T)} dollar price; the comparison runs <strong>from ${_esc(L.start || '')}</strong> (a year after the data starts — the day the 12-month signal is ready, all strategies starting the same day). ` +
    `Coins trade on weekends too, so “12 months” = 365 days. Managed volatility’s volatility is computed the same way as this site’s coin screens (daily change × √252), so it matches the table’s annual volatility. ` +
    `Laoer Infinite Buying · VR use the TQQQ rules (15% take-profit etc.) as they are.`;
  else if (ne && coin) ne.innerHTML =
    `평균 노출 = ${_esc(T)}에 투자돼 있던 비중의 평균(${_esc(T)} 100% = 1배, 현금 100% = 0배). 현금을 많이 남기는 전략은 수익이 작게 보이므로 ` +
    `낙폭·위험 대비 수익과 함께 보세요. 설정값(200일·15%·20% 등)은 <strong>주식 화면과 같은 값</strong>이고 결과를 보고 고르지 않았습니다. ` +
    `신호는 ${_esc(T)} 달러 가격, 비교는 <strong>${_esc(L.start || '')}부터</strong>(데이터 시작 1년 뒤 — 12개월 신호가 준비된 날, 모든 전략이 같은 날 시작). ` +
    `코인은 주말에도 거래해 '12개월' = 365일입니다. 관리 변동성의 변동성은 이 사이트 코인 화면의 연변동성과 같은 셈(하루 변동 × √252)이라 표의 연변동성과 목표가 맞습니다. ` +
    `라오어 무한매수법·VR 은 TQQQ 용 규칙(익절 15% 등)을 그대로 적용했습니다.`;
  else if (ne && IS_EN) ne.innerHTML =
    `Average exposure = the average multiple of ${_esc(_tr(U))} held (${_esc(T)} 100% = ${LX}×, cash 100% = 0×). Strategies that keep cash, like Laoer Infinite Buying, ` +
    `have low exposure and look like they earn less, so read them together with drawdown and return per risk. The settings (200 days · 15% · 20% etc.) were not picked ` +
    `after seeing results — they are the papers’ and original authors’ values as published. Signals come from ${_esc(L.signal || 'QQQ')} (the index before listing). ` +
    (L.kind === 'synth' ? `This screen is <strong>synthetic</strong> — before ${_esc(T)} listed, it is ${_esc(_tr(U))} daily return × ${LX} minus borrowing cost and fees (checked against the real post-listing stretch).`
                        : `This screen is <strong>actual</strong> ${_esc(T)} prices (${_esc(L.start || '')}~).`) +
    (['QLD', 'UPRO', 'SSO'].includes(T) ? ' The original Laoer Infinite Buying is for TQQQ · SOXL, so the TQQQ values (15% take-profit) are applied as they are.' : '');
  else if (ne) ne.innerHTML =
    `평균 노출 = ${_esc(U)}에 몇 배로 투자돼 있었는지의 평균(${_esc(T)} 100% = ${LX}배, 현금 100% = 0배). 라오어 무한매수법처럼 ` +
    `현금을 남겨 두는 전략은 노출이 낮아 수익이 작게 보이므로, 낙폭·위험 대비 수익과 함께 보세요. 설정값(200일·15%·20% 등)은 결과를 보고 ` +
    `고른 것이 아니라 논문·원저자 값 그대로입니다. 신호는 ${_esc(L.signal || 'QQQ')}(상장 전은 지수)로 정합니다. ` +
    (L.kind === 'synth' ? `이 화면은 <strong>합성</strong> — ${_esc(T)} 상장 전은 ${_esc(U)} 일별 수익 × ${LX}배에서 차입비·보수를 뺀 값입니다(실제 상장 후 구간과 대조 검증).`
                        : `이 화면은 <strong>실제</strong> ${_esc(T)} 시세(${_esc(L.start || '')}~)입니다.`) +
    (['QLD', 'UPRO', 'SSO'].includes(T) ? ' 라오어 무한매수법 원문은 TQQQ·SOXL 용이라 TQQQ 값(익절 15%)을 그대로 적용했습니다.' : '');
  const USD0 = '$' + (L.seed_usd || 0).toLocaleString();
  document.getElementById('levdef-intro').innerHTML = IS_EN
    ? (coin
      ? `All strategies run under <strong>the same conditions</strong> — seed ${USD0}, trading cost ${pct(L.fee_side, 2)} each way, ` +
        `<strong>no tax</strong> (Korean crypto taxation deferred to 2027), no interest on unused cash (same convention as the single-coin screens), signals decided with information <strong>up to the previous day</strong> and trades at that day’s close (9:00 Korea time).` +
        (won ? ' The KRW tab only converts at the KRW/USD rate.' : '') + ' 9-Sig’s bonds are US aggregate bonds (AGG), using the previous value on weekends and US holidays.'
      : `All strategies run under <strong>the same conditions</strong> — seed ${USD0}, trading cost ${pct(L.fee_side, 2)} each way, ` +
        `unused cash earns US short-term interest, signals decided with information <strong>up to the previous day</strong> and trades at that day’s close.` +
        (won ? ' The KRW tab applies the KRW/USD rate and Korean overseas capital-gains tax (22% after a ₩2.5M yearly allowance, holdings on the last day assumed sold) the same way (the table’s after-tax XIRR (KRW)).' : '') +
        ' <strong>The table’s CAGR · MDD and the dot chart below are pre-tax</strong> (curves with fees only) — for results after tax see ' +
        (won ? 'the table’s after-tax XIRR (KRW) column; ' : 'the after-tax XIRR (KRW) column on the KRW tab; ') + 'for DCA with tax, DCA simulator ⑥ (after tax).')
    : coin
    ? `모든 전략이 <strong>같은 조건</strong>입니다 — 시드 ${(L.seed_usd || 0).toLocaleString()}달러, 매매비용 편도 ${pct(L.fee_side, 2)}, ` +
      `<strong>세금 없음</strong>(가상자산 과세 2027년 유예), 쓰지 않는 현금은 이자 없음(개별 코인 화면과 같은 규약), 신호는 <strong>전날까지</strong>의 정보로 정하고 매매는 그날 종가(한국 9시).` +
      (won ? ' 원화 탭은 원/달러 환율로 환산만 합니다.' : '') + ' 9-Sig 의 채권은 미국 종합채권(AGG)이고, 주말·미국 휴일엔 직전 값입니다.'
    : `모든 전략이 <strong>같은 조건</strong>입니다 — 시드 ${(L.seed_usd || 0).toLocaleString()}달러, 매매비용 편도 ${pct(L.fee_side, 2)}, ` +
    `쓰지 않는 현금은 미국 단기금리 이자, 신호는 <strong>전날까지</strong>의 정보로 정하고 매매는 그날 종가.` +
    (won ? ' 원화 탭은 원/달러 환율과 해외주식 양도세(연 250만원 공제 후 22%, 말일 보유분은 청산 가정)를 같은 방식으로 반영합니다(성과표의 XIRR(KRW)세후).' : '') +
    ' <strong>성과표의 CAGR·MDD 와 아래 점그래프는 세전</strong>(수수료만 반영한 곡선)입니다 — 세금까지 낸 결과는 ' +
    (won ? '성과표의 XIRR(KRW)세후 열, ' : '원화 탭의 XIRR(KRW)세후 열, ') + '적립식으로 세금까지 따지려면 적립식 시뮬레이터 ⑥(세후).';
  const lk = [];
  if (L.laoer_dataset) lk.push(`<a href="#" data-goto="${_esc(L.laoer_dataset)}">🔎 라오어 전략 상세(모든 버전·사이클 진단) →</a>`);
  const coinLink = s => IS_EN ? String(s || '').replace(/^🪙 (\S+) 개별 코인\(이평·유명 전략 16종\) →$/, '🪙 $1 single coin (MAs · 16 well-known strategies) →') : s;
  if (coin) (L.links || []).forEach(x => lk.push(`<a href="#" data-goto="${_esc(x.id)}">${_esc(coinLink(x.label))}</a>`));
  else lk.push(`<a href="#" data-goto="us_leverage">📐 최적 레버리지(이론 · 지수 × L배 슬라이더) →</a>`);
  const le = document.getElementById('levdef-links');
  le.innerHTML = lk.join(' &nbsp;·&nbsp; ');
  if (!le.dataset.wired) {
    le.addEventListener('click', e => { const a = e.target.closest('a[data-goto]'); if (!a) return; e.preventDefault(); gotoDataset(a.dataset.goto); });
    le.dataset.wired = '1';
  }
  // 위험-수익 점그래프(지금 기간)
  const pts = (rows || []).filter(r => L.groups[r.name] && r.metrics);
  if (typeof Plotly !== 'undefined') {
    // x = 최대 낙폭의 크기(양수) → 왼쪽일수록 덜 빠짐.
    const X = r => Math.abs(r.metrics.mdd) * 100, Y = r => r.metrics.CAGR * 100;
    const lbl = r => r.name.replace(' 매수후보유', '');
    const host = document.getElementById('levdef-scatter');
    const narrow = ((host && host.clientWidth) || 800) < 560;   // 폰: 이름표 15개는 못 들어간다 → 점을 누르면 이름(범례·아래 표로 구분)
    const byG = {};
    for (const r of pts) { const g = L.groups[r.name]; (byG[g] = byG[g] || []).push(r); }
    const groups = Object.entries(byG);
    // ② 효율선: 점들을 감싸는 경계 위 점 — 진하고 크게, 나머지(전략 하나나 두 전략 조합에 지는 점)는 흐리게.
    const ptsXY = pts.map(r => ({ name: r.name, risk: X(r), ret: Y(r) }));
    const fr = window.BEST ? window.BEST.efficientFrontier(ptsXY, { unit: 100 }) : null;
    const front = fr ? fr.set : new Set(pts.map(r => r.name));
    const muted = cssVar('--faint') || '#94a0ae', effc = cssVar('--pos') || '#15803d';
    const traces = groups.map(([g, rs]) => ({
      type: 'scatter', mode: narrow ? 'markers' : 'markers+text', name: g, x: rs.map(X), y: rs.map(Y),
      text: rs.map(lbl), customdata: rs.map(r => lbl(r) + (front.has(r.name) ? ' · 효율선 위' : '')), textposition: 'top center',
      textfont: { size: 10, color: rs.map(r => (front.has(r.name) ? cssVar('--chart-fg') || '#16191d' : muted)) },
      marker: { size: rs.map(r => (front.has(r.name) ? 13 : 9)), color: gcol(g), opacity: rs.map(r => (front.has(r.name) ? 1 : 0.35)),
        line: { width: rs.map(r => (front.has(r.name) ? 2 : 0)), color: effc } },
      hovertemplate: '%{customdata}<br>최대 낙폭 −%{x:.1f}% · 연수익 %{y:.1f}%' + (coin ? '' : ' (세전)') + '<extra></extra>' }));
    if (fr && fr.vertices.length > 1) traces.push({ type: 'scatter', mode: 'lines', name: '효율선', x: fr.path.map(p => p.risk), y: fr.path.map(p => p.ret),
      line: { color: effc, width: 2, dash: 'dot', shape: 'linear' }, hoverinfo: 'skip' });
    if (fr) _levdefFrontierNote(pts, fr, X, Y, lbl, L);
    const lay = baseLayout('', coin ? '연수익 CAGR %' : '연수익 CAGR % (세전)');       // 사이트 공통 테마(라이트/다크)
    lay.height = 420; lay.hovermode = 'closest'; lay.showlegend = true; lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.2 });
    lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: '최대 낙폭 % (왼쪽일수록 덜 빠짐)' }, type: 'linear', zeroline: false });
    lay.annotations = [_goodArrow()];
    const drawn = Plotly.react('levdef-scatter', traces, lay, PLOTCFG);
    if (!narrow && drawn && drawn.then) drawn.then(() => _placeScatterLabels(host, groups.map(([, rs]) => rs), X, Y, lbl));
  }
  // 규칙·노출 표(전체 기간)
  const names = Object.keys(L.groups);
  // ④ 효율선 위였나 — 이 화면·짝 화면(실제 ↔ 합성)의 전체 기간 각각. 둘 다면 ✅.
  const fr = window.BEST ? _bestFrontiers(state.data) : null;
  const effCell = n => {
    if (!fr) return '<td class="muted" data-label="효율선">—</td>';
    const one = (lab, set) => `<span class="eff ${set.has(n) ? 'on' : 'off'}">${lab} ${set.has(n) ? '✓' : '✗'}</span>`;
    const both = fr.sib && fr.here.has(n) && fr.sib.has(n);
    return `<td data-label="효율선"${both ? ' class="lv-best"' : ''}>${both ? '✅ ' : ''}${one(coin ? '전체 기간' : _KIND_LABEL(L.kind), fr.here)}` +
      (fr.sib ? ' ' + one(_KIND_LABEL(fr.sibInfo.kind), fr.sib) : '') + '</td>';
  };
  document.getElementById('levdef-rules').innerHTML =
    '<thead><tr><th>분류</th><th class="name">전략</th><th title="효율선 위였나(전체 기간) — 다른 전략 하나나 두 전략을 섞은 조합도 같은 낙폭에서 더 벌지 못함. ✅ = 실제·합성 두 기간 모두">효율선</th><th>규칙</th><th>평균 노출</th><th>평균 투자 비중</th><th>매매한 날</th></tr></thead><tbody>' +
    names.map(n => { const e = L.exposure[n] || {}; return `<tr><td data-label="분류">${badge(L.groups[n])}</td><td class="name">${_esc(n)}</td>${effCell(n)}` +
      `<td class="muted" data-label="규칙">${_esc(_tr(L.rules[n] || ''))}</td><td data-label="평균 노출">${e.nasdaq_x != null ? e.nasdaq_x.toFixed(2) + '배' : '—'}</td>` +
      `<td data-label="평균 투자 비중">${pct(e.invested, 0)}</td><td data-label="매매한 날">${(L.trades[n] != null ? L.trades[n].toLocaleString() : '—')}</td></tr>`; }).join('') + '</tbody>';
  // 위기별 성적표 — 구간별로 낙폭이 가장 작은(덜 빠진) 칸 강조
  const cr = L.crises || [];
  const best = cr.map(c => { let b = null; for (const n of names) { const v = c.rows[n]; if (v && (b == null || v.mdd > b)) b = v.mdd; } return b; });
  document.getElementById('levdef-crises').innerHTML =
    '<thead><tr><th class="name">전략</th>' + cr.map(c => `<th title="${c.start} ~ ${c.end}">${_esc(c.label)}<br><span class="muted">${c.start.slice(0, 7)}~${c.end.slice(0, 7)}</span></th>`).join('') + '</tr></thead><tbody>' +
    names.map(n => `<tr><td class="name">${badge(L.groups[n])} ${_esc(n)}</td>` + cr.map((c, i) => {
      const v = c.rows[n]; if (!v) return `<td class="muted" data-label="${_esc(c.label)}">—</td>`;
      const hi = best[i] != null && v.mdd === best[i];
      return `<td data-label="${_esc(c.label)}"${hi ? ' class="lv-best"' : ''}>${pct(v.ret, 0)} / ${pct(v.mdd, 0)}</td>`; }).join('') + '</tr>').join('') + '</tbody>';
}

function renderLaoerLessons() {
  const links = document.getElementById('laoer-links');   // 원문·해설 링크(정적) — 라오어 탭이면 항상 표시
  if (links) links.classList.toggle('hidden', state.nav.category !== 'laoer' || !(state.data && state.data.laoer));
  const sec = document.getElementById('laoer-lessons');
  if (!sec) return;
  const d = state.data, L = d && d.laoer;
  if (state.nav.category !== 'laoer' || !L || !L.core) { sec.classList.add('hidden'); return; }
  const T = d.table_display || {}, tk = L.asset || '', krw = (state.nav.currency || 'usd') !== 'usd';
  const rcol = krw ? 'XIRR(KRW)세후' : 'XIRR(USD)';
  const pf = v => (v == null || !isFinite(v)) ? '—' : (+v).toFixed(1) + '%';
  const pm = v => (v == null || !isFinite(v)) ? '—' : (+v).toFixed(v <= -99.5 ? 2 : 1) + '%';   // −99.98% 가 −100.0%(전액 손실)로 보이지 않게
  const ret = n => T[n] ? pf(T[n][rcol]) : '—', mdd = n => T[n] ? pm(T[n]['MDD']) : '—';
  const V4 = '무한매수법 V4.0 (20분할)', VR = 'VR 5.0 (거치식 G10)', BH = `${tk} 매수후보유`, QQQ = 'QQQ 매수후보유';
  const head = _L(`→ 이 탭(${tk} · ${L.kind === 'synth' ? '합성 1999~' : '실제 2010~'} · ${krw ? '원화 세후 XIRR' : '달러 XIRR'}):`,
    `→ This tab (${tk} · ${L.kind === 'synth' ? 'synthetic 1999~' : 'actual 2010~'} · ${krw ? 'KRW after-tax XIRR' : 'USD XIRR'}):`);
  const b = s => `<b>${s}</b>`;
  const v4 = _L(`무한매수 V4.0(${tk})`, `Infinite Buying V4.0 (${tk})`), vr = _L(`VR 거치식(${tk})`, `VR lump sum (${tk})`);
  const hold = t => _L(`${t} 보유`, `holding ${t}`), MD = _L('월 적립', 'monthly DCA');
  const dca = laoerDcaResults(state.globalStart, state.globalEnd, true);
  const nums = {
    l1: T[V4] && T[QQQ] ? `${head} ${v4} ${b(ret(V4))} · MDD ${mdd(V4)} ↔ ${hold('QQQ')} ${b(ret(QQQ))} · MDD ${mdd(QQQ)}` : '',
    l2: T[V4] && T[BH] ? `${head} ${_L('낙폭(MDD)', 'Drawdown (MDD)')} ${v4} ${b(mdd(V4))} ↔ ${hold(tk)} ${b(mdd(BH))} · ${_L('수익', 'return')} ${ret(V4)} ↔ ${ret(BH)}` : '',
    l3: T[VR] && T[BH] ? `${head} ${vr} ${b(ret(VR))} · MDD ${mdd(VR)} ↔ ${hold(tk)} ${b(ret(BH))} · MDD ${mdd(BH)}` : '',
    l4: dca.length ? `${head} ${_L('월 적립', 'Monthly DCA')}(${dca[0].sim.real ? _L('실질 고정', 'fixed in real terms') : _L('명목 고정', 'fixed nominal')}) ` + dca.map(r => `${_esc(_tr(r.label))} ${MD} ${b(pf(100 * (krw ? r.sim.xirrPost : r.sim.xirr)))} · ${_L('평가액 MDD', 'value MDD')} ${pm(100 * r.sim.mdd)}`).join(' / ')
      + (T[V4] ? ` ↔ ${v4} ${ret(V4)}` : '') : '',
  };
  sec.querySelectorAll('[data-num]').forEach(el => { el.innerHTML = nums[el.dataset.num] || ''; });
  sec.classList.remove('hidden');
}

function renderCryptoDca(rows) {
  const sec = document.getElementById('cryptodca-section');
  if (!sec) return;
  const bh = (rows || []).find(r => r.name === '매수후보유');   // 현재 통화·구간의 자산 성장 곡선
  if (state.nav.category !== 'crypto' || !bh || !bh.nav || bh.nav.length < 2) { sec.classList.add('hidden'); return; }
  const ccy = state.nav.currency || 'usd';
  const amt = ccy === 'usd' ? 1000 : 1000000;   // 매월 동일액 가정(XIRR·납입대비 비율은 금액 스케일에 불변)
  // dcaResult는 데이터점마다 1회 매수 → 일별 곡선을 월말로 리샘플해 '월 적립'으로 변환
  const mEnd = new Map();
  for (let i = 0; i < bh.dates.length; i++) mEnd.set(bh.dates[i].slice(0, 7), { d: bh.dates[i], v: bh.nav[i] });
  const mk = [...mEnd.keys()].sort();
  const mdates = mk.map(k => mEnd.get(k).d), mnav = mk.map(k => mEnd.get(k).v);
  if (mnav.length < 2) { sec.classList.add('hidden'); return; }
  const dca = dcaResult(mdates, mnav, amt);      // 기존 적립식 엔진 재사용 (app.js dcaResult)
  const unit = ccy === 'usd' ? '$' : '₩', hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const card = (l, v, s) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${s || ''}</div></div>`;
  document.getElementById('cryptodca-cards').innerHTML =
    card('최종 평가액', _moneyCompact(dca.final, ccy), `${dca.dates.length}개월 적립`) +
    card('총 납입액', _moneyCompact(dca.totalInvested, ccy), `매월 ${_moneyCompact(amt, ccy)} 가정`) +
    card('평가손익', _moneyCompact(dca.final - dca.totalInvested, ccy), '') +
    card('XIRR (금액가중)', fmtPct(dca.xirr), '연율 · 적립 수익률');
  const muted = cssVar('--chart-muted');
  Plotly.react('chart-cryptodca', [
    { type: 'scatter', mode: 'lines', name: '평가액', x: dca.dates, y: dca.value, line: { width: 2, color: cssVar('--accent') }, hovertemplate: hov + '<extra>평가액</extra>' },
    { type: 'scatter', mode: 'lines', name: '납입 누계', x: dca.dates, y: dca.invested, line: { width: 1.4, color: muted, dash: 'dot' }, hovertemplate: hov + '<extra>납입</extra>' },
  ], baseLayout('적립식 — 매월 동일액 적립 시 납입 누계 vs 평가액', `금액 (${unit})`), PLOTCFG);
  sec.classList.remove('hidden');
}

// 현재 테마의 CSS 토큰 값을 읽어옴(다크/라이트 전환 시 render() 가 새 값으로 차트를 다시 그림).
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '';
}
const baseLayout = (title, yTitle) => {
  const grid = cssVar('--chart-grid'), fg = cssVar('--chart-fg'),
        muted = cssVar('--chart-muted'), paper = cssVar('--chart-paper'),
        plot = cssVar('--chart-plot'), hover = cssVar('--chart-hover-bg');
  return {
    title: { text: title, font: { size: 14, color: fg } },
    font: { family: FONT, size: 11, color: muted },
    margin: { l: 56, r: 16, t: 36, b: 40 },
    legend: { orientation: 'h', yanchor: 'top', y: -0.2, font: { size: 10, color: fg } },
    xaxis: { type: 'date', automargin: true, gridcolor: grid, zerolinecolor: grid, linecolor: grid, tickfont: { color: muted } },
    yaxis: { title: { text: yTitle, font: { color: muted } }, automargin: true, gridcolor: grid, zerolinecolor: grid, linecolor: grid, tickfont: { color: muted } },
    hovermode: 'x unified',
    hoverlabel: { bgcolor: hover, bordercolor: grid, font: { color: fg, family: FONT } },
    plot_bgcolor: plot, paper_bgcolor: paper,
  };
};
const PLOTCFG = { responsive: true, displaylogo: false,
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'] };

function renderEquity(rows, logscale) {
  const traces = rows.map(r => ({
    type: 'scatter', mode: 'lines', name: r.name, x: r.dates, y: r.rebased,
    line: { width: 1.6, color: state.colorOf[r.name] },
    hovertemplate: '%{y:.3f}<extra>' + r.name + '</extra>',
  }));
  const layout = baseLayout('수익곡선 (구간 시작=1.0 재정규화)', '누적 NAV');
  layout.yaxis.type = logscale ? 'log' : 'linear';
  Plotly.react('chart-equity', traces, layout, PLOTCFG);
}

function renderDrawdown(rows) {
  const traces = rows.map(r => ({
    type: 'scatter', mode: 'lines', name: r.name, x: r.dates,
    y: drawdownSeries(r.rebased).map(v => v == null ? null : v * 100),
    line: { width: 1.1, color: state.colorOf[r.name] },
    hovertemplate: '%{y:.1f}%<extra>' + r.name + '</extra>',
  }));
  const layout = baseLayout('낙폭 (Underwater)', '낙폭 %');
  Plotly.react('chart-dd', traces, layout, PLOTCFG);
}

/** 연도별 수익률 — plotting.py 규칙: 첫 해 = 그 해 말 NAV(재정규화) - 1, 이후 = 올해말/작년말 - 1. */
function annualReturns(dates, rebased) {
  const byYear = new Map(); // year -> 그 해 마지막 재정규화 NAV
  for (let i = 0; i < dates.length; i++) byYear.set(dates[i].slice(0, 4), rebased[i]);
  const years = Array.from(byYear.keys()).sort();
  const out = [];
  for (let k = 0; k < years.length; k++) {
    const cur = byYear.get(years[k]);
    const ret = (k === 0) ? cur - 1 : cur / byYear.get(years[k - 1]) - 1;
    out.push({ year: years[k], ret });
  }
  return out;
}
function renderAnnual(rows) {
  const traces = rows.map(r => {
    const ar = annualReturns(r.dates, r.rebased);
    return {
      type: 'bar', name: r.name, x: ar.map(a => a.year), y: ar.map(a => a.ret * 100),
      marker: { color: state.colorOf[r.name] },
      hovertemplate: '%{x}: %{y:.1f}%<extra>' + r.name + '</extra>',
    };
  });
  const layout = baseLayout('연도별 수익률', '연 수익률 %');
  layout.barmode = 'group';
  layout.xaxis = { type: 'category', automargin: true, gridcolor: cssVar('--chart-grid'), linecolor: cssVar('--chart-grid'), tickfont: { color: cssVar('--chart-muted') } };
  Plotly.react('chart-annual', traces, layout, PLOTCFG);
}

// MDD 열을 CAGR 바로 뒤로 재배치(가독성). 둘 다 있을 때만.
function _mddAfterCagr(cols) {
  if (!cols || !cols.includes('CAGR') || !cols.includes('MDD')) return cols;
  const c = cols.filter(x => x !== 'MDD');
  c.splice(c.indexOf('CAGR') + 1, 0, 'MDD');
  return c;
}
// 초보자용 지표표에 남길 지표(정본 키) — 데이터셋마다 열 이름이 달라 metric_to_col 로 옮긴다.
// "많이 보여 주는 것"과 "읽히는 것"은 다르다. 나머지 열은 전문가용에서 그대로 나온다.
const BASIC_METRICS = ['CAGR', 'mdd', 'sharpe', 'total'];
function _basicCols(d, cols, keepXirr) {
  const keep = new Set(BASIC_METRICS.map(k => (d.metric_to_col || {})[k]).filter(Boolean));
  if ((d.table_columns || []).includes('기간')) keep.add('기간');
  const out = cols.filter(c => keep.has(c) || (keepXirr && c.startsWith('XIRR')));
  return out.length ? out : cols;      // 매핑이 없는 데이터셋이면 줄이지 않는다(빈 표보다 낫다)
}
// 라오어 탭: 거치식과 적립식(VR 적립식·2주 적립 매수)이 한 표에 있다. 적립식의 CAGR·총수익은 TWR이라
// '첫날 넣은 1달러' = 자산 매수후보유와 같은 숫자가 나온다 → 그 칸은 '—'로 가리고, 두 방식에 공통인
// XIRR(금액가중, 거치식이면 CAGR과 같다)을 '기간' 바로 뒤로 옮겨 기준 수익률로 읽게 한다.
function _isLaoer() { return state.nav.category === 'laoer' && !!(state.data && state.data.laoer); }
// 라오어 밖 데이터셋의 적립식 행 이름 판별(모멘텀 'DCA(TQQQ,월적립)', 코인 'DCA (월적립)'). 리더보드 제외 규칙
// (build_dashboard._write_leaderboard 의 _flow)과 같은 패턴.
const FLOW_ROW_RE = /DCA|적립/;
function _xirrFirst(cols) {
  const x = cols.filter(c => c.startsWith('XIRR'));
  if (!x.length) return cols;
  const rest = cols.filter(c => !c.startsWith('XIRR'));
  const at = rest[0] === '기간' ? 1 : 0;
  return [...rest.slice(0, at), ...x, ...rest.slice(at)];
}
const LAOER_FLOW_TIP = '적립식(중간에 돈이 더 들어옴) — CAGR·총수익은 시간가중(TWR)이라 첫날 넣은 1달러의 성적, 즉 자산 매수후보유와 같은 숫자입니다. 적립식 수익은 XIRR 열로 보세요.';
const LAOER_DCA_TIP = '월 적립(매월 첫 거래일 납입, 시드 없음 — 기본은 물가만큼 늘려 같은 구매력을 넣는 실질 고정) — CAGR·Sharpe 같은 시간가중 지표는 적립식에 맞지 않아 비웠습니다. XIRR·MDD(계좌 평가액 기준)·총수익(평가액 ÷ 납입원금 − 1)으로 보세요. 아래 적립식 패널과 같은 계산입니다.';
function renderTable(rows, fullPeriod) {
  const d = state.data;
  const laoer = _isLaoer();
  // 적립식 행(돈이 중간에 더 들어옴) — 라오어는 데이터셋이 명시(flow_names), 그 밖(모멘텀 미국 TQQQ·코인의
  // 'DCA … 월적립')은 이름으로 판별. 이 행들의 CAGR·총수익은 TWR 이라 매수후보유와 같은 숫자가 나온다(2026-11-30 점검).
  const flowSet = _flowNames(d);
  const hasXirr = (d.table_columns || []).some(c => c.startsWith('XIRR'));
  const flowAware = hasXirr && (laoer || flowSet.size > 0);   // XIRR 을 앞으로 + 초보자용에도 XIRR 유지
  const all = flowAware ? _xirrFirst(_mddAfterCagr(d.table_columns)) : _mddAfterCagr(d.table_columns);
  const cols = isBasic() ? _basicCols(d, all, flowAware) : all;
  const flowBlank = new Set(['CAGR', 'total', 'calmar'].map(k => (d.metric_to_col || {})[k]).filter(Boolean));
  const isFlowBlank = (r, col) => flowSet.has(r.name) && flowBlank.has(col);
  // 월 적립 행(r.dca — laoerDcaTableRows)의 열 → 값 키. 표에 없는 정의는 null('—').
  const m2c = d.metric_to_col || {};
  const dcaKey = col => col.startsWith('XIRR') ? (col.includes('세후') ? 'xirr_post' : 'xirr')
    : col === m2c.mdd ? 'mdd' : col === m2c.total ? 'total' : null;
  const dcaVal = (r, col) => { const k = dcaKey(col), v = k ? r.dca[k] : null; return (v == null || !isFinite(v)) ? null : v; };
  // 라오어 거치식 행: 구간 선택 시 XIRR(세전)은 그 구간 CAGR 과 같다(돈이 첫날 한 번만 들어옴) → 비우지 않고 채운다.
  // 적립식 행이 있는 표(라오어·모멘텀 미국 TQQQ·코인)의 나머지 행은 모두 첫날 한 번만 입금 — 전체 기간 XIRR = CAGR 을
  // 데이터로 확인했다(2026-11-30). 그래서 구간 선택 시 XIRR 칸을 그 구간 CAGR 로 채운다.
  const lumpXirr = (r, col) => flowAware && !r.dca && !flowSet.has(r.name) && dcaKey(col) === 'xirr' && r.metrics ? r.metrics.CAGR : undefined;
  const note = document.getElementById('basic-cols-note');
  if (note) {
    const trimmed = isBasic() && cols.length < all.length;
    note.classList.toggle('hidden', !trimmed);
    if (trimmed) note.innerHTML = _L(`핵심 ${cols.length}개 지표만 보여 주고 있습니다 — ` +
      `연변동성·Sortino·Calmar 등 나머지 ${all.length - cols.length}개는 우측 상단 <b>전문가용</b>에서 볼 수 있습니다.`,
      `Showing only ${cols.length} key metrics — the other ${all.length - cols.length} (annual volatility, Sortino, Calmar …) are under <b>Expert</b> at the top right.`);
  }
  const pct = new Set(d.pct_cols);
  const ratio = new Set(d.ratio_cols);

  const arrow = c => (state.sort.col === c ? (state.sort.dir < 0 ? ' ▾' : ' ▴') : '');
  // 월봉 데이터셋(freq≠'D')이면 월말 종가라 장중 낙폭이 안 잡혀 위험지표가 축소될 수 있음을 열 헤더 툴팁으로 안내.
  const TH_TIP = (d.freq !== 'D') ? {
    'MDD': '월말 종가 기준 최대낙폭 — 장중 저점은 반영되지 않아 실제보다 축소될 수 있습니다',
    '연변동성': '월간 수익률의 연환산 변동성 — 일간 등락은 반영되지 않습니다',
    'Calmar': 'MDD가 월말 기준이라 실제보다 커(좋아) 보일 수 있습니다',
    'Sharpe': '월간 수익률 기준 — 월말 데이터라 위험이 과소평가될 수 있습니다',
    'Sortino': '월간 하락 수익률 기준 — 월말 데이터라 위험이 과소평가될 수 있습니다',
  } : {};
  if (flowAware) cols.filter(c => c.startsWith('XIRR')).forEach(c => {
    TH_TIP[c] = '구간을 고르면 거치식은 그 구간 CAGR로 채우고, 라오어 핵심 비교의 월 적립 행은 구간 시작부터 다시 계산합니다(세후와 그 밖의 적립식 행은 전체 기간에서만).';
  });
  if (rows.some(r => r.dca)) {   // 월 적립 행이 있으면 MDD·총수익 정의를 헤더에 밝힌다
    if (m2c.mdd && cols.includes(m2c.mdd)) TH_TIP[m2c.mdd] = '거치식은 시간가중 낙폭과 같고, 월 적립은 납입이 포함된 계좌 평가액 기준입니다.';
    if (m2c.total && cols.includes(m2c.total)) TH_TIP[m2c.total] = '거치식 = 최종 ÷ 시드 − 1, 월 적립 = 최종 평가액 ÷ 납입 원금 − 1 (적립식 행은 CAGR 대신 XIRR로 비교).';
  }
  // 레버리지 + 낙폭 방어: CAGR·MDD 등은 수수료만 반영한 **세전** 곡선 — 적립식 ⑥(세후)과 헷갈리지 않게 머리글에 밝힌다(2026-12-02).
  const preTax = !!d.levdef;
  const PRE_TAX_COLS = new Set([m2c.CAGR || 'CAGR', m2c.mdd || 'MDD', '총수익']);
  if (preTax) PRE_TAX_COLS.forEach(c => { if (cols.includes(c)) TH_TIP[c] = '수수료만 반영한 세전 곡선 기준 — 양도세까지 낸 결과는 XIRR(KRW)세후 열(원화 탭)'; });
  // 툴팁 = 용어 풀이(gloss.js) + 이 데이터셋만의 주의(TH_TIP, ※). 위 주의 문구는 정의를 되풀이하지 않는다(2026-12-03).
  const thCell = c => {
    const tip = [_gloss(c), TH_TIP[c] && '※ ' + TH_TIP[c]].filter(Boolean).join('\n');
    const label = preTax && PRE_TAX_COLS.has(c) ? `${c} <span class="muted">(세전)</span>` : c;
    return `<th class="sortable${tip ? ' has-tip' : ''}" data-col="${c}"${tip ? ` title="${_esc(tip)}"` : ''}>${label}${arrow(c)}</th>`;
  };
  const thead = '<thead><tr><th class="name sortable" data-col="이름">전략' + arrow('이름') + '</th>' +
    cols.map(thCell).join('') + '</tr></thead>';

  const fmtDisplay = (col, v) => pct.has(col) ? fmtPctScaled(v) : ratio.has(col) ? fmtRatio(v) : fmtPlain(v);

  // 리더보드 정렬: 선택 열의 값으로 행 정렬(전략 비교 탭에서 순위 비교). 결측은 항상 맨 뒤.
  const sortVal = (r, col) => {
    if (col === '이름') return r.name;
    if (col === '기간') return r.period;
    if (isFlowBlank(r, col)) return null;
    if (r.dca) { const v = dcaVal(r, col); return v == null ? null : (fullPeriod && pct.has(col) ? v * 100 : v); }
    if (fullPeriod) { const v = (d.table_display[r.name] || {})[col]; return (v == null) ? null : +v; }
    const lx = lumpXirr(r, col);
    if (lx !== undefined) return (lx == null || isNaN(lx)) ? null : +lx;
    const mkey = state.colToMetric[col];
    if (!mkey) return null;
    const v = r.metrics[mkey];
    return (v == null || isNaN(v)) ? null : +v;
  };
  let trows = rows;
  if (state.sort.col && (state.sort.col === '이름' || cols.includes(state.sort.col))) {
    const col = state.sort.col, dir = state.sort.dir;
    trows = [...rows].sort((a, b) => {
      const va = sortVal(a, col), vb = sortVal(b, col);
      const na = (va == null || (typeof va === 'number' && isNaN(va)));
      const nb = (vb == null || (typeof vb === 'number' && isNaN(vb)));
      if (na && nb) return 0;
      if (na) return 1;          // 결측은 방향 무관 맨 뒤
      if (nb) return -1;
      if (typeof va === 'string') return dir * va.localeCompare(vb, 'ko');
      return dir * (va - vb);
    });
  }

  // ③ 모든 백테스트 탭: 열마다 1등 칸(🥇 초록)·꼴찌 칸(연한 빨강) — 정렬과 같은 값(sortVal)으로 고른다.
  //    적립식 행(돈이 중간에 들어옴)은 XIRR 열에서만 겨룬다(다른 열은 시간가중이라 매수후보유와 같은 숫자).
  const bestOn = _bestEligible(d) && rows.filter(r => !r.dca && !flowSet.has(r.name)).length >= 3;
  const inPool = (r, col) => col.startsWith('XIRR') || (!r.dca && !flowSet.has(r.name));
  const ext = bestOn ? window.BEST.columnExtremes(trows.map(r => r.name), cols,
    (n, c) => { const r = trows.find(x => x.name === n); if (!inPool(r, c)) return null; const v = sortVal(r, c); return typeof v === 'number' ? v : null; }) : {};
  // ② 효율선 표시 — 지금 기간, 거치식 행 중 효율선(점들을 감싸는 경계, BEST.efficientFrontier) 위 행의 이름 옆에 '효율'.
  const effNow = bestOn ? _nowFrontier(rows.filter(r => !r.dca && !flowSet.has(r.name)), fullPeriod) : new Set();
  const effTag = r => effNow.has(r.name) ? '<span class="eff-tag" title="효율선 위 — 지금 기간에 다른 전략 하나나 두 전략을 섞은 조합도 같은 낙폭에서 더 벌지 못함(CAGR·MDD 기준)">효율</span>' : '';
  const mark = (r, col, html) => {
    const x = ext[col]; if (!x || !inPool(r, col)) return html;
    const v = sortVal(r, col);
    if (v === x.best) return html.replace('<td ', '<td class="cell-best" title="이 열 1등" ').replace(/(>)([^<]*)(<\/td>)$/, '$1🥇 $2$3');
    if (v === x.worst) return html.replace('<td ', '<td class="cell-worst" title="이 열 꼴찌" ');
    return html;
  };
  const body = trows.map(r => {
    const disp = d.table_display[r.name] || {};
    const tds = cols.map(col => mark(r, col, (() => {
      // 기간: 항상 현재 윈도우에서 도출
      if (col === '기간') return `<td data-label="기간">${r.period}</td>`;
      if (isFlowBlank(r, col)) return `<td class="muted" data-label="${col}" title="${LAOER_FLOW_TIP}">—</td>`;
      if (r.dca) {   // 월 적립 행: 브라우저 계산값(구간·통화 반영) — 전체/구간 구분 없음
        const v = dcaVal(r, col);
        return v == null ? `<td class="muted" data-label="${col}" title="${LAOER_DCA_TIP}">—</td>`
                         : `<td data-label="${col}">${fmtPct(v)}</td>`;
      }

      // 전체기간 → CSV(table_display) 값을 그대로 표시: 프로젝트 요약표와 100% 일치.
      // (KR 전략 행은 CSV가 엔진 내부 수익률로 계산 → NAV 재계산과 2dp에서 갈릴 수 있어
      //  헤드라인은 CSV 값을 신뢰원으로 사용.)
      if (fullPeriod) return `<td data-label="${col}">${fmtDisplay(col, disp[col])}</td>`;

      // 구간 선택 → NAV 기반 클라이언트 재계산(재정규화). 브라우저엔 NAV만 있다.
      const lx = lumpXirr(r, col);
      if (lx !== undefined) return `<td data-label="${col}" title="거치식은 XIRR = CAGR (선택 구간)">${fmtPct(lx)}</td>`;
      const mkey = state.colToMetric[col];
      if (mkey) {
        const v = r.metrics[mkey];
        const txt = pct.has(col) ? fmtPct(v) : ratio.has(col) ? fmtRatio(v) : fmtPlain(v);
        return `<td data-label="${col}">${txt}</td>`;
      }
      // 구간에서는 재계산 불가(연회전율/XIRR/양도세 등) → —
      return `<td class="muted" data-label="${col}">—</td>`;
    })())).join('');
    const focus = bestOn && state.bestFocus === r.name ? ' class="row-focus"' : '';
    if (r.dca) {   // 월 적립 행: 같은 자산 매수후보유 색의 '빈 칸' 견본 + 툴팁(그래프엔 없는 행)
      const c = state.colorOf[r.curve] || 'var(--muted)';
      const sw = `<span class="swatch" style="background:transparent;box-shadow:inset 0 0 0 2px ${c}"></span>`;
      return `<tr><td class="name" title="${LAOER_DCA_TIP}">${sw}${r.name}</td>${tds}</tr>`;
    }
    const sw = `<span class="swatch" style="background:${state.colorOf[r.name]}"></span>`;
    // 전략 비교(여러 데이터셋 오버레이): 이름을 누르면 그 전략이 있는 탭으로 이동(state.compareSrc: 이름 → 원본 파일)
    const src = state.compareSrc && state.compareSrc[r.name];
    if (src) return `<tr${focus}><td class="name"><button type="button" class="row-goto" data-goto-file="${_esc(src)}" title="이 전략의 탭으로 이동">${sw}${r.name}<span class="row-goto-ic">↗</span></button>${effTag(r)}</td>${tds}</tr>`;
    return `<tr${focus}><td class="name">${sw}${r.name}${effTag(r)}</td>${tds}</tr>`;
  }).join('');

  document.getElementById('metrics-table').innerHTML = thead + '<tbody>' + body + '</tbody>';
}

// ---------------------------------------------------------------------------
// 글로벌 자산배분 전용 패널 (allocation·regimes·current·extended·band_ab·events·diagnostics)
// ---------------------------------------------------------------------------
const CAT_LABEL = { us_stock: '미국 주식', kr_stock: '한국 주식', cn_stock: '중국 주식',
  in_stock: '인도 주식', gold: '금', silver: '은', us_bond: '미국 장기국채', kr_bond: '한국 국채', cash: '현금', commodities: '원자재',
  // 미국 ETF 조합(정적 배분 · run_etf_allocation) 자산키 — 없으면 진단·필터 문구에 'us_schd' 가 그대로 보였다.
  us_schd: 'SCHD 미국배당', us_spy: 'SPY S&P500', us_qqq: 'QQQ 나스닥100', us_gld: 'GLD 금' };
const GRADE_LABEL = { high: '높음', medium: '보통', low: '낮음' };

function setHidden(id, hidden) { document.getElementById(id).classList.toggle('hidden', hidden); }
function allocColor(key, j) { return CAT_COLOR[key] || PALETTE[j % PALETTE.length]; }

function renderExtras(rows, s, e) {
  const d = state.data;
  renderTargetComposition();
  renderAllocation(s, e);
  renderCurrent();
  renderExtCards(rows, s, e);
  renderBandAB();
  renderMaAB();
  renderEvents(s, e);
  renderDiag();
  renderProxySection();
  // 자산배분 데이터셋이 아니면(KR/US 등) 모든 전용 패널 숨김은 각 함수가 처리.
  void d;
}

function renderTargetComposition() {
  const tw = state.data.target_weights;
  if (!tw || !Object.keys(tw).length) { setHidden('target-comp-section', true); return; }
  setHidden('target-comp-section', false);
  const entries = Object.entries(tw).filter(([, v]) => v > 1e-9).sort((a, b) => b[1] - a[1]);
  const max = entries.length ? entries[0][1] : 1;
  const rows = entries.map(([asset, w], j) => {
    const label = CAT_LABEL[asset] || asset;
    const col = CAT_COLOR[asset] || PALETTE[j % PALETTE.length];
    const pct = (w * 100).toFixed(1);
    const barw = Math.max(2, (w / max) * 100);
    return `<div class="comp-row"><span class="comp-lab">${label}</span>` +
           `<span class="comp-bar"><span class="comp-fill" style="width:${barw}%;background:${col}"></span></span>` +
           `<span class="comp-pct">${pct}%</span></div>`;
  }).join('');
  document.getElementById('target-comp').innerHTML = rows;
}

function renderAllocation(s, e) {
  const a = state.data.allocation;
  if (!a || !a.dates || !a.dates.length) { setHidden('alloc-section', true); return; }
  setHidden('alloc-section', false);
  const idx = [];
  for (let i = 0; i < a.dates.length; i++) if (a.dates[i] >= s && a.dates[i] <= e) idx.push(i);
  const x = idx.map(i => a.dates[i]);
  const series = a.assets.map(k => ({ key: k, vals: a.weights[k] || [] }));
  series.push({ key: 'cash', vals: a.cash || [] });
  const traces = series.map((so, j) => ({
    type: 'scatter', mode: 'lines', name: CAT_LABEL[so.key] || so.key, x,
    y: idx.map(i => (so.vals[i] || 0) * 100), stackgroup: 'one',
    line: { width: 0.5, color: allocColor(so.key, j) }, fillcolor: allocColor(so.key, j),
    hovertemplate: '%{y:.1f}%<extra>' + (CAT_LABEL[so.key] || so.key) + '</extra>',
  }));
  const title = state.data.kind === 'dynamic'
    ? '포지션 추이 — 매달 보유 비중 % (색 전환 = 자산 교체)'
    : '자산배분 추이 — 보유 비중 % (드리프트 + 리밸런싱 스냅)';
  const layout = baseLayout(title, '비중 %');
  layout.yaxis.range = [0, 100];
  layout.hovermode = 'x unified';
  Plotly.react('chart-alloc', traces, layout, PLOTCFG);
}

function renderCurrent() {
  const c = state.data.current;
  if (!c) { setHidden('current-section', true); return; }
  setHidden('current-section', false);
  document.getElementById('current-meta').textContent = _L(`${c.date} 기준 · ${c.regime}`, `as of ${c.date} · ${_tr(c.regime)}`);
  const w = c.weights || {};
  const pills = Object.keys(w).map((k, j) => {
    const col = PALETTE[j % PALETTE.length];
    return `<span class="pill" style="border-color:${col}"><span class="swatch" style="background:${col}"></span>` +
           `${k} ${(w[k] * 100).toFixed(1)}%</span>`;
  }).join('');
  document.getElementById('current-pos').innerHTML = pills || '<span class="muted">—</span>';
}

function bestWorstMonth(dates, rebased) {
  let best = null, worst = null;
  for (let i = 1; i < rebased.length; i++) {
    const v = rebased[i] / rebased[i - 1] - 1;
    if (best === null || v > best.v) best = { v, d: dates[i].slice(0, 7) };
    if (worst === null || v < worst.v) worst = { v, d: dates[i].slice(0, 7) };
  }
  return { best, worst };
}
function bestWorstYear(dates, rebased) {
  const ar = annualReturns(dates, rebased);
  if (!ar.length) return { best: null, worst: null };
  let best = ar[0], worst = ar[0];
  for (const a of ar) { if (a.ret > best.ret) best = a; if (a.ret < worst.ret) worst = a; }
  return { best: { v: best.ret, d: best.year }, worst: { v: worst.ret, d: worst.year } };
}
function monthsBetween(d1, d2) {            // "YYYY-MM[-DD]" → 정수 달력 개월 차(freq 무관)
  const a = d1.split('-'), b = d2.split('-');
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
}
function mddEpisodeJS(dates, nav) {
  let peak = nav[0], peakI = 0, maxdd = 0, mp = 0, mt = 0;
  for (let i = 0; i < nav.length; i++) {
    const v = nav[i]; if (v > peak) { peak = v; peakI = i; }
    const dd = peak > 0 ? (peak - v) / peak : 0;
    if (dd > maxdd) { maxdd = dd; mp = peakI; mt = i; }
  }
  const pv = nav[mp]; let rec = false, ri = nav.length - 1;
  for (let i = mt + 1; i < nav.length; i++) if (nav[i] >= pv) { rec = true; ri = i; break; }
  // 인덱스 간격이 아니라 날짜 기준 달력 개월(일별·월별 트랙 모두 정확).
  const uw = monthsBetween(dates[mp], dates[rec ? ri : nav.length - 1]);
  return { peak: dates[mp].slice(0, 7), trough: dates[mt].slice(0, 7),
           recovery: rec ? dates[ri].slice(0, 7) : '', underwater: uw, recovered: rec };
}
function renderExtCards(rows, s, e) {
  const em = state.data.extended_metrics;
  if (!em) { setHidden('ext-section', true); return; }
  const row = primaryRow(rows);                 // 주력(또는 첫 표시) 전략 — 비교 뷰에서도 견고
  if (!row) { setHidden('ext-section', true); return; }
  setHidden('ext-section', false);
  document.getElementById('ext-for').textContent = `— ${row.name} (선택 구간 재계산)`;
  const bm = bestWorstMonth(row.dates, row.rebased);
  const by = bestWorstYear(row.dates, row.rebased);
  const ep = mddEpisodeJS(row.dates, row.rebased);
  const card = (lab, val, sub) => `<div class="ext-card"><div class="lab">${lab}</div>` +
    `<div class="val">${val}</div><div class="sub">${sub}</div></div>`;
  const sign = v => (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const html =
    card('최고 월', bm.best ? sign(bm.best.v) : '—', bm.best ? bm.best.d : '') +
    card('최악 월', bm.worst ? sign(bm.worst.v) : '—', bm.worst ? bm.worst.d : '') +
    card('최고 연도', by.best ? sign(by.best.v) : '—', by.best ? by.best.d : '') +
    card('최악 연도', by.worst ? sign(by.worst.v) : '—', by.worst ? by.worst.d : '') +
    card('MDD 회복', ep.recovered ? `${ep.underwater}개월` : `${ep.underwater}개월+ 미회복`,
         `${ep.peak} → ${ep.trough}${ep.recovery ? ' → ' + ep.recovery : ''}`);
  document.getElementById('ext-cards').innerHTML = html;
}

// ---------------------------------------------------------------------------
// 분석 강화(클라이언트): 롤링 수익률 · 최대 낙폭 Top-N · 월별 수익률 히트맵
// 활성 데이터셋의 NAV(rows)에서 즉석 계산. render() 경로(백테스트 뷰)에서만 호출됨.
// ---------------------------------------------------------------------------
function percentile(sorted, p) {
  if (!sorted.length) return NaN;
  const idx = (sorted.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
function primaryRow(rows) {
  const em = state.data.extended_metrics;
  const pname = em ? Object.keys(em)[0] : null;
  return rows.find(r => r.name === pname) || (em && rows.find(r => r.name in em)) || rows[0];
}
/** 롤링 N년 CAGR — 각 끝점 i에서 ≥years 인 가장 짧은 창(시작 k). k 단조증가(투포인터). */
function rollingCagr(dates, nav, years) {
  const out = []; let k = 0;
  for (let i = 0; i < nav.length; i++) {
    while (k + 1 <= i && yearsBetween(dates[k + 1], dates[i]) >= years) k++;
    if (yearsBetween(dates[k], dates[i]) >= years - 1e-6) {
      const yr = yearsBetween(dates[k], dates[i]);
      out.push({ date: dates[i], cagr: Math.pow(nav[i] / nav[k], 1 / yr) - 1 });
    }
  }
  return out;
}
function renderRolling(rows) {
  if (!rows.length) { setHidden('rolling-section', true); return; }
  const pr = primaryRow(rows);
  const span = yearsBetween(pr.dates[0], pr.dates[pr.dates.length - 1]);
  if (span < 1) { setHidden('rolling-section', true); return; }   // 1년 미만이면 롤링 무의미
  setHidden('rolling-section', false);
  let years = (state.rolling && state.rolling.years) || 0;
  if (!years) years = span >= 10 ? 5 : span >= 6 ? 3 : 1;          // 자동
  const sel = document.getElementById('rolling-window');
  if (sel) sel.value = String((state.rolling && state.rolling.years) || 0);
  const traces = [], pPts = [];
  for (const r of rows) {
    const rc = rollingCagr(r.dates, r.nav, years);
    if (!rc.length) continue;
    traces.push({ type: 'scatter', mode: 'lines', name: r.name, x: rc.map(p => p.date),
      y: rc.map(p => p.cagr * 100), line: { width: 1.4, color: state.colorOf[r.name] },
      hovertemplate: `%{y:.1f}%<extra>${r.name} · ${years}년 롤링</extra>` });
    if (r.name === pr.name) pPts.push(...rc.map(p => p.cagr));
  }
  const cardsEl = document.getElementById('rolling-cards');
  if (pPts.length) {
    const s = [...pPts].sort((a, b) => a - b);
    const card = (lab, v, sub) => `<div class="ext-card"><div class="lab">${lab}</div><div class="val">${v}</div><div class="sub">${sub}</div></div>`;
    const pos = (pPts.filter(x => x > 0).length / pPts.length * 100).toFixed(0);
    cardsEl.innerHTML =
      card('최저', fmtPct(s[0]), _L(`${years}년 롤링 · ${pr.name}`, `${years}-yr rolling · ${_tr(pr.name)}`)) +
      card('하위 25%', fmtPct(percentile(s, 0.25)), _L(`${pPts.length}개 창`, `${pPts.length} windows`)) +
      card('중앙값', fmtPct(percentile(s, 0.5)), '') +
      card('상위 25%', fmtPct(percentile(s, 0.75)), '') +
      card('최고', fmtPct(s[s.length - 1]), '') +
      card('양(+) 창 비율', pos + '%', '손실 없이 끝난 비율');
  } else {
    cardsEl.innerHTML = `<p class="period-note">선택 구간이 ${years}년보다 짧아 롤링 분석 불가 — 더 긴 구간이나 짧은 창을 선택하세요.</p>`;
  }
  Plotly.react('chart-rolling', traces, baseLayout(`${years}년 롤링 CAGR (창 종료일 기준)`, '연율 CAGR %'), PLOTCFG);
}

/** 가장 깊은 낙폭 에피소드 Top-N (고점→저점→회복). mddEpisodeJS 다중화. */
function topDrawdowns(dates, nav, n) {
  const eps = []; let peak = nav[0], peakI = 0, inDD = false, trV = nav[0], trI = 0;
  for (let i = 1; i < nav.length; i++) {
    const v = nav[i];
    if (v >= peak) { if (inDD) { eps.push({ peakI, trI, recI: i, rec: true }); inDD = false; } peak = v; peakI = i; }
    else if (!inDD) { inDD = true; trV = v; trI = i; }
    else if (v < trV) { trV = v; trI = i; }
  }
  if (inDD) eps.push({ peakI, trI, recI: nav.length - 1, rec: false });
  const months = (a, b) => Math.round(yearsBetween(dates[a], dates[b]) * 12);
  return eps.map(e => ({
    depth: nav[e.trI] / nav[e.peakI] - 1, peak: dates[e.peakI].slice(0, 7), trough: dates[e.trI].slice(0, 7),
    recovery: e.rec ? dates[e.recI].slice(0, 7) : '', recovered: e.rec,
    underwater: months(e.peakI, e.rec ? e.recI : nav.length - 1),
  })).sort((a, b) => a.depth - b.depth).slice(0, n);
}
// 최대 낙폭 Top-5 · 월별 히트맵이 공유하는 '분석 곡선'(state.topddCurve). 선택 곡선이 체크 해제돼
// 현재 rows 에 없으면 대표 곡선(primaryRow)으로 대체한다. 두 패널의 선택 상자는 같은 값을 가리킨다.
function analysisRow(rows) {
  return (rows.length > 1 && state.topddCurve && rows.find(r => r.name === state.topddCurve)) || primaryRow(rows);
}
function _syncCurveSelect(wrapId, selId, rows, chosen) {
  const wrap = document.getElementById(wrapId), selEl = document.getElementById(selId);
  if (!wrap || !selEl) return;
  if (rows.length > 1) {
    wrap.classList.remove('hidden');
    const sig = rows.map(r => r.name).join('|');
    if (selEl.dataset.sig !== sig) {
      selEl.innerHTML = '';
      rows.forEach(r => { const o = document.createElement('option'); o.value = o.textContent = r.name; selEl.appendChild(o); });
      selEl.dataset.sig = sig;
    }
    selEl.value = chosen.name;
  } else { wrap.classList.add('hidden'); }
}
// 곡선 선택 변경 → 두 패널만 다시 그림(전체 render 불필요 — 마지막 rows 재사용)
function onAnalysisCurveChange(name) {
  state.topddCurve = name;
  const rows = state._lastRows || [];
  if (!rows.length) return render();
  renderTopDD(rows);
  renderMonthlyHeatmap(rows);
}
function renderTopDD(rows) {
  if (!rows.length) { setHidden('topdd-section', true); return; }
  setHidden('topdd-section', false);
  const chosen = analysisRow(rows);
  _syncCurveSelect('topdd-curvewrap', 'topdd-curve', rows, chosen);
  document.getElementById('topdd-for').textContent = `— ${chosen.name}`;
  const dd = topDrawdowns(chosen.dates, chosen.nav, 5);
  const head = '<thead><tr><th class="name">순위</th><th>고점</th><th>저점</th><th>낙폭</th><th>회복</th><th>수중(개월)</th></tr></thead>';
  const body = dd.map((e, i) => `<tr><td class="name" data-label="순위">${i + 1}</td>` +
    `<td data-label="고점">${e.peak}</td><td data-label="저점">${e.trough}</td>` +
    `<td class="neg" data-label="낙폭">${fmtPct(e.depth)}</td>` +
    `<td data-label="회복">${e.recovered ? e.recovery : '<span class="muted">미회복</span>'}</td>` +
    `<td data-label="수중(개월)">${e.underwater}</td></tr>`).join('');
  document.getElementById('topdd-table').innerHTML = head + '<tbody>' + (body || '<tr><td class="muted">낙폭 없음</td></tr>') + '</tbody>';
}

/** 월별 수익률 행렬(연×월) — 월말 리샘플 후 전월 대비. 첫 달 null. */
function monthlyReturnsMatrix(dates, nav) {
  const monthEnd = new Map();
  for (let i = 0; i < dates.length; i++) monthEnd.set(dates[i].slice(0, 7), nav[i]);
  const keys = Array.from(monthEnd.keys()).sort();
  const ret = new Map();
  for (let k = 1; k < keys.length; k++) ret.set(keys[k], monthEnd.get(keys[k]) / monthEnd.get(keys[k - 1]) - 1);
  const years = Array.from(new Set(keys.map(k => k.slice(0, 4)))).sort();
  const z = years.map(y => Array.from({ length: 12 }, (_, m) => {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    return ret.has(key) ? ret.get(key) : null;
  }));
  return { years, z };
}
/** 연×월 행렬에서 연도별 연간 수익률 = 그 해 non-null 월수익의 복리 곱(−1). 전부 결측이면 null. */
function annualReturnsFromMatrix(z) {
  return z.map(row => {
    const vals = row.filter(v => v != null);
    return vals.length ? vals.reduce((acc, v) => acc * (1 + v), 1) - 1 : null;
  });
}
function renderMonthlyHeatmap(rows) {
  if (!rows.length) { setHidden('monthly-hm-section', true); return; }
  const pr = analysisRow(rows);
  const { years, z } = monthlyReturnsMatrix(pr.dates, pr.nav);
  if (!years.length || z.flat().filter(v => v != null).length < 2) { setHidden('monthly-hm-section', true); return; }
  setHidden('monthly-hm-section', false);
  _syncCurveSelect('monthly-hm-curvewrap', 'monthly-hm-curve', rows, pr);
  document.getElementById('monthly-hm-for').textContent = `— ${pr.name}`;
  const months = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];
  const YEAR_COL = '연간';
  const fmt = v => v == null ? '' : (v > 0 ? '+' : '') + (v * 100).toFixed(1);
  const muted = cssVar('--chart-muted');
  const CS = [[0, '#dc2626'], [0.5, '#f1f5f9'], [1, '#16a34a']];
  const tf = { size: 12, color: '#0f172a' };
  // 셀 숫자로 값이 다 보이므로 컬러바는 생략(showscale:false) — 월별·연간 모두.
  // 연간 열은 월과 스케일(±수십% vs ±몇%)이 달라 색이 뭉개지고, 단일열 heatmap을 같은 축에 얹으면
  // 셀 폭을 못 정해 저 멀리 밀린다 → 연간은 자기 x축(x2)에 두고 도메인을 월 패널 바로 옆에 붙인다.
  const amax = Math.max(0.01, ...z.flat().filter(v => v != null).map(Math.abs));
  const monthTrace = { type: 'heatmap', z: z.map(r => r.map(v => v == null ? null : v * 100)), x: months, y: years,
    xaxis: 'x', yaxis: 'y', text: z.map(r => r.map(fmt)), texttemplate: '%{text}', textfont: tf,
    zmid: 0, zmin: -amax * 100, zmax: amax * 100, colorscale: CS, xgap: 2, ygap: 2, showscale: false,
    hovertemplate: '%{y} %{x}<br>%{z:.1f}%<extra></extra>' };
  const annual = annualReturnsFromMatrix(z);
  const aamax = Math.max(0.01, ...annual.filter(v => v != null).map(Math.abs));   // 연간 자체 색 스케일
  const yearTrace = { type: 'heatmap', z: annual.map(v => [v == null ? null : v * 100]), x: [YEAR_COL], y: years,
    xaxis: 'x2', yaxis: 'y', text: annual.map(v => [fmt(v)]), texttemplate: '%{text}', textfont: tf,
    zmid: 0, zmin: -aamax * 100, zmax: aamax * 100, colorscale: CS, xgap: 2, ygap: 2, showscale: false,
    hovertemplate: _L('%{y}년 연간', '%{y} full year') + '<br>%{z:.1f}%<extra></extra>' };
  const layout = baseLayout('', '');
  layout.margin = { l: 48, r: 10, t: 24, b: 16 };
  // 월 12열 + 연간 1열이 같은 셀 폭이 되도록 도메인 배분(총 13열). 사이 gap 1.2%만 띄워 '붙여' 배치.
  const mDom = 0.88, cellW = mDom / 12, gap = 0.012;
  layout.xaxis = { domain: [0, mDom], anchor: 'y', tickfont: { color: muted, size: 11 }, side: 'top', automargin: true };
  layout.xaxis2 = { domain: [mDom + gap, Math.min(1, mDom + gap + cellW)], anchor: 'y',
                    tickfont: { color: muted, size: 11 }, side: 'top', automargin: true };
  layout.yaxis = { anchor: 'x', tickfont: { color: muted, size: 11 }, automargin: true, autorange: 'reversed' };
  delete layout.legend; layout.hovermode = 'closest';
  // 연도(행) 수에 비례해 높이를 키워 셀이 짧아지지 않게(글씨 가독성). 기간 길수록(20년+) 효과 큼.
  const H = Math.max(360, years.length * 26 + 90);
  layout.height = H;
  document.getElementById('chart-monthly-hm').style.height = H + 'px';
  Plotly.react('chart-monthly-hm', [monthTrace, yearTrace], layout, PLOTCFG);
}

// 지표별 ON/OFF/차이 표(밴드 A/B·MA A/B 공용). better<0 = 작을수록 좋음(연변동성).
const _AB_DEFS = [
  ['CAGR', 'CAGR', 'pct', 1], ['MDD', 'MDD', 'pct', 1], ['연변동성', 'ann_vol', 'pct', -1],
  ['Sharpe', 'sharpe', 'ratio', 1], ['Sortino', 'sortino', 'ratio', 1],
  ['Calmar', 'calmar', 'ratio', 1], ['월승률', 'win_rate', 'pct', 1],
];
function _renderAbTable(tableId, ab, onLabel, offLabel) {
  const f = (k, v) => k === 'pct' ? fmtPct(v) : fmtRatio(v);
  const rowsH = _AB_DEFS.map(([lab, key, kind, better]) => {
    const on = ab.on[key], off = ab.off[key];
    const diff = (on - off) * better;   // >0 → ON 이 더 나음
    const cls = Math.abs(on - off) < 1e-9 ? '' : (diff > 0 ? 'pos' : 'neg');
    const diffTxt = kind === 'pct' ? fmtPct(on - off) : fmtRatio(on - off);
    return `<tr><td class="name">${lab}</td><td data-label="${onLabel}">${f(kind, on)}</td><td data-label="${offLabel}">${f(kind, off)}</td>` +
           `<td class="${cls}" data-label="차이">${diffTxt}</td></tr>`;
  }).join('');
  document.getElementById(tableId).innerHTML =
    `<thead><tr><th class="name">지표</th><th>${onLabel}</th><th>${offLabel}</th><th>차이</th></tr></thead>` +
    '<tbody>' + rowsH + '</tbody>';
}

function renderBandAB() {
  const ab = state.data.band_ab;
  if (!ab || !ab.on || !ab.off) { setHidden('bandab-section', true); return; }
  setHidden('bandab-section', false);
  _renderAbTable('bandab-table', ab, '밴드 ON', '밴드 OFF');
}

function renderMaAB() {
  const ab = state.data.ma_ab;
  if (!ab || !ab.on || !ab.off) { setHidden('maab-section', true); return; }
  setHidden('maab-section', false);
  _renderAbTable('maab-table', ab, '필터 ON', '필터 OFF');
  const mf = state.data.ma_filter, note = document.getElementById('maab-note');
  if (note) {
    if (mf && mf.assets) {
      const parts = Object.entries(mf.assets).map(([id, a]) => {
        const pct = a.pct_in_market != null ? _L(`${(a.pct_in_market * 100).toFixed(0)}% 보유`, `${(a.pct_in_market * 100).toFixed(0)}% held`) : '';
        const src = a.source === 'daily' ? _L(`일봉 ${a.daily_since || ''}~`, `daily ${a.daily_since || ''}~`)
          : (a.source === 'exempt' ? _L('필터 면제', 'filter exempt') : _L('월봉 근사', 'monthly approx.'));
        return `${_tr(CAT_LABEL[id] || id)} ${pct} (${src})`;
      });
      note.textContent = _L(`${mf.window || 200}일선 신호 — `, `${mf.window || 200}-day signal — `) + parts.join(' · ');
    } else note.textContent = '';
  }
}

function renderEvents(s, e) {
  const ev = state.data.rebalance_events;
  if (!ev) { setHidden('events-section', true); return; }
  setHidden('events-section', false);
  const sm = s.slice(0, 7), em = e.slice(0, 7);
  const inWin = ev.filter(x => x.date >= sm && x.date <= em);
  document.getElementById('events-count').textContent = inWin.length;
  document.getElementById('events').innerHTML = inWin.map(x => {
    const cls = x.trigger === 'band' ? 'badge band' : 'badge';
    const lab = x.trigger === 'band' ? '밴드' : '정기';
    return `<span class="${cls}">${x.date} ${lab} ${(x.turnover * 100).toFixed(0)}%</span>`;
  }).join('') || '<span class="muted">구간 내 리밸런싱 없음</span>';
}

// 대체(합성) 데이터 설명 — 상장 전 기간을 다른 데이터로 채운 데이터셋의 proxy_info(src/data/us/etf_proxy.py).
// 정적 배분 데이터셋 화면과 미국 ETF 플레이그라운드가 같은 HTML 을 쓴다. 근거 문서: docs/us_etf_proxies.md.
function _proxyInfoHtml(info) {
  if (!info || !(info.assets || []).length) return '';
  const pct = v => (v == null ? '—' : (v * 100).toFixed(2) + '%');
  const sgn = v => (v == null ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(2) + '%p');
  const assets = info.assets.map(a => {
    const rows = (a.segments || []).map(g => {
      const real = (g.kind || '').startsWith('실제');
      const src = g.url ? `<a href="${_esc(g.url)}" target="_blank" rel="noopener">${_esc(g.source || '')}</a>` : _esc(g.source || '');
      return `<tr><td class="name">${_esc(g.from)} ~ ${_esc(g.until)}</td><td data-label="데이터">${_esc(g.label)}</td>` +
             `<td data-label="종류"><span class="proxy-kind ${real ? 'real' : 'sub'}">${_esc(g.kind || '')}</span></td>` +
             `<td class="muted" data-label="출처">${src}</td></tr>`;
    }).join('');
    return `<h4>${_esc(a.label)}</h4><p>${_esc(a.what || '')}</p>` +
      '<div class="table-wrap"><table class="diag-table proxy-seg"><thead><tr><th class="name">기간</th><th>데이터</th>' +
      '<th>종류</th><th>출처</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      `<p><em>${_L('왜 써도 되나', 'Why it is OK to use')}</em> — ${_esc(_tr(a.why || ''))}</p>` +
      `<p class="muted"><em>${_L('한계', 'Limits')}</em> — ${_esc(_tr(a.limits || ''))}</p>`;
  }).join('');
  const vrows = (info.validation || []).map(v =>
    `<tr><td class="name">${_esc(v.proxy_label)}</td><td data-label="비교 대상(실제)">${_esc(v.real_label)}</td>` +
    `<td data-label="겹치는 기간">${_esc(v.start)} ~ ${_esc(v.end)} <span class="muted">(${v.months}개월)</span></td>` +
    `<td data-label="상관">${v.corr.toFixed(3)}</td><td data-label="연수익 실제">${pct(v.cagr_real)}</td>` +
    `<td data-label="연수익 대체">${pct(v.cagr_proxy)}</td><td data-label="차이">${sgn(v.cagr_diff)}</td>` +
    `<td data-label="추적오차">${pct(v.te)}</td></tr>`).join('');
  const vtable = vrows
    ? '<h4>겹치는 기간 검증 — 실제 ETF vs 대체 데이터</h4>' +
      '<p class="muted">' + _L('두 데이터가 함께 있는 기간의 월간 수익률을 비교했다. 상관이 1에 가까울수록 같이 움직이고, ' +
      '연수익 차이·추적오차(연율)가 작을수록 비슷하다. ‘월평균으로 맞춤’은 대체 데이터가 그 달의 평균값일 때 실제 ETF 도 ' +
      '월평균으로 바꿔 시점을 맞춘 비교다 — 월말끼리 비교한 줄보다 상관이 크게 오르면 자산은 같고 시점 차이였다는 뜻이다. ' +
      '이 표는 주간 갱신 때마다 다시 계산된다.',
      'Monthly returns are compared over the stretch where both data exist. The closer the correlation is to 1, the more they move together, ' +
      'and the smaller the annual-return difference and tracking error (annualized), the more alike they are. “Matched to monthly average” means the real ETF was also ' +
      'converted to monthly averages when the substitute data is a monthly average, to line up the timing — if the correlation rises a lot versus the month-end line, ' +
      'the asset is the same and the gap was timing. This table is recomputed at every weekly update.') + '</p>' +
      '<div class="table-wrap"><table class="diag-table proxy-val"><thead><tr><th class="name">대체 데이터</th><th>비교 대상(실제)</th>' +
      '<th>겹치는 기간</th><th>상관</th><th>연수익 실제</th><th>연수익 대체</th><th>차이</th><th>추적오차</th></tr></thead><tbody>' +
      vrows + '</tbody></table></div>' : '';
  return `<p>${_esc(info.method || '')}</p>` + assets + vtable +
    (info.why_overall ? `<p class="theory-synth">${_esc(info.why_overall)}</p>` : '');
}
function renderProxySection() {
  const info = state.data && state.data.proxy_info;
  const html = _proxyInfoHtml(info);
  setHidden('proxy-section', !html);
  if (!html) return;
  document.getElementById('proxy-summary').textContent = _tr(info.summary || '')  // 글로벌 배분(proxy_notes)은 자체 문구
    || _L(`📎 ${info.long_start || ''} ~ 상장 전 기간은 대체(합성) 데이터 — 무엇을 어떻게 썼나`,
      `📎 ${info.long_start || ''} ~ pre-listing periods use substitute (synthetic) data — what was used and how`);
  document.getElementById('proxy-body').innerHTML = html;
}

function renderDiag() {
  const dg = state.data.diagnostics;
  if (!dg) { setHidden('diag-section', true); return; }
  setHidden('diag-section', false);
  const assetRows = (dg.assets || []).map(a => {
    const grade = a.grade ? `<span class="grade ${a.grade}">${GRADE_LABEL[a.grade] || a.grade}</span>` : '';
    const proxy = (a.proxy || []).join(' + ');
    return `<tr><td class="name">${a.label || a.asset}</td><td data-label="신뢰도">${grade}</td>` +
           `<td data-label="실제 범위">${a.range || ''}</td><td class="muted" data-label="프록시">${proxy}</td><td class="muted" data-label="비고">${a.note || ''}</td></tr>`;
  }).join('');
  const assetTable = assetRows
    ? '<table class="diag-table"><thead><tr><th class="name">자산</th><th>신뢰도</th><th>실제 범위</th>' +
      '<th>프록시</th><th>비고</th></tr></thead><tbody>' + assetRows + '</tbody></table>'
    : '';
  const fx = (dg.fx_labels && dg.fx_labels.length)
    ? `<p class="diag-fx">USD/KRW 환율: <span class="muted">${dg.fx_labels.join(' + ')}</span></p>` : '';
  const errRows = (dg.error_rows || []).map(r =>
    `<tr><td class="name">${CAT_LABEL[r.asset] || r.asset}</td><td class="muted" data-label="주된 오차 원인">${r.cause}</td>` +
    `<td data-label="CAGR 오차">${r.cagr_err}</td><td class="muted" data-label="비고">${r.note || ''}</td></tr>`).join('');
  const errTable = errRows
    ? '<h3>오차 추정</h3><table class="diag-table"><thead><tr><th class="name">자산</th><th>주된 오차 원인</th>' +
      '<th>CAGR 오차</th><th>비고</th></tr></thead><tbody>' + errRows + '</tbody></table>' : '';
  const impact = (dg.error_impact || []).map(t => `<li>${t}</li>`).join('');
  const impactBlock = impact ? `<ul class="diag-impact">${impact}</ul>` : '';
  const warns = (dg.warnings || []).filter(Boolean);
  const warnBlock = warns.length
    ? `<details class="diag-warn"><summary>경고 (${warns.length})</summary><ul>` +
      warns.map(w => `<li>${w}</li>`).join('') + '</ul></details>' : '';
  document.getElementById('diag').innerHTML = assetTable + fx + errTable + impactBlock + warnBlock;
}

// ---------------------------------------------------------------------------
// 데이터셋 로딩 / UI 구성
// ---------------------------------------------------------------------------
function buildColToMetric(d) {
  const m = {};
  for (const [mkey, col] of Object.entries(d.metric_to_col || {})) m[col] = mkey;
  return m;
}

function buildStrategyList(d) {
  state.colorOf = {};
  // 라오어 탭: '핵심 비교' 곡선이 팔레트 앞자리(서로 확실히 다른 색)를 먼저 받는다 — 15곡선 순번대로 주면
  // V4.0(보라)·TQQQ(남보라), VR(황토)·QQQ(호박)처럼 핵심 5개끼리 비슷한 색이 된다. 보기를 바꿔도 색은 그대로.
  const first = (d.laoer && d.laoer.core && d.laoer.core.lump) || [];
  const order = [...first, ...d.series.map(s => s.name).filter(n => !first.includes(n))];
  order.forEach((n, i) => { state.colorOf[n] = PALETTE[i % PALETTE.length]; });
  const html = d.series.map(s => {
    const c = state.colorOf[s.name];
    const t = stratDesc(s.name);   // 시리즈별 간략 설명(없으면 툴팁 생략)
    const tip = t ? ` title="${t.replace(/"/g, '&quot;')}"` : '';
    return `<label${tip}><input type="checkbox" value="${s.name}" checked />` +
           `<span class="swatch" style="background:${c}"></span>${s.name}</label>`;
  }).join('');
  const list = document.getElementById('strategy-list');
  list.innerHTML = html;
  list.querySelectorAll('input').forEach(c => c.addEventListener('change', render));
}

function setGlobalRange(d) {
  let lo = null, hi = null;
  for (const s of d.series) {
    if (!s.dates.length) continue;
    const a = s.dates[0], b = s.dates[s.dates.length - 1];
    if (lo === null || a < lo) lo = a;
    if (hi === null || b > hi) hi = b;
  }
  state.globalStart = lo; state.globalEnd = hi;
  const sEl = document.getElementById('start'), eEl = document.getElementById('end');
  sEl.min = lo; sEl.max = hi; eEl.min = lo; eEl.max = hi;
  sEl.value = lo; eEl.value = hi;
}

/**
 * 오버레이 비교의 기간 안내 — 시작일이 다른 전략을 겹쳤는지, 공통 구간으로 맞췄는지를 밝힌다.
 * 비교 화면에서 가장 흔한 오독이 "기간이 다른 두 곡선을 같은 잣대로 읽는 것"이라 숨기지 않는다.
 */
function _multiNote(merged, win, wanted) {
  const el = document.getElementById('multi-note'); if (!el) return;
  const starts = merged.series.map(x => (x.dates || [])[0]).filter(Boolean);
  const spread = starts.length > 1 && starts.some(a => a !== starts[0]);
  let msg = '';
  if (win) {
    msg = `📅 <b>동일 기간 ${win.lo} ~ ${win.hi}</b> 으로 맞췄습니다 — 지금 보이는 ${merged.series.length}개 전략이 ` +
      `모두 존재하는 기간이라 성과 지표를 같은 잣대로 비교할 수 있습니다. 각자의 전체 기간으로 보려면 위 <b>동일 기간</b>을 끄세요` +
      `(그 경우 시작일이 달라 직접 비교는 주의).`;
  } else if (wanted && spread) {
    msg = _L(`⚠️ 선택한 전략들이 <b>동시에 존재하는 구간이 없어</b> 공통 구간을 적용하지 못했습니다 — ` +
      `각자의 전체 기간으로 그렸으니 곡선을 직접 비교하지 마세요.`,
      `⚠️ The selected strategies <b>have no period in common</b>, so a common period could not be applied — each is drawn over its own full period; do not compare the curves directly.`);
  } else if (spread) {
    msg = _L(`⚠️ 전략마다 <b>시작일이 다릅니다</b> — 겪은 위기가 서로 달라 최종 수익을 직접 비교하면 오독합니다.`,
      `⚠️ Strategies <b>start on different dates</b> — they went through different crises, so comparing final returns directly misleads.`) +
      (state.compareCtx ? _L(` 위 <b>동일 기간</b>을 켜면 모두가 존재하는 같은 구간으로 다시 계산합니다.`, ` Turn on <b>Same period</b> above to recompute over the stretch where all of them exist.`) : '');
  }
  el.innerHTML = msg;
  el.classList.toggle('hidden', !msg);
}
async function loadDataset(file) {
  const mn = document.getElementById('multi-note'); if (mn) mn.classList.add('hidden');
  const lv = document.getElementById('laoer-view-row'); if (lv) lv.classList.add('hidden');   // 라오어 데이터셋이면 applyLaoerView 가 다시 켠다
  const ll = document.getElementById('laoer-lessons'); if (ll) ll.classList.add('hidden');    // render 를 안 거치는 화면(정량분석 등)에 남지 않게
  const lk = document.getElementById('laoer-links'); if (lk) lk.classList.add('hidden');
  const token = ++state._navToken;   // 로드 시작 = 최신 표식(setCurrency 우회 호출부 포함 모든 경로). 이후 다른 로드/내비가 오면 폐기.
  setStatus(_L('데이터 불러오는 중…', 'Loading data…'));
  try {
    const resp = await fetch('data/' + file, { cache: 'no-cache' });
    if (token !== state._navToken) return;   // 다른 전략으로 이동됨 → 이 응답 무시(오이동 방지)
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const d = await resp.json();
    if (token !== state._navToken) return;
    state.analyticsActive = false;
    state.allocCtx = null; _showAllocRebal(false);   // 정적 리밸런싱 셀렉터 기본 숨김(정적이면 아래서 재노출)
    if (d.kind === 'analytics') { setStatus(''); return enterAnalytics(d); }
    if (d.mode === 'playground') { setStatus(''); return enterPlayground(d); }
    setAnalyticsMode(false); setToolsMode(false);
    state.playground = false; state._analyticsCur = null;
    setHidden('playground', true);
    state.data = d;
    state.colToMetric = buildColToMetric(d);
    buildStrategyList(d);
    applyRebalView(false);   // 정적 배분이면 리밸런싱 주기(분기/반기) 보기대로 곡선 체크 + 주기 버튼 노출
    applyLaoerView(false);   // 라오어 탭이면 보기(핵심 비교/전체 버전)대로 곡선 체크 + 보기 버튼 노출
    // 빈 줄 접기(초보자용)를 로드 후 다시 판정 — setCategory 시점엔 직전 화면(추천=도구 모드)의 숨김이 남아 있어
    // '기간' 줄이 빈 줄로 오판돼 접힌 채 남았고, 로드 뒤에 켜지는 라오어 '보기' 줄도 같은 이유로 접혔다.
    _syncSingleChoice();
    setGlobalRange(d);
    setActivePreset(0); // 전체
    document.getElementById('meta').textContent =
      _L(`${d.title || ''} · 생성일 ${d.generated_at || '-'} · 빈도 ${d.freq === 'D' ? '일별' : '월별'}`,
        `${_tr(d.title || '')} · generated ${d.generated_at || '-'} · ${d.freq === 'D' ? 'daily' : 'monthly'}`);
    setStatus('');
    render();
    _maybeCryptoMaSensitivity(d);   // 코인 데이터셋이면 이평선 필터 민감도 섹션 표시(아니면 숨김)
    maybeInlineDailyLens(file, state.nav.currency || 'krw');   // 정적/동적 배분이면 일별 낙폭 렌즈 표시(daily_risk.json)
    // 정적 프리셋: 리밸런싱 주기·밴드 셀렉터 노출(즉석 재계산). target_weights 있는 정적(allocation)만.
    if (d.kind === 'allocation' && d.target_weights && Object.keys(d.target_weights).length) {
      state.allocCtx = { file, weights: d.target_weights, defaultRebal: d.rebalance || 'quarterly',
        defaultBand: d.band_ratio != null ? d.band_ratio : 0.2, title: d.title || '정적 배분', desc: d.description || '',
        base: state.nav.group || '정적 배분',     // 프리셋 라벨(주기 접미사 없음) — 재계산 시 이름 재구성용
        hasSemi: _hasBothRebal(d.series) };       // 사전계산 반기 곡선(run_allocation --extra-rebalance) 유무
      const sel = document.getElementById('alloc-rebal'), bnd = document.getElementById('alloc-band'),
            bon = document.getElementById('alloc-band-on');
      const hasBand = state.allocCtx.defaultBand > 0;
      if (sel) sel.value = _allocSelValue();
      if (bon) bon.checked = hasBand;
      if (bnd) { bnd.value = (hasBand ? state.allocCtx.defaultBand * 100 : 20).toFixed(0); bnd.disabled = !hasBand; }
      const ma = document.getElementById('alloc-ma');
      if (ma) ma.checked = false;     // 기본 OFF(사전계산 뷰엔 MA200 곡선·ma_ab가 이미 포함)
      _showAllocRebal(true);
      // 이평선 필터 민감도(과최적화 점검): 이 배분의 여러 이평선 창 낙폭·Sharpe. panel 로드 후 렌더.
      _ensurePanel().then(() => renderMaSensitivity('ma-sens-host', d.target_weights, state.nav.currency || 'krw')).catch(() => {});
    }
  } catch (err) {
    setStatus('데이터 로딩 실패: ' + err.message + ' (로컬에서 볼 때는 file:// 가 아니라 http 서버로 열어야 합니다)', true);
  }
}

function setStatus(msg, isError) {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.classList.toggle('error', !!isError);
}

function setActivePreset(years) {
  document.querySelectorAll('#presets button').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.years) === years);
  });
  const sEl = document.getElementById('start'), eEl = document.getElementById('end');
  if (years === 0) { sEl.value = state.globalStart; }
  else {
    const cand = isoMinusYears(state.globalEnd, years);
    sEl.value = cand < state.globalStart ? state.globalStart : cand;
  }
  eEl.value = state.globalEnd;
}

// ---------------------------------------------------------------------------
// 테마 (라이트/다크) — 무플래시 초기화는 index.html, 여기선 토글·버튼동기화·차트 재렌더.
// ---------------------------------------------------------------------------
function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
function syncThemeButton() {
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = currentTheme() === 'dark' ? '☀' : '☾';
}
function applyTheme(theme, persist) {
  document.documentElement.dataset.theme = theme;
  if (persist) { try { localStorage.setItem('ql-theme', theme); } catch (e) { /* ignore */ } }
  syncThemeButton();
  // 차트 색은 CSS 토큰 기반 → 재렌더로 새 테마 반영(분석·도구 뷰는 전용 렌더 경로).
  if (document.body.classList.contains('tools-mode')) {
    const t = state.tool || {};
    if (t.kind === 'guide') _renderGuideAllocChart();
    else if (t.kind === 'paradise') paradiseRefresh();
    else if (t.kind === 'sentiment') renderSentiment(t.data);
    else if (t.kind === 'trend') renderTrend(t.data);
    else if (t.kind === 'molit_explore') renderMolitExplore(t.data);   // 테마 토글 시 차트 재채색
    else if (t.kind === 'molit_apt') { renderAptAll(); _renderAptSelect(_aptBundle()); }
    else if (t.kind === 'dca' && state.dca) _dcaFull();               // 적립식 차트 4종 재채색
    else if (t.kind === 'dca_vix' && state.vx) _vxFull();              // VIX 연동 적립 차트 재채색
    else if (t.kind === 'dca_switch' && state.sw) _swFull();           // 이평 필터 전환 차트 재채색
    else if (t.kind === 'dca_sig' && state.sg) _sgFull();              // 9-Sig 차트 재채색
    else if (t.kind === 'dca_signal' && state.sn) _snFull();           // 신호 연동 적립 차트 재채색
    else if (t.kind === 'dca_defense' && state.dd) _ddFull();          // 낙폭 방어 적립 차트 재채색
  } else if (state.data) {
    if (state.data.kind === 'analytics') renderAnalytics(state.data);
    else { render(); if (state.sweep) renderSweep(); if (state.blendFrontier) _drawBlendFrontier(); }   // 스윕·블렌드 프론티어도 새 테마로 재색
  }
  // 이평선 민감도 차트(정적·추천)도 새 테마로 재색(캐시된 _sweep 재사용).
  ['ma-sens-host', 'reco-ma-host', 'crypto-ma-host'].forEach(h => {
    const el = document.getElementById(h);
    if (el && el._sweep) _drawMaSweep(document.getElementById(h + '-chart'), el._sweep, el._active);
  });
}
// ---------------------------------------------------------------------------
// 화면 모드 — 'basic'(초보자용, 기본) | 'expert'(전문가용)
//
// **같은 DOM 을 감추기만 한다.** 초보자용 페이지를 따로 만들면 렌더 경로가 둘로 갈라져
// "같은 전략인데 두 화면 숫자가 다름" 사고가 난다. 계산은 항상 전부 돌고 표시만 달라지므로
// 토글이 즉시이고 숫자가 어긋날 수 없다. 전문가 전용 요소는 HTML 의 data-adv 로만 표시하고
// 숨김 자체는 CSS 한 줄(html[data-mode="basic"] [data-adv])이 한다 — JS 렌더 로직은 무관.
// 저장 규약은 테마(ql-theme)와 동일하다.
// ---------------------------------------------------------------------------
function currentLevel() { return document.documentElement.dataset.mode === 'expert' ? 'expert' : 'basic'; }
function isBasic() { return currentLevel() === 'basic'; }
function syncLevelButtons() {
  const lv = currentLevel();
  document.querySelectorAll('#level-toggle button').forEach(b => b.classList.toggle('active', b.dataset.level === lv));
}
/**
 * Plotly 는 **폭 0 인 상태에서 그리면 0 폭 차트로 굳는다.** 초보자용에서 감춰진 채 그려진
 * 차트들이 전문가용으로 전환한 순간 찌그러져 보이는 함정이 여기다 — 보이게 된 차트를 전부
 * 다시 재기(resize)해야 한다. 숨겨진 요소는 offsetParent 가 null 이라 그걸로 거른다.
 */
function _resizeVisiblePlots() {
  if (typeof Plotly === 'undefined') return;
  document.querySelectorAll('.js-plotly-plot').forEach(el => {
    if (el.offsetParent !== null) { try { Plotly.Plots.resize(el); } catch (e) { /* 미초기화 차트 */ } }
  });
}
function applyLevel(level, persist) {
  const lv = (level === 'expert') ? 'expert' : 'basic';
  const changed = currentLevel() !== lv;
  document.documentElement.dataset.mode = lv;
  if (persist) { try { localStorage.setItem('ql-level', lv); } catch (e) { /* ignore */ } }
  syncLevelButtons();
  if (!changed) return;
  // 감춰졌던 영역(🧪실험실)·분류(정량분석)가 생기거나 사라지므로 **네비를 통째로** 다시 만든다.
  // setSuperCategory 만 부르면 분류 칩만 갱신되고 대분류 탭 줄은 그대로라 실험실 탭이 안 돌아온다.
  // buildNav 는 보던 대분류·분류를 보존하므로 화면이 튀지 않는다.
  if (state.manifest && state.manifest.length) buildNav();
  _syncExplainerOpen();
  _syncIntros();
  // 지표표 열 수가 모드마다 다름. 정량분석 데이터(곡선 없음)로는 그리지 않는다 — 정량분석 화면에서 초보자용으로 바꾸면
  // render 가 state.data.series 를 찾다 TypeError 가 났다(2026-11-30 메뉴 개편 E2E 에서 발견, 그 전부터 있던 버그).
  if (state.data && Array.isArray(state.data.series) && !document.body.classList.contains('tools-mode')
      && !document.body.classList.contains('analytics-mode')) render();
  _resizeVisiblePlots();
}
/**
 * 섹션 설명문(details.intro) — 초보자용은 접고, 전문가용은 펼친다.
 * 설명이 카드 위에 깔리면 읽지 않고 스크롤로 건너뛴다. 정보를 지우는 게 아니라 순서를 바꾼다.
 * 사용자가 직접 펼친 것은 존중한다(모드를 다시 건드리기 전까지 유지).
 */
function _syncIntros() {
  document.querySelectorAll('details.intro').forEach(d => { d.open = !isBasic(); });
}
/** 초보자용에서는 전략 설명 아코디언을 기본으로 펼쳐 둔다(접혀 있으면 아무도 안 연다). */
function _syncExplainerOpen() {
  const ex = document.getElementById('strategy-explainer');
  if (ex && isBasic() && !ex.hasAttribute('data-user-toggled')) ex.open = true;
}
/**
 * 첫 진입 1회 안내 — 기본값이 초보자용이라 **기존 사용자도 한 번은 단출해진 화면을 본다**.
 * 그걸 버그로 오해하지 않도록 전환 버튼과 함께 한 번만 알린다(본 뒤로는 다시 안 뜬다).
 */
function _maybeShowLevelBanner() {
  const el = document.getElementById('level-banner'); if (!el) return;
  let seen = null;
  try { seen = localStorage.getItem('ql-level-seen'); } catch (e) { seen = '1'; }   // 저장 불가 환경이면 안 띄운다
  if (seen || currentLevel() !== 'basic') return;
  el.classList.remove('hidden');
  try { localStorage.setItem('ql-level-seen', '1'); } catch (e) { /* ignore */ }
}
function setupLevel() {
  syncLevelButtons();
  const box = document.getElementById('level-toggle');
  if (box) box.addEventListener('click', e => {
    const b = e.target.closest('button[data-level]'); if (!b) return;
    applyLevel(b.dataset.level, true);
    const bn = document.getElementById('level-banner'); if (bn) bn.classList.add('hidden');
  });
  const bn = document.getElementById('level-banner');
  if (bn) bn.addEventListener('click', e => {
    const b = e.target.closest('button[data-level-banner]'); if (!b) return;
    if (b.dataset.levelBanner === 'expert') applyLevel('expert', true);
    bn.classList.add('hidden');
  });
  const ex = document.getElementById('strategy-explainer');
  if (ex) ex.addEventListener('toggle', () => ex.setAttribute('data-user-toggled', '1'));
  _syncIntros();
  _maybeShowLevelBanner();
}

function setupTheme() {
  syncThemeButton();
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.addEventListener('click', () => applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true));
  try {   // 명시적 선택이 없으면 시스템 설정 변경을 따라감
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!localStorage.getItem('ql-theme')) applyTheme(e.matches ? 'dark' : 'light', false);
    });
  } catch (e) { /* 구형 브라우저 */ }
}

function onPeriodChange() { if (state.analyticsActive) recomputeAnalytics(); else render(); }
function wireControls() {
  document.getElementById('logscale').addEventListener('change', render);
  // 전략 일괄 토글(버튼은 정적 → 1회 바인딩, 클릭 시점에 현재 체크박스 조회)
  const setAllStrategies = on => {
    document.querySelectorAll('#strategy-list input').forEach(c => { c.checked = on; });
    render();
  };
  const offBtn = document.getElementById('strat-all-off');
  const onBtn = document.getElementById('strat-all-on');
  if (offBtn) offBtn.addEventListener('click', () => setAllStrategies(false));
  if (onBtn) onBtn.addEventListener('click', () => setAllStrategies(true));
  // 라오어 월 적립 납입 기준(실질 고정 / 명목 고정)
  document.querySelectorAll('#laoer-dca-basis button').forEach(b => b.addEventListener('click', () => {
    if (b.disabled) return;
    state.laoerDcaReal = b.dataset.real === '1'; render();
  }));
  // 라오어 탭 보기 전환(핵심 비교 / 전체 버전)
  document.querySelectorAll('#laoer-view button').forEach(b => b.addEventListener('click', () => {
    state.laoerView = b.dataset.view; applyLaoerView(true);
  }));
  // 날짜 칸: 키보드로 연도를 치면 숫자 하나마다 change 가 난다(0001 → 0019 → 0199 → 1990). 전략 비교(곡선 70여 개)는
  // 그때마다 다시 그려 느리고 중간값 연도는 뜻이 없다 → 입력이 멈춘 뒤 한 번만 적용하고, 1000년 미만은 입력 중으로 보고 무시.
  let _dateTimer = null;
  const onDateEdit = () => {
    clearTimeout(_dateTimer);
    _dateTimer = setTimeout(() => {
      const yr = id => { const v = document.getElementById(id).value; return v ? +v.slice(0, 4) : NaN; };
      if (yr('start') < 1000 || yr('end') < 1000) return;
      clearPresetActive(); _cmpUserPeriod(); onPeriodChange();
    }, 400);
  };
  document.getElementById('start').addEventListener('change', onDateEdit);
  document.getElementById('end').addEventListener('change', onDateEdit);
  document.querySelectorAll('#presets button').forEach(b => {
    b.addEventListener('click', () => { setActivePreset(Number(b.dataset.years)); _cmpUserPeriod(); onPeriodChange(); });
  });
  // 정적 자산배분 리밸런싱 주기·밴드 → 즉석 재계산
  const arb = document.getElementById('alloc-rebal'), abd = document.getElementById('alloc-band'),
        abon = document.getElementById('alloc-band-on'), ama = document.getElementById('alloc-ma');
  if (arb) arb.addEventListener('change', onAllocRebalChange);
  if (abd) abd.addEventListener('change', onAllocRebalChange);
  if (abon) abon.addEventListener('change', onAllocRebalChange);
  if (ama) ama.addEventListener('change', onAllocRebalChange);
  // 분석 강화: 롤링 창 길이 · 낙폭표 곡선 선택
  const rwin = document.getElementById('rolling-window'), tddc = document.getElementById('topdd-curve');
  if (rwin) rwin.addEventListener('change', () => { state.rolling = { years: Number(rwin.value) || 0 }; render(); });
  if (tddc) tddc.addEventListener('change', () => onAnalysisCurveChange(tddc.value));
  const hmc = document.getElementById('monthly-hm-curve');
  if (hmc) hmc.addEventListener('change', () => onAnalysisCurveChange(hmc.value));
  // 리밸런싱 민감도 스윕: 실행 버튼 + 지표 토글
  const srun = document.getElementById('sweep-run');
  if (srun) srun.addEventListener('click', runRebalSweep);
  document.querySelectorAll('#sweep-metric button').forEach(b =>
    b.addEventListener('click', () => { state.sweepMetric = b.dataset.metric; renderSweep(); }));
  // 성과표 리더보드 정렬 — 열 헤더 클릭(같은 열 재클릭 시 방향 토글).
  document.getElementById('metrics-table').addEventListener('click', e => {
    const go = e.target.closest('button.row-goto[data-goto-file]');
    if (go) { const m = state.manifest.find(x => x.file === go.dataset.gotoFile); if (m) gotoDataset(m.id); return; }
    const th = e.target.closest('th[data-col]');
    if (!th || !state.data || state.data.kind === 'analytics') return;
    const col = th.dataset.col;
    if (state.sort.col === col) state.sort.dir *= -1;
    else state.sort = { col, dir: (col === '이름' ? 1 : -1) };
    state._sortByCompare = false;   // 사용자가 고른 정렬은 화면을 옮겨도 유지(예전 동작)
    render();
  });
}
function clearPresetActive() {
  document.querySelectorAll('#presets button').forEach(b => b.classList.remove('active'));
}

// ---------------------------------------------------------------------------
// 3축 네비 (카테고리 → 그룹 → 통화 토글)
// ---------------------------------------------------------------------------
const CAT_ORDER = { reco: -2, guide: -1, ranking: -0.5, dynamic: 0, static: 1, analytics: 4, compare: 5, blend: 6, momentum: 2, lev: 2.2, laoer: 2.4, dca: 2.7, crypto: 3, crypto_mix: 3.1, crypto_def: 3.2, guru_buffett: 2.9, guru_graham: 2.91, guru_greenblatt: 2.92, guru_oneil: 2.93, guru_clone: 2.94, guru_book: 2.95,
  realestate: 11, paradise: 7, sentiment: 8, trend: 9, reliability: 10, lab_rotation: 12, lab_rebal: 13, lab_blend: 14, lab_dailyrisk: 15 };
const CAT_LABEL_NAV = { reco: '추천 전략', guide: '초보자 가이드', dynamic: '동적 자산배분', static: '정적 자산배분', momentum: '추세·모멘텀', lev: '레버리지 ETF',
  ranking: '전체 전략 랭킹', dca: '적립식 시뮬레이터', laoer: '레버리지 + 낙폭 방어',
  crypto: '개별 코인', crypto_mix: '코인 포트폴리오', crypto_def: '코인 + 낙폭 방어', analytics: '정량분석', compare: '전략 비교', blend: '전략 블렌딩', realestate: '부동산',
  paradise: '낙원계산기', sentiment: '시장 심리', trend: '추세 경보', reliability: '데이터 정확도',
  lab_rotation: '전략 로테이션', lab_rebal: '리밸 주기 민감도', lab_blend: '고정 블렌드 최적화', lab_dailyrisk: '일별 vs 월별 위험',
  guru_buffett: '버핏의 알파', guru_graham: '그레이엄 (싼 주식)', guru_greenblatt: '그린블라트 (싸고 좋은 주식)', guru_oneil: '오닐 (강한 주식)', guru_clone: '13F 따라 사기', guru_book: '책 규칙 그대로' };
// 2026-12-04 분류 정리: 여러 자산 사이에 돈을 나누거나 옮기면 자산배분, 한 시장(지수 · 레버리지 ETF) 안에서 사고 빠지면
// '주식 · 레버리지'(추세·모멘텀 / 레버리지 ETF / 레버리지 + 낙폭 방어 / 적립식). 화면 주소(#/id)는 그대로.
// 영역: 자산배분 / 주식 · 레버리지 / 거장 / 코인(개별 · 포트폴리오 · 낙폭 방어) / 부동산 / 도구·지표 / 🧪 실험실.
// 거장(2026-12-05): 논문 · 책으로 정량화된 거장 전략을 같은 규칙으로 여러 시장에(버핏의 알파 — 미국 · 발표 뒤 · 일본,
// 그레이엄 · 그린블라트 · 오닐 — Ken French 정렬 포트폴리오, 미국 · 일본).
// 코인은 전통자산과 위험특성이 달라 독립 영역. 정적 글 web/strategies.html(전략 안내)도 이 순서를 따른다.
const SUPER_OF = { reco: 'reco', guide: 'guide', ranking: 'rank', dynamic: 'alloc', static: 'alloc', analytics: 'alloc', compare: 'alloc', blend: 'alloc',
  momentum: 'strat', lev: 'strat', dca: 'strat', laoer: 'strat', crypto: 'coin', crypto_mix: 'coin', crypto_def: 'coin', realestate: 're',
  paradise: 'tools', sentiment: 'tools', trend: 'tools', reliability: 'tools',
  lab_rotation: 'lab', lab_rebal: 'lab', lab_blend: 'lab', lab_dailyrisk: 'lab', guru_buffett: 'guru', guru_graham: 'guru', guru_greenblatt: 'guru', guru_oneil: 'guru', guru_clone: 'guru', guru_book: 'guru' };
const SUPER_ORDER = { reco: -2, guide: -1, rank: -0.5, alloc: 0, strat: 1, guru: 1.5, coin: 2, re: 3, tools: 4, lab: 5 };
const SUPER_LABEL = { reco: '⭐ 추천', guide: '📖 가이드', rank: '🏆 랭킹', alloc: '자산배분', strat: '주식 · 레버리지', guru: '거장', coin: '코인', re: '부동산', tools: '도구·지표', lab: '🧪 실험실' };
// 부동산 분류 칩 = 지역(전국·지수 먼저, 그다음 도시). 카테고리 re_index/re_<도시>를 네비 맵에 등록.
// 도시 추가 시 이 리스트만 갱신(build_dashboard.RE_CATS 와 동일 순서 유지).
const RE_CATS = [['re_index', '전국·지수'], ['re_서울', '서울'], ['re_경기', '경기'], ['re_인천', '인천'],
  ['re_부산', '부산'], ['re_대구', '대구'], ['re_광주', '광주'], ['re_대전', '대전'], ['re_울산', '울산'], ['re_세종', '세종']];
RE_CATS.forEach(([k, lab], i) => {
  SUPER_OF[k] = 're'; CAT_LABEL_NAV[k] = lab; CAT_ORDER[k] = 11 + i * 0.1;
  if (k !== 're_index') CAT_BLURB[k] = '국토부 실거래(MOLIT) 기반 — 시군구 거래량·전세가율·월세·전월세전환율 추이 + 개별 단지 조회·백테스트.';
});

// 초보자용에서 감추는 영역·분류 — 🧪실험실(방법론 논쟁용)과 정량분석(프론티어·상관행렬)은
// 배경지식 없이 보면 오해를 부른다. 없애는 게 아니라 전문가용에서 그대로 나온다.
const BASIC_HIDE_SUPER = new Set(['lab']);
const BASIC_HIDE_CAT = new Set(['analytics']);
function catsPresent() {
  return [...new Set(state.manifest.map(m => m.category))]
    .filter(c => !(isBasic() && BASIC_HIDE_CAT.has(c)))
    .sort((a, b) => (CAT_ORDER[a] ?? 9) - (CAT_ORDER[b] ?? 9));
}
function supersPresent() {
  return [...new Set(state.manifest.map(m => SUPER_OF[m.category] || 'etc'))]
    .filter(s => !(isBasic() && BASIC_HIDE_SUPER.has(s)))
    .sort((a, b) => (SUPER_ORDER[a] ?? 9) - (SUPER_ORDER[b] ?? 9));
}
/** 이 데이터셋이 지금 모드에서 네비에 안 보이는가(딥링크가 막다른 길이 되는 경우). */
function _hiddenInBasic(cat) {
  return isBasic() && (BASIC_HIDE_CAT.has(cat) || BASIC_HIDE_SUPER.has(SUPER_OF[cat] || 'etc'));
}
function catsInSuper(sup) {
  return catsPresent().filter(c => (SUPER_OF[c] || 'etc') === sup);
}
function groupsIn(cat) {
  const out = [];
  state.manifest.forEach(m => { if (m.category === cat && !out.includes(m.group)) out.push(m.group); });
  return out;
}
function currenciesFor(cat, g) {
  return state.manifest.filter(m => m.category === cat && m.group === g).map(m => m.currency);
}
function pickCurrency(cat, g) {
  const cs = currenciesFor(cat, g);
  for (const p of (IS_EN ? ['usd', 'krw', ''] : ['krw', 'usd', ''])) if (cs.includes(p)) return p;
  return cs[0] || '';
}
function resolveEntry(cat, g, cur) {
  const c = state.manifest.filter(m => m.category === cat && m.group === g);
  return c.find(m => m.currency === cur) || c[0];
}

function buildNav() {
  if (!state.manifest.length) {
    setStatus('표시할 데이터셋이 없습니다. build_dashboard.py 를 먼저 실행하세요.', true);
    return;
  }
  const sups = supersPresent();
  document.getElementById('super-tabs').innerHTML =
    sups.map(s => `<button type="button" data-super="${s}">${SUPER_LABEL[s] || s}</button>`).join('');
  document.querySelectorAll('#super-tabs button').forEach(
    b => b.addEventListener('click', () => setSuperCategory(b.dataset.super)));
  // 아래 둘은 **다시 만들어지지 않는 정적 요소**다. 모드 전환으로 buildNav 가 재호출되므로
  // 가드를 안 두면 리스너가 겹겹이 쌓여 한 번 바꿔도 여러 번 로드된다.
  if (!state._navWired) {
    document.getElementById('group').addEventListener('change', e => setGroup(e.target.value));
    document.querySelectorAll('#cur-toggle button').forEach(
      b => b.addEventListener('click', () => setCurrency(b.dataset.cur)));
    state._navWired = true;
  }
  // 모드 전환으로 재호출될 수 있다 — 보던 대분류가 아직 있으면 그대로 둔다(화면이 튀지 않게).
  // 첫 화면에 있을 때는 상태만 맞추고 화면은 그대로 둔다(초보자/전문가 전환이 첫 화면을 떠나게 하지 않게).
  const sup0 = sups.includes(state.nav.super) ? state.nav.super : sups[0];
  if (state.home) {
    state._navSilent = true;
    try { setSuperCategory(sup0); } finally { state._navSilent = false; }
  } else setSuperCategory(sup0);
  buildSideNav();
  if (state.home) renderHomeCards();
}
function setSuperCategory(sup) {
  state.nav.super = sup;
  document.querySelectorAll('#super-tabs button').forEach(b => b.classList.toggle('active', b.dataset.super === sup));
  const cats = catsInSuper(sup);
  document.getElementById('cat-tabs').innerHTML =
    cats.map(c => `<button type="button" data-cat="${c}">${CAT_LABEL_NAV[c] || c}</button>`).join('');
  document.querySelectorAll('#cat-tabs button').forEach(
    b => b.addEventListener('click', () => setCategory(b.dataset.cat)));
  // 모드 전환으로 칩만 다시 그린 경우 보던 분류를 그대로 유지한다(없어진 분류면 첫 칩).
  setCategory(cats.includes(state.nav.category) ? state.nav.category : cats[0]);
}
function setCategory(cat) {
  state.nav.category = cat;
  document.querySelectorAll('#cat-tabs button').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
  const groups = groupsIn(cat);
  document.getElementById('group').innerHTML = _groupOptionsHtml(cat, groups);
  _syncSingleChoice();
  setGroup(groups[0]);
}
/** 그룹의 소제목(build_dashboard._GROUP_SECTIONS → manifest section, 2026-12-04). 없으면 ''. */
function groupSection(cat, g) {
  const m = state.manifest.find(x => x.category === cat && x.group === g);
  return (m && m.section) || '';
}
/** 전략/프리셋 선택 칸 — 소제목이 있으면 <optgroup> 으로 묶는다(동적 21 · 정적 17 · 레버리지 + 낙폭 방어 14개가 가나다순 한 줄이던 것). */
function _groupOptionsHtml(cat, groups) {
  const E = _esc;
  let html = '', open = null;
  for (const g of groups) {
    const sec = groupSection(cat, g);
    if (sec !== open) {
      if (open) html += '</optgroup>';
      if (sec) html += `<optgroup label="${E(_tr(sec))}">`;
      open = sec;
    }
    html += `<option value="${E(g)}">${E(g)}</option>`;
  }
  return html + (open ? '</optgroup>' : '');
}
/**
 * 선택지가 하나뿐인 컨트롤은 초보자용에서 감춘다 — 고를 게 없는 칸이 화면을 먹고, 뭘 골라야
 * 하는지 모르는 사람에게는 오히려 선택을 요구하는 것처럼 보인다(추천 탭의 '분류: 추천 전략',
 * '전략/프리셋: 추천 전략'이 그랬다). 전문가용에서는 구조가 보이도록 그대로 둔다.
 */
function _syncSingleChoice() {
  const one = (el, n) => { if (el) el.classList.toggle('ctl-solo', isBasic() && n <= 1); };
  one(document.getElementById('cat-ctl'), document.querySelectorAll('#cat-tabs button').length);
  one(document.getElementById('group-ctl'), document.querySelectorAll('#group option').length);
  // 안의 컨트롤이 전부 감춰진 줄은 빈 여백만 남는다 — 줄째로 접는다.
  // 줄이 하나도 안 남으면(랭킹 등 도구 화면) 테두리만 남은 빈 상자가 보이므로 상자째 접는다(2026-12-03).
  // 판정 전에 상자를 먼저 펼친다 — 접힌 채로 재면 offsetParent 가 늘 null 이라 다시 펼쳐지지 않는다.
  const box = document.querySelector('main > .controls');
  if (box) box.classList.remove('ctl-empty');
  let anyRow = false;
  document.querySelectorAll('main > .controls .control-row').forEach(row => {
    row.classList.remove('ctl-solo');
    const live = [...row.children].some(el => el.offsetParent !== null);
    row.classList.toggle('ctl-solo', !live);
    if (live && row.offsetParent !== null) anyRow = true;
  });
  if (box) box.classList.toggle('ctl-empty', !anyRow);
}
function setGroup(g) {
  state.nav.group = g;
  document.getElementById('group').value = g;
  setCurrency(pickCurrency(state.nav.category, g));
}
function setCurrency(cur) {
  const avail = currenciesFor(state.nav.category, state.nav.group);
  if (!avail.includes(cur)) cur = pickCurrency(state.nav.category, state.nav.group);
  state.nav.currency = cur;
  document.querySelectorAll('#cur-toggle button').forEach(b => {
    b.classList.toggle('active', b.dataset.cur === cur);
    b.disabled = !avail.includes(b.dataset.cur);
  });
  const entry = resolveEntry(state.nav.category, state.nav.group, cur);
  if (!entry) return;
  setTimeout(_syncSingleChoice, 0);   // 뷰 전환으로 컨트롤 표시가 바뀐 뒤 다시 판정
  syncSideNav();                      // 왼쪽 메뉴·위치 경로를 지금 위치로

  if (state._navSilent) return;
  _leaveHome(); syncSideNav();        // 실제로 화면을 여는 순간 첫 화면을 떠난다
  _syncUrl(entry);                    // 주소창을 이 화면의 공유 주소(#/id)로
  state._lbWasOn = state._lbOn; state._lbOn = false;   // 랭킹 '골라서 비교' 선택 수명 — enterRanking 이 다시 켠다
  _cmpReset();                        // 전략 비교 전용 줄·상태 — loadMultiDatasets 가 다시 켠다   // 무음 내비: UI·상태만 갱신, 실제 로드는 호출부(gotoDataset 등)가 1회만 수행
  state._navToken++;   // 뷰 전환 시작 표식 → 진행 중이던 비동기 로드 무효화. loadX 도 진입 시 증가하지만,
                       // enterReco/guide/blend 등 '동기' 뷰는 로더를 안 거치므로 여기서 올려야 stale 로드가 덮어쓰지 못함.
  document.body.classList.toggle('blend-mode', entry.mode === 'blend');   // 블렌딩 뷰 전용 컨트롤 표시
  // 도구·지표: 낙원계산기(클라이언트)·시장심리/추세경보/데이터정확도(JSON 로드) — mode 분기.
  if (entry.mode === 'reco') return enterReco();                          // ⭐ 추천 전략(큐레이션 + 딥링크)
  if (entry.mode === 'ranking') return enterRanking();                    // 🏆 전체 전략 랭킹(영역별 탭)
  if (entry.mode === 'guide') return enterGuide();                        // 📖 초보자 가이드(정적 콘텐츠)
  if (entry.mode === 'blend') return enterBlend();
  if (entry.mode === 'paradise') return enterParadise();
  if (entry.mode === 'sentiment' || entry.mode === 'trend' || entry.mode === 'reliability')
    return loadTool(entry, entry.mode);
  if (entry.mode === 'molit_explore') return loadTool(entry, 'molit_explore');  // 시군구 조회(거래량·전세가율·실거래표)
  if (entry.mode === 'molit_apt') return loadTool(entry, 'molit_apt');          // 단지 조회(개별 아파트 추이·백테스트)
  if (entry.mode === 'leverage') return loadTool(entry, 'leverage');            // 최적 레버리지(일별 상수레버리지 스윕)
  if (entry.mode === 'dca') return loadTool(entry, 'dca');                      // 적립식 시뮬레이터(월 적립·기간·종목 즉석 재계산)
  if (entry.mode === 'lab_rotation') return loadTool(entry, 'lab_rotation');    // 🧪 실험실: 전략 로테이션(메타 모멘텀)
  if (entry.mode === 'lab_rebal') return loadTool(entry, 'lab_rebal');          // 🧪 실험실: 리밸 주기 민감도
  if (entry.mode === 'lab_blend') return loadTool(entry, 'lab_blend');          // 🧪 실험실: 고정 블렌드 최적화
  if (entry.mode === 'lab_dailyrisk') return loadTool(entry, 'lab_dailyrisk');  // 🧪 실험실: 일별 vs 월별 위험 렌즈
  if (entry.mode === 'dca_vix') return loadTool(entry, 'dca_vix');              // 적립식 서브탭: VIX 연동 적립
  if (entry.mode === 'dca_switch') return loadTool(entry, 'dca_switch');        // 적립식 서브탭: 이평 필터 전환(세후)
  if (entry.mode === 'dca_sig') return loadTool(entry, 'dca_sig');              // 적립식 서브탭: 9-Sig 분기 리밸(세후)
  if (entry.mode === 'dca_signal') return loadTool(entry, 'dca_signal');        // 적립식 서브탭: 신호 연동 적립(매일/매월)
  if (entry.mode === 'dca_defense') return loadTool(entry, 'dca_defense');      // 적립식 서브탭: 낙폭 방어 적립(세후·매일)
  // 플레이그라운드: 통화 토글 시 재fetch/재빌드 없이 현 비중으로 재실행(통화만 변경).
  if (entry.mode === 'playground' && state.playground && state.panel) runPlayground();
  else if (entry.files) loadMultiDatasets(entry.files, entry.label);   // 전략 비교(다중 오버레이)
  else loadDataset(entry.file);
}

// ---------------------------------------------------------------------------
// 정량분석 뷰 (kind=analytics) — 위험수익 카드·상관 히트맵·효율적 프론티어·리스크패리티.
// rebalancer AnalyticsPage 이식. 8자산 월수익(빌드타임 계산) JSON 로드 → Plotly.
// body.analytics-mode 토글로 백테스트 섹션을 숨기고 분석 섹션만 표시한다.
// ---------------------------------------------------------------------------
function setAnalyticsMode(on) {
  document.body.classList.toggle('analytics-mode', !!on);
  if (on) setToolsMode(false);
}
function setToolsMode(on, tool) {                 // 도구·지표 전용 뷰(백테스트 섹션 숨김)
  document.body.classList.toggle('tools-mode', !!on);
  if (on) document.body.classList.remove('analytics-mode');
  ['reco', 'guide', 'ranking', 'paradise', 'sentiment', 'trend', 'reliability', 'molit_explore', 'molit_apt', 'leverage', 'dca', 'dca_vix', 'dca_switch', 'dca_sig', 'dca_signal', 'dca_defense', 'lab_rotation', 'lab_rebal', 'lab_blend', 'lab_dailyrisk'].forEach(t => {
    const el = document.getElementById(t + '-section');
    if (el) el.classList.toggle('hidden', !(on && t === tool));
  });
  _syncDcaSubtabs(on && DCA_SUBTAB_MODES.includes(tool) ? tool : null);
}

// 적립식 시뮬레이터 서브탭 — 분류 'dca' 의 그룹 3개를 화면 상단 탭 줄로도 보여 준다.
// 그룹 드롭다운과 같은 상태(state.nav.group)를 움직이므로 딥링크·새로고침 규약이 그대로 산다.
const DCA_SUBTAB_MODES = ['dca', 'dca_vix', 'dca_switch', 'dca_sig', 'dca_signal', 'dca_defense'];
const DCA_SUBTAB_LABEL = { dca: '① 기본 적립', dca_vix: '② VIX 연동 적립', dca_switch: '③ 이평 필터 전환 · 세후',
  dca_sig: '④ 9-Sig 리밸런싱 · 세후', dca_signal: '⑤ 신호 연동 적립', dca_defense: '⑥ 낙폭 방어 적립 · 세후' };
function _syncDcaSubtabs(mode) {
  const box = document.getElementById('dca-subtabs');
  if (!box) return;
  box.classList.toggle('hidden', !mode);
  if (!mode) return;
  const ents = state.manifest.filter(m => m.category === 'dca' && DCA_SUBTAB_MODES.includes(m.mode));
  box.innerHTML = ents.map(m =>
    `<button type="button" data-mode="${m.mode}" title="${m.group}"${m.mode === mode ? ' class="active"' : ''}>` +
    `${DCA_SUBTAB_LABEL[m.mode] || m.group}</button>`).join('');
  if (!box._wired) {
    box.addEventListener('click', e => {
      const b = e.target.closest('button[data-mode]'); if (!b || b.classList.contains('active')) return;
      const m = state.manifest.find(x => x.category === 'dca' && x.mode === b.dataset.mode);
      if (m) setGroup(m.group);
    });
    box._wired = true;
  }
}

// 📖 초보자 가이드 — 순수 정적 콘텐츠 뷰(데이터 파일 없음). 낙원계산기/블렌딩과 동일하게 mode 분기로 진입.
function enterGuide() {
  setAnalyticsMode(false); setToolsMode(true, 'guide');
  state.playground = false; state.data = null; state.allocCtx = null; _showAllocRebal(false);
  state.tool = { kind: 'guide' };   // 테마 토글 시 applyTheme 이 가이드 차트를 재채색하도록
  document.getElementById('meta').textContent = _L('초보자를 위한 설명 — 용어 · 자산배분 · 전략 · 도구 · 사용법',
    'For beginners — terms · asset allocation · strategies · tools · how to use');
  setStatus('');
  _renderGuideAllocChart();
}

// ---------------------------------------------------------------------------
// ⭐ 추천 전략 (reco) — client-only 큐레이션 탭. 대표 개별 전략 + 큐레이션 조합을 카드로 소개하고
// 각 카드에서 전체 뷰로 딥링크. 금융자산/부동산 두 섹션 분리(RE 는 원화·월간·기준 상이라 랭킹 미혼합).
// 카드 지표는 전략 dashboard JSON 의 metrics_raw 를 런타임 fetch(캐시)해 표시. 스파크라인은 CSS-var SVG.
// ---------------------------------------------------------------------------
// 개별 픽 = manifest id + 한 줄 근거. 통화 접미사·존재 여부는 렌더 시 manifest 로 확정(누락은 스킵).
// **why 에는 성과지표 숫자(CAGR·MDD·Sharpe·순위)를 쓰지 않는다** — 지표는 metrics_raw 를 런타임
// fetch 하는 뱃지가 항상 최신으로 표시하는데, 문구에 박은 숫자는 재백테스트 때 같이 안 바뀌어
// 한 카드 안에서 서로 다른 숫자가 나란히 뜬다. 자산 구성비(4:4:2·5:5·200일선 등)는 지표가 아니라
// 전략 정의이므로 문구에 남긴다.
// 선정 = 원화(KRW) 기준 위험대비수익(Sharpe) 상위 + 성격 다양성(정적/방어/공격/고CAGR). 대상이 한국
// 투자자라 원화 기준으로 뽑음 — 환헤지 효과로 순위가 USD와 다름(위기 때 원화 약세가 달러자산 낙폭 방어).
// 코인·레버리지(TQQQ 등)는 MDD/투기성 이유로 진입탭 제외. 전체 순위는 아래 '전체 전략 랭킹' 참고.
// 2026-11-30 정리: 카드 18개 → 전문가용 분야별 2~3개(성격이 다른 것), 초보자용 분야별 1개(basic: true).
//   동적: Sharpe 1위 BAA 공격(균형) · CAGR 1위 한미6M+금위성(고수익) · MDD 가장 얕은 DAA-G12(방어). VAA-G4·GEM 은 BAA 와 성격이 겹쳐 뺐다.
const RECO_FIN_PICKS = [   // 동적·모멘텀 계열(정적은 아래 MA200 섹션으로 분리)
  { id: 'multi_dynamic_baa_g_krw', basic: true, tag: '개별 전략 · 동적 모멘텀', why: '카나리아 신호로 위험자산·안전자산을 전환하는 공격형 듀얼모멘텀 — 하락장 낙폭 방어' },
  { id: 'multi_dynamic_kr_us_gold_core6_krw', why: '한미 주식 6개월 모멘텀 + 금 위성 — 성장 지향 고수익형(원화 환산이라 위기 때 낙폭이 완화됨)' },
  { id: 'multi_dynamic_daa_g12_krw', why: '방어형 자산배분(DAA-G12) — 낙폭을 억제하며 꾸준한 안정형' },
];
// 정적 배분 + 200일선(MA200) 추세 필터 변형 — 각 정적 데이터셋 안의 별도 시리즈(series 지정). 필터가 낙폭을 크게 줄임.
// 정적(2026-12-02 사용자 결정): 초보자용 대표 = 글로벌 분산(귀금속) + 200일선 — 1986-12 확장 후 원화 Sharpe 전체 최상위(1.12),
//   공통 구간 1987~2026 세 시기(1987~99·2000~09·2010~26) 연 9.3/9.4/9.2% 로 고르고 최악의 해 −6.9%. 4:4:2 는 1985 확장 후 닷컴이 들어와
//   Sharpe 0.94·최악의 해 −17.8%·2000년대 연 4.2% → 전문가용으로(단순·연금계좌 구현 쉬움이 장점). 고전 올웨더(Dalio)는 그대로.
//   미국 ETF 5:5·7:3·3분할은 4:4:2 와 성격이 겹치고, 균형은 글로벌 분산과 겹치며, 60/40 은 Sharpe 가 가장 낮아 뺐다(전체 랭킹엔 그대로 있다).
const RECO_MA200_PICKS = [
  { id: 'multi_allocation_rebal_krw', series: '글로벌 분산 (귀금속 강화) · 분기 · 밴드 20% · MA200', basic: true, tag: '정적 배분 · 200일선 필터',
    label: '글로벌 분산(귀금속) + 200일선', why: '한·미·중·인 주식 + 금·은 + 한미 국채 8자산 분산에 200일선 필터 — 1987년 이후 어느 시기에 시작해도 연 9%대로 고르고 낙폭이 작음' },
  { id: 'multi_allocation_us_etf_schdqqqgld_krw', series: '미국ETF SCHD·QQQ·금 4:4:2 · 분기 · 밴드 20% · MA200',
    label: 'SCHD·QQQ·금 4:4:2 (미국 ETF)', why: 'ETF 3개로 가장 단순하고 연금계좌로도 구현하기 쉬움 — 수익은 더 높지만 2000년대(닷컴) 10년간 부진했고 낙폭이 더 큼' },
  { id: 'multi_allocation_allweather_full_krw', series: '올웨더 (Dalio, 충실판) · 분기 · 밴드 20% · MA200',
    label: '올웨더(Dalio) + 200일선', why: 'Dalio 올웨더 — 필터로 낙폭을 억제하며 꾸준' },
];
// 부동산은 데이터셋 첫 시리즈가 '무레버 매수' 같은 **비교용 기준선**이라 자동 추론(_recoPrimaryName)에
// 맡기면 기준선 지표가 전략 지표인 척 표시된다(갭투자·전세vs매매 카드가 같은 숫자를 보이던 버그).
// MA200 픽처럼 series 를 명시해 고정한다. 대표값 선정 근거는 docs/realestate_backtest.md 의
// "비용 차감 후 살아남는 엣지" 표(정적 갭60 2.5x · 갭60×추세).
// 부동산: 갭×추세(수익 1위, 하락 구간 레버리지 회피) · 전세 vs 매매(국내 핵심 질문). 정적 갭투자는 갭×추세에 포함돼 뺐다.
const RECO_RE_PICKS = [
  { id: 're_gaptiming', series: '전국 갭60×추세', label: '갭 × 추세 타이밍 (전국)', basic: true, tag: '부동산 · 국내 아파트',
    why: '갭 레버리지 × 실거래지수 추세 타이밍 — 하락 구간엔 레버리지를 끄고 회피' },
  { id: 're_rentbuy', series: '자가 매수', label: '전세 vs 매매 (자가 매수 기준)',
    why: '전세 살까 vs 집 살까 — 국내 핵심 질문의 백테스트' },
];
// 미국 ETF 조합은 별도 카드가 아니라 '정적 배분 + MA200' 랭킹 전략으로 흡수됨(RECO_MA200_PICKS 참조).
// 인터랙티브 비중 탐색은 미국 ETF 조합 플레이그라운드(etf_playground_*) + 정량분석 상호링크로 계속 제공.

// 🏆 랭킹 — 예전 추천 탭 맨 아래 '전체 전략 랭킹' 패널을 독립 영역으로(2026-12-02). 자산배분·주식·코인·적립식 탭.
function enterRanking() {
  setAnalyticsMode(false); setToolsMode(true, 'ranking');
  state.playground = false; state.data = null; state.allocCtx = null; _showAllocRebal(false);
  state.tool = { kind: 'ranking' };
  document.getElementById('meta').textContent = '전체 전략 랭킹 — 영역별(자산배분·주식·코인·적립식) · 과거 백테스트 · 투자 자문 아님';
  setStatus('');
  if (!state._lbKeepSel && !state._lbWasOn) state.lbSel = new Set();   // 다른 화면에서 들어옴 → 선택 비움(_lbSelSet 주석)
  state._lbKeepSel = false; state._lbOn = true;
  renderLeaderboard();
}
function enterReco() {
  setAnalyticsMode(false); setToolsMode(true, 'reco');
  state.playground = false; state.data = null; state.allocCtx = null; _showAllocRebal(false);
  state.tool = { kind: 'reco' };   // 순수 DOM/CSS-var SVG 라 테마 토글 시 재렌더 불필요(CSS 가 자동 반영)
  document.getElementById('meta').textContent = '추천 전략 — 어디서 시작할지 고르는 큐레이션 (과거 백테스트 · 투자 자문 아님)';
  setStatus('');
  renderRecoTab();
}
// 데이터셋의 대표(전략) 시리즈명 — 벤치마크로 보이는 이름은 뒤로, 그 외 첫 항목.
function _recoPrimaryName(d) {
  const names = Object.keys(d.metrics_raw || {});
  if (!names.length) return (d.series && d.series[0] && d.series[0].name) || null;
  const isBench = n => /KOSPI|코스피|S&P|벤치|benchmark|buy\s*&?\s*hold|매수후보유|바이앤홀드|무레버/i.test(n);
  return names.find(n => !isBench(n)) || names[0];
}
function _recoMetrics(d, seriesName) {              // {name, cagr, mdd, sharpe, period} (raw) 또는 null. seriesName 지정 시 그 시리즈 사용.
  // seriesName 을 명시했는데 못 찾으면 **폴백하지 않는다** — 자동 추론으로 넘어가면 다른 전략(대개
  // 비교용 기준선) 숫자를 그 전략인 척 보여 주게 된다. 틀린 숫자보다 빈 칸(—)이 낫다.
  if (seriesName) {
    if (!(d.metrics_raw || {})[seriesName]) return null;
    const mm = (d.metrics_raw || {})[seriesName];
    const tdd = (d.table_display || {})[seriesName] || {};
    const sm = (d.series || []).find(x => x.name === seriesName);
    return { name: seriesName, cagr: mm.CAGR, mdd: mm.mdd, sharpe: mm.sharpe,
             period: tdd['기간'] || (sm && sm.period) || '' };
  }
  const name = _recoPrimaryName(d);
  if (!name) return null;
  const m = (d.metrics_raw || {})[name] || {};
  const td = (d.table_display || {})[name] || {};
  const sMatch = (d.series || []).find(s => s.name === name);
  const per = td['기간'] || (sMatch && sMatch.period) || (d.series && d.series[0] && d.series[0].period) || '';
  return { name, cagr: m.CAGR, mdd: m.mdd, sharpe: m.sharpe, period: per };
}
function _sparkline(nav) {                          // 경량 인라인 SVG(스트로크=CSS var → 테마 자동)
  if (!Array.isArray(nav)) return '';
  const v = nav.filter(x => x != null); if (v.length < 2) return '';
  const step = Math.max(1, Math.floor(v.length / 60)), pts = [];
  for (let i = 0; i < v.length; i += step) pts.push(v[i]);
  if (pts[pts.length - 1] !== v[v.length - 1]) pts.push(v[v.length - 1]);
  const lo = Math.min(...pts), hi = Math.max(...pts), rng = hi - lo || 1, W = 160, H = 34;
  const path = pts.map((y, i) => `${(i / (pts.length - 1) * W).toFixed(1)},${(H - (y - lo) / rng * H).toFixed(1)}`).join(' ');
  return `<svg class="reco-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${path}" /></svg>`;
}
async function _recoFetch(id) {                     // manifest id → {entry, data}; 캐시. 누락은 null.
  const entry = state.manifest.find(m => m.id === id);
  if (!entry || !entry.file) return null;
  state.recoCache = state.recoCache || {};
  if (!(id in state.recoCache)) {
    try { state.recoCache[id] = await (await fetch('data/' + entry.file, { cache: 'no-cache' })).json(); }
    catch (e) { state.recoCache[id] = null; }
  }
  return { entry, data: state.recoCache[id] };
}
function _recoYears(per) {                          // "YYYY-MM-DD~YYYY-MM-DD" → "19년"(대략). 일(-DD)은 선택.
  const m = /(\d{4})-(\d{2})(?:-\d{2})?\D+(\d{4})-(\d{2})/.exec(per || '');
  if (!m) return '';
  const y = (+m[3] - +m[1]) + (+m[4] - +m[2]) / 12;
  return y > 0 ? Math.round(y) + '년' : '';
}
function _recoCardHtml(entry, met, spark, why, labelOverride, tag) {
  const pct = x => (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%';
  const rat = x => (x == null || !isFinite(x)) ? '—' : Number(x).toFixed(2);
  let title = labelOverride || entry.label.replace(/\s*\((USD|KRW)\)\s*$/, '');
  // 섹션 제목이 이미 말하는 분류 접두어는 카드마다 반복돼 눈을 어지럽힌다 — 초보자용에선 뗀다.
  if (isBasic()) title = title.replace(/^(동적 자산배분|정적 자산배분|모멘텀)\s*·\s*/, '');
  const cur = entry.currency ? ` · ${entry.currency.toUpperCase()}` : '';
  const yrs = _recoYears(met && met.period);
  // 기간을 눈에 띄는 배지로(전략마다 검증 기간이 달라 지표 비교 시 주의 — 사용자 요청).
  const period = `<div class="reco-period">📅 <b>${yrs || '기간 미상'}</b>${met && met.period ? ` · ${met.period}` : ''}${cur}</div>`;
  // 초보자용 지표 — **평문이 주, 용어는 작은 보조**. 세 숫자를 같은 크기로 늘어놓으면 눈이
  // 어디 멈출지 모른다 → 연평균 수익 하나만 크게 세우고 나머지는 아래에 작게 붙인다.
  const metrics = isBasic()
    ? `<div class="reco-metrics rm-basic">` +
        `<div class="rm-hero"><span class="rm-lab">연평균 수익 <i>CAGR</i></span>` +
        `<span class="rm-val">${pct(met && met.cagr)}</span></div>` +
        `<div class="rm-sub">` +
        `<span><span class="rm-lab">최대 하락 <i>MDD</i></span><b>${pct(met && met.mdd)}</b></span>` +
        `<span><span class="rm-lab">위험 대비 <i>Sharpe</i></span><b>${rat(met && met.sharpe)}</b></span>` +
        // 기간은 별도 배지 줄을 하나 더 쓰는 대신 같은 줄에 넣는다 — 카드마다 30px 씩 아낀다.
        // 전략마다 검증 기간이 달라 **반드시 보여야 하는 값**이라 지우지는 않는다.
        `<span><span class="rm-lab">검증 기간</span><b>${yrs || '—'}</b></span>` +
        `</div></div>`
    : `<div class="reco-metrics"><span><b>CAGR</b> ${pct(met && met.cagr)}</span>` +
      `<span><b>MDD</b> ${pct(met && met.mdd)}</span><span><b>Sharpe</b> ${rat(met && met.sharpe)}</span></div>`;
  return `<div class="reco-card">${tag ? `<div class="reco-tag">${_esc(tag)}</div>` : ''}<div class="reco-head">` +
    `<span class="reco-title">${title}</span>` +
    `<button type="button" class="reco-apply" data-reco-goto="${entry.id}">자세히 보기 →</button></div>` +
    `<div class="reco-why">${why}</div>${spark || ''}` +
    metrics + (isBasic() ? '' : period) + `</div>`;
}
function _recoRenderPicks() {
  if (isBasic()) _recoRenderInto('reco-basic', [...RECO_FIN_PICKS, ...RECO_MA200_PICKS, ...RECO_RE_PICKS].filter(p => p.basic));
  else {
    _recoRenderInto('reco-fin-individual', RECO_FIN_PICKS);
    _recoRenderInto('reco-fin-ma', RECO_MA200_PICKS);
    const reEl = document.getElementById('reco-re'), reSec = reEl && reEl.closest('section');
    if (reSec) reSec.classList.toggle('hidden', IS_EN);
    if (!IS_EN) _recoRenderInto('reco-re', RECO_RE_PICKS);
  }
}
/** 카드에 고정한 정적 배분 곡선('… · 분기 · …')을 리밸런싱 주기 보기에 맞춘다 — 반기 보기면 같은 변형의 반기 곡선(있을 때만). */
function _recoSeriesForView(d, name) {
  if (!name || state.rebalView !== 'semiannual' || !REBAL_Q_RE.test(name)) return name;
  const alt = name.replace(REBAL_Q_RE, '· 반기');
  return (d.series || []).some(x => x.name === alt) ? alt : name;
}
async function _recoRenderInto(elId, picks) {
  const el = document.getElementById(elId); if (!el) return;
  const results = await Promise.all(picks.map(p => _recoFetch(p.id).then(r => ({ r, p }))));
  const html = results.map(({ r, p }) => {
    if (!r || !r.data) return '';                   // 데이터셋 누락 시 우아하게 스킵
    const want = _recoSeriesForView(r.data, p.series);
    const semi = want !== p.series;                  // 반기 곡선으로 바꿔 보여 주는 중 → 라벨에 밝힌다
    const met = _recoMetrics(r.data, want);          // p.series 지정 시 그 변형(예: MA200) 지표 표시
    // 지표를 특정하지 못했으면 스파크라인도 그리지 않는다 — 첫 시리즈로 폴백하면 위와 같은 이유로
    // 다른 전략의 곡선이 이 카드 제목 아래 붙는다.
    const s = met ? (r.data.series || []).find(x => x.name === met.name) : null;
    // 분야 이름표는 초보자용(분야가 한 패널에 섞임)에서만 — 전문가용은 분야별 섹션 제목이 이미 말해 준다
    // 반기 표기: 초보자용은 분야 이름표에('… · 반기 리밸런싱'), 전문가용(이름표 없음)은 카드 제목에('… · 반기')
    const basic = isBasic();
    return _recoCardHtml(r.entry, met, s && _sparkline(s.nav), p.why, semi && !basic && p.label ? `${p.label} · 반기` : p.label,
      basic ? (semi && p.tag ? `${p.tag} · 반기 리밸런싱` : p.tag) : null);
  }).filter(Boolean).join('');
  el.innerHTML = html || `<p class="period-note">${_L('표시할 추천 데이터가 없습니다(빌드 전이거나 데이터셋 누락).', 'No picks to show (not built yet, or a dataset is missing).')}</p>`;
  _capCards(el);
}
/**
 * 초보자용에서 한 묶음에 카드가 8장씩 쏟아지면 고를 수가 없다 — 4장만 보이고 나머지는 버튼으로.
 * 숨김은 클래스로만 하므로 '더 보기'를 누르면 즉시 나타난다(다시 그리지 않는다).
 */
function _capCards(el, keep) {
  const cards = [...el.querySelectorAll(':scope > .reco-card')];
  const old = el.parentElement && el.parentElement.querySelector(`[data-more-for="${el.id}"]`);
  if (old) old.remove();
  cards.forEach(c => c.classList.remove('rc-hidden'));
  const n = keep || 4;
  if (!isBasic() || cards.length <= n + 1) return;
  cards.slice(n).forEach(c => c.classList.add('rc-hidden'));
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'reco-more'; btn.dataset.moreFor = el.id;
  btn.textContent = `${cards.length - n}개 더 보기`;
  btn.addEventListener('click', () => {
    cards.forEach(c => c.classList.remove('rc-hidden'));
    btn.remove();
  });
  el.insertAdjacentElement('afterend', btn);
}
function renderRecoBlendCards() {                   // 큐레이션 조합(블렌딩 탭의 RECO_BLENDS 재사용)
  const el = document.getElementById('reco-fin-blends'); if (!el) return;
  const card = r => `<div class="reco-card"><div class="reco-head">` +
    `<span class="reco-title">${r.title}</span>` +
    `<button type="button" class="reco-apply" data-reco-blend="${r.key}">블렌딩에서 열기 →</button></div>` +
    `<div class="reco-why">${r.desc}</div>` +
    `<div class="reco-w">${r.legs.map(l => `${RECO_LABEL[l.base] || l.base} ${l.w}%`).join(' · ')}</div>` +
    `<div class="reco-period">지표는 「블렌딩에서 열기」에서 확인</div></div>`;
  el.innerHTML = RECO_BLENDS.map(card).join('');
  _capCards(el);
}
function renderRecoTab() {
  if (!state._recoWired) {                           // 카드 클릭 위임(딥링크 · 조합 열기)
    const sec = document.getElementById('reco-section');
    if (sec) sec.addEventListener('click', e => {
      const g = e.target.closest('button[data-reco-goto]'); if (g) return gotoDataset(g.dataset.recoGoto);
      const b = e.target.closest('button[data-reco-blend]'); if (b) return gotoBlendPreset(b.dataset.recoBlend);
    });
    state._recoWired = true;
  }
  // 초보자용은 분야별 대표 1개(basic)만 — 카드가 많으면 어디서 시작할지 오히려 고르기 어렵다(2026-11-30)
  // 초보자용은 세 분야의 대표를 한 패널에 나란히(분야 이름표), 전문가용은 분야별 섹션에 2~3개씩.
  _recoRenderPicks();
  const more = document.getElementById('reco-more-expert');
  if (more && !more._wired) { more.addEventListener('click', () => applyLevel('expert', true)); more._wired = true; }
  renderRecoBlendCards();
  renderRecoMaSensitivity();
}
// ⭐추천 > 정적+MA 섹션의 이평선 민감도(과최적화 점검) — 프리셋 드롭다운 + 창 스윕 차트.
function renderRecoMaSensitivity() {
  const sel = document.getElementById('reco-ma-preset'); if (!sel) return;
  _ensurePanel().then(panel => {
    const pick = () => (panel.presets && (panel.presets[sel.value] || panel.presets[Object.keys(panel.presets)[0]]));
    if (!state._recoMaWired) {
      sel.addEventListener('change', () => { const p = pick(); if (p) renderMaSensitivity('reco-ma-host', p.weights, 'krw'); });
      state._recoMaWired = true;
    }
    const p = pick(); if (p) renderMaSensitivity('reco-ma-host', p.weights, 'krw');
  }).catch(() => {});
}
// 딥링크: manifest id → 기존 4단 네비 체인 구동(대분류/카테고리/그룹/통화 UI 동기화 + loadDataset).
// 뷰 간 상호 링크 — targetBase + 현재 통화로 딥링크(클릭 시점 통화 반영). targetBase 없으면 숨김.
function _crosslink(elId, targetBase, label) {
  const el = document.getElementById(elId); if (!el) return;
  if (!targetBase) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = `<a href="#" class="crosslink">${label}</a>`;
  el.querySelector('a').onclick = (ev) => {
    ev.preventDefault();
    const c = state.nav.currency || 'krw';
    const id = state.manifest.some(m => m.id === targetBase + '_' + c) ? targetBase + '_' + c : targetBase + '_krw';
    gotoDataset(id);
  };
}
function gotoDataset(id) {
  const e = state.manifest.find(m => m.id === id); if (!e) return;
  // 초보자용에서 감춘 분류(실험실·정량분석)로 향하는 딥링크는 막다른 길이 된다 —
  // 조용히 실패하느니 모드를 올리고 그 사실을 알린다.
  if (_hiddenInBasic(e.category)) {
    applyLevel('expert', true);
    setStatus(`'${CAT_LABEL_NAV[e.category] || e.category}'는 전문가용 화면입니다 — 모드를 전환했습니다.`);
  }
  // UI(대분류·분류·그룹·통화)는 '무음'으로 한 번에 맞추고, 실제 데이터 로드는 마지막 setCurrency 에서
  // 딱 1회만 수행한다 → 예전엔 단계마다 loadDataset 가 겹쳐 발화(3회 낭비 + 응답 뒤섞임)했던 것을 제거.
  state._navSilent = true;
  try {
    setSuperCategory(SUPER_OF[e.category] || 'etc');
    setCategory(e.category);
    setGroup(e.group);
  } finally { state._navSilent = false; }
  setCurrency(e.currency || pickCurrency(e.category, e.group));   // 여기서만 로드(레이스 가드 토큰도 1회만 증가)
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
// 큐레이션 조합 → 블렌딩 탭 진입 후 프리셋 적용. 위와 동일하게 UI는 무음, 로드는 1회.
function gotoBlendPreset(key) {
  state._navSilent = true;
  try { setSuperCategory('alloc'); setCategory('blend'); } finally { state._navSilent = false; }
  setCurrency(state.nav.currency);   // 1회 커밋 → enterBlend
  applyRecoPreset(key);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ⭐ 추천 > 전체 전략 랭킹(리더보드) — data/leaderboard.json(전 금융전략 지표) 정렬표.
// 통화 토글(원화↔달러, 순위 재계산)·열 클릭 정렬(기본 Sharpe↓)·분류 필터·행 클릭 딥링크(gotoDataset).
const LB_COLS = [
  { k: 'name', t: '전략', kind: 'text' }, { k: 'cat', t: '분류', kind: 'cat' },
  { k: 'cagr', t: 'CAGR', kind: 'pct' }, { k: 'mdd', t: 'MDD', kind: 'pct' },
  { k: 'vol', t: '변동성', kind: 'pct' }, { k: 'sharpe', t: 'Sharpe', kind: 'ratio' },
  { k: 'sortino', t: 'Sortino', kind: 'ratio' }, { k: 'calmar', t: 'Calmar', kind: 'ratio' },
  { k: 'total', t: '총수익', kind: 'pct' }, { k: 'period', t: '기간', kind: 'per' },
];
const LB_CAT = { dynamic: '동적', static: '정적', momentum: '추세·모멘텀', lev: '레버리지 ETF', laoer: '레버리지+낙폭 방어', crypto: '개별 코인', crypto_mix: '코인 포트폴리오', crypto_def: '코인+낙폭 방어' };
// 영역 탭 — 성격이 다른 자산을 한 줄에 세우지 않는다(2026-12-02 사용자 요청: 코인·주식이 섞여 있으면 이상하다).
// 단 '🌐 전체 합쳐 보기'(2026-12-03 사용자 요청: 모두 합친 전략에서 어떤 것이 가장 좋은지)는 일부러 한 줄에 세운다 — 코인은 '코인 포함'일 때만.
const LB_AREA_OF = { dynamic: 'alloc', static: 'alloc', momentum: 'stock', lev: 'stock', laoer: 'stock', crypto: 'coin', crypto_mix: 'coin', crypto_def: 'coin' };
const LB_AREA_NAME = { alloc: '자산배분', stock: '주식 · 레버리지', coin: '코인', dca: '적립식' };
const LB_AREA_CATS = {
  alloc: [['all', '전체'], ['dynamic', '동적 자산배분'], ['static', '정적 자산배분']],
  stock: [['all', '전체'], ['momentum', '추세·모멘텀'], ['lev', '레버리지 ETF'], ['laoer', '레버리지 + 낙폭 방어']],
  coin: [['all', '전체'], ['crypto', '개별 코인'], ['crypto_mix', '코인 포트폴리오'], ['crypto_def', '코인 + 낙폭 방어']],
  dca: [['all', '전체'], ['그냥 적립', '그냥 적립'], ['이평 필터 전환', '③ 이평 필터 전환'], ['9-Sig', '④ 9-Sig'],
    ['MDD 방어', '⑥ 낙폭 방어(계좌 전체)'], ['MDD 방어 · 기존분만', '⑥ 낙폭 방어(기존분만)']],   // 앞 = 데이터 키(dca_ranking.py), 뒤 = 화면 이름
  // 합쳐 보기 — 분류 = 영역(코인은 '코인 포함'일 때만, 적립식은 '적립식 기준'일 때만 행이 있다)
  all: [['all', '전체'], ['alloc', '자산배분'], ['stock', '주식 · 레버리지'], ['coin', '코인'], ['dca', '적립식']],
};
const _lbArea = r => r.area || LB_AREA_OF[r.cat] || 'alloc';
/** 이 탭에 들어가는 거치식 영역 — 합쳐 보기는 자산배분·주식(+코인). */
function _lbAreas(area) { return area === 'all' ? ['alloc', 'stock'].concat(state.recoLbCoin ? ['coin'] : []) : [area]; }
/** 지금 표가 '돈을 매달 넣는' 표인가(적립식 탭 · 합쳐 보기의 적립식 기준) — 열·비교 방식이 다르다. */
function _lbDcaMode() { const a = state.recoLbArea; return a === 'dca' || (a === 'all' && state.recoLbBasis === 'dca'); }
// 초보자용 랭킹표 — 105행 × 10열(1,200칸 넘는 표)은 읽는 표가 아니라 벽이다.
// 상위 몇 개 × 핵심 4열만 보여 주고 전체는 전문가용으로 넘긴다. 용어는 평문으로 바꾼다.
const LB_BASIC_COLS = ['name', 'cagr', 'mdd', 'sharpe'];
const LB_BASIC_TITLE = { cagr: '연평균', mdd: '최대 하락', sharpe: '위험 대비' };
const LB_BASIC_ROWS = 8;
async function _lbLoad() {
  if (state.recoLb) return state.recoLb;
  try { state.recoLb = ((await (await fetch('data/leaderboard.json', { cache: 'no-cache' })).json()).rows) || []; }
  catch (e) { state.recoLb = []; }
  return state.recoLb;
}
// 리더보드 '골라서 비교' — 선택은 **통화별로 따로** 담는다. 원화 전략과 달러 전략을 섞어
// 겹치면 환산 기준이 달라 비교가 성립하지 않기 때문이다(표 자체가 통화로 필터링돼 있다).
const LB_MAX_PICK = 6;              // 곡선 7개를 넘으면 색 구분이 무너지고 fetch 도 무거워진다
// 전략 이름을 속성값에 넣으므로 따옴표·꺾쇠를 막는다(이름은 빌드 산출물이지만 속성 탈출은 기본값).
function _esc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
// 선택 규칙(2026-12-03 사용자 지적: 고른 뒤 다른 화면에 다녀와도 예전 선택이 남아 있었다) —
// 선택은 **지금 표에 보이는 전략**만 담는다: 영역 탭을 바꾸거나 다른 화면에 다녀오면 비우고(enterRanking),
// 통화·분류·변형·기간을 바꿔 표에서 사라진 전략은 그때 뺀다(_lbDraw). 같은 이름이 원화·달러 둘 다 있으면 통화를 바꿔도 남는다.
// 예외: 비교 화면의 '← 랭킹으로 돌아가기'(고른 것을 고쳐 다시 비교하려는 길) · 같은 화면 다시 그리기(초보자/전문가 전환).
// 선택 키 = 행의 key(보통 이름). 합쳐 보기의 적립식 기준에선 적립식 탭 전략이 거치식 전략과 이름이 겹칠 수 있어
// ('QLD · 관리 변동성 15%' — 레버리지 + 낙폭 방어 거치식과 ⑥ 적립식) 'dca:' 를 붙인다.
function _lbSelSet() {
  if (!(state.lbSel instanceof Set)) state.lbSel = new Set();
  return state.lbSel;
}
function _lbSelSync() {
  const sel = _lbSelSet(), n = sel.size;
  const txt = document.getElementById('lb-sel-text');
  const cmp = document.getElementById('lb-compare');
  const clr = document.getElementById('lb-clear');
  if (txt) {
    txt.textContent = n ? `${n}개 선택됨${n >= LB_MAX_PICK ? ` (최대 ${LB_MAX_PICK}개 — 더 고르려면 하나를 해제하세요)` : ''}`
                        : `비교할 전략을 체크하세요 (최대 ${LB_MAX_PICK}개)`;
    txt.classList.toggle('muted', !n);
  }
  if (cmp) { cmp.disabled = n < 2; cmp.textContent = n >= 2 ? `선택한 ${n}개 비교하기 →` : '선택 비교하기 →'; }
  if (clr) clr.disabled = !n;
  // 공통 구간(2026-12-03 사용자 요청: '공통 구간 맞추기'가 어느 기간인지 보이게). 랭킹에 기간을 골랐으면 비교도 그 기간.
  const lab = document.getElementById('lb-common-label'), cwEl = document.getElementById('lb-common-win');
  const use = document.getElementById('lb-use-common'), box = document.getElementById('lb-common');
  const win = state._lbWin;
  if (lab) lab.classList.toggle('hidden', !!win);
  let html = '', canUse = false;
  if (win) html = n ? `비교 기간: <strong>${win.s} ~ ${win.e}</strong> (위에서 고른 기간)` : '';
  else if (n >= 2) {
    const cw = _lbSelCommon();
    if (!cw) html = '⚠️ 고른 전략들이 <strong>함께 존재한 기간이 없습니다</strong>';
    else {
      const yrs = LBP.years(cw.lo, cw.hi).toFixed(1);
      html = (box && !box.checked ? '<span class="muted">(끔) </span>' : '') +
        `공통 구간 <strong>${cw.lo} ~ ${cw.hi}</strong> (${yrs}년)`;
      canUse = true;
    }
  }
  if (cwEl) { cwEl.innerHTML = html; cwEl.classList.toggle('hidden', !html); }
  if (use) use.classList.toggle('hidden', !canUse);
}
/** 고른 전략들의 공통 구간 {lo, hi} — 지금 표에 보이는 행의 기간 열 기준(_lbShown: key → 기간). 겹치지 않으면 null. */
function _lbSelCommon() {
  const shown = state._lbShown || new Map();
  const per = [..._lbSelSet()].map(k => shown.get(k)).filter(Boolean);
  return per.length >= 2 ? LBP.commonWindow(per) : null;
}
/** 고른 전략만 오버레이한다 — 같은 파일의 다른 전략이 끌려오지 않게 only 로 좁힌다. 적립식 표면 표 위에 바로 겹친다. */
function _lbCompare() {
  if (_lbDcaMode()) return _lbDcaCompare();
  const sel = _lbSelSet(), names = [...sel];
  if (names.length < 2) return;
  const cur = state.recoLbCcy || 'krw';
  const files = [];
  const series = new Set();
  for (const r of (state.recoLb || [])) {
    if (r.cur !== cur || !sel.has(r.name)) continue;
    series.add(r.series || r.name);
    const e = state.manifest.find(m => m.id === r.id);
    const f = e && (e.file || (e.files && e.files[0]));
    if (f && !files.includes(f)) files.push(f);
  }
  if (!files.length) { setStatus('선택한 전략의 데이터셋을 찾지 못했습니다.', true); return; }
  const common = document.getElementById('lb-common');
  // 랭킹에 기간을 골랐으면 비교도 그 기간으로(고른 전략은 모두 그 기간을 덮는다 — _lbDraw 가 덮지 못한 전략을 뺐다).
  const win = state._lbWin || null;
  state._lbOn = false;                    // 비교 화면도 '다른 화면' — 메뉴로 돌아오면 선택을 비우고, '← 랭킹으로'만 유지
  loadMultiDatasets(files, `내가 고른 전략 ${names.length}개 비교`,
    { only: series, commonWindow: !win && (!common || common.checked), window: win && { lo: win.s, hi: win.e },
      fromRanking: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
/** 비교 화면 → 랭킹 표(선택·기간 유지). */
function backToRanking() {
  const e = state.manifest.find(m => m.mode === 'ranking'); if (!e) return;
  state._lbKeepSel = true;
  navTo(e.category, e.group);
}

// ---- 🏆 랭킹 기간(2026-12-03 사용자 요청: "전략 랭킹에서는 기간을 입력할 수 없어?") ----------------------------
// '전체' = 전략마다 자기 전체 기간(미리 계산한 leaderboard.json 그대로 — 내려받을 것 없음). 기간을 고르면 그 영역·통화의
// 곡선(leaderboard_nav_<영역>_<통화>.json)을 한 번 받아 모든 전략을 같은 구간으로 다시 계산하고, 그 구간을 다 덮지 못한
// (시작이 늦은) 전략은 뺀다 — 짧은 기간으로 끼워 넣으면 다시 다른 잣대가 되기 때문. 계산은 web/lbperiod.js + computeMetrics.
// 적립식은 dca.json 을 받아 web/lbdca.js 가 각 서브탭 엔진(web/dca.js)으로 그 기간만 다시 적립한다(파이썬 dca_ranking 과 패리티).
// state.recoLbPeriod: null(전체) | {kind:'recent', y} | {kind:'custom', s, e}. 영역·통화를 바꿔도 유지(그 영역 곡선으로 다시 풀이).
function _lbNavReady(area, cur) { return (state.lbNavData || {})[area + '_' + cur] || null; }
function _lbNavLoad(area, cur) {
  const k = area + '_' + cur;
  state.lbNavData = state.lbNavData || {}; state._lbNavReq = state._lbNavReq || {};
  if (state.lbNavData[k]) return Promise.resolve(state.lbNavData[k]);
  if (!state._lbNavReq[k]) {
    state._lbNavReq[k] = fetch(`data/leaderboard_nav_${area}_${cur}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(p => (state.lbNavData[k] = LBP.decode(p)))
      .finally(() => { delete state._lbNavReq[k]; });
  }
  return state._lbNavReq[k];
}
/** 적립식 다시 계산 준비 — dca.json(적립식 시뮬레이터와 같은 파일, 세션 동안 공유) → LBDCA.prepare(자산 수익·신호 1회). */
function _lbDcaLoad() {
  if (state.lbDcaCtx) return Promise.resolve(state.lbDcaCtx);
  if (!state._lbDcaReq) {
    const have = (state._dcaJson && state._dcaJson.file === 'dca.json') ? Promise.resolve(state._dcaJson.d)
      : fetch('data/dca.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    state._lbDcaReq = have.then(d => {
      if (!state._dcaJson) state._dcaJson = { file: 'dca.json', d };      // 적립식 시뮬레이터로 가도 다시 받지 않게
      return (state.lbDcaCtx = LBDCA.prepare(d, DCASIM));
    }).finally(() => { state._lbDcaReq = null; });
  }
  return state._lbDcaReq;
}
/** 필요한 곡선(영역별 leaderboard_nav · needDca 면 dca.json)이 다 있으면 true. 없으면 받아 온 뒤 다시 그리고 false. */
function _lbEnsure(areas, needDca) {
  const cur = state.recoLbCcy;
  const miss = areas.filter(a => !_lbNavReady(a, cur));
  const dcaMiss = needDca && !state.lbDcaCtx;
  if (!miss.length && !dcaMiss) return true;
  const note = document.getElementById('lb-period-note');
  if (note) note.innerHTML = '⏳ 다시 계산할 곡선을 불러오는 중… (처음 한 번, 영역·통화마다)';
  const token = state._lbNavToken = (state._lbNavToken || 0) + 1;
  Promise.all(miss.map(a => _lbNavLoad(a, cur)).concat(dcaMiss ? [_lbDcaLoad()] : []))
    .then(() => { if (token === state._lbNavToken) _lbDraw(); })
    .catch(err => { if (note) note.textContent = '곡선을 불러오지 못했습니다(' + err.message + ') — 기간 \'전체\'로 봐 주세요.'; });
  return false;
}
/** 여러 곡선의 날짜 범위를 하나로 — 기간 칸의 최소·최대와 '최근 N년'의 기준(가장 늦은 끝날). */
function _lbRangeOf(list) {
  let minStart = null, maxEnd = null;
  for (const r of list || []) {
    if (!r || !r.minStart) continue;
    if (!minStart || r.minStart < minStart) minStart = r.minStart;
    if (!maxEnd || r.maxEnd > maxEnd) maxEnd = r.maxEnd;
  }
  return minStart ? { minStart, maxEnd } : null;
}
/** 기간 '전체'의 시작 하한(2026-12-03 사용자 결정 — "'전체'에 1871년이 뜨는 건 너무 오래전"). 1871~ 자료가 있는 전략도
 *  '전체'에선 1972-01부터(빌드가 미리 계산 — scripts/build_dashboard.py LB_FULL_FROM, 같은 값이어야 함). 금값·환율이 시장에서
 *  정해지기 시작한 뒤(1971-08 금 태환 정지)이고 1970년대 고물가는 남긴다. 그 앞 자료는 곡선에 그대로 있어 기간을 직접 고르면 볼 수 있다. */
const LB_FULL_FROM = '1972-01-01';
/** 위기 직전부터 지금까지(2026-12-03 사용자 요청: "5·10·20년뿐 아니라 '닷컴 버블 직전', '금융위기 직전' 같은 것도").
 *  시작 = 고점이 있던 달의 **직전 달 말** — 일별·월별 곡선이 같은 날 시작하고(월별 곡선은 월말 점) 고점 전 상승분이 거의 없다.
 *  끝 = 그 영역의 최신. 그 탭에 그때 데이터가 하나도 없으면 목록에서 숨기고, 데이터가 늦게 시작한 전략은 표에서 빠진다(기간 규칙 그대로).
 *  coin = 코인 고점(다른 영역엔 의미가 약해 코인이 들어간 탭에서만). */
const LB_EVENTS = [
  { id: 'depression', label: '대공황 직전', s: '1929-08-31', peak: '1929-09 미국 주가 고점 · 10월 폭락' },
  { id: 'oil73', label: '1973 오일쇼크 직전', s: '1972-12-31', peak: '1973-01 미국 주가 고점 · 그해 10월 오일쇼크' },
  { id: 'blackmon', label: '블랙먼데이 직전', s: '1987-07-31', peak: '1987-08 미국 주가 고점 · 10-19 하루 −20%' },
  { id: 'imf97', label: 'IMF 외환위기 직전', s: '1997-06-30', peak: '1997 하반기 코스피 급락 · 11월 구제금융 신청' },
  { id: 'dotcom', label: '닷컴 버블 직전', s: '2000-02-29', peak: '2000-03 나스닥 고점' },
  { id: 'gfc', label: '금융위기 직전', s: '2007-09-30', peak: '2007-10 미국 주가 고점' },
  { id: 'coin17', label: '2017 코인 고점 직전', s: '2017-11-30', peak: '2017-12 BTC 고점 · 2018 코인 겨울', coin: true },
  { id: 'covid', label: '코로나 급락 직전', s: '2020-01-31', peak: '2020-02 주가 고점 · 3월 급락' },
  { id: 'peak21', label: '2022 하락장 직전', s: '2021-10-31', peak: '2021-11 나스닥·BTC 고점 · 2022 금리 인상 · 루나·FTX' },
];
/** 표 행들의 가장 이른 시작(원래 시작 — '전체'에서 1972로 자른 행은 full_from). */
function _lbMinStart(rows) {
  let m = null;
  for (const r of rows || []) {
    const st = r && (r.full_from || String(r.period || '').slice(0, 10));
    if (st && (!m || st < m)) m = st;
  }
  return m;
}
/** 위기 목록 동기화 — 이 탭(분류 포함)에 그때 데이터가 있는 위기만, 지금 고른 위기는 늘 보이게. */
function _lbEventSync(earliest, hasCoin) {
  const el = document.getElementById('lb-event'); if (!el) return;
  const P = state.recoLbPeriod, cur = (P && P.ev) || '';
  const ok = LB_EVENTS.filter(ev => ev.id === cur || (earliest && earliest <= LBP.addDays(ev.s, 35) && (!ev.coin || hasCoin)));
  const html = '<option value="">위기 직전부터…</option>' +
    ok.map(ev => `<option value="${ev.id}" title="${_esc(ev.peak)} — ${ev.s}부터">${ev.label}</option>`).join('');   // 시작일은 바로 옆 시작 칸·툴팁(이름에 넣으면 넓은 화면에서 줄이 넘침)
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  el.value = cur;
  el.classList.toggle('active', !!cur);
  const ev = LB_EVENTS.find(x => x.id === cur);
  el.title = ev ? `${ev.label}: ${ev.peak} — ${ev.s} 부터 지금까지` : '위기가 오기 직전(고점 직전 달 말)부터 지금까지 — 그때 데이터가 없는 전략은 빠집니다';
}
/** 고른 위기 안내(기간 안내 앞에 붙임). */
function _lbEvNote() {
  const P = state.recoLbPeriod, ev = P && P.ev && LB_EVENTS.find(x => x.id === P.ev);
  if (!ev) return '';
  return _L(`💥 <strong>${ev.label}</strong>(${_esc(ev.peak)}) — 고점 직전 달 말(가장 나쁜 때)에 시작해 지금까지. `,
    `💥 <strong>${_esc(_tr(ev.label))}</strong> (${_esc(_tr(ev.peak))}) — starts at the month-end just before the peak (the worst moment) and runs to now. `);
}
/** '전체'에서 1972-01부터 센 전략 안내(LB_FULL_FROM). names = 그런 전략 이름들 — 오래된 것부터 이름을 든다. */
function _lbFloorNote(names) {
  if (!names.length) return '';
  const from = new Map((state.recoLb || []).filter(r => r.full_from).map(r => [r.name, r.full_from]));
  const base = [...new Set(names.slice().sort((a, b) => String(from.get(a) || '').localeCompare(String(from.get(b) || '')) || String(a).localeCompare(String(b)))
    .map(n => String(n).split(' · ')[0]))];
  if (IS_EN) {
    const en = base.slice(0, 3).map(n => _tr(n));
    return ` <strong>${names.length}</strong> strategies with data before 1972 (${_esc(en.join(' · '))}${base.length > 3 ? ' etc.' : ''}) ` +
      `are counted <strong>from 1972-01</strong> even under 'All' — after gold and FX prices began to be set by markets (end of gold convertibility in 1971). ` +
      `Earlier data is on each strategy's own screen or via a chosen period (e.g. before the Great Depression).`;
  }
  return ` 1972년 전부터 자료가 있는 전략 <strong>${names.length}개</strong>(${_esc(base.slice(0, 3).join(' · '))}${base.length > 3 ? ' 등' : ''})는 ` +
    `'전체'에서도 <strong>1972-01부터</strong> 셉니다 — 금값·환율이 시장에서 정해지기 시작한 뒤(1971년 금 태환 정지)입니다. ` +
    `그 앞 자료는 그 전략 화면이나 기간 직접 선택(예: 대공황 직전)으로 볼 수 있습니다.`;
}
const _lbFullFromSet = cur => new Set((state.recoLb || []).filter(r => r.cur === cur && r.full_from).map(r => r.name));
/** 지금 고른 기간을 이 영역 곡선 기준 [s, e] 로. '최근 N년'은 이 영역에서 가장 늦은 날짜에서 거꾸로. */
function _lbResolvePeriod(nav) {
  const P = state.recoLbPeriod; if (!P || !nav || !nav.maxEnd) return null;
  if (P.kind === 'recent') return { s: isoMinusYears(nav.maxEnd, P.y), e: nav.maxEnd };
  const s = P.s || (nav.minStart < LB_FULL_FROM ? LB_FULL_FROM : nav.minStart), e = P.e || nav.maxEnd;   // 시작을 비우면 '전체'와 같은 하한
  return s < e ? { s, e } : null;
}
/** 기간 줄(버튼·날짜 칸) 표시 동기화 — 모든 탭(적립식 포함, 2026-12-03). */
function _lbPeriodSync(area, nav, win) {
  const P = state.recoLbPeriod;
  const py = !P ? 0 : (P.kind === 'recent' ? P.y : -1);
  document.querySelectorAll('#lb-period-presets button').forEach(b => b.classList.toggle('active', +b.dataset.py === py));
  const sEl = document.getElementById('lb-start'), eEl = document.getElementById('lb-end');
  if (sEl && eEl) {
    if (nav) { sEl.min = eEl.min = nav.minStart; sEl.max = eEl.max = nav.maxEnd; }
    if (document.activeElement !== sEl) sEl.value = win ? win.s : '';
    if (document.activeElement !== eEl) eEl.value = win ? win.e : '';
    sEl.classList.toggle('lb-auto', !P); eEl.classList.toggle('lb-auto', !P);
  }
}
/** 기간 '전체'일 때 날짜 칸에 이 표의 실제 범위(가장 이른 시작 ~ 가장 늦은 끝)를 채운다(2026-12-03 사용자 요청:
 *  "'전체'일 때는 언제 기간인지도 시작, 종료 연월이 자동으로 뜨도록"). 흐린 글씨(lb-auto)가 '자동'이라는 표시이고,
 *  한쪽만 고치면 그때부터 직접 고른 기간이 된다(onDate — 다른 쪽은 이 값 그대로). 범위 {s, e} 를 돌려준다(안내 문구용). */
function _lbAutoPeriod(list) {
  let s = null, e = null;
  for (const r of list || []) {
    const m = /^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/.exec(r.period || '');
    if (!m) continue;
    if (!s || m[1] < s) s = m[1];
    if (!e || m[2] > e) e = m[2];
  }
  const span = s ? { s, e } : null;
  if (state.recoLbPeriod) return span;
  const sEl = document.getElementById('lb-start'), eEl = document.getElementById('lb-end');
  if (sEl && eEl) {
    if (document.activeElement !== sEl) sEl.value = s || '';
    if (document.activeElement !== eEl) eEl.value = e || '';
    const t = span ? `기간 '전체' — 이 표 전략들의 가장 이른 시작 ~ 가장 늦은 끝(전략마다 자기 기간). 바꾸면 그 기간으로 다시 계산합니다.` : '';
    sEl.title = eEl.title = t;
  }
  return span;
}
/** '전체' 안내 문구 뒤에 붙이는 범위 — "표 전체: 1999-03-10 ~ 2026-12-01(27.7년)". */
const _lbSpanNote = sp => !sp ? '' : _L(
  ` 표 전체 범위: <strong class="lb-common-win">${sp.s} ~ ${sp.e}</strong> (${LBP.years(sp.s, sp.e).toFixed(1)}년, 가장 이른 시작 ~ 가장 늦은 끝).`,
  ` Whole table: <strong class="lb-common-win">${sp.s} ~ ${sp.e}</strong> (${LBP.years(sp.s, sp.e).toFixed(1)} yrs, earliest start ~ latest end).`);
async function renderLeaderboard() {
  const host = document.getElementById('reco-lb'); if (!host) return;
  await _lbLoad();
  state.recoLbCcy = state.recoLbCcy || DEF_CCY;             // 기본 원화(한국 투자자 실경험 통화) · 영어 모드는 달러
  state.recoLbSort = state.recoLbSort || { k: 'sharpe', dir: -1 };   // 기본 Sharpe 내림차순
  state.recoLbSortDca = state.recoLbSortDca || { k: 'xirr', dir: -1 };  // 적립식: 세후 XIRR 내림차순
  state.recoLbSortMix = state.recoLbSortMix || { k: 'xirr', dir: -1 };  // 합쳐 보기 · 적립식 기준: 세전 XIRR 내림차순
  state.recoLbCat = state.recoLbCat || 'all';
  state.recoLbArea = state.recoLbArea || 'alloc';
  state.recoLbBasis = state.recoLbBasis || 'lump';          // 합쳐 보기: 'lump'(거치식 기준) | 'dca'(적립식 기준)
  if (state.recoLbCoin == null) state.recoLbCoin = false;   // 합쳐 보기에 코인 포함(기본 끔 — 12-02 '코인·주식이 섞이면 이상하다')
  // 정적 배분은 프리셋마다 4변형(밴드 20%/OFF × MA200)이라 그대로면 같은 전략이 네 번씩 나온다 → 기본은 '밴드 OFF·MA200 없음'만
  if (!state.recoLbVar) state.recoLbVar = { band: false, ma: false };
  if (!state._lbWired) {
    host.addEventListener('click', e => {
      // 체크박스는 **먼저** 가로챈다 — 안 그러면 아래 tr 핸들러가 같이 발화해
      // 체크하려다 화면이 전체 백테스트로 넘어간다.
      const pick = e.target.closest('input[data-pick]');
      if (pick) {
        e.stopPropagation();
        const sel = _lbSelSet();
        if (pick.checked) { if (sel.size < LB_MAX_PICK) sel.add(pick.dataset.pick); else pick.checked = false; }
        else sel.delete(pick.dataset.pick);
        return _lbDraw();
      }
      if (e.target.closest('td.lb-pick')) return;      // 칸 여백 클릭도 이동시키지 않는다
      const cmp = e.target.closest('#lb-compare'); if (cmp) return _lbCompare();
      const clr = e.target.closest('#lb-clear'); if (clr) { _lbSelSet().clear(); return _lbDraw(); }
      if (e.target.closest('#lb-dca-cmp-close')) { state._lbDcaCmpOpen = false; return _lbDcaCmpSync(); }
      if (e.target.closest('#lb-common')) { _lbSelSync(); return _lbDcaCmpSync(); }   // 표와 무관 — 안내 문구·적립식 비교만
      const uc = e.target.closest('#lb-use-common');
      if (uc) {                                         // 고른 전략의 공통 구간으로 랭킹 전체를 다시 계산
        const cw = _lbSelCommon();
        if (cw) { state.recoLbPeriod = { kind: 'custom', s: cw.lo, e: cw.hi }; return _lbDraw(); }
        return;
      }
      const pb = e.target.closest('#lb-period-presets button[data-py]');
      if (pb) { const y = +pb.dataset.py; state.recoLbPeriod = y ? { kind: 'recent', y } : null; return _lbDraw(); }
      const bb = e.target.closest('#lb-basis button[data-basis]');
      if (bb) {                                         // 거치식 ↔ 적립식 기준 — 표의 열과 행이 통째로 바뀌므로 선택은 비운다
        if (bb.dataset.basis === state.recoLbBasis) return;
        state.recoLbBasis = bb.dataset.basis; state.recoLbCat = 'all'; _lbSelSet().clear(); state._lbDcaCmpOpen = false;
        return _lbDraw();
      }
      const rv = e.target.closest('#reco-lb-rebal button[data-rv]');
      if (rv) { _setRebalView(rv.dataset.rv); _recoRenderPicks(); return _lbDraw(); }
      const vb = e.target.closest('#reco-lb-var button[data-var]');
      if (vb) { state.recoLbVar[vb.dataset.var] = !state.recoLbVar[vb.dataset.var]; return _lbDraw(); }
      const cc = e.target.closest('#reco-lb-ccy button');
      if (cc) { state.recoLbCcy = cc.dataset.ccy; return _lbDraw(); }
      const th = e.target.closest('#reco-lb-table th[data-k]');
      if (th) {                                             // 같은 열 재클릭=방향 토글, 새 열=텍스트 오름·숫자 내림
        const a = state.recoLbArea;
        const s = a === 'dca' ? state.recoLbSortDca : (_lbDcaMode() ? state.recoLbSortMix : state.recoLbSort), k = th.dataset.k;
        s.dir = (s.k === k) ? -s.dir : (['name', 'period', 'group', 'cat', 'under_days', 'under_cal'].includes(k) ? 1 : -1); s.k = k;
        return _lbDraw();
      }
      const tr = e.target.closest('#reco-lb-table tr[data-id]');
      if (tr) return gotoDataset(tr.dataset.id);
    });
    const catSel = document.getElementById('reco-lb-cat');
    if (catSel) catSel.addEventListener('change', () => { state.recoLbCat = catSel.value; _lbDraw(); });
    const coin = document.getElementById('lb-coin');
    if (coin) coin.addEventListener('change', () => { state.recoLbCoin = coin.checked; if (!coin.checked && state.recoLbCat === 'coin') state.recoLbCat = 'all'; _lbDraw(); });
    const areaBox = document.getElementById('reco-lb-area');
    if (areaBox) areaBox.addEventListener('click', e => {
      const b = e.target.closest('button[data-area]'); if (!b || b.dataset.area === state.recoLbArea) return;
      state.recoLbArea = b.dataset.area; state.recoLbCat = 'all';
      // 위기 직전부터(LB_EVENTS)는 탭을 옮기면 '전체'로 — 위기마다 맞는 탭이 달라서(2026-12-03 사용자 결정). 최근 N년·직접 기간은 그대로.
      if (state.recoLbPeriod && state.recoLbPeriod.ev) state.recoLbPeriod = null;
      _lbSelSet().clear();                           // 다른 영역의 선택을 끌고 가지 않는다
      state._lbDcaCmpOpen = false;
      _lbDraw();
    });
    // 기간 직접 입력 — 시작·종료 중 비운 쪽은 이 영역 데이터의 처음·끝. 둘 다 비우면 '전체'.
    const onDate = () => {
      const s = document.getElementById('lb-start').value, e = document.getElementById('lb-end').value;
      if (s && e && s >= e) { setStatus('기간: 시작이 종료보다 앞이어야 합니다.', true); return; }
      setStatus('');
      state.recoLbPeriod = (s || e) ? { kind: 'custom', s: s || null, e: e || null } : null;
      _lbDraw();
    };
    ['lb-start', 'lb-end'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('change', onDate); });
    const evSel = document.getElementById('lb-event');            // 위기 직전부터 지금까지(LB_EVENTS)
    if (evSel) evSel.addEventListener('change', () => {
      const ev = LB_EVENTS.find(x => x.id === evSel.value);
      state.recoLbPeriod = ev ? { kind: 'custom', s: ev.s, e: null, ev: ev.id } : null;
      _lbDraw();
    });
    state._lbWired = true;
  }
  _lbDraw();
}
/** 영역 탭·분류 선택 동기화 — 영역이 바뀌면 분류 목록을 그 영역 것으로. 자산배분·합쳐 보기 외엔 밴드·MA200·주기 토글을 숨긴다. */
const LB_AREA_TITLE = {
  alloc: ['📊 자산배분 랭킹', '동적 · 정적 자산배분 전략'],
  stock: ['📈 주식 · 레버리지 랭킹', '추세·모멘텀 · 레버리지 ETF · 레버리지 + 낙폭 방어(무한매수법 포함)'],
  coin: ['🪙 코인 랭킹', '개별 코인 전략 · 코인 포트폴리오'],
  dca: ['💰 적립식 랭킹', '매달 같은 금액을 넣는 전략 — 같은 조건 · 세후 XIRR'],
  all: ['🌐 전체 합쳐 보기', '자산배분 · 주식 · 레버리지 · 적립식(+코인)을 한 줄로'],
};
const LB_BASIS_NOTE = {
  lump: '<strong>거치식 기준</strong> — 처음에 한 번 넣고 그대로 둔 결과(CAGR · MDD · Sharpe …)로 자산배분 · 주식 · 레버리지 전략을 한 줄로 세웁니다. ' +
    '<strong>적립식 전략은 여기 없습니다</strong> — 돈이 매달 들어오는 전략은 처음 1원의 연복리(CAGR)로 잴 수 없어서, 위 <strong>적립식 기준</strong>에서 함께 비교합니다.',
  dca: '<strong>적립식 기준</strong> — <strong>모든 전략에 매달 같은 금액</strong>(원화 100만원 · 달러 $1,000)을 넣었다고 보고 <strong>XIRR</strong>(넣은 돈 전체의 연평균 수익률)로 세웁니다. ' +
    '거치식 전략은 그 수익곡선에 매달 첫 거래일(월별 곡선은 그달 값)에 사서 쌓은 결과입니다. ' +
    '세금은 거치식 곡선에서 계산할 수 없어 <strong>모두 세전</strong>(거래비용은 반영), 물가 자료가 없는 옛 구간이 있어 <strong>명목 고정</strong>으로 맞췄습니다 — 그래서 💰 적립식 탭(세후 · 물가 연동)과 숫자가 다릅니다.',
};
const LB_BASIS_NOTE_EN = {
  lump: '<strong>Lump-sum basis</strong> — ranks asset-allocation, stock and leverage strategies in one list by the result of investing once and leaving it (CAGR · MDD · Sharpe …). ' +
    '<strong>DCA strategies are not here</strong> — money added every month cannot be measured by the compound growth of the first dollar (CAGR), so they are compared under the <strong>DCA basis</strong> above.',
  dca: '<strong>DCA basis</strong> — assumes <strong>the same amount goes into every strategy each month</strong> (₩1M · $1,000) and ranks by <strong>XIRR</strong> (the average annual return on all the money put in). ' +
    "Lump-sum strategies are bought on each month's first trading day (the month's value for monthly curves) along their equity curve. " +
    'Taxes cannot be computed from a lump-sum curve, so <strong>everything is pre-tax</strong> (trading costs included), and because early periods lack inflation data, contributions are <strong>fixed in nominal terms</strong> — so the numbers differ from the 💰 DCA tab (after-tax · inflation-linked).',
};
function _lbSyncArea() {
  const area = state.recoLbArea || 'alloc';
  document.querySelectorAll('#reco-lb-area button').forEach(b => {
    const on = b.dataset.area === area;
    b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const tt = document.getElementById('lb-tab-title'), T = LB_AREA_TITLE[area];
  if (tt && T) tt.innerHTML = `${T[0]} <span class="muted">${T[1]}</span>`;
  const sel = document.getElementById('reco-lb-cat');
  if (sel && sel.dataset.area !== area) {
    sel.innerHTML = (LB_AREA_CATS[area] || []).map(([v, t]) => `<option value="${_esc(v)}">${t}</option>`).join('');
    sel.dataset.area = area;
  }
  const all = area === 'all', dca = area === 'dca', dcaMode = _lbDcaMode();
  if (sel) {                                   // 합쳐 보기: 지금 행이 없는 분류(코인 끔 · 거치식 기준의 적립식)는 고를 수 없게
    for (const o of sel.options) o.disabled = all && ((o.value === 'coin' && !state.recoLbCoin) || (o.value === 'dca' && state.recoLbBasis !== 'dca'));
    sel.value = state.recoLbCat || 'all';
  }
  const alloc = area === 'alloc' || all;       // 합쳐 보기에도 정적 배분 행이 있다 — 변형·주기 토글이 뜻을 가진다
  ['reco-lb-var'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !alloc); });
  // 정적 배분의 리밸런싱 주기 토글은 자산배분 행이 있는 탭에서만 — 표시 여부는 _lbDraw 가 정한다
  if (!alloc) document.querySelectorAll('#reco-lb-rebal, #reco-lb-rebal-label').forEach(el => { el.hidden = true; });
  const br = document.getElementById('lb-basis-row'); if (br) br.classList.toggle('hidden', !all);
  if (all) {
    document.querySelectorAll('#lb-basis button').forEach(b => {
      const on = b.dataset.basis === state.recoLbBasis; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    const cb = document.getElementById('lb-coin'); if (cb) cb.checked = !!state.recoLbCoin;
    const bn = document.getElementById('lb-basis-note'); if (bn) bn.innerHTML = (IS_EN ? LB_BASIS_NOTE_EN : LB_BASIS_NOTE)[state.recoLbBasis] || '';
  }
  const sn = document.querySelector('#ranking-section .lb-scatter-note');
  const pickTip = _L('<strong>점을 누르면 비교할 전략으로 선택</strong>됩니다(표의 체크박스와 같음 — 고른 전략은 이름이 붙습니다).',
    '<strong>Click a dot to pick it for comparison</strong> (same as the table checkbox — picked strategies get a label).');
  if (sn && IS_EN) sn.innerHTML = dca
    ? 'One dot = one DCA strategy in the table below (same conditions · after-tax). Hollow dot = defends existing holdings only. ' + pickTip + ' Green dotted line = ' + EFF_TIP + ' — approximate for DCA (XIRR).'
    : all
      ? `One dot = one strategy in the table below — <strong>color · shape = area</strong> (● asset allocation · ◆ stocks · leverage${state.recoLbCoin ? ' · ■ crypto' : ''}${dcaMode ? ' · ▲ DCA' : ''}). ` + pickTip + ' Green dotted line = ' + EFF_TIP + '.'
      : 'One dot = one strategy in the table below (same currency · category · variant · frequency filters). Hover a dot for its name and metrics; ' + pickTip +
        ' Color · shape = category (◆ · ■ = second · third category). Green dotted line = ' + EFF_TIP + " — under the 'All' period each strategy has its own period, so treat it as a reference.";
  else if (sn) sn.innerHTML = dca
    ? '점 하나 = 아래 표에 보이는 적립식 전략 하나(같은 조건 · 세후). 빈 점 = 기존 적립분만 방어. ' + pickTip + ' 초록 점선 = ' + EFF_TIP + ' — 적립식(XIRR)에선 근사.'
    : all
      ? `점 하나 = 아래 표에 보이는 전략 하나 — <strong>색 · 모양 = 영역</strong>(● 자산배분 · ◆ 주식 · 레버리지${state.recoLbCoin ? ' · ■ 코인' : ''}${dcaMode ? ' · ▲ 적립식' : ''}). ` + pickTip + ' 초록 점선 = ' + EFF_TIP + '.'
      : '점 하나 = 아래 표에 보이는 전략 하나(통화·분류·변형·주기 필터 그대로). 점에 올리면 이름·지표가 보이고, ' + pickTip +
        ' 색 · 모양 = 분류(◆ · ■ = 두 · 세 번째 분류). 초록 점선 = ' + EFF_TIP + ' — 기간 \'전체\'는 전략마다 기간이 달라 참고용입니다.';
  const note = document.getElementById('reco-lb-dca-note');
  if (note) note.classList.toggle('hidden', !dca);
  return area;
}
async function _lbLoadDca() {
  if (state.recoLbDca) return state.recoLbDca;
  try { state.recoLbDca = await (await fetch('data/leaderboard_dca.json', { cache: 'no-cache' })).json(); }
  catch (e) { state.recoLbDca = { rows: [] }; }
  return state.recoLbDca;
}
/** 미리 계산한 적립식 표의 날짜 범위(가장 이른 상장 ~ 끝날) — 기간 칸 · '최근 N년'의 기준. */
function _lbDcaRange(D) {
  const per = (D && D.rows || []).map(r => /^(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})/.exec(r.period || '')).filter(Boolean);
  if (!per.length) return null;
  return { minStart: per.reduce((m, x) => (x[1] < m ? x[1] : m), per[0][1]), maxEnd: per.reduce((m, x) => (x[2] > m ? x[2] : m), per[0][2]) };
}
/** 달력 일수 → '14일 · 8개월 · 2.3년'(합쳐 보기의 원금 밑돈 최장 — 월별·일별 곡선이 섞여 거래일 수로는 못 센다). */
function _lbSpan(days) {
  if (days == null || !isFinite(days)) return '—';
  if (days <= 0) return '없음';
  if (days < 61) return `${Math.round(days)}일`;
  if (days < 730) return `${Math.round(days / 30.44)}개월`;
  return `${(days / 365.25).toFixed(1)}년`;
}
const LB_DCA_COLS = [
  { k: 'name', t: '전략' }, { k: 'group', t: '묶음' }, { k: 'xirr', t: '세후 XIRR' }, { k: 'mdd', t: '평가액 MDD' },
  { k: 'under_days', t: '원금 밑돈 최장' }, { k: 'multiple', t: '넣은 돈 대비' }, { k: 'period', t: '기간' },
];
/** 적립식 랭킹 묶음 키(leaderboard_dca.json 의 group — '낙폭 방어' · '낙폭 방어 · 기존분만')의 화면 이름. 키는 데이터와 맞물려 그대로 둔다. */
const _lbGName = g => String(g || '').replace('MDD' + ' 방어', '낙폭 방어');
const LB_DCA_GROUP_COLOR = { '그냥 적립': '#64748b', '이평 필터 전환': '#2563eb', '9-Sig': '#ca8a04', 'MDD 방어': '#16a34a', 'MDD 방어 · 기존분만': '#0d9488' };   // 키 = 데이터 group
/** 적립식 표·합쳐 보기 공용 — 정렬 → 초보자 자르기 → 선택 정리(보이는 행만) → 표 HTML. */
function _lbFlowTable(list, COLS, s, cell, rowAttr) {
  const basic = isBasic();
  const shown = basic ? list.slice(0, LB_BASIC_ROWS) : list;
  const sel = _lbSelSet(), vis = new Set(shown.map(r => r.key));
  for (const k of [...sel]) if (!vis.has(k)) sel.delete(k);
  state._lbShown = new Map(shown.map(r => [r.key, r.period]));
  const full = sel.size >= LB_MAX_PICK;
  const head = '<tr><th class="lb-pick" title="비교할 전략 선택"></th>' + COLS.map(x => {
    const arr = (x.k === s.k) ? `<span class="sort-active">${s.dir < 0 ? '▼' : '▲'}</span>` : '<span class="sort-ind">↕</span>';
    const g = _gloss(x.t), cls = [!['name', 'group', 'cat', 'period'].includes(x.k) && 'num', g && 'has-tip'].filter(Boolean).join(' ');
    return `<th data-k="${x.k}"${cls ? ` class="${cls}"` : ''}${g ? ` title="${_esc(g)}"` : ''}>${x.t} ${arr}</th>`;
  }).join('') + '</tr>';
  const body = shown.map(r => {
    const on = sel.has(r.key);
    const box = `<td class="lb-pick"><input type="checkbox" data-pick="${_esc(r.key)}"${on ? ' checked' : ''}` +
      `${(!on && full) ? ' disabled title="최대 ' + LB_MAX_PICK + '개"' : ''} aria-label="${_esc(r.name)} 비교 선택" /></td>`;
    return `<tr ${rowAttr(r)}${on ? ' class="lb-picked"' : ''}>` + box + COLS.map(x => cell(r, x)).join('') + '</tr>';
  }).join('');
  const tbl = document.getElementById('reco-lb-table');
  if (tbl) tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
  const prev = document.getElementById('lb-showall'); if (prev) prev.remove();
  const wrap = tbl && tbl.closest('.lb-wrap');
  if (basic && wrap && list.length > shown.length) {
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'lb-showall'; b.className = 'reco-more';
    b.textContent = `전체 ${list.length}개 순위 보기 (전문가용) →`;
    b.addEventListener('click', () => applyLevel('expert', true));
    wrap.insertAdjacentElement('afterend', b);
  }
  return { shown, basic };
}
const _lbPct = x => (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%';
function _lbSortBy(s) {
  const inf = s.dir > 0 ? Infinity : -Infinity, num = v => (v == null || !isFinite(v)) ? inf : v;
  return (a, b) => (['name', 'period', 'group', 'cat'].includes(s.k)
    ? s.dir * String(a[s.k] || '').localeCompare(String(b[s.k] || '')) : s.dir * (num(a[s.k]) - num(b[s.k])));
}
/** 적립식 탭 — 기간 '전체'는 leaderboard_dca.json(같은 조건 세후), 기간을 고르면 그 기간만 다시 적립(web/lbdca.js · 같은 엔진·같은 조건).
 *  열이 다르고(세후 XIRR·평가액 MDD·원금 밑돈), 행 클릭 = 그 서브탭, 체크박스로 골라 표 위에 평가액을 겹쳐 본다. */
async function _lbDrawDca() {
  const D = await _lbLoadDca(), cur = state.recoLbCcy, cat = state.recoLbCat || 'all', s = state.recoLbSortDca;
  if ((state.recoLbArea || 'alloc') !== 'dca') return;
  const range = _lbDcaRange(D);
  const full = (D.rows || []).filter(r => r.cur === cur);
  let rows = full, win = null;
  if (state.recoLbPeriod) {
    if (!_lbEnsure([], true)) { _lbPeriodSync('dca', range, null); return; }
    if ((state.recoLbArea || 'alloc') !== 'dca') return;
    win = _lbResolvePeriod(range);
    if (win) {
      const key = ['dca', cur, win.s, win.e].join('|');
      if (!state._lbDcaMemo || state._lbDcaMemo.key !== key) {
        state._lbDcaMemo = { key, rows: LBDCA.build(state.lbDcaCtx, DCASIM, { cur, start: win.s, end: win.e }).rows };
      }
      rows = state._lbDcaMemo.rows;
    }
  }
  state._lbWin = win;
  _lbPeriodSync('dca', range, win);
  const c = D.conditions || {};
  const note = document.getElementById('reco-lb-dca-note');
  if (note && IS_EN) note.innerHTML = `<strong>Same conditions</strong>: ${cur === 'krw' ? `₩${(c.monthly_krw || 1e6).toLocaleString()}/month` : `$${(c.monthly_usd || 1000).toLocaleString()}/month`} · ` +
    `${_esc(_tr(c.price || '물가 연동'))} · ${_esc(_tr(c.source || '실제 ETF 상장 이후'))} · ${_esc(_tr(c.costs || '세후'))}. ` +
    `The DCA simulator's ② (VIX) and ⑤ (signal-linked) put in a different amount each month, so they are left out here. Click a row to open that sub-tab.`;
  else if (note) note.innerHTML = `<strong>같은 조건</strong>: ${cur === 'krw' ? `원화 월 ${(c.monthly_krw || 1e6).toLocaleString()}원` : `달러 월 $${(c.monthly_usd || 1000).toLocaleString()}`} · ` +
    `${_esc(c.price || '물가 연동')} · ${_esc(c.source || '실제 ETF 상장 이후')} · ${_esc(c.costs || '세후')}. ` +
    `적립식 시뮬레이터의 ②(VIX)·⑤(신호 연동)는 달마다 넣는 돈이 달라 이 표에서 뺐습니다. 행을 누르면 그 서브탭으로 갑니다.`;
  const catOk = r => cat === 'all' || r.group === cat;
  _lbEventSync(_lbMinStart(full.filter(catOk)), false);
  const have = new Set(rows.map(r => r.name));
  const nOut = win ? full.filter(r => catOk(r) && !have.has(r.name)).length : 0;
  const list = rows.filter(catOk).map(r => Object.assign({ key: r.name }, r)).sort(_lbSortBy(s));
  const basic0 = isBasic();
  const COLS = basic0 ? LB_DCA_COLS.filter(x => ['name', 'xirr', 'mdd', 'under_days'].includes(x.k)) : LB_DCA_COLS;
  const { shown, basic } = _lbFlowTable(list, COLS, s, (r, x) => {
    if (x.k === 'name') return `<td class="lb-name">${_esc(r.name)}</td>`;
    if (x.k === 'group') return `<td>${_esc(_lbGName(r.group))}</td>`;
    if (x.k === 'period') return `<td class="num">${_recoYears(r.period) || '—'}</td>`;
    if (x.k === 'under_days') return `<td class="num">${(r.under_days || 0).toLocaleString()}일</td>`;
    if (x.k === 'multiple') return `<td class="num">${isFinite(r.multiple) ? r.multiple.toFixed(2) + '배' : '—'}</td>`;
    return `<td class="num">${_lbPct(r[x.k])}</td>`;
  }, r => `data-id="${_esc(r.tab)}" title="클릭 → 적립식 시뮬레이터 해당 서브탭"`);
  const span = _lbAutoPeriod(list);
  const pnote = document.getElementById('lb-period-note');
  if (pnote) pnote.innerHTML = win
    ? _lbEvNote() + _L(`📅 <strong>${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)}년) <strong>동안만 매달 넣었다고</strong> 다시 계산했습니다 — 모든 전략이 같은 기간 · 같은 조건(세후)입니다.`,
      `📅 Recomputed <strong>as if contributing monthly only during ${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)} yrs) — every strategy over the same period and conditions (after-tax).`) +
      (nOut ? _L(` 이 기간에 아직 상장 전이던(늦게 시작한) 전략 <strong>${nOut}개</strong>는 뺐습니다.`, ` <strong>${nOut}</strong> strategies not yet listed in this period (started later) are left out.`) : '') +
      (!list.length ? _L(' <strong>이 기간을 다 채우는 전략이 없습니다</strong> — 기간을 줄여 보세요.', ' <strong>No strategy covers this whole period</strong> — try a shorter one.') : '')
    : _L(`기간 '전체' = 종목마다 <strong>상장 이후 전체 기간</strong>(기간 열 — QQQ 1999~ · TQQQ 2010~ …)이라 겪은 위기가 서로 다릅니다 — 같은 잣대로 비교하려면 기간을 고르세요.`,
      `'All' period = each ticker's <strong>full history since listing</strong> (Period column — QQQ 1999~ · TQQQ 2010~ …), so they went through different crises — pick a period to compare on equal terms.`) + _lbSpanNote(span);
  const cnt = document.getElementById('reco-lb-count');
  if (cnt) cnt.textContent = (basic ? `상위 ${shown.length}개` : `${list.length}개`) + ` · ${cur === 'krw' ? '원화' : '달러'} 적립 · 세후` +
    (nOut ? ` · 기간 밖 ${nOut}개 제외` : '');
  _lbSelSync();
  _lbScatterDca(basic ? shown : list, basic);
  _lbDcaCmpSync();
}
function _lbScatterDca(list, labelAll) {
  const el = document.getElementById('reco-lb-scatter');
  if (!el || typeof Plotly === 'undefined') return;
  const pts = list.filter(r => isFinite(r.mdd) && isFinite(r.xirr));
  el.classList.toggle('hidden', !pts.length);
  if (!pts.length) return;
  const sel = _lbSelSet(), fg = cssVar('--fg') || '#0f172a';
  const X = r => Math.abs(r.mdd) * 100, Y = r => r.xirr * 100, lbl = r => ((labelAll || sel.has(r.key)) ? r.name : '');
  const byG = {};
  for (const r of pts) (byG[r.group] = byG[r.group] || []).push(r);
  const groups = Object.entries(byG);
  const traces = groups.map(([g, rs]) => ({
    type: 'scatter', mode: 'markers+text', name: _lbGName(g), x: rs.map(X), y: rs.map(Y), text: rs.map(lbl), textposition: 'top center',
    textfont: { size: 10 }, customdata: rs.map(r => [r.key, r.under_days, r.name]),
    marker: { size: rs.map(r => sel.has(r.key) ? 13 : 8), color: LB_DCA_GROUP_COLOR[g] || '#64748b', opacity: 0.85,
      symbol: g.includes('기존분만') ? 'circle-open' : 'circle',
      line: { width: rs.map(r => (sel.has(r.key) ? 2 : (g.includes('기존분만') ? 2 : 0))),
        color: rs.map(r => (sel.has(r.key) ? fg : (LB_DCA_GROUP_COLOR[g] || '#64748b'))) } },
    hovertemplate: _L('%{customdata[2]}<br>평가액 MDD −%{x:.1f}% · 세후 XIRR %{y:.1f}% · 원금 밑돈 최장 %{customdata[1]}일<extra></extra>',
      '%{customdata[2]}<br>Value MDD −%{x:.1f}% · after-tax XIRR %{y:.1f}% · longest below principal %{customdata[1]} days<extra></extra>') }));
  const lay = baseLayout('', '세후 XIRR %');
  lay.height = 420; lay.hovermode = 'closest'; lay.showlegend = true;
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.2 });
  lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: _L('평가액 최대 낙폭 % (왼쪽일수록 덜 빠짐)', 'Max value drawdown % (further left = smaller fall)') }, type: 'linear', zeroline: false });
  lay.annotations = [_goodArrow()];
  const fl = _frontierLine(pts, X, Y); if (fl) traces.push(fl);
  const drawn = Plotly.react(el, traces, lay, PLOTCFG);
  if (drawn && drawn.then) drawn.then(() => _placeScatterLabels(el, groups.map(([, rs]) => rs), X, Y, lbl));
  _lbWireScatter(el);
}
/** 점 클릭 = 비교 선택 토글(상한이면 무시) — 모든 탭 공용(customdata[0] = 행 key). 한 번만 건다. */
function _lbWireScatter(el) {
  if (el.dataset.wired) return;
  el.on('plotly_click', ev => {
    const p = ev && ev.points && ev.points[0]; if (!p || !p.customdata) return;
    const s = _lbSelSet(), key = p.customdata[0];
    if (s.has(key)) s.delete(key); else if (s.size < LB_MAX_PICK) s.add(key); else return;
    _lbDraw();
  });
  el.dataset.wired = '1';
}

// ---- 🌐 전체 합쳐 보기 · 적립식 기준(2026-12-03 사용자 질문: "적립식은 거치식과 다른데 함께 비교할 수 있나") ----------------
// 거치식 CAGR(처음 1원의 시간가중 연복리)과 적립식 XIRR(매달 넣은 돈 전체의 금액가중 연수익)은 같은 자산이라도 숫자가 다르다 —
// 그대로 한 줄에 세우면 틀린 비교다. 그래서 **돈 넣는 방식을 하나로 맞춘다**: 거치식 전략에도 매달 같은 금액을 넣었다고 보고
// (LBDCA.navDca — 그 수익곡선에 매달 첫 데이터 날짜에 매수) 적립식 전략과 같은 식(LBDCA.flowMetrics)으로 잰다.
// 세전(거치식 곡선엔 세금을 매길 수 없다) · 명목 고정(옛 구간엔 물가 자료가 없다) — 적립식 탭(세후·실질)과 다른 이유.
const LB_MIX_COLS = [
  { k: 'name', t: '전략' }, { k: 'cat', t: '분류' }, { k: 'xirr', t: 'XIRR' }, { k: 'mdd', t: '평가액 MDD' },
  { k: 'under_cal', t: '원금 밑돈 최장' }, { k: 'multiple', t: '넣은 돈 대비' }, { k: 'period', t: '기간' },
];
/** 합쳐 보기 적립식 기준의 행 — 거치식(영역별 곡선에 매달 넣기) + 적립식 탭 전략(세전·명목). 기간·통화·코인별로 기억. */
function _lbMixRows(cur, areas, win) {
  const key = ['mix', areas.join(','), cur, win ? win.s : '', win ? win.e : ''].join('|');
  if (state._lbMixMemo && state._lbMixMemo.key === key) return state._lbMixMemo;
  const rows = [], outLump = [], amt = LBDCA.MONTHLY[cur];
  for (const r of state.recoLb || []) {
    if (r.cur !== cur || !areas.includes(_lbArea(r))) continue;
    const nr = (_lbNavReady(_lbArea(r), cur) || { rows: {} }).rows[r.name];
    if (!nr) continue;
    if (win && !LBP.covers(nr, win.s, win.e)) { outLump.push(r); continue; }
    const m = LBDCA.flowMetrics(DCASIM, LBDCA.navDca(nr.dates, nr.nav, win ? win.s : LB_FULL_FROM, win && win.e, amt));
    if (m) rows.push(Object.assign({ key: r.name, name: r.name, area: _lbArea(r), cat: LB_CAT[r.cat] || r.cat, id: r.id, kind: 'lump' }, m));
  }
  const b = LBDCA.build(state.lbDcaCtx, DCASIM, { cur, start: win && win.s, end: win && win.e, tax: false, real: false, series: true });
  for (const r of b.rows) {
    const m = LBDCA.flowMetrics(DCASIM, r.series);
    if (m) rows.push(Object.assign({ key: 'dca:' + r.name, name: r.name, area: 'dca', cat: r.group, id: r.tab, kind: 'dca' }, m));
  }
  state._lbMixMemo = { key, rows, outLump, outDca: b.out.length };
  return state._lbMixMemo;
}
async function _lbDrawMix() {
  if (state.recoLbArea !== 'all' || state.recoLbBasis !== 'dca') return;
  const cur = state.recoLbCcy, cat = state.recoLbCat || 'all', s = state.recoLbSortMix, areas = _lbAreas('all');
  if (!_lbEnsure(areas, true)) { _lbPeriodSync('all', null, null); return; }
  const range = _lbRangeOf(areas.map(a => _lbNavReady(a, cur)).concat([LBDCA.span(state.lbDcaCtx)]));
  const win = state.recoLbPeriod ? _lbResolvePeriod(range) : null;
  state._lbWin = win;
  _lbPeriodSync('all', range, win);
  const M = _lbMixRows(cur, areas, win);
  const v = state.recoLbVar || { band: false, ma: false };
  const lbRebal = _hasBothRebal(M.rows);
  const varOk = r => r.kind !== 'lump' || ((!CMP_BAND_RE.test(r.name) || v.band) && (!CMP_MA_RE.test(r.name) || v.ma) && (!lbRebal || _rebalOk(r.name)));
  document.querySelectorAll('#reco-lb-rebal, #reco-lb-rebal-label').forEach(el => { el.hidden = !lbRebal; });
  _rebalSyncButtons('#reco-lb-rebal');
  document.querySelectorAll('#reco-lb-var button').forEach(b => {
    const on = !!v[b.dataset.var]; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  document.querySelectorAll('#reco-lb-ccy button').forEach(b => b.classList.toggle('active', b.dataset.ccy === cur));
  const catOk = r => cat === 'all' || r.area === cat;
  _lbEventSync(_lbMinStart((state.recoLb || []).filter(r => r.cur === cur && areas.includes(_lbArea(r)) && (cat === 'all' || _lbArea(r) === cat))
    .concat((cat === 'all' || cat === 'dca') ? [{ period: (LBDCA.span(state.lbDcaCtx) || {}).minStart || '' }] : [])), areas.includes('coin'));
  const base = M.rows.filter(catOk);
  const nVarHidden = base.filter(r => !varOk(r)).length;
  const list = base.filter(varOk).sort(_lbSortBy(s));
  const nOut = M.outLump.filter(r => (cat === 'all' || _lbArea(r) === cat) && ((!CMP_BAND_RE.test(r.name) || v.band) && (!CMP_MA_RE.test(r.name) || v.ma))).length +
    ((cat === 'all' || cat === 'dca') ? M.outDca : 0);
  const COLS = isBasic() ? LB_MIX_COLS.filter(x => ['name', 'xirr', 'mdd', 'under_cal'].includes(x.k)) : LB_MIX_COLS;
  const { shown, basic } = _lbFlowTable(list, COLS, s, (r, x) => {
    if (x.k === 'name') return `<td class="lb-name">${_esc(r.name)}${r.kind === 'dca' ? ' <span class="lb-tag">적립식 탭</span>' : ''}</td>`;
    if (x.k === 'cat') return `<td>${LB_AREA_NAME[r.area] || ''} · ${_esc(r.cat)}</td>`;
    if (x.k === 'period') return `<td class="num">${_recoYears(r.period) || '—'}</td>`;
    if (x.k === 'under_cal') return `<td class="num">${_lbSpan(r.under_cal)}</td>`;
    if (x.k === 'multiple') return `<td class="num">${isFinite(r.multiple) ? r.multiple.toFixed(2) + '배' : '—'}</td>`;
    return `<td class="num">${_lbPct(r[x.k])}</td>`;
  }, r => `data-id="${_esc(r.id)}" title="${r.kind === 'dca' ? '클릭 → 적립식 시뮬레이터 해당 서브탭' : '클릭 → 전체 백테스트'}"`);
  const span = _lbAutoPeriod(list);
  const pnote = document.getElementById('lb-period-note');
  if (pnote) pnote.innerHTML = win
    ? _lbEvNote() + _L(`📅 <strong>${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)}년) 동안 <strong>모든 전략에 매달 같은 금액</strong>을 넣었다고 다시 계산했습니다.`,
      `📅 Recomputed as if <strong>the same amount went into every strategy each month</strong> during <strong>${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)} yrs).`) +
      (nOut ? _L(` 이 기간을 다 채우지 못한(늦게 시작한) 전략 <strong>${nOut}개</strong>는 뺐습니다.`, ` <strong>${nOut}</strong> strategies that don't cover the whole period (started later) are left out.`) : '') +
      (!list.length ? _L(' <strong>이 기간을 다 채우는 전략이 없습니다</strong> — 기간을 줄여 보세요.', ' <strong>No strategy covers this whole period</strong> — try a shorter one.') : '')
    : _L(`기간 '전체' = 전략마다 <strong>자기 전체 기간</strong> 동안 매달 넣은 결과라 겪은 위기가 서로 다릅니다 — 같은 잣대로 비교하려면 기간을 고르세요(예: 최근 10년).`,
      `'All' period = monthly contributions over each strategy's <strong>own full period</strong>, so they went through different crises — pick a period to compare on equal terms (e.g. last 10 years).`) + _lbSpanNote(span) +
      _lbFloorNote((() => { const ff = _lbFullFromSet(cur); return list.filter(r => r.kind === 'lump' && ff.has(r.key)).map(r => r.name); })());
  const cnt = document.getElementById('reco-lb-count');
  if (cnt) cnt.textContent = (basic ? `상위 ${shown.length}개` : `${list.length}개`) + ` · ${cur === 'krw' ? '원화' : '달러'} 매달 적립 · 세전` +
    (nVarHidden ? ` · 변형 ${nVarHidden}개 숨김` : '') + (nOut ? ` · 기간 밖 ${nOut}개 제외` : '');
  _lbSelSync();
  _lbScatterMix(basic ? shown : list, basic, true);
  _lbDcaCmpSync();
}
/** 합쳐 보기 점그래프 — 색·모양 = 영역. flow=true 면 y = XIRR(적립식 기준), 아니면 CAGR(거치식 기준). */
function _lbScatterMix(list, labelAll, flow) {
  const el = document.getElementById('reco-lb-scatter');
  if (!el || typeof Plotly === 'undefined') return;
  const Yk = flow ? 'xirr' : 'cagr';
  const pts = (list || []).filter(r => r.mdd != null && r[Yk] != null && isFinite(r.mdd) && isFinite(r[Yk]));
  el.classList.toggle('hidden', !pts.length);
  if (!pts.length) return;
  const sel = _lbSelSet(), fg = cssVar('--fg') || '#0f172a';
  const key = r => r.key || r.name;
  const X = r => Math.abs(r.mdd) * 100, Y = r => r[Yk] * 100, lbl = r => ((labelAll || sel.has(key(r))) ? r.name : '');
  const byA = {};
  for (const r of pts) { const a = flow ? r.area : _lbArea(r); (byA[a] = byA[a] || []).push(r); }
  const order = ['alloc', 'stock', 'coin', 'dca'];
  const groups = Object.entries(byA).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const traces = groups.map(([a, rs]) => ({
    type: 'scatter', mode: 'markers+text', name: LB_AREA_NAME[a] || a, x: rs.map(X), y: rs.map(Y),
    text: rs.map(lbl), textposition: 'top center', textfont: { size: 10 },
    customdata: rs.map(r => [key(r), r.name, flow ? _lbGName(r.cat) : (LB_CAT[r.cat] || r.cat || '')]),
    marker: { size: rs.map(r => sel.has(key(r)) ? 13 : 8), color: LB_AREA_COLOR[a] || '#64748b', symbol: LB_AREA_SYMBOL[a] || 'circle',
      opacity: 0.85, line: { width: rs.map(r => sel.has(key(r)) ? 2 : 0), color: fg } },
    hovertemplate: `%{customdata[1]}<br>${_tr(LB_AREA_NAME[a] || a)} · %{customdata[2]}<br>${flow ? _L('평가액 최대 낙폭', 'Value max drawdown') : _L('최대 낙폭', 'Max drawdown')} −%{x:.1f}% · ${flow ? 'XIRR' : _L('연수익', 'CAGR')} %{y:.1f}%<extra></extra>` }));
  const lay = baseLayout('', flow ? 'XIRR % (매달 같은 금액 · 세전)' : '연수익 CAGR %');
  lay.height = 440; lay.hovermode = 'closest'; lay.showlegend = true;
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.2 });
  lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: (flow ? '평가액 ' : '') + '최대 낙폭 % (왼쪽일수록 덜 빠짐)' }, type: 'linear', zeroline: false });
  lay.annotations = [_goodArrow()];
  const fl = _frontierLine(pts, X, Y); if (fl) traces.push(fl);
  const drawn = Plotly.react(el, traces, lay, PLOTCFG);
  if (drawn && drawn.then) drawn.then(() => _placeScatterLabels(el, groups.map(([, rs]) => rs), X, Y, lbl));
  _lbWireScatter(el);
}

// ---- 적립식 '선택 비교하기'(2026-12-03 사용자 지적: 적립식엔 선택 비교가 없다) ----------------------------------------
// 거치식 비교 화면(수익곡선 겹치기)은 넣은 돈이 없는 곡선이라 적립식에 맞지 않는다 → 화면을 옮기지 않고 표 위에
// '매달 넣었을 때 평가액' 곡선 + 넣은 돈(누계) 점선 + 같은 기간 지표를 그린다. 기간 = 위에서 고른 기간, 아니면 공통 구간(체크 시).
function _lbDcaCompare() {
  state._lbDcaCmpOpen = true;
  const mix = state.recoLbArea === 'all';
  if (_lbEnsure(mix ? _lbAreas('all') : [], true)) _lbDcaCmpSync(true);
  else state._lbDcaCmpScroll = true;
}
function _lbDcaCmpSync(scroll) {
  const box = document.getElementById('lb-dca-cmp'); if (!box) return;
  const sel = _lbSelSet();
  if (!_lbDcaMode() || !state._lbDcaCmpOpen || sel.size < 2 || !state.lbDcaCtx) {
    box.classList.add('hidden');
    if (sel.size < 2) state._lbDcaCmpOpen = false;
    return;
  }
  const cur = state.recoLbCcy, mix = state.recoLbArea === 'all', amt = LBDCA.MONTHLY[cur];
  const common = document.getElementById('lb-common');
  let w = state._lbWin ? { s: state._lbWin.s, e: state._lbWin.e } : null;
  if (!w && (!common || common.checked)) { const cw = _lbSelCommon(); if (cw) w = { s: cw.lo, e: cw.hi }; }
  const keys = [...sel];
  const b = LBDCA.build(state.lbDcaCtx, DCASIM, { cur, start: w && w.s, end: w && w.e, series: true,
    tax: mix ? false : undefined, real: mix ? false : undefined });
  const byName = new Map(b.rows.map(r => [r.name, r]));
  const items = [];
  for (const k of keys) {
    const dcaName = mix ? (k.startsWith('dca:') ? k.slice(4) : null) : k;
    if (dcaName && byName.has(dcaName)) {
      const r = byName.get(dcaName);
      const m = mix ? LBDCA.flowMetrics(DCASIM, r.series)
        : { xirr: r.xirr, mdd: r.mdd, multiple: r.multiple, period: r.period, under: `${(r.under_days || 0).toLocaleString()}일` };
      if (mix && m) m.under = _lbSpan(m.under_cal);
      items.push({ name: r.name, ser: r.series, m });
      continue;
    }
    if (!mix || k.startsWith('dca:')) continue;
    const lr = (state.recoLb || []).find(x => x.cur === cur && x.name === k);
    const nr = lr && (_lbNavReady(_lbArea(lr), cur) || { rows: {} }).rows[k];
    if (!nr) continue;
    const ser = LBDCA.navDca(nr.dates, nr.nav, w ? w.s : LB_FULL_FROM, w && w.e, amt), m = LBDCA.flowMetrics(DCASIM, ser);
    if (m) { m.under = _lbSpan(m.under_cal); items.push({ name: k, ser, m }); }
  }
  if (items.length < 2) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const unit = cur === 'krw' ? '원' : '$';
  const title = document.getElementById('lb-dca-cmp-title');
  if (title) title.innerHTML = `💰 고른 ${items.length}개 — ${w ? `<strong>${w.s} ~ ${w.e}</strong>` : '<strong>각자 전체 기간</strong>'} 동안 매달 ` +
    `${cur === 'krw' ? (amt / 10000).toLocaleString() + '만원' : '$' + amt.toLocaleString()}씩 넣었을 때 평가액 ` +
    `<span class="muted">(${mix ? '세전 · 명목 고정 — 합쳐 보기 조건' : '세후 · 물가 연동 — 적립식 탭 조건'})</span>`;
  const muted = cssVar('--muted') || '#64748b';
  const traces = items.map((x, i) => ({ type: 'scatter', mode: 'lines', name: x.name, x: x.ser.dates, y: Array.from(x.ser.value),
    line: { width: 2, color: PALETTE[i % PALETTE.length] },
    hovertemplate: `${_esc(_tr(x.name))}<br>%{x} · ${_L('평가액', 'value')} %{y:,.0f}${unit}<extra></extra>` }));
  const same = items.every(x => x.ser.dates[0] === items[0].ser.dates[0] && x.ser.dates[x.ser.dates.length - 1] === items[0].ser.dates[items[0].ser.dates.length - 1]);
  if (same) traces.push({ type: 'scatter', mode: 'lines', name: '넣은 돈(누계)', x: items[0].ser.dates, y: Array.from(items[0].ser.cost),
    line: { width: 1.5, color: muted, dash: 'dot' }, hovertemplate: `${_L('넣은 돈', 'Money in')} %{y:,.0f}${unit}<extra></extra>` });
  const lay = baseLayout('', `평가액 (${unit})`);
  lay.height = 380; lay.hovermode = 'x unified'; lay.showlegend = true;
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.18 });
  Plotly.react('lb-dca-cmp-chart', traces, lay, PLOTCFG);
  const tb = document.getElementById('lb-dca-cmp-table');
  if (tb) tb.innerHTML = `<thead><tr><th>전략</th><th class="num">${mix ? 'XIRR(세전)' : '세후 XIRR'}</th><th class="num">평가액 MDD</th>` +
    `<th class="num">원금 밑돈 최장</th><th class="num">넣은 돈 대비</th><th>기간</th></tr></thead><tbody>` +
    items.map((x, i) => `<tr><td class="lb-name"><span class="lb-swatch" style="background:${PALETTE[i % PALETTE.length]}"></span>${_esc(x.name)}</td>` +
      `<td class="num">${_lbPct(x.m.xirr)}</td><td class="num">${_lbPct(x.m.mdd)}</td><td class="num">${x.m.under}</td>` +
      `<td class="num">${isFinite(x.m.multiple) ? x.m.multiple.toFixed(2) + '배' : '—'}</td><td>${_esc(String(x.m.period).replace('~', ' ~ '))}</td></tr>`).join('') +
    '</tbody>' + (same ? '' : `<caption class="muted">기간이 서로 달라 넣은 돈(누계) 선은 생략했습니다 — '공통 구간으로 맞추기'를 켜면 같은 기간으로 맞춥니다.</caption>`);
  if (scroll || state._lbDcaCmpScroll) { state._lbDcaCmpScroll = false; box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

function _lbDraw() {
  const area = _lbSyncArea();
  if (area === 'dca') { _lbDrawDca(); return; }
  if (area === 'all' && state.recoLbBasis === 'dca') { _lbDrawMix(); return; }
  const areas = _lbAreas(area);
  const rows0 = state.recoLb || [], s = state.recoLbSort, cur = state.recoLbCcy, cat = state.recoLbCat;
  // 기간: 고른 기간이 있으면 이 영역(합쳐 보기는 영역 여럿)·통화 곡선으로 다시 계산(처음이면 받아 온 뒤 다시 그린다).
  let navs = null, win = null;
  if (state.recoLbPeriod) {
    if (!_lbEnsure(areas, false)) { _lbPeriodSync(area, null, null); return; }
    navs = {};
    for (const a of areas) navs[a] = _lbNavReady(a, cur);
    win = _lbResolvePeriod(_lbRangeOf(areas.map(a => navs[a])));
  }
  state._lbWin = win;
  _lbPeriodSync(area, navs && _lbRangeOf(areas.map(a => navs[a])), win);
  const catOk = r => !cat || cat === 'all' || (area === 'all' ? _lbArea(r) === cat : r.cat === cat);
  _lbEventSync(_lbMinStart(rows0.filter(r => r.cur === cur && areas.includes(_lbArea(r)) && catOk(r))), areas.includes('coin'));
  let rows = rows0;
  const outRows = [];                       // 고른 기간을 다 덮지 못해 뺀 전략(안내용)
  if (win) {
    const memoKey = [areas.join(','), cur, win.s, win.e].join('|');
    if (!state._lbPerMemo || state._lbPerMemo.key !== memoKey) {
      const map = {};
      for (const r of rows0) {
        if (r.cur !== cur || !areas.includes(_lbArea(r))) continue;
        map[r.name] = LBP.windowMetrics(navs[_lbArea(r)].rows[r.name], win.s, win.e, computeMetrics);
      }
      state._lbPerMemo = { key: memoKey, map };
    }
    const map = state._lbPerMemo.map;
    rows = [];
    for (const r of rows0) {
      if (r.cur !== cur || !areas.includes(_lbArea(r))) continue;
      const m = map[r.name];
      if (!m) { if (catOk(r)) outRows.push(r); continue; }
      rows.push(Object.assign({}, r, { cagr: m.CAGR, mdd: m.mdd, vol: m.ann_vol, sharpe: m.sharpe, sortino: m.sortino,
        calmar: m.calmar, total: m.total, period: m.period }));
    }
  }
  const pct = x => (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%';
  const rat = x => (x == null || !isFinite(x)) ? '—' : Number(x).toFixed(2);
  document.querySelectorAll('#reco-lb-ccy button').forEach(b => b.classList.toggle('active', b.dataset.ccy === cur));
  const inf = s.dir > 0 ? Infinity : -Infinity;             // 결측은 항상 맨 아래로
  const num = v => (v == null || !isFinite(v)) ? inf : v;
  const v = state.recoLbVar || { band: false, ma: false };
  const lbRebal = (area === 'alloc' || area === 'all') && _hasBothRebal(rows);
  const varOk = r => (!CMP_BAND_RE.test(r.name) || v.band) && (!CMP_MA_RE.test(r.name) || v.ma) && (!lbRebal || _rebalOk(r.name));
  document.querySelectorAll('#reco-lb-rebal, #reco-lb-rebal-label').forEach(el => { el.hidden = !lbRebal; });
  _rebalSyncButtons('#reco-lb-rebal');
  document.querySelectorAll('#reco-lb-var button').forEach(b => {
    const on = !!v[b.dataset.var]; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  const base = rows.filter(r => r.cur === cur && areas.includes(_lbArea(r)) && catOk(r));
  const nVarHidden = base.filter(r => !varOk(r)).length;
  const nOut = outRows.filter(varOk).length;
  const list = base.filter(varOk).slice().sort((a, b) => {
    if (s.k === 'name' || s.k === 'period') return s.dir * String(a[s.k] || '').localeCompare(String(b[s.k] || ''));
    return s.dir * (num(a[s.k]) - num(b[s.k]));
  });
  const basic = isBasic();
  const shown = basic ? list.slice(0, LB_BASIC_ROWS) : list;
  // 선택은 지금 표에 보이는 전략만 — 통화·분류·변형·기간을 바꿔 사라진 전략은 뺀다(_lbSelSet 주석)
  const sel = _lbSelSet(), vis = new Set(shown.map(r => r.name));
  for (const n of [...sel]) if (!vis.has(n)) sel.delete(n);
  state._lbShown = new Map(shown.map(r => [r.name, r.period]));
  const full = sel.size >= LB_MAX_PICK;
  const span = _lbAutoPeriod(list);
  const pnote = document.getElementById('lb-period-note');
  if (pnote) pnote.innerHTML = win
    ? _lbEvNote() + _L(`📅 <strong>${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)}년) 기준으로 다시 계산했습니다 — 모든 전략이 같은 기간입니다.`,
      `📅 Recomputed over <strong>${win.s} ~ ${win.e}</strong> (${LBP.years(win.s, win.e).toFixed(1)} yrs) — every strategy over the same period.`) +
      (nOut ? _L(` 이 기간을 다 채우지 못한(데이터가 늦게 시작하는) 전략 <strong>${nOut}개</strong>는 뺐습니다.`, ` <strong>${nOut}</strong> strategies that don't cover the whole period (data starts later) are left out.`) : '') +
      (!list.length ? _L(' <strong>이 기간을 다 채우는 전략이 없습니다</strong> — 기간을 줄여 보세요.', ' <strong>No strategy covers this whole period</strong> — try a shorter one.') : '')
    : (state.recoLbPeriod ? _L('기간을 이해하지 못했습니다 — 시작·종료를 다시 고르세요.', "Couldn't read the period — pick the start and end again.")
      : _L(`기간 '전체' = 전략마다 <strong>자기 전체 기간</strong>(기간 열)이라 겪은 위기가 서로 다릅니다 — 같은 잣대로 비교하려면 기간을 고르세요.`,
        `'All' period = each strategy's <strong>own full period</strong> (Period column), so they went through different crises — pick a period to compare on equal terms.`) + _lbSpanNote(span) +
        _lbFloorNote(list.filter(r => r.full_from).map(r => r.name)));
  const COLS = basic ? LB_COLS.filter(c => LB_BASIC_COLS.includes(c.k)) : LB_COLS;
  const head = '<tr><th class="lb-pick" title="비교할 전략 선택"></th>' + COLS.map(c => {
    const numc = !['name', 'cat', 'period'].includes(c.k);
    // 활성 열은 ▲/▼, 그 외 정렬 가능한 열은 흐린 ↕ 를 항상 표시 → "클릭해 정렬" 신호를 명시.
    const arr = (c.k === s.k) ? `<span class="sort-active">${s.dir < 0 ? '▼' : '▲'}</span>` : '<span class="sort-ind">↕</span>';
    const t = basic ? (LB_BASIC_TITLE[c.k] || c.t) : c.t;
    // 초보자용 표시명('연평균'·'위험 대비')으론 용어를 못 찾으니 원래 열 이름(c.t)으로 풀이를 붙인다.
    const g = _gloss(c.t), cls = [numc && 'num', g && 'has-tip'].filter(Boolean).join(' ');
    return `<th data-k="${c.k}"${cls ? ` class="${cls}"` : ''}${g ? ` title="${_esc(g)}"` : ''}>${t} ${arr}</th>`;
  }).join('') + '</tr>';
  const body = shown.map(r => {
    const on = sel.has(r.name);
    // 상한에 도달하면 **안 고른 행만** 잠근다 — 해제는 언제든 가능해야 한다.
    const box = `<td class="lb-pick"><input type="checkbox" data-pick="${_esc(r.name)}"` +
      `${on ? ' checked' : ''}${(!on && full) ? ' disabled title="최대 ' + LB_MAX_PICK + '개"' : ''} ` +
      `aria-label="${_esc(r.name)} 비교 선택" /></td>`;
    return `<tr data-id="${r.id}"${on ? ' class="lb-picked"' : ''} title="클릭 → 전체 백테스트">` + box + COLS.map(c => {
    if (c.k === 'name') return `<td class="lb-name">${r.name}</td>`;
    if (c.k === 'cat') return `<td>${area === 'all' ? (LB_AREA_NAME[_lbArea(r)] || '') + ' · ' : ''}${LB_CAT[r.cat] || _lbGName(r.cat)}</td>`;
    if (c.k === 'period') return `<td class="num">${_recoYears(r.period) || '—'}</td>`;
    return `<td class="num">${c.kind === 'ratio' ? rat(r[c.k]) : pct(r[c.k])}</td>`;
    }).join('') + '</tr>';
  }).join('');
  const tbl = document.getElementById('reco-lb-table');
  if (tbl) tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
  const cnt = document.getElementById('reco-lb-count');
  if (cnt) cnt.textContent = basic
    ? `상위 ${shown.length}개 · ${cur === 'krw' ? '원화' : '달러'} 기준`
    : `${list.length}개 · ${cur === 'krw' ? '원화' : '달러'} 기준` + (nVarHidden ? ` · 변형 ${nVarHidden}개 숨김` : '') +
      (nOut ? ` · 기간 밖 ${nOut}개 제외` : '');
  // 잘라 냈다는 사실과 전체를 보는 길을 같이 남긴다(숨겼다는 걸 숨기지 않는다).
  const wrap = tbl && tbl.closest('.lb-wrap');
  const prev = document.getElementById('lb-showall');
  if (prev) prev.remove();
  if (basic && wrap && list.length > shown.length) {
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'lb-showall'; b.className = 'reco-more';
    b.textContent = `전체 ${list.length}개 순위 보기 (전문가용) →`;
    b.addEventListener('click', () => applyLevel('expert', true));
    wrap.insertAdjacentElement('afterend', b);
  }
  _lbSelSync();
  if (area === 'all') _lbScatterMix(basic ? shown : list, basic, false);
  else _lbScatter(basic ? shown : list, basic);
  _lbDcaCmpSync();
}

// 전체 전략 랭킹 — 위험(최대 낙폭)-수익(CAGR) 점그래프. 점 = 지금 표에 보이는 전략(통화·분류·변형·주기 필터 그대로).
// 점을 누르면 '골라서 비교' 선택에 담긴다(체크박스와 같은 상태) — 고른 전략은 이름이 붙는다. 초보자용은 상위 8개 전부 이름.
// 점 색 — 한 탭 안에서 함께 보이는 두 분류(동적·정적 / 모멘텀·레버리지 / 개별 코인·코인 포트폴리오)는 색 차이가 커야 한다.
// 2026-12-03 사용자 지적(모멘텀 ↔ 레버리지, 개별 코인 ↔ 코인 포트폴리오가 구분 안 됨): dataviz validate_palette 로 잰 정상 시력 색차
// ΔE 8.7(주황 ↔ 빨강) · 9.7(보라 ↔ 자홍) — 기준 15 미달. → 주황 ↔ 남보라, 보라 ↔ 청록(ΔE 36 · 36, 색약 시뮬레이션 31 · 24,
// 밝은·어두운 바탕 모두 통과). 두 번째 분류는 ◆ 모양을 더해 색이 아니어도 구분된다.
// 코인 탭 세 색(보라·청록·주황)은 dataviz validate_palette 모든 짝 통과(밝은·어두운 바탕, 2026-12-03 코인 + 낙폭 방어 추가).
const LB_CAT_COLOR = { dynamic: '#2563eb', static: '#16a34a', momentum: '#ea580c', laoer: '#6a4ce2', crypto: '#9333ea', crypto_mix: '#00a888', crypto_def: '#e8590c' };
const LB_CAT_SYMBOL = { static: 'diamond', laoer: 'diamond', crypto_mix: 'diamond', crypto_def: 'square' };
// 합쳐 보기 — 색 = 영역. 파랑 · 주황 · 청록은 모든 짝이 검증 통과(점그래프는 모든 점이 서로 이웃이라 '모든 짝' 기준).
// 넷째(코인)는 어떤 색을 넣어도 모든 짝을 통과하지 못해 회색 + ■ 모양으로 구분한다(넷째부터는 색 말고 다른 부호화).
const LB_AREA_COLOR = { alloc: '#257de0', stock: '#f47230', dca: '#00a888', coin: '#64748b' };
const LB_AREA_SYMBOL = { alloc: 'circle', stock: 'diamond', dca: 'triangle-up', coin: 'square' };
function _lbScatter(list, labelAll) {
  const el = document.getElementById('reco-lb-scatter');
  if (!el || typeof Plotly === 'undefined') return;
  const pts = (list || []).filter(r => r.mdd != null && r.cagr != null && isFinite(r.mdd) && isFinite(r.cagr));
  el.classList.toggle('hidden', !pts.length);
  if (!pts.length) return;
  const sel = _lbSelSet();
  const X = r => Math.abs(r.mdd) * 100, Y = r => r.cagr * 100;
  // 코인 전략 이름엔 코인이 없다('20일선 · 달러신호') — 데이터셋 id(crypto_btc_krw)에서 코인을 붙여 점그래프에서 구분
  const dn = r => r.name;              // 코인·종목 접두는 빌드가 이름에 넣는다(build_dashboard._write_leaderboard)
  const lbl = r => (labelAll || sel.has(r.name)) ? dn(r) : '';
  const byCat = {};
  for (const r of pts) (byCat[r.cat] = byCat[r.cat] || []).push(r);
  const groups = Object.entries(byCat);
  const fg = cssVar('--fg') || '#0f172a';
  const traces = groups.map(([c, rs]) => ({
    type: 'scatter', mode: 'markers+text', name: LB_CAT[c] || c, x: rs.map(X), y: rs.map(Y),
    text: rs.map(lbl), textposition: 'top center', textfont: { size: 10 },
    customdata: rs.map(r => [r.name, r.sharpe == null ? NaN : r.sharpe, dn(r)]),
    marker: { size: rs.map(r => sel.has(r.name) ? 13 : 8), color: LB_CAT_COLOR[c] || '#64748b', symbol: LB_CAT_SYMBOL[c] || 'circle',
      opacity: 0.85, line: { width: rs.map(r => sel.has(r.name) ? 2 : 0), color: fg } },
    hovertemplate: _L('%{customdata[2]}<br>최대 낙폭 −%{x:.1f}% · 연수익 %{y:.1f}% · Sharpe %{customdata[1]:.2f}<extra></extra>',
      '%{customdata[2]}<br>Max drawdown −%{x:.1f}% · CAGR %{y:.1f}% · Sharpe %{customdata[1]:.2f}<extra></extra>') }));
  const lay = baseLayout('', '연수익 CAGR %');
  lay.height = 420; lay.hovermode = 'closest'; lay.showlegend = true;
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.2 });
  lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: '최대 낙폭 % (왼쪽일수록 덜 빠짐)' }, type: 'linear', zeroline: false });
  lay.annotations = [_goodArrow()];
  const fl = _frontierLine(pts, X, Y); if (fl) traces.push(fl);
  const drawn = Plotly.react(el, traces, lay, PLOTCFG);
  if (drawn && drawn.then) drawn.then(() => _placeScatterLabels(el, groups.map(([, rs]) => rs), X, Y, lbl));
  _lbWireScatter(el);
}

// ③ '왜 자산배분' 그래프 — 실제 백테스트: 정적 '균형' 배분(파랑) vs S&P 500(빨강), USD 1997~.
// 배포된 균형 데이터셋(multi_allocation_balanced_usd.json)을 fetch 해 곡선 2개를 재정규화(시작=1)·로그로 그린다
// (주간 cron 갱신 → 항상 최신). 데이터를 못 받으면 개념 예시(가상 데이터)로 폴백. 결과는 state.guideAlloc 에 캐시.
function _renderGuideAllocChart() {
  const el = document.getElementById('guide-alloc-chart');
  if (!el || typeof Plotly === 'undefined') return;
  if (state.guideAlloc === 'synth') return _plotGuideAllocSynthetic(el);
  if (state.guideAlloc) return _plotGuideAllocReal(el, state.guideAlloc);
  fetch('data/multi_allocation_balanced_usd.json', { cache: 'no-cache' })
    .then(r => { if (!r.ok) throw 0; return r.json(); })
    .then(d => {
      const ser = d.series || [];
      const bal = ser.find(s => s.name && s.name.startsWith('균형') && !s.name.includes('OFF') && !s.name.includes('MA200'));
      const spx = ser.find(s => s.name === 'S&P 500');
      if (!bal || !spx || !Array.isArray(bal.nav) || !Array.isArray(spx.nav)) throw 0;
      state.guideAlloc = { balDates: bal.dates, balNav: bal.nav, spxDates: spx.dates, spxNav: spx.nav };
      _plotGuideAllocReal(el, state.guideAlloc);
    })
    .catch(() => { state.guideAlloc = 'synth'; _plotGuideAllocSynthetic(el); });
}
// 시작=1 재정규화된 nav 배열 → 연변동성·MDD·CAGR·최종배수.
function _guideStats(nav) {
  const v = nav.filter(x => x != null);
  const rets = []; for (let i = 1; i < v.length; i++) rets.push(Math.log(v[i] / v[i - 1]));
  const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mu) ** 2, 0) / rets.length) * Math.sqrt(12);
  let pk = -Infinity, mdd = 0; for (const x of v) { if (x > pk) pk = x; mdd = Math.min(mdd, x / pk - 1); }
  const yrs = (v.length - 1) / 12, fin = v[v.length - 1];
  return { vol, mdd, cagr: Math.pow(fin, 1 / yrs) - 1, fin };
}
function _plotGuideAllocReal(el, g) {
  const rebase = (nav) => { const b = nav.find(x => x != null); return nav.map(x => x == null ? null : x / b); };
  const balN = rebase(g.balNav), spxN = rebase(g.spxNav);
  const sB = _guideStats(balN), sS = _guideStats(spxN);
  const traces = [
    { type: 'scatter', mode: 'lines', name: 'S&P 500 (미국 주식 한 곳)', x: g.spxDates, y: spxN,
      line: { width: 1.5, color: '#ef4444' }, hovertemplate: '%{y:.2f}배<extra>S&P 500</extra>' },
    { type: 'scatter', mode: 'lines', name: '정적 자산배분 · 균형 (분산)', x: g.balDates, y: balN,
      line: { width: 2.0, color: '#2563eb' }, hovertemplate: '%{y:.2f}배<extra>균형 배분</extra>' },
  ];
  const layout = baseLayout(_L('실제 비교 — 정적 ‘균형’ 배분 vs S&P 500 (USD, 1997~)', 'Actual comparison — static ‘Balanced’ allocation vs S&P 500 (USD, 1997~)'),
    '누적 성장 (배, 시작=1·로그)');
  layout.yaxis.type = 'log';
  Plotly.newPlot(el, traces, layout, PLOTCFG);
  const cap = document.getElementById('guide-alloc-stats');
  if (cap && IS_EN) cap.textContent =
    `Annual volatility: S&P 500 ≈ ${(sS.vol * 100).toFixed(0)}% vs balanced ≈ ${(sB.vol * 100).toFixed(0)}% · `
    + `max drawdown: ${(sS.mdd * 100).toFixed(0)}% vs ${(sB.mdd * 100).toFixed(0)}% · `
    + `final ${sS.fin.toFixed(1)}× vs ${sB.fin.toFixed(1)}× (CAGR ${(sS.cagr * 100).toFixed(1)}% vs ${(sB.cagr * 100).toFixed(1)}%) · actual backtest (USD).`;
  else if (cap) cap.textContent =
    `연 변동성: S&P 500 ≈ ${(sS.vol * 100).toFixed(0)}% vs 균형 ≈ ${(sB.vol * 100).toFixed(0)}% · `
    + `최대낙폭: ${(sS.mdd * 100).toFixed(0)}% vs ${(sB.mdd * 100).toFixed(0)}% · `
    + `최종 ${sS.fin.toFixed(1)}배 vs ${sB.fin.toFixed(1)}배 (CAGR ${(sS.cagr * 100).toFixed(1)}% vs ${(sB.cagr * 100).toFixed(1)}%) · 실제 백테스트(USD).`;
}
// 폴백 — 데이터를 못 받을 때만 쓰는 개념 예시(가상 데이터, 결정적 시드). 단일 자산 vs 분산.
function _plotGuideAllocSynthetic(el) {
  const N = 240, START_Y = 2005; let s = 606 >>> 0;
  const rnd = () => (s = (1664525 * s + 1013904223) >>> 0) / 4294967296;
  const gauss = () => { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const inC1 = i => i >= 36 && i < 46, inC2 = i => i >= 120 && i < 126;
  const gS = [];
  for (let i = 0; i < N; i++) { let g = 0.0108 + 0.046 * gauss(); if (inC1(i)) g -= 0.075; if (inC2(i)) g -= 0.050; gS.push(g); }
  const gDb = [];
  for (let i = 0; i < N; i++) { let g = 0.0090 + 0.018 * gauss(); if (inC1(i)) g -= 0.020; if (inC2(i)) g -= 0.012; gDb.push(g); }
  const sumS = gS.reduce((a, b) => a + b, 0), sumDb = gDb.reduce((a, b) => a + b, 0), delta = (sumS - sumDb) / N;
  const gD = gDb.map(g => g + delta);
  const xs = [], navS = [], navD = []; let cs = 0, cd = 0;
  for (let i = 0; i < N; i++) {
    cs += gS[i]; cd += gD[i]; navS.push(Math.exp(cs)); navD.push(Math.exp(cd));
    const y = START_Y + Math.floor(i / 12), m = (i % 12) + 1;
    xs.push(`${y}-${String(m).padStart(2, '0')}-01`);
  }
  const sB = _guideStats(navD), sS = _guideStats(navS);
  const traces = [
    { type: 'scatter', mode: 'lines', name: '주식 100% (분산 안 함)', x: xs, y: navS,
      line: { width: 1.7, color: '#ef4444' }, hovertemplate: '%{y:.2f}배<extra>주식 100%</extra>' },
    { type: 'scatter', mode: 'lines', name: '분산 포트폴리오', x: xs, y: navD,
      line: { width: 2.0, color: '#2563eb' }, hovertemplate: '%{y:.2f}배<extra>분산</extra>' },
  ];
  Plotly.newPlot(el, traces, baseLayout('개념 예시 — 같은 수익, 다른 출렁임 (가상 데이터)', '누적 성장 (배)'), PLOTCFG);
  const cap = document.getElementById('guide-alloc-stats');
  if (cap) cap.textContent = _L(
    `연 변동성: 주식 100% ≈ ${(sS.vol * 100).toFixed(0)}% vs 분산 ≈ ${(sB.vol * 100).toFixed(0)}% · `
    + `최대낙폭: ${(sS.mdd * 100).toFixed(0)}% vs ${(sB.mdd * 100).toFixed(0)}% · 최종 수익 동일(개념 예시·가상 데이터).`,
    `Annual volatility: stocks 100% ≈ ${(sS.vol * 100).toFixed(0)}% vs diversified ≈ ${(sB.vol * 100).toFixed(0)}% · `
    + `max drawdown: ${(sS.mdd * 100).toFixed(0)}% vs ${(sB.mdd * 100).toFixed(0)}% · same final return (concept example · made-up data).`);
}
function _apct(x, dp = 1) { return (x === null || x === undefined || isNaN(x)) ? '–' : (x * 100).toFixed(dp) + '%'; }
function _anum(x, dp = 2) { return (x === null || x === undefined || isNaN(x)) ? '–' : (+x).toFixed(dp); }

// ---------------------------------------------------------------------------
// 도구·지표: 낙원계산기 / 시장 심리 / 추세 경보
// ---------------------------------------------------------------------------
function _krwCompact(n) {
  if (n === null || n === undefined || isNaN(n)) return '–';
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (IS_EN) {
    if (a >= 1e9) return s + '₩' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '₩' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e4) return s + '₩' + Math.round(a / 1e3).toLocaleString('en-US') + 'K';
    return s + '₩' + Math.round(a).toLocaleString('en-US');
  }
  if (a >= 1e8) return s + (a / 1e8).toFixed(1) + '억';   // 항상 1자리(천만원 단위)까지 — 예: 15.3억
  if (a >= 1e4) return s + Math.round(a / 1e4).toLocaleString('ko-KR') + '만';
  return Math.round(n).toLocaleString('ko-KR') + '원';
}
function _moneyCompact(n, ccy) {            // 통화별 금액 축약(KRW=_krwCompact, USD=$K/M/B)
  if (n === null || n === undefined || isNaN(n)) return '–';
  if (ccy !== 'usd') return _krwCompact(n);
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return s + '$' + (a / 1e3).toFixed(1) + 'K';
  return s + '$' + Math.round(a).toLocaleString('en-US');
}
function _pgv(id, def) { const v = parseFloat(String(document.getElementById(id).value).replace(/,/g, '')); return isNaN(v) ? def : v; }

// 금액 입력칸: 입력 즉시 천단위 콤마 포맷(정수 won). 캐럿은 좌측 자릿수 기준으로 복원.
function _attachComma(id, onChange) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('input', () => {
    const caret = el.selectionStart || 0;
    const digitsLeft = el.value.slice(0, caret).replace(/[^\d]/g, '').length;
    const raw = el.value.replace(/[^\d]/g, '');
    el.value = raw === '' ? '' : parseInt(raw, 10).toLocaleString('en-US');
    let pos = 0, seen = 0;
    while (pos < el.value.length && seen < digitsLeft) { if (/\d/.test(el.value[pos])) seen++; pos++; }
    el.setSelectionRange(pos, pos);
    if (onChange) onChange();
  });
}

// 낙원계산기 — ParadisePage.tsx compute 이식 (keep-ones.me/#/paradise-calculator2 참고).
function enterParadise() {
  state.playground = false; state.analyticsActive = false; state._analyticsCur = null; state.data = null; state.tool = { kind: 'paradise' };
  setToolsMode(true, 'paradise');
  document.getElementById('meta').textContent = '낙원계산기 · keep-ones.me 참고';
  setStatus('');
  if (!state._paraWired) {
    _attachComma('para-asset', paradiseRefresh);
    _attachComma('para-save', paradiseRefresh);
    ['para-years', 'para-nom', 'para-infl'].forEach(id =>
      document.getElementById(id).addEventListener('input', paradiseRefresh));
    document.getElementById('para-timing').addEventListener('change', paradiseRefresh);
    // 몬테카를로 모드 토글 + MC 입력
    document.querySelectorAll('#para-mode button').forEach(b =>
      b.addEventListener('click', () => setParadiseMode(b.dataset.mode)));
    _attachComma('mc-withdraw', paradiseRefresh);
    ['mc-paths', 'mc-sigma', 'mc-wyears'].forEach(id => document.getElementById(id).addEventListener('input', paradiseRefresh));
    document.getElementById('mc-src').addEventListener('change', () => {
      document.getElementById('mc-strat-wrap').classList.toggle('hidden', document.getElementById('mc-src').value !== 'boot');
      paradiseRefresh();
    });
    document.getElementById('mc-strat').addEventListener('change', paradiseRefresh);
    document.getElementById('mc-strat').innerHTML = state.manifest    // 단일곡선 데이터셋만
      .filter(m => m.file && !m.mode).map(m => `<option value="${m.file}">${m.label}</option>`).join('');
    state._paraWired = true;
  }
  paradiseRefresh();
}
function paradiseRefresh() { if (state.paraMode === 'mc') renderParadiseMC(); else renderParadise(); }
function setParadiseMode(m) {
  state.paraMode = m;
  setHidden('para-det', m !== 'det'); setHidden('para-mc', m !== 'mc');
  document.querySelectorAll('#para-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  document.getElementById('mc-strat-wrap').classList.toggle('hidden', document.getElementById('mc-src').value !== 'boot');
  paradiseRefresh();
}
function renderParadise() {
  const start = _pgv('para-asset', 0), save = _pgv('para-save', 18000000);
  const years = Math.max(1, Math.round(_pgv('para-years', 20)));
  const hint = document.getElementById('para-save-hint');
  if (hint) hint.textContent = _L(`월 ${_krwCompact(save / 12)} × 12 · 매년 물가만큼 증가 가정`, `${_tr(_krwCompact(save / 12))}/month × 12 · assumed to rise with inflation each year`);
  const r = 1 + _pgv('para-nom', 10) / 100, g = 1 + _pgv('para-infl', 2.5) / 100;
  const realRate = g > 0 ? r / g - 1 : r - g;
  const due = document.getElementById('para-timing').value === 'begin' ? r : 1;  // 연초=annuity-due ⇒ ×(1+r)
  const xs = [], assetSeq = [], saveSeq = [];
  for (let n = 1; n <= years; n++) {
    xs.push(n);
    assetSeq.push(start * Math.pow(r, n));
    saveSeq.push(due * (Math.abs(r - g) < 1e-9 ? save * n * Math.pow(r, n - 1)
      : save * (Math.pow(r, n) - Math.pow(g, n)) / (r - g)));
  }
  const endAsset = (assetSeq[years - 1] || start) + (saveSeq[years - 1] || 0);
  const todayPP = endAsset / Math.pow(g, years);
  const monthly = todayPP * realRate / 12;
  document.getElementById('para-results').innerHTML =
    [['은퇴 후 자산 (명목)', _krwCompact(endAsset)], ['오늘 가치 환산', _krwCompact(todayPP)],
     ['월 수입 (오늘 가치)', _krwCompact(monthly)], ['실질 수익률', (realRate * 100).toFixed(2) + '%']]
    .map(([k, v]) => `<div class="ext-card"><div class="lab">${k}</div><div class="val">${v}</div></div>`).join('');
  const muted = cssVar('--chart-muted');
  const layout = baseLayout('총 자산 증가 추이', '자산 (원)');
  layout.barmode = 'stack';
  layout.xaxis = { title: { text: '연차', font: { color: muted } }, automargin: true, gridcolor: cssVar('--chart-grid'), tickfont: { color: muted } };
  Plotly.react('para-chart', [
    { type: 'bar', name: '자산 성장', x: xs, y: assetSeq, marker: { color: '#2563eb' } },
    { type: 'bar', name: '저축 누적', x: xs, y: saveSeq, marker: { color: '#10b981' } },
  ], layout, PLOTCFG);
}

// 몬테카를로 은퇴/인출 시뮬 — 시드 PRNG(analytics-live 와 동일 계열), 결정론 단일값 옆에 분포·생존율.
function _mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function _rngNormal(rng) { let u = 0, v = 0; while (u === 0) u = rng(); while (v === 0) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function _monthlyReturnsFromSeries(dates, nav) {   // 월말 리샘플 후 전월 대비(일별 데이터 대응). Tier D 와 공용.
  const me = new Map();
  for (let i = 0; i < dates.length; i++) me.set(dates[i].slice(0, 7), nav[i]);
  const keys = [...me.keys()].sort(); const r = [];
  for (let k = 1; k < keys.length; k++) r.push(me.get(keys[k]) / me.get(keys[k - 1]) - 1);
  return r;
}
async function _mcBootReturns(file) {
  state.mcBoot = state.mcBoot || {};
  if (state.mcBoot[file]) return state.mcBoot[file];
  try {
    const d = await (await fetch('data/' + file, { cache: 'no-cache' })).json();
    const s = (d.series || [])[0]; if (!s) return null;
    const ret = _monthlyReturnsFromSeries(s.dates, s.nav); state.mcBoot[file] = ret; return ret;
  } catch (e) { return null; }
}
function mcRetirement(o) {
  // 2단계: ① 축적(accM개월, 매월 연간저축/12 투입 + 무작위 수익) → ② 인출(wdM개월, 무작위 수익 후 연인출액/12 차감).
  const accM = Math.max(0, Math.round(o.accumYears)) * 12, wdM = Math.max(0, Math.round(o.withdrawYears)) * 12;
  const N = Math.max(1, accM + wdM), K = Math.min(5000, Math.max(200, Math.round(o.paths)));
  const rng = _mulberry32(12345);
  const muM = Math.pow(1 + o.mu, 1 / 12) - 1, sigM = o.sigma / Math.sqrt(12), inflM = Math.pow(1 + o.inflation, 1 / 12) - 1;
  const s0 = (o.save || 0) / 12, w0 = o.annualWithdraw / 12;   // 저축·인출 모두 오늘 가치 → 인플레만큼 증가
  const begin = o.timing === 'begin';
  const boot = o.source === 'boot' && o.hist && o.hist.length;
  const byMonth = Array.from({ length: N + 1 }, () => []);
  let survived = 0;
  for (let p = 0; p < K; p++) {
    let bal = o.start, alive = true;
    byMonth[0].push(bal);
    for (let t = 1; t <= N; t++) {
      const r = boot ? o.hist[Math.floor(rng() * o.hist.length)] : muM + sigM * _rngNormal(rng);
      const infl = Math.pow(1 + inflM, t - 1);
      if (t <= accM) {                                   // 축적: 저축 투입 + 성장 (연초=투입 후 성장)
        const c = s0 * infl;
        bal = begin ? (bal + c) * (1 + r) : bal * (1 + r) + c;
      } else {                                           // 인출: 성장 − 인출
        bal = bal * (1 + r) - w0 * infl;
        if (bal <= 0) { bal = 0; alive = false; }
      }
      byMonth[t].push(bal);
    }
    if (alive) survived++;
  }
  const pct = (arr, q) => percentile([...arr].sort((a, b) => a - b), q);
  const p10 = [], p50 = [], p90 = [];
  for (let t = 0; t <= N; t++) { p10.push(pct(byMonth[t], 0.1)); p50.push(pct(byMonth[t], 0.5)); p90.push(pct(byMonth[t], 0.9)); }
  return { successRate: wdM > 0 ? survived / K : 1, p10, p50, p90, months: N, accMonths: accM, withdrawMonths: wdM, bootUsed: boot };
}
async function renderParadiseMC() {
  const start = _pgv('para-asset', 0), save = _pgv('para-save', 18000000);
  const accumYears = Math.max(0, Math.round(_pgv('para-years', 20))), withdrawYears = Math.max(0, Math.round(_pgv('mc-wyears', 30)));
  const mu = _pgv('para-nom', 10) / 100, sigma = _pgv('mc-sigma', 15) / 100, infl = _pgv('para-infl', 2.5) / 100;
  const withdraw = _pgv('mc-withdraw', 24000000), paths = _pgv('mc-paths', 2000);
  const timing = document.getElementById('para-timing').value;
  const source = document.getElementById('mc-src').value;
  let hist = null;
  if (source === 'boot') { const f = document.getElementById('mc-strat').value; if (f) hist = await _mcBootReturns(f); }
  const res = mcRetirement({ start, accumYears, withdrawYears, save, mu, sigma, inflation: infl, annualWithdraw: withdraw, paths, source, hist, timing });
  const npaths = Math.min(5000, Math.max(200, Math.round(paths))), dist = res.bootUsed ? _L('부트스트랩', 'bootstrap') : _L('정규', 'normal');
  const card = (lab, v, sub) => `<div class="ext-card"><div class="lab">${lab}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  document.getElementById('mc-cards').innerHTML =
    card('자금 생존율', (res.successRate * 100).toFixed(0) + '%',
      _L(`인출 ${withdrawYears}년 · ${npaths}경로 · ${dist}`, `withdrawing ${withdrawYears} yrs · ${npaths} paths · ${dist}`)) +
    card('은퇴 시점 자산 (p50)', _krwCompact(res.p50[res.accMonths]), _L(`축적 ${accumYears}년 · 명목`, `saving ${accumYears} yrs · nominal`)) +
    card('종료 잔액 (p50)', _krwCompact(res.p50[res.months]), '명목') +
    card('종료 하위 10% (p10)', _krwCompact(res.p10[res.months]), '비관 시나리오');
  const xs = res.p50.map((_, t) => t / 12), muted = cssVar('--chart-muted');
  const traces = [
    { type: 'scatter', mode: 'lines', x: xs, y: res.p10, line: { width: 0 }, hoverinfo: 'skip', showlegend: false },
    { type: 'scatter', mode: 'lines', name: 'p10~p90', x: xs, y: res.p90, fill: 'tonexty', fillcolor: 'rgba(37,99,235,0.16)', line: { width: 0 }, hovertemplate: '%{y:,.0f}원<extra>p90</extra>' },
    { type: 'scatter', mode: 'lines', name: '중앙값(p50)', x: xs, y: res.p50, line: { width: 2, color: cssVar('--accent') }, hovertemplate: '%{y:,.0f}원<extra>p50</extra>' },
  ];
  const layout = baseLayout('자금 경로 분포 (백분위 밴드)', '잔액 (원)');
  layout.xaxis = { title: { text: '연차', font: { color: muted } }, automargin: true, gridcolor: cssVar('--chart-grid'), tickfont: { color: muted } };
  if (res.accMonths > 0 && res.withdrawMonths > 0) {   // 축적·인출 경계에 '은퇴' 점선
    const rx = res.accMonths / 12;
    layout.shapes = [{ type: 'line', x0: rx, x1: rx, yref: 'paper', y0: 0, y1: 1, line: { color: muted, width: 1, dash: 'dash' } }];
    layout.annotations = [{ x: rx, yref: 'paper', y: 1, yanchor: 'bottom', text: '은퇴', showarrow: false, font: { color: muted, size: 11 } }];
  }
  Plotly.react('mc-fan', traces, layout, PLOTCFG);
}

async function loadTool(entry, kind) {
  setToolsMode(true, kind);
  state.playground = false; state.analyticsActive = false; state._analyticsCur = null; state.data = null;
  state.allocCtx = null; _showAllocRebal(false);
  setStatus('불러오는 중…');
  const token = ++state._navToken;   // 로드 시작 = 최신 표식(우회 호출부 포함)
  try {
    // 적립식 서브탭 3개는 **같은 dca.json(≈1.3MB)** 을 쓴다 — 탭을 오갈 때마다 다시 받지 않게
    // 세션 동안만 기억한다(새로고침하면 다시 받으므로 신선도 규약은 그대로다).
    const shared = DCA_SUBTAB_MODES.includes(kind);
    const d = (shared && state._dcaJson && state._dcaJson.file === entry.file) ? state._dcaJson.d
      : await fetch('data/' + entry.file, { cache: 'no-cache' })
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    if (shared) state._dcaJson = { file: entry.file, d };
    if (token !== state._navToken) return;   // 더 최신 내비게이션 시작됨 → 폐기
    state.tool = { kind, data: d };
    setStatus('');
    document.getElementById('meta').textContent = `${entry.group} · 생성일 ${d.generated_at || '-'}`;
    if (kind === 'sentiment') renderSentiment(d);
    else if (kind === 'reliability') renderReliability(d);
    else if (kind === 'molit_explore') renderMolitExplore(d);
    else if (kind === 'molit_apt') enterMolitApt(d);
    else if (kind === 'leverage') enterLeverage(d);
    else if (kind === 'dca') enterDca(d);
    else if (kind === 'lab_rotation') enterRotation(d);
    else if (kind === 'lab_rebal') enterRebal(d);
    else if (kind === 'lab_blend') enterBlendOpt(d);
    else if (kind === 'lab_dailyrisk') enterDailyRisk(d);
    else if (kind === 'dca_vix') enterVixDca(d);
    else if (kind === 'dca_switch') enterSwitchDca(d);
    else if (kind === 'dca_sig') enterSigDca(d);
    else if (kind === 'dca_signal') enterSignalDca(d);
    else if (kind === 'dca_defense') enterDefenseDca(d);
    else renderTrend(d);
  } catch (e) { setStatus(entry.group + ' 로딩 실패: ' + e.message, true); }
}

// ---------------------------------------------------------------------------
// 🧪 실험실 — 전략 로테이션(메타 모멘텀). web/lab.js(ROTATION)가 브라우저에서 즉석 재계산.
// "최근 잘나가는 전략으로 매월 교체"가 '전부 균등보유'를 (위험조정 기준) 못 이긴다는 걸 직접 만져보며 확인.
// ---------------------------------------------------------------------------
function enterRotation(d) {
  setToolsMode(true, 'lab_rotation');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  state.tool = { kind: 'lab_rotation', data: d };
  state.rotData = (d && d.strategies) || [];
  document.getElementById('meta').textContent =
    `🧪 실험실 · 전략 로테이션 (전략 ${state.rotData.length}개 · 생성일 ${d.generated_at || '-'})`;
  if (!state._rotWired) {
    ['lab-L', 'lab-metric', 'lab-topk', 'lab-abs', 'lab-cost'].forEach(id => {
      const el = document.getElementById(id); if (el) el.addEventListener('input', renderRotation);
    });
    document.querySelectorAll('input[name="lab-uni"]').forEach(r => r.addEventListener('change', renderRotation));
    state._rotWired = true;
  }
  renderRotation();
}

function renderRotation() {
  const strats = state.rotData || []; if (!strats.length) return;
  const uni = (document.querySelector('input[name="lab-uni"]:checked') || {}).value || 'dynamic';
  const L = parseInt(_pgv('lab-L', 6), 10);
  const topk = parseInt((document.getElementById('lab-topk') || {}).value || 1, 10);
  const metric = (document.getElementById('lab-metric') || {}).value || 'ret';
  const absFilter = !!(document.getElementById('lab-abs') || {}).checked;
  const cost = (parseFloat(_pgv('lab-cost', 0.2)) || 0) / 100;
  const roL = document.getElementById('lab-L-readout'); if (roL) roL.textContent = L + '개월';
  const res = ROTATION.run(strats, { universe: uni, currency: state.nav.currency || 'krw', lookback: L, topk, metric, absFilter, cost });
  if (!res) { setStatus('이 유니버스의 공통 구간이 부족합니다(전략·룩백 확인).', true); return; }
  setStatus('');
  const pct = v => (v == null || isNaN(v)) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const num = v => (v == null || isNaN(v)) ? '—' : v.toFixed(2);
  const rot = res.rotation, eq = res.eq, best = res.best;

  // 판정 배너 — 균등보유 Sharpe 대비
  const vb = document.getElementById('lab-verdict');
  const VMAP = { lose: ['✗ 못 이김', 'verdict-lose'], tie: ['≈ 사실상 동률', 'verdict-tie'], win: ['✓ 이김', 'verdict-win'] };
  const [vtxt, vcls] = VMAP[res.verdict];
  if (vb) {
    vb.className = 'lab-verdict ' + vcls;
    vb.innerHTML = IS_EN
      ? `Rotation <b>Sharpe ${num(rot.sharpe)}</b> vs equal hold of all <b>${num(eq.sharpe)}</b> → <b>${_tr(vtxt)}</b>` +
        `<div class="lab-verdict-sub">${res.period.n} strategies · ${res.period.start}~${res.period.end} · ${rot.turnover.toFixed(1)} switches/yr (costs included)</div>`
      : `로테이션 <b>Sharpe ${num(rot.sharpe)}</b> vs 전부 균등보유 <b>${num(eq.sharpe)}</b> → <b>${vtxt}</b>` +
        `<div class="lab-verdict-sub">${res.period.n}개 전략 · ${res.period.start}~${res.period.end} · 교체 ${rot.turnover.toFixed(1)}회/년 (비용 반영)</div>`;
  }

  // 곡선 — 로테이션 vs 균등보유(기준) vs 사후최고(참고)
  const acc = cssVar('--accent'), muted = cssVar('--chart-muted');
  const traces = [
    { type: 'scatter', mode: 'lines', name: '전략 로테이션', x: rot.dates, y: rot.nav, line: { width: 2.3, color: acc }, hovertemplate: '%{y:.2f}배<extra>로테이션</extra>' },
    { type: 'scatter', mode: 'lines', name: '전부 균등보유 (기준)', x: eq.dates, y: eq.nav, line: { width: 2, color: '#16a34a' }, hovertemplate: '%{y:.2f}배<extra>균등보유</extra>' },
  ];
  if (best) traces.push({ type: 'scatter', mode: 'lines', name: `사후 최고: ${best.name}`, x: best.dates, y: best.nav, line: { width: 1.3, color: muted, dash: 'dot' }, hovertemplate: '%{y:.2f}배<extra>사후최고</extra>' });
  const layout = baseLayout('', '누적 성장 (배, 시작=1·로그)');
  layout.yaxis.type = 'log';
  Plotly.react('lab-chart', traces, layout, PLOTCFG);

  // 지표 표
  const row = (name, m, cls) => `<tr class="${cls || ''}"><td class="name">${name}</td>` +
    `<td>${pct(m.cagr)}</td><td>${pct(m.mdd)}</td><td>${num(m.sharpe)}</td>` +
    `<td>${m.turnover != null ? m.turnover.toFixed(1) + '회/년' : '—'}</td></tr>`;
  document.getElementById('lab-metrics').innerHTML =
    '<thead><tr><th class="name">구성</th><th>CAGR</th><th>MDD</th><th>Sharpe</th><th>교체</th></tr></thead><tbody>' +
    row('전략 로테이션', rot, 'lab-row-rot') +
    row('전부 균등보유 (기준)', eq, 'lab-row-eq') +
    (best ? row(`사후 최고 단일: ${best.name}`, best, 'lab-row-best') : '') +
    '</tbody>';
}

// 🧪 실험② 리밸 주기 민감도 — 고정 균등비중 블렌드의 리밸 주기(매수후보유~월)별 성과. "자주 리밸할수록 좋은가?"
function enterRebal(d) {
  setToolsMode(true, 'lab_rebal');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  state.tool = { kind: 'lab_rebal', data: d };
  state.rotData = (d && d.strategies) || [];
  document.getElementById('meta').textContent = `🧪 실험실 · 리밸 주기 민감도 (전략 ${state.rotData.length}개)`;
  if (!state._rebalWired) {
    document.querySelectorAll('input[name="lab2-uni"]').forEach(r => r.addEventListener('change', renderRebal));
    state._rebalWired = true;
  }
  renderRebal();
}
function renderRebal() {
  const strats = state.rotData || []; if (!strats.length) return;
  const uni = (document.querySelector('input[name="lab2-uni"]:checked') || {}).value || 'both';
  const res = ROTATION.rebalSweep(strats, { universe: uni, currency: state.nav.currency || 'krw' });
  if (!res) { setStatus('이 유니버스의 공통 구간이 부족합니다.', true); return; }
  setStatus('');
  const pct = v => (v == null || isNaN(v)) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const num = v => (v == null || isNaN(v)) ? '—' : v.toFixed(2);
  const vb = document.getElementById('lab2-verdict'); const small = res.sharpeSpread < 0.15;
  if (vb) {
    vb.className = 'lab-verdict ' + (small ? 'verdict-tie' : 'verdict-win');
    vb.innerHTML = _L(`리밸 주기를 매수후보유↔월로 바꿔도 <b>Sharpe 최대-최소 차이 ${num(res.sharpeSpread)}</b> → <b>${small ? '거의 무의미' : '유의미'}</b>` +
      `<div class="lab-verdict-sub">${res.period.n}개 전략 균등비중 블렌드 · ${res.period.start}~${res.period.end}</div>`,
      `Changing the rebalancing interval from buy &amp; hold to monthly moves <b>Sharpe by at most ${num(res.sharpeSpread)}</b> → <b>${small ? 'almost no difference' : 'a real difference'}</b>` +
      `<div class="lab-verdict-sub">equal-weight blend of ${res.period.n} strategies · ${res.period.start}~${res.period.end}</div>`);
  }
  const acc = cssVar('--accent');
  const COLORS = ['#9ca3af', '#f59e0b', '#10b981', acc, '#ef4444'];
  const traces = res.rows.map((r, i) => ({ type: 'scatter', mode: 'lines', name: r.label, x: r.dates, y: r.nav,
    line: { width: 1.8, color: COLORS[i % COLORS.length] }, hovertemplate: '%{y:.2f}배<extra>' + r.label + '</extra>' }));
  const layout = baseLayout('', '누적 성장 (배, 시작=1·로그)'); layout.yaxis.type = 'log';
  Plotly.react('lab2-chart', traces, layout, PLOTCFG);
  const row = r => `<tr><td class="name">${r.label}</td><td>${pct(r.cagr)}</td><td>${pct(r.mdd)}</td><td>${num(r.sharpe)}</td><td>${r.rebalPerYr ? r.rebalPerYr.toFixed(0) + '회/년' : '0'}</td></tr>`;
  document.getElementById('lab2-metrics').innerHTML =
    '<thead><tr><th class="name">리밸 주기</th><th>CAGR</th><th>MDD</th><th>Sharpe</th><th>리밸</th></tr></thead><tbody>' +
    res.rows.map(row).join('') + '</tbody>';
}

// 🧪 실험③ 고정 블렌드 최적화 — 최대Sharpe/최소분산 vs 균등가중(MC 프론티어) + 훈련/검정 과최적화 점검.
function enterBlendOpt(d) {
  setToolsMode(true, 'lab_blend');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  state.tool = { kind: 'lab_blend', data: d };
  state.rotData = (d && d.strategies) || [];
  document.getElementById('meta').textContent = `🧪 실험실 · 고정 블렌드 최적화 (전략 ${state.rotData.length}개)`;
  if (!state._blendOptWired) {
    document.querySelectorAll('input[name="lab3-uni"]').forEach(r => r.addEventListener('change', renderBlendOpt));
    state._blendOptWired = true;
  }
  renderBlendOpt();
}
function renderBlendOpt() {
  const strats = state.rotData || []; if (!strats.length) return;
  const uni = (document.querySelector('input[name="lab3-uni"]:checked') || {}).value || 'both';
  setStatus('최적화 표본 계산 중…');
  const res = ROTATION.blendOptimize(strats, { universe: uni, currency: state.nav.currency || 'krw', samples: 2500 });
  if (!res) { setStatus('이 유니버스의 공통 구간이 부족합니다.', true); return; }
  setStatus('');
  const pct = v => (v == null || isNaN(v)) ? '—' : (v * 100).toFixed(1) + '%';
  const num = v => (v == null || isNaN(v)) ? '—' : v.toFixed(2);
  const vb = document.getElementById('lab3-verdict'); const tt = res.trainTest;
  const VMAP = { lose: [_L('✗ 못 이김 (과최적화)', '✗ does not beat it (overfitting)'), 'verdict-lose'], tie: [_L('≈ 동률', '≈ tie'), 'verdict-tie'], win: [_L('✓ 이김', '✓ beats it'), 'verdict-win'] };
  const [vt, vc] = VMAP[tt.verdict];
  if (vb) {
    vb.className = 'lab-verdict ' + vc;
    vb.innerHTML = _L(`훈련구간(~${tt.split})에서 뽑은 <b>최대 Sharpe 가중</b>을 검정구간에 적용 → Sharpe <b>${num(tt.opt.sharpe)}</b> vs 균등가중 <b>${num(tt.eq.sharpe)}</b> → <b>${vt}</b>` +
      `<div class="lab-verdict-sub">사후(in-sample) 최적은 좋아 보여도 미래(검정구간)엔 균등가중을 못 이깁니다 · ${res.period.n}개 전략 · ${res.period.start}~${res.period.end}</div>`,
      `<b>Max-Sharpe weights</b> picked in the training stretch (~${tt.split}) applied to the test stretch → Sharpe <b>${num(tt.opt.sharpe)}</b> vs equal weight <b>${num(tt.eq.sharpe)}</b> → <b>${vt}</b>` +
      `<div class="lab-verdict-sub">the in-sample optimum looks good but does not beat equal weight in the future (test stretch) · ${res.period.n} strategies · ${res.period.start}~${res.period.end}</div>`);
  }
  const cloud = res.cloud;
  const traces = [
    { type: 'scatter', mode: 'markers', name: '무작위 블렌드', x: cloud.map(p => p.vol * 100), y: cloud.map(p => p.ret * 100),
      marker: { size: 4, color: cloud.map(p => p.sharpe), colorscale: 'Viridis', showscale: true, colorbar: { title: 'Sharpe', thickness: 12, len: 0.85 }, opacity: 0.5 },
      hovertemplate: '변동성 %{x:.1f}% · 수익 %{y:.1f}%<extra></extra>' },
    { type: 'scatter', mode: 'markers', name: '균등가중', x: [res.eq.vol * 100], y: [res.eq.ret * 100],
      marker: { size: 15, color: '#16a34a', symbol: 'circle', line: { width: 1.5, color: '#fff' } }, hovertemplate: '균등가중<br>Sharpe ' + num(res.eq.sharpe) + '<extra></extra>' },
    { type: 'scatter', mode: 'markers', name: '최대 Sharpe(사후)', x: [res.maxSharpe.vol * 100], y: [res.maxSharpe.ret * 100],
      marker: { size: 17, color: '#eab308', symbol: 'star', line: { width: 1, color: '#000' } }, hovertemplate: '최대 Sharpe(사후)<br>Sharpe ' + num(res.maxSharpe.sharpe) + '<extra></extra>' },
    { type: 'scatter', mode: 'markers', name: '최소분산', x: [res.minVol.vol * 100], y: [res.minVol.ret * 100],
      marker: { size: 14, color: '#3b82f6', symbol: 'diamond', line: { width: 1, color: '#fff' } }, hovertemplate: '최소분산<br>Sharpe ' + num(res.minVol.sharpe) + '<extra></extra>' },
  ];
  const layout = baseLayout('', _L('연 수익률 (%)', 'Annual return (%)'));
  // baseLayout 의 가로축은 날짜 축(type:'date')이다 — 변동성(%) 숫자를 그 위에 그리면 Plotly 가
  // "Something went wrong with axis scaling" 으로 화면 전체가 '로딩 실패'였다(2026-11-30 전 메뉴 점검에서 발견).
  layout.xaxis = Object.assign(layout.xaxis || {}, { type: 'linear', title: { text: '연 변동성 (%)' } });
  Plotly.react('lab3-chart', traces, layout, PLOTCFG);
  const r = (name, m, cls) => `<tr class="${cls || ''}"><td class="name">${name}</td><td>${pct(m.ret)}</td><td>${pct(m.vol)}</td><td>${num(m.sharpe)}</td></tr>`;
  document.getElementById('lab3-metrics').innerHTML =
    '<thead><tr><th class="name">블렌드</th><th>연수익</th><th>연변동성</th><th>Sharpe</th></tr></thead><tbody>' +
    r(_L('균등가중 (기준)', 'Equal weight (baseline)'), res.eq, 'lab-row-eq') + r(_L('최대 Sharpe (사후·과최적)', 'Max Sharpe (in-sample · overfit)'), res.maxSharpe) + r(_L('최소분산', 'Min variance'), res.minVol) + '</tbody>';
  const tw = res.topW.map(w => `${_esc(_tr(w.name))} <b>${(w.w * 100).toFixed(0)}%</b>`).join(' · ');
  document.getElementById('lab3-weights').innerHTML = _L(`사후 최대-Sharpe 상위 비중: ${tw} <span class="muted">— 특정 전략에 쏠린(불안정) 베팅</span>`,
    `Top in-sample max-Sharpe weights: ${tw} <span class="muted">— an (unstable) bet concentrated on particular strategies</span>`);
}

// 🧪 실험④ 일별 vs 월별 위험 렌즈 — 정적 배분을 일별로 정확 재구성(사전계산 daily_risk.json)해
// 같은 포트폴리오의 낙폭을 일별(정밀) vs 월별(축소)로 대비. 월말 데이터가 코로나 급락을 얼마나 감추는지.
function enterDailyRisk(d) {
  setToolsMode(true, 'lab_dailyrisk');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  state.tool = { kind: 'lab_dailyrisk', data: d };
  state.drData = (d && d.presets) || [];
  document.getElementById('meta').textContent = _L(`🧪 실험실 · 일별 vs 월별 위험 렌즈 (정적 배분 ${state.drData.length}종)`,
    `🧪 Lab · Daily vs monthly risk lens (${state.drData.length} static allocations)`);
  const sel = document.getElementById('lab4-preset');
  if (sel && sel.dataset.n !== String(state.drData.length)) {
    sel.innerHTML = state.drData.map((p, i) =>
      `<option value="${i}">${(p.cat === 'dynamic' ? _L('[동적] ', '[Dynamic] ') : _L('[정적] ', '[Static] ')) + _esc(_tr(p.label))}</option>`).join('');
    sel.dataset.n = String(state.drData.length);
  }
  if (!state._drWired) { if (sel) sel.addEventListener('change', renderDailyRisk); state._drWired = true; }
  renderDailyRisk();
}
// 공유 렌더러 — 일별 위험 블록 b 를 주어진 DOM ids({verdict,chart,metrics})에 그린다.
// 실험실 탭(lab4)과 전략 뷰 인라인 렌즈(idl)가 공용.
function _renderDailyRiskInto(b, ids) {
  const num = v => (v == null || isNaN(v)) ? '—' : v.toFixed(1);
  const cd = b.windows.covid.d, cm = b.windows.covid.m;
  const ratio = (cd && cm && cm !== 0) ? Math.abs(cd / cm) : null;
  const vb = document.getElementById(ids.verdict);
  if (vb) {
    vb.className = 'lab-verdict verdict-lose';
    vb.innerHTML = _L(`코로나(2020) 낙폭 — 월별 <b>${num(cm)}%</b> vs 일별 <b>${num(cd)}%</b>`,
        `COVID (2020) drawdown — monthly <b>${num(cm)}%</b> vs daily <b>${num(cd)}%</b>`) +
      (ratio ? _L(` → 월별이 실제 스트레스를 <b>약 ${ratio.toFixed(1)}배 축소</b>`, ` → monthly data <b>understates the real stress about ${ratio.toFixed(1)}×</b>`) : '') +
      _L(`<div class="lab-verdict-sub">단, 전체기간 최악은 월별 ${num(b.mdd_monthly)}% ≈ 일별 ${num(b.mdd_daily)}% — 느린 하락은 월별로도 정확해 <b>긴-역사 헤드라인은 유효</b> · ${b.start}~${b.end}</div>`,
        `<div class="lab-verdict-sub">But the full-period worst is monthly ${num(b.mdd_monthly)}% ≈ daily ${num(b.mdd_daily)}% — slow declines are exact even on monthly data, so <b>long-history headlines hold</b> · ${b.start}~${b.end}</div>`);
  }
  const acc = cssVar('--accent');
  const traces = [
    { type: 'scatter', mode: 'lines', name: '일별 해상도 (정밀)', x: b.dd_daily.dates, y: b.dd_daily.v,
      line: { width: 0.9, color: acc }, fill: 'tozeroy', fillcolor: 'rgba(37,99,235,0.15)', hovertemplate: '%{x}<br>%{y:.1f}%<extra>일별</extra>' },
    { type: 'scatter', mode: 'lines', name: '월별 해상도 (축소)', x: b.dd_monthly.dates, y: b.dd_monthly.v,
      line: { width: 1.7, color: '#dc2626', shape: 'hv' }, hovertemplate: '%{x}<br>%{y:.1f}%<extra>월별</extra>' },
  ];
  Plotly.react(ids.chart, traces, baseLayout('', '고점 대비 낙폭 (%)'), PLOTCFG);
  const W = b.windows;
  const row = (lbl, dd, mm) => `<tr><td class="name">${lbl}</td><td>${num(dd)}%</td><td>${num(mm)}%</td>` +
    `<td>${(dd != null && mm != null) ? '+' + (mm - dd).toFixed(1) + '%p' : '—'}</td></tr>`;
  document.getElementById(ids.metrics).innerHTML =
    '<thead><tr><th class="name">구간</th><th>일별 MDD</th><th>월별 MDD</th><th>월별 축소</th></tr></thead><tbody>' +
    row('전체기간', b.mdd_daily, b.mdd_monthly) +
    row('코로나 2020', W.covid.d, W.covid.m) +
    row('금융위기 08', W.gfc.d, W.gfc.m) +
    row('2022 약세장', W.y2022.d, W.y2022.m) +
    `<tr><td class="name">연변동성</td><td>${num(b.vol_daily)}%</td><td>${num(b.vol_monthly)}%</td><td class="muted">—</td></tr>` +
    `<tr><td class="name">Sharpe</td><td>${num(b.sharpe_daily)}</td><td>${num(b.sharpe_monthly)}</td><td class="muted">—</td></tr>` +
    '</tbody>';
}
function renderDailyRisk() {
  const presets = state.drData || []; if (!presets.length) return;
  const sel = document.getElementById('lab4-preset');
  const p = presets[sel ? (parseInt(sel.value, 10) || 0) : 0]; if (!p) return;
  const b = p[state.nav.currency || 'krw'] || p.krw || p.usd;
  if (!b) { setStatus('이 통화 데이터가 없습니다.', true); return; }
  setStatus('');
  _renderDailyRiskInto(b, { verdict: 'lab4-verdict', chart: 'lab4-chart', metrics: 'lab4-metrics' });
}

// 전략 뷰 인라인 일별 렌즈 — 정적/동적 배분 뷰 하단에 daily_risk.json 블록을 자동 표시(있으면).
async function _ensureDailyRisk() {
  if (!state.dailyRiskCache) {
    try { state.dailyRiskCache = await (await fetch('data/daily_risk.json', { cache: 'no-cache' })).json(); }
    catch (e) { state.dailyRiskCache = { presets: [] }; }
  }
  return state.dailyRiskCache;
}
// 일별 렌즈 + 헤드라인 표 아래 '일별 정밀판 보기' 포인터를 함께 토글(둘의 가시성 일치).
function _showDailyLens(show) {
  const sec = document.getElementById('inline-daily-lens'), ptr = document.getElementById('freq-daily-pointer');
  if (sec) sec.classList.toggle('hidden', !show);
  if (ptr) {
    ptr.classList.toggle('hidden', !show);
    if (show && !ptr.dataset.set) {
      ptr.innerHTML = _L('📉 위 MDD·연변동성은 <b>월말 기준</b>이라 장중 급락이 축소됩니다 — 이 배분의 ' +
        '<a href="#inline-daily-lens" class="crosslink">일별 정밀 낙폭 보기 ↓</a>',
        '📉 The MDD and annual volatility above are <b>month-end based</b>, so intraday crashes are understated — ' +
        '<a href="#inline-daily-lens" class="crosslink">see the precise daily drawdown of this allocation ↓</a>');
      ptr.dataset.set = '1';
    }
  }
}
function maybeInlineDailyLens(file, cur) {
  const m = /^multi_(allocation|dynamic)_(.+)_(krw|usd)\.json$/.exec(file || '');
  if (!m) { _showDailyLens(false); return; }
  const cat = m[1] === 'allocation' ? 'static' : 'dynamic', key = m[2];
  const token = state._navToken;
  _ensureDailyRisk().then(data => {
    if (token !== state._navToken) return;                 // 그새 다른 뷰로 이동 → 무시
    const p = (data.presets || []).find(x => x.cat === cat && x.key === key);
    const b = p && (p[cur] || p.krw || p.usd);
    if (!b) { _showDailyLens(false); return; }
    _showDailyLens(true);
    _renderDailyRiskInto(b, { verdict: 'idl-verdict', chart: 'idl-chart', metrics: 'idl-metrics' });
  }).catch(() => _showDailyLens(false));
}

// ---------------------------------------------------------------------------
// 최적 레버리지 (leverage) — S&P500·나스닥100 일별 상수레버리지 스윕 + 슬라이더 + 관리변동성.
// leverage.json(일별 under_ret·rf 임베드) → web/leverage.js(LEVERAGE) 가 브라우저에서 즉석 재계산.
// Tony Cooper(2010) "Alpha Generation and Risk Smoothing Using Managed Volatility" 재현.
// ---------------------------------------------------------------------------
const LEV_COL = { cur: '#2563eb', base: '#9ca3af', opt: '#16a34a', cooper: '#ca8a04', risk: '#dc2626', vol: '#ea580c' };

function enterLeverage(d) {
  state.playground = false; state.analyticsActive = false; state._analyticsCur = null; state.data = null;
  setToolsMode(true, 'leverage');
  state.lev = { d, under: d.default_underlying, period: d.default_period, scn: d.default_scenario, L: null, start: null, end: null };
  document.getElementById('meta').textContent = _L(`${d.title || '최적 레버리지'} · 생성일 ${d.generated_at || '-'}`, `${_tr(d.title || '최적 레버리지')} · generated ${d.generated_at || '-'}`);
  document.getElementById('lev-intro').innerHTML = IS_EN
    ? `Sweeps daily-rebalanced constant leverage (L×) from 0 to 5× to find <strong>the optimal L that maximizes compound annual return (CAGR)</strong>. ` +
      `Cooper (2010), on data through 2009, found the optimum for daily constant index leverage to be about 2× (S&P 500), with more losing out to volatility decay — hence his conclusion that managed volatility (target-volatility tracking) is superior. ` +
      `Change the index, period, scenario or leverage and it recomputes instantly in the browser.`
    : `일별 리밸런싱 상수 레버리지(L배)를 0~5×로 스윕해 <strong>연복리수익(CAGR)을 최대화하는 최적 L</strong>을 찾습니다. ` +
    `${(d.cooper_2010 && d.cooper_2010.note) || ''} 지수·기간·시나리오·레버리지를 바꾸면 브라우저에서 즉석 재계산됩니다.`;
  // 토글 버튼 구성
  document.getElementById('lev-under').innerHTML = d.underlyings
    .map((u, i) => `<button type="button" data-under="${u.key}"${u.key === state.lev.under ? ' class="active"' : ''}>${u.label}</button>`).join('');
  document.getElementById('lev-scn').innerHTML = Object.entries(d.scenarios)
    .map(([k, v]) => `<button type="button" data-scn="${k}"${k === state.lev.scn ? ' class="active"' : ''}>${v}</button>`).join('');
  _levBuildPeriods();
  _levApplyPeriodKey(state.lev.period);                    // 기본 프리셋 → start/end + 날짜입력 동기화
  if (!state._levWired) {
    document.getElementById('lev-under').addEventListener('click', e => _levToggle(e, 'under', () => {
      _levBuildPeriods();
      if (state.lev.period) _levApplyPeriodKey(state.lev.period);   // 프리셋이면 새 지수 기준 범위 재적용
      else _levClampRange();                                        // 커스텀이면 새 스팬으로 클램프
      _levFull();
    }));
    document.getElementById('lev-scn').addEventListener('click', e => _levToggle(e, 'scn', _levFull));
    document.getElementById('lev-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _levApplyPeriodKey(b.dataset.period); _levFull();
    });
    const onLevDate = () => {                                // 사용자 지정 시작·종료일
      const u = _levU();
      const sv = document.getElementById('lev-start').value;
      const ev = document.getElementById('lev-end').value;
      if (!sv || !ev) return;                                // 한쪽이 미완성이면 무시
      // ※ 입력값을 되쓰지 않는다 — Chrome 은 월/일이 채워진 채 연도를 한 자리 칠 때마다(1→0001) change 를
      //   발생시키는데, 여기서 클램프+되쓰기를 하면 세그먼트가 리셋돼 연도를 완성할 수 없다(다른 탭은 value 를
      //   되쓰지 않아 정상). 범위는 계산용으로만 클램프하고, 표시 보정은 blur 에서만.
      let s = sv < u.span_start ? u.span_start : sv;
      let en = ev > u.span_end ? u.span_end : ev;
      if (s > en) { const t = s; s = en; en = t; }
      state.lev.start = s; state.lev.end = en; state.lev.period = null;  // 프리셋 해제(커스텀)
      _levHighlightPeriod(); _levFull();                     // 하이라이트만(입력 미터치)
    };
    const onLevBlur = () => { _levSyncPeriodUI(); };          // 포커스 떠난 뒤에만 클램프된 값으로 표시 보정
    ['lev-start', 'lev-end'].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('change', onLevDate);              // 'input'(세그먼트마다)은 깜빡임 유발 → change 만
      el.addEventListener('blur', onLevBlur);
    });
    const sl = document.getElementById('lev-slider');
    sl.addEventListener('input', () => { state.lev.L = parseFloat(sl.value); _levLight(); });
    document.querySelectorAll('.lev-quick [data-lev]').forEach(b =>
      b.addEventListener('click', () => { state.lev.L = parseFloat(b.dataset.lev); _levSyncSlider(); _levLight(); }));
    document.getElementById('lev-set-opt').addEventListener('click', () => {
      const o = state.lev.sweepOpt && state.lev.sweepOpt.cagr_max;
      if (o) { state.lev.L = o.L; _levSyncSlider(); _levLight(); }
    });
    state._levWired = true;
  }
  _levFull();
}

function _levToggle(e, field, after) {
  const b = e.target.closest('button[data-' + field + ']'); if (!b) return;
  const v = b.dataset[field];
  state.lev[field] = v;
  b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
  after && after();
}
function _levU() { return state.lev.d.underlyings.find(u => u.key === state.lev.under) || state.lev.d.underlyings[0]; }
function _levBuildPeriods() {
  const u = _levU();
  // period=null 은 '사용자 지정'(커스텀) 의도이므로 유지. 유효하지 않은 키만 첫 프리셋으로.
  if (state.lev.period != null && !u.periods.some(p => p.key === state.lev.period)) state.lev.period = u.periods[0].key;
  document.getElementById('lev-period').innerHTML = u.periods
    .map(p => `<button type="button" data-period="${p.key}"${p.key === state.lev.period ? ' class="active"' : ''}>${p.label}</button>`).join('');
  // 주의: date 입력에 min/max 를 걸면 Chrome 등에서 연도 키보드 입력이 깨진다(부분 입력 0002·0020 이
  // 범위 밖 → 연도가 0000 으로 리셋). 범위는 onLevDate 의 JS 클램프로만 강제하고 속성은 비운다.
  const sEl = document.getElementById('lev-start'), eEl = document.getElementById('lev-end');
  [sEl, eEl].forEach(el => { if (el) { el.removeAttribute('min'); el.removeAttribute('max'); } });
}
function _levApplyPeriodKey(key) {                   // 프리셋 키 → start/end + UI 동기화
  const u = _levU();
  const p = u.periods.find(x => x.key === key) || u.periods[0];
  state.lev.period = p.key; state.lev.start = p.start; state.lev.end = p.end;
  _levSyncPeriodUI();
}
function _levHighlightPeriod() {                      // 프리셋 버튼 하이라이트만(입력 미터치 — 타이핑 중 안전)
  document.querySelectorAll('#lev-period button').forEach(b =>
    b.classList.toggle('active', state.lev.period != null && b.dataset.period === state.lev.period));
}
function _levSyncPeriodUI() {                         // 하이라이트 + 날짜입력 값 동기화(프리셋·클램프·blur 전용)
  _levHighlightPeriod();
  const sEl = document.getElementById('lev-start'), eEl = document.getElementById('lev-end');
  // 값이 실제로 다를 때만 재기록. ※ 타이핑 중(onLevDate)엔 호출 금지 — 연도 세그먼트 리셋 유발.
  if (sEl && sEl.value !== state.lev.start) sEl.value = state.lev.start;
  if (eEl && eEl.value !== state.lev.end) eEl.value = state.lev.end;
}
function _levClampRange() {                           // 커스텀 범위를 현재 지수 스팬으로 클램프
  const u = _levU();
  let s = state.lev.start, en = state.lev.end;
  if (!s || s < u.span_start) s = u.span_start;
  if (!en || en > u.span_end) en = u.span_end;
  state.lev.start = s; state.lev.end = en; _levSyncPeriodUI();
}
function _levSyncSlider() {
  const sl = document.getElementById('lev-slider');
  sl.value = state.lev.L;
}
function _levFriction() {
  const u = _levU();
  return state.lev.scn === 'etf' ? { expense: u.friction.expense, spread: u.friction.spread } : { expense: 0, spread: 0 };
}
function _levSeg(range) {                                       // 기간 슬라이스된 일별 배열
  const u = _levU();                                           // range={start,end}(요약표용) 없으면 현재 state 범위
  const start = (range && range.start) || state.lev.start || u.span_start;
  const end = (range && range.end) || state.lev.end || u.span_end;
  const [lo, hi] = LEVERAGE.sliceRange(u.dates, start, end);
  return { u: u.under_ret.slice(lo, hi + 1), rf: u.rf.slice(lo, hi + 1),
           dates: u.dates.slice(lo, hi + 1), meta: { start: u.dates[lo], end: u.dates[hi] } };
}

// 무거운 재계산(지수·기간·시나리오 변경): 스윕·최적·요약·관리변동성 + 슬라이더 기본값.
function _levFull() {
  const d = state.lev.d, seg = _levSeg();
  const fr = _levFriction();
  state.lev.seg = seg; state.lev.fr = fr;
  const sw = LEVERAGE.sweep(seg.u, seg.rf, seg.dates, d.l_grid, fr);
  const opt = LEVERAGE.optimal(sw);
  state.lev.sweep = sw; state.lev.sweepOpt = opt;
  if (state.lev.L == null) state.lev.L = (opt.cagr_max ? opt.cagr_max.L : 2.0);
  _levSyncSlider();
  document.getElementById('lev-period-range').textContent =
    `${seg.meta.start} ~ ${seg.meta.end} (${seg.dates.length.toLocaleString()}${_L('거래일', ' trading days')})`;
  _levRenderRisk(sw);
  _levRenderManaged(seg, fr);
  _levRenderSummary();
  _levLight();                                                 // 곡선·자산곡선·카드(L 의존)
}

// 가벼운 재계산(슬라이더): L 의존 — CAGR곡선 마커·자산곡선·카드만.
function _levLight() {
  const sl = document.getElementById('lev-slider');
  document.getElementById('lev-slider-readout').textContent = (+state.lev.L).toFixed(1) + '×';
  _levRenderCurve(state.lev.sweep, state.lev.sweepOpt);
  _levRenderEquity(state.lev.seg, state.lev.fr);
  _levRenderCards(state.lev.sweep, state.lev.sweepOpt);
  _levRenderDefense(state.lev.seg, state.lev.fr);
}

// 낙폭 방어 전략 비교 — 현재 L·기간·시나리오로 추세필터·관리변동성·절대모멘텀 오버레이를 즉석 계산.
function _levRenderDefense(seg, fr) {
  const L = state.lev.L, lx = (+L).toFixed(1);
  const mvOpts = { lMax: 3.0, expense: fr.expense, spread: fr.spread };
  const defs = [];
  const add = (name, ret, color, dash, w) => defs.push({
    name, color, dash: dash || 'solid', w: w || 1.5,
    m: LEVERAGE.metrics(ret, seg.dates), nav: LEVERAGE.navFromReturns(ret),
  });
  add(`${lx}× 보유`, LEVERAGE.leverReturns(seg.u, seg.rf, L, fr), LEV_COL.cur, 'solid', 1.9);
  add(`${lx}× + 200일선`, LEVERAGE.maFilterReturns(seg.u, seg.rf, L, 200, fr), '#16a34a', 'solid');
  add(`${lx}× + 60일선`, LEVERAGE.maFilterReturns(seg.u, seg.rf, L, 60, fr), '#0891b2', 'dot');
  add(_L(`${lx}× + 절대모멘텀(12M)`, `${lx}× + absolute momentum (12M)`), LEVERAGE.absMomReturns(seg.u, seg.rf, L, 252, fr), '#a16207', 'dot');
  add('관리변동성(목표20%)', LEVERAGE.managedVol(seg.u, seg.rf, 0.20, mvOpts).ret, '#9333ea', 'dash');
  add('200일선+관리변동성', LEVERAGE.maManagedReturns(seg.u, seg.rf, 0.20, 200, fr), LEV_COL.risk, 'solid', 1.8);
  add('1× 보유(참고)', seg.u, LEV_COL.base, 'solid');
  const idx = LEVERAGE.downsampleIdx(seg.dates.length, 1200), xs = idx.map(i => seg.dates[i]);
  const traces = defs.map(d => ({
    type: 'scatter', mode: 'lines', name: d.name, x: xs, y: idx.map(i => d.nav[i]),
    line: { width: d.w, color: d.color, dash: d.dash }, hovertemplate: '%{y:.2f}<extra>' + d.name + '</extra>',
  }));
  const layout = baseLayout('낙폭 방어 전략 비교 (시작=1.0, 로그)', '누적 성장 (배, log)');
  layout.yaxis.type = 'log';
  Plotly.react('lev-defense', traces, layout, PLOTCFG);
  const calmar = m => (m.mdd != null && m.mdd < 0 && isFinite(m.cagr)) ? m.cagr / Math.abs(m.mdd) : null;
  const row = d => `<tr><td class="name">${d.name}</td><td>${_apct(d.m.cagr)}</td>` +
    `<td>${_apct(d.m.mdd, 0)}</td><td>${_anum(d.m.sharpe)}</td><td>${_anum(calmar(d.m))}</td></tr>`;
  document.getElementById('lev-defense-table').innerHTML =
    '<thead><tr><th class="name">전략</th><th>CAGR</th><th>MDD</th><th>Sharpe</th><th>Calmar</th></tr></thead>' +
    '<tbody>' + defs.map(row).join('') + '</tbody>';
}

function _levAtL(sw, L) {                                       // 격자(0.1)에서 L에 해당하는 인덱스 지표
  let bi = 0, bd = Infinity;
  for (let i = 0; i < sw.L.length; i++) { const dd = Math.abs(sw.L[i] - L); if (dd < bd) { bd = dd; bi = i; } }
  return { L: sw.L[bi], cagr: sw.cagr[bi], vol: sw.vol[bi], mdd: sw.mdd[bi], sharpe: sw.sharpe[bi] };
}

function _levRenderCurve(sw, opt) {
  const d = state.lev.d, L = state.lev.L;
  const cooperRef = (d.cooper_2010 && d.cooper_2010[state.lev.under]) || null;
  const traces = [{
    type: 'scatter', mode: 'lines', name: 'CAGR(L)', x: sw.L, y: sw.cagr.map(v => v == null ? null : v * 100),
    line: { width: 2, color: LEV_COL.cur }, hovertemplate: 'L %{x:.1f}× → CAGR %{y:.1f}%<extra></extra>',
  }];
  if (opt.cagr_max) traces.push({
    type: 'scatter', mode: 'markers+text', name: 'CAGR 최적',
    x: [opt.cagr_max.L], y: [opt.cagr_max.cagr * 100], text: [_L(`최적 ${opt.cagr_max.L.toFixed(1)}×`, `Optimal ${opt.cagr_max.L.toFixed(1)}×`)],
    textposition: 'top center', textfont: { color: LEV_COL.opt, size: 11 },
    marker: { symbol: 'triangle-up', size: 13, color: LEV_COL.opt }, hoverinfo: 'skip',
  });
  const layout = baseLayout('CAGR vs 레버리지', '연복리수익 CAGR (%)');
  layout.xaxis.type = 'linear'; layout.xaxis.title = { text: '레버리지 L (×)', font: { color: cssVar('--chart-muted') } };
  layout.hovermode = 'closest';
  layout.shapes = [{ type: 'line', x0: L, x1: L, yref: 'paper', y0: 0, y1: 1,
    line: { color: LEV_COL.cur, width: 1, dash: 'dot' } }];
  layout.annotations = [{ x: L, yref: 'paper', y: 1, text: _L(`현재 ${(+L).toFixed(1)}×`, `Current ${(+L).toFixed(1)}×`), showarrow: false,
    font: { color: LEV_COL.cur, size: 10 }, yanchor: 'bottom' }];
  if (cooperRef) {
    traces.push({ type: 'scatter', mode: 'markers', name: 'Cooper(2010) 참고',
      x: [cooperRef], y: [_levAtL(sw, cooperRef).cagr * 100],
      marker: { symbol: 'diamond', size: 11, color: LEV_COL.cooper }, hovertemplate: `${_L('Cooper 참고', 'Cooper reference')} ${cooperRef}×<extra></extra>` });
  }
  Plotly.react('lev-curve', traces, layout, PLOTCFG);
}

function _levRenderRisk(sw) {
  const traces = [
    { type: 'scatter', mode: 'lines', name: 'MDD', x: sw.L, y: sw.mdd.map(v => v == null ? null : Math.abs(v) * 100),
      line: { width: 2, color: LEV_COL.risk }, hovertemplate: 'L %{x:.1f}× → MDD −%{y:.0f}%<extra></extra>' },
    { type: 'scatter', mode: 'lines', name: '연변동성', x: sw.L, y: sw.vol.map(v => v == null ? null : v * 100),
      line: { width: 1.6, color: LEV_COL.vol, dash: 'dot' }, yaxis: 'y2', hovertemplate: _L('L %{x:.1f}× → 변동성 %{y:.0f}%', 'L %{x:.1f}× → volatility %{y:.0f}%') + '<extra></extra>' },
  ];
  const layout = baseLayout('위험 vs 레버리지', '최대낙폭 MDD (%)');
  layout.margin = { ...layout.margin, r: 52 };          // 우측 yaxis2(연변동성) 눈금·제목 공간
  layout.xaxis.type = 'linear'; layout.xaxis.title = { text: '레버리지 L (×)', font: { color: cssVar('--chart-muted') } };
  layout.hovermode = 'x unified';
  layout.yaxis2 = { title: { text: '연변동성 (%)', font: { color: cssVar('--chart-muted') } },
    overlaying: 'y', side: 'right', gridcolor: 'rgba(0,0,0,0)', tickfont: { color: cssVar('--chart-muted') } };
  Plotly.react('lev-risk', traces, layout, PLOTCFG);
}

function _levRenderEquity(seg, fr) {
  const L = state.lev.L, opt = state.lev.sweepOpt;
  const optL = opt.cagr_max ? opt.cagr_max.L : 2.0;
  const defs = [
    { L: 1.0, name: '1× (무레버리지)', color: LEV_COL.base, dash: 'solid', w: 1.4 },
    { L: L, name: _L(`${(+L).toFixed(1)}× (현재)`, `${(+L).toFixed(1)}× (current)`), color: LEV_COL.cur, dash: 'solid', w: 1.9 },
    { L: optL, name: _L(`${optL.toFixed(1)}× (CAGR 최적)`, `${optL.toFixed(1)}× (CAGR-optimal)`), color: LEV_COL.opt, dash: 'dot', w: 1.6 },
  ];
  const idx = LEVERAGE.downsampleIdx(seg.dates.length, 1400);
  const xs = idx.map(i => seg.dates[i]);
  const traces = defs.map(def => {
    const nav = LEVERAGE.navFromReturns(LEVERAGE.leverReturns(seg.u, seg.rf, def.L, fr));
    return { type: 'scatter', mode: 'lines', name: def.name, x: xs, y: idx.map(i => nav[i]),
      line: { width: def.w, color: def.color, dash: def.dash }, hovertemplate: '%{y:.2f}<extra>' + def.name + '</extra>' };
  });
  const layout = baseLayout('자산곡선 (시작=1.0, 로그)', '누적 성장 (배, log)');
  layout.yaxis.type = 'log';
  Plotly.react('lev-equity', traces, layout, PLOTCFG);
}

function _levFindings(s) {
  if (!IS_EN || !s) return s || '';
  const tail = s.match(/논문\(2010,≤2009\)의 ~2배 결론 대비.*$/);
  const head = (tail ? s.slice(0, tail.index) : s).trim().split(' / ').map(p => p.trim().replace(
    /^(.+?): 최근\((\d{4})~\) CAGR 최적 L ≈ ([\d.]+)배\(이론\)\/([\d.]+)배\(ETF현실\), 클린 전체\(이론\) ≈ ([\d.]+)배\.?$/,
    (m, n, y, a, b, c) => `${_tr(n)}: recent (${y}~) CAGR-optimal L ≈ ${a}× (theory) / ${b}× (ETF reality), clean full period (theory) ≈ ${c}×.`)).join(' / ');
  return head + (tail ? ' Against the paper\u2019s (2010, ≤2009) ~2× conclusion, the low-rate bull market since 2010 gives a higher CAGR-optimal L (lower borrowing cost, stronger trends), ' +
    'but MDD grows sharply and sample and future uncertainty are large. The Sharpe-optimal L and managed volatility (target-volatility tracking) are more robust.' : '');
}

function _levRenderCards(sw, opt) {
  const cur = _levAtL(sw, state.lev.L), base = _levAtL(sw, 1.0);
  const o = opt.cagr_max || cur;
  const card = (lab, v, sub, cls) => `<div class="ext-card"><div class="lab">${lab}</div>` +
    `<div class="val"${cls ? ` style="color:${cls}"` : ''}>${v}</div><div class="sub">${sub || ''}</div></div>`;
  document.getElementById('lev-cards').innerHTML =
    card(_L(`현재 ${(+state.lev.L).toFixed(1)}× · CAGR`, `Current ${(+state.lev.L).toFixed(1)}× · CAGR`), _apct(cur.cagr), `MDD ${_apct(cur.mdd, 0)} · ${_L('변동성', 'volatility')} ${_apct(cur.vol, 0)}`, LEV_COL.cur) +
    card(_L('현재 · Sharpe', 'Current · Sharpe'), _anum(cur.sharpe), _L('위험대비수익', 'return per risk')) +
    card(_L('1× 대비', 'vs 1×'), (cur.cagr != null && base.cagr != null ? ((cur.cagr - base.cagr) >= 0 ? '+' : '') + ((cur.cagr - base.cagr) * 100).toFixed(1) + '%p' : '–'), `1× CAGR ${_apct(base.cagr)}`) +
    card('CAGR 최적 L', o.L != null ? o.L.toFixed(1) + '×' : '–', `CAGR ${_apct(o.cagr)} · MDD ${_apct(o.mdd, 0)}`, LEV_COL.opt) +
    card('Sharpe 최적 L', opt.sharpe_max ? opt.sharpe_max.L.toFixed(1) + '×' : '–', opt.sharpe_max ? `Sharpe ${_anum(opt.sharpe_max.sharpe)}` : '');
}

function _levRenderManaged(seg, fr) {
  const u = _levU();
  // 고정 최적 L vs 목표변동성(15·20%) 동적 레버리지 — 선택 기간 기준 즉석 재계산.
  const optL = state.lev.sweepOpt.cagr_max ? state.lev.sweepOpt.cagr_max.L : 2.0;
  const idx = LEVERAGE.downsampleIdx(seg.dates.length, 1200);
  const xs = idx.map(i => seg.dates[i]);
  const series = [];
  const fixedRet = LEVERAGE.leverReturns(seg.u, seg.rf, optL, fr);
  const fixedNav = LEVERAGE.navFromReturns(fixedRet);
  const fixedM = LEVERAGE.metrics(fixedRet, seg.dates);
  series.push({ name: _L(`고정 ${optL.toFixed(1)}× (최적)`, `Fixed ${optL.toFixed(1)}× (optimal)`), color: LEV_COL.opt, dash: 'solid', nav: fixedNav, m: fixedM, sub: '' });
  const TVS = [{ tv: 0.15, color: LEV_COL.cur }, { tv: 0.20, color: LEV_COL.cooper }];
  for (const t of TVS) {
    const mv = LEVERAGE.managedVol(seg.u, seg.rf, t.tv, { lMax: 3.0, expense: fr.expense, spread: fr.spread });
    const nav = LEVERAGE.navFromReturns(mv.ret);
    series.push({ name: _L(`관리변동성 목표 ${(t.tv * 100).toFixed(0)}%`, `Managed volatility, target ${(t.tv * 100).toFixed(0)}%`), color: t.color, dash: 'dot',
      nav, m: LEVERAGE.metrics(mv.ret, seg.dates), sub: _L(`평균 ${mv.avgL.toFixed(1)}×`, `avg ${mv.avgL.toFixed(1)}×`) });
  }
  const traces = series.map(s => ({ type: 'scatter', mode: 'lines', name: s.name, x: xs, y: idx.map(i => s.nav[i]),
    line: { width: 1.7, color: s.color, dash: s.dash }, hovertemplate: '%{y:.2f}<extra>' + s.name + '</extra>' }));
  const layout = baseLayout('관리 변동성 vs 고정 레버리지 (시작=1.0, 로그)', '누적 성장 (배, log)');
  layout.yaxis.type = 'log';
  Plotly.react('lev-managed', traces, layout, PLOTCFG);
  const card = (lab, m, sub, col) => `<div class="ext-card"><div class="lab">${lab}</div>` +
    `<div class="val"${col ? ` style="color:${col}"` : ''}>${_apct(m.cagr)}</div>` +
    `<div class="sub">MDD ${_apct(m.mdd, 0)} · Sharpe ${_anum(m.sharpe)}${sub ? ' · ' + sub : ''}</div></div>`;
  document.getElementById('lev-managed-cards').innerHTML = series.map(s => card(s.name, s.m, s.sub, s.color)).join('');
}

function _levRenderSummary() {
  const d = state.lev.d, u = _levU(), fr = _levFriction();
  const cooperRef = (d.cooper_2010 && d.cooper_2010[state.lev.under]) || null;
  const rows = u.periods.map(p => {
    const seg = _levSeg(p);
    const sw = LEVERAGE.sweep(seg.u, seg.rf, seg.dates, d.l_grid, fr);
    const opt = LEVERAGE.optimal(sw);
    const c = opt.cagr_max || {};
    return `<tr><td class="name">${p.label}</td><td>${p.start}~${p.end}</td>` +
      `<td><strong>${c.L != null ? c.L.toFixed(1) + '×' : '–'}</strong></td>` +
      `<td>${_apct(c.cagr)}</td><td>${_apct(c.mdd, 0)}</td>` +
      `<td>${opt.sharpe_max ? opt.sharpe_max.L.toFixed(1) + '×' : '–'}</td></tr>`;
  }).join('');
  const head = '<thead><tr><th class="name">기간</th><th>구간</th><th>CAGR 최적 L</th><th>CAGR</th><th>MDD</th><th>Sharpe 최적 L</th></tr></thead>';
  const cooperRow = cooperRef ? `<tr style="opacity:.8"><td class="name">Cooper(2010) 참고</td><td>≤2009 근사</td><td><strong>${cooperRef.toFixed(1)}×</strong></td><td>–</td><td>–</td><td>–</td></tr>` : '';
  document.getElementById('lev-summary').innerHTML = head + '<tbody>' + rows + cooperRow + '</tbody>';
  document.getElementById('lev-findings').innerHTML = '📌 ' + _levFindings(d.findings);
  const v = u.validation || {};
  document.getElementById('lev-validation').innerHTML = v.available
    ? _L(`🔬 합성 3× vs 실제 ${v.fund}: 일간수익 상관 ${_anum(v['일간수익_상관'])}, 누적수익비 ${_anum(v['누적수익비(합성/실제)'])}, 연 추적오차 ${_apct(v['연추적오차'], 1)} — 합성 레버리지가 실제 LETF를 잘 재현(신뢰성 확인).`,
      `🔬 Synthetic 3× vs actual ${v.fund}: daily-return correlation ${_anum(v['일간수익_상관'])}, cumulative-return ratio ${_anum(v['누적수익비(합성/실제)'])}, annual tracking error ${_apct(v['연추적오차'], 1)} — the synthetic leverage reproduces the real leveraged ETF well (reliability check).`)
    : '';
}

// ---------------------------------------------------------------------------
// 적립식(DCA) 시뮬레이터 — 매달 고정액을 미국 ETF에 넣었을 때의 평가액·XIRR·낙폭 + 적립식 기준 최적 레버리지.
// dca.json(마스터 날짜축 + family 일간수익 + 실제 ETF 일간수익 + 금리 + 환율)을 web/dca.js(DCASIM)가
// 브라우저에서 즉석 재계산. 계산 정본은 src/strategies/us/dca_sim.py (패리티 테스트로 동치 강제).
// ---------------------------------------------------------------------------
const DCA_COL = { cost: '#9ca3af', dca: '#2563eb', lump: '#ea580c', risk: '#dc2626', opt: '#16a34a' };

function enterDca(d) {
  state.playground = false; state.analyticsActive = false; state._analyticsCur = null; state.data = null;
  setToolsMode(true, 'dca');
  const df = d.defaults || {};
  state.dca = {
    d, ccy: _defCcy(df.currency), source: df.source || 'mixed',
    monthly: null, preset: df.preset || 'max', start: null, end: null,
    picks: new Set((df.assets || []).filter(k => d.assets.some(a => a.key === k))),
    sweepFam: df.sweep_family || Object.keys(d.families)[0], sweepMetric: 'final',
    rollYears: 10, rollAsset: (df.assets || ['qqq'])[0], lump: 'on',
    // 비교 기준 3택 — 적립식↔거치식을 **무엇을 고정하고** 비교할 것인가.
    //   'nominal' 매달 같은 명목 금액(순수 시점 효과)
    //   'real'    매달 같은 구매력(물가 연동) — **기본값**. 적립식이 계속 100% 주식이라 '월 적립'의 뜻이 보존된다
    //   'cash'    미투입분을 단기금리로 굴린다 — t=0 부는 같아지지만 적립식이 '주식+예금 배분'이 된다
    basis: (['nominal', 'real', 'cash'].includes(df.basis) ? df.basis : 'real'), mddCap: 0,
    // 계산 캐시 3종 — 키에 종목·소스·통화·구간이 다 들어가고, monthly 는 결과를 바꾸지 않거나
    // (XIRR·MDD·성과비) 선형이라(평가액) 적립금을 바꿔도 전부 재사용된다.
    sensCache: new Map(), rollCache: new Map(), sweepCache: new Map(), sensYears: null,
  };
  if (!state.dca.picks.size && d.assets.length) state.dca.picks.add(d.assets[0].key);
  document.getElementById('meta').textContent = `${d.title || '적립식 시뮬레이터'} · 생성일 ${d.generated_at || '-'}`;
  document.getElementById('dca-intro').innerHTML = IS_EN
    ? `If you had put <strong>a fixed amount every month</strong> into a US ETF by automatic transfer, how much would it be now? ` +
      `Change the amount, period or asset and it recomputes instantly in your browser. ${d.assets.length} assets in total · ` +
      `data ${d.dates[0]} ~ ${d.dates[d.dates.length - 1]}. ` +
      `<span class="muted">“Incl. synthetic extension” rebuilds the stretch before an ETF’s listing with an index + leverage formula; ` +
      `after listing it is always the real fund’s return. The default <strong>comparison basis is “Real fixed”</strong>: ` +
      `instead of the same amount every month it puts in <strong>the same purchasing power</strong> (amounts are shown in start-of-period money).</span>` :
    `<strong>매달 정해진 금액</strong>을 미국 ETF에 자동이체로 넣었다면 지금 얼마가 됐을까요? ` +
    `적립금·기간·종목을 바꾸면 브라우저에서 즉석 재계산됩니다. 총 ${d.assets.length}종목 · ` +
    `데이터 ${d.dates[0]} ~ ${d.dates[d.dates.length - 1]}. ` +
    `<span class="muted">‘합성 확장 포함’은 ETF 상장 이전 구간을 지수+레버리지 공식으로 되살린 구간이며, ` +
    `상장 이후는 언제나 실제 펀드 수익률입니다. 기본 <strong>비교 기준은 ‘실질 고정’</strong>으로, ` +
    `매달 같은 금액이 아니라 <strong>같은 구매력</strong>을 넣습니다(금액 표기는 구간 시작 시점 기준).</span>`;

  _dcaBuildAssets();
  _dcaSyncBasis();
  _dcaBuildSweepFams();
  _dcaBuildRollAssets();
  _dcaSyncAmountUnit();
  _dcaBuildPeriods();
  _dcaApplyPreset(state.dca.preset);

  if (!state._dcaWired) {
    document.getElementById('dca-ccy').addEventListener('click', e => _dcaToggle(e, 'ccy', () => {
      // 물가 데이터 가용성이 통화마다 다르다(달러 CPI 번들이 없으면 실질 모드 비활성) → 기준 UI 재동기화
      _dcaSyncAmountUnit(); _dcaSyncBasis(); _dcaFull();
    }));
    document.getElementById('dca-source').addEventListener('click', e => _dcaToggle(e, 'source', () => {
      // 프리셋 중이면 새 가용구간 기준으로 다시 적용('최장'의 뜻이 바뀐다).
      // 사용자가 직접 날짜를 넣은 상태(preset=null)면 그 범위를 유지하고 클램프만 한다.
      _dcaBuildPeriods();
      if (state.dca.preset) _dcaApplyPreset(state.dca.preset); else _dcaClampRange();
      _dcaBuildRollAssets(); _dcaFull();
    }));
    document.getElementById('dca-assets').addEventListener('click', e => {
      const b = e.target.closest('button[data-asset]'); if (!b) return;
      const k = b.dataset.asset, p = state.dca.picks;
      if (p.has(k)) { if (p.size > 1) p.delete(k); } else p.add(k);
      b.classList.toggle('active', p.has(k));
      // 종목이 바뀌면 공통 가용구간이 바뀐다 — 프리셋 중이면 새 구간 기준으로 재적용,
      // 사용자 지정 날짜면 범위만 클램프(입력한 기간을 임의로 버리지 않는다).
      _dcaBuildPeriods();
      if (state.dca.preset) _dcaApplyPreset(state.dca.preset); else _dcaClampRange();
      _dcaBuildRollAssets(); _dcaFull();
    });
    let t = null;
    _attachComma('dca-amount', () => { clearTimeout(t); t = setTimeout(() => _dcaFull(), 260); });
    document.getElementById('dca-amount-quick').addEventListener('click', e => {
      const b = e.target.closest('button[data-amt]'); if (!b) return;
      document.getElementById('dca-amount').value = parseInt(b.dataset.amt, 10).toLocaleString('en-US');
      _dcaFull();
    });
    document.getElementById('dca-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _dcaApplyPreset(b.dataset.period); _dcaFull();
    });
    // 날짜 입력: leverage 탭과 동일하게 value 를 되쓰지 않는다 — Chrome 은 연도를 한 자리씩 칠 때마다
    // change 를 쏘는데 여기서 클램프+되쓰기를 하면 세그먼트가 리셋돼 연도를 완성할 수 없다.
    const onDate = () => {
      const sp = _dcaSpan(); if (!sp) return;
      const sv = document.getElementById('dca-start').value, ev = document.getElementById('dca-end').value;
      if (!sv || !ev) return;
      let s = sv < sp[0] ? sp[0] : sv, en = ev > sp[1] ? sp[1] : ev;
      if (s > en) { const x = s; s = en; en = x; }
      state.dca.start = s; state.dca.end = en; state.dca.preset = null;
      _dcaHighlightPeriod(); _dcaFull();
    };
    ['dca-start', 'dca-end'].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('change', onDate);
      el.addEventListener('blur', () => _dcaSyncPeriodUI());
    });
    document.getElementById('dca-lump').addEventListener('click', e => _dcaToggle(e, 'lump', _dcaRenderEquity));
    document.getElementById('dca-basis').addEventListener('click', e => _dcaToggle(e, 'basis', () => {
      _dcaSyncBasis(); _dcaFull();         // 비교 기준이 바뀌면 모든 패널이 다시 계산된다
    }, 'basis'));
    document.getElementById('dca-mdd-cap').addEventListener('click', e => {
      const b2 = e.target.closest('button[data-cap]'); if (!b2) return;
      state.dca.mddCap = parseFloat(b2.dataset.cap) || 0;
      b2.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b2));
      _dcaRenderSweep();
    });
    document.getElementById('dca-sweep-fam').addEventListener('click', e => _dcaToggle(e, 'sweepFam', _dcaRenderSweep, 'fam'));
    document.getElementById('dca-sweep-metric').addEventListener('click', e => _dcaToggle(e, 'sweepMetric', _dcaRenderSweep, 'metric'));
    document.getElementById('dca-roll-years').addEventListener('click', e => {
      const b = e.target.closest('button[data-y]'); if (!b) return;
      state.dca.rollYears = parseInt(b.dataset.y, 10);
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      _dcaRenderRoll();
    });
    document.getElementById('dca-roll-asset').addEventListener('change', e => {
      state.dca.rollAsset = e.target.value; _dcaRenderRoll();
    });
    document.getElementById('dca-goto-leverage').addEventListener('click', () => {
      const id = state.dca.d.leverage_link || 'us_leverage';
      if (state.manifest.some(m => m.id === id)) gotoDataset(id);
      else setStatus('최적 레버리지 데이터셋이 아직 배포되지 않았습니다.', true);
    });
    state._dcaWired = true;
  }
  _dcaFull();
}

function _dcaToggle(e, field, after, attr) {
  const key = attr || field;
  const b = e.target.closest('button[data-' + key + ']'); if (!b) return;
  state.dca[field] = b.dataset[key];
  b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
  after && after();
}
/**
 * 적립통화의 현금 이자율 배열(마스터 축) — '현금 이자' 기준일 때만 값, 아니면 null.
 * 원화 적립이면 한국 단기금리(rf_krw), 달러면 미국 단기금리(rf). 현금은 환전 없이 적립통화로
 * 놀기 때문에 통화를 맞춰야 한다 — 원화 현금에 미국 금리를 씌우면 적립식을 과소평가한다
 * (한국이 대체로 더 높았다: 1990년대 평균 연 12%대).
 */
function _dcaRfCash() {
  if (state.dca.basis !== 'cash') return null;
  const d = state.dca.d;
  return state.dca.ccy === 'krw' ? (d.rf_krw || d.rf) : d.rf;
}
function _dcaCashOn() { return _dcaRfCash() != null; }
/** 적립통화의 물가지수 배열(마스터 축). 번들이 없으면 null → 그 통화는 실질 모드를 못 쓴다. */
function _dcaCpi() {
  const d = state.dca.d;
  const a = state.dca.ccy === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (a && a.length === d.dates.length) ? a : null;
}
/** 실질 고정 모드가 **실제로 켜져 있는가**(기준이 real 이고 그 통화 CPI 가 있는가). */
function _dcaRealOn() { return state.dca.basis === 'real' && !!_dcaCpi(); }
/** DCASIM 에 넘길 물가지수 — 실질 모드가 아니면 null(= 명목 고정). */
function _dcaScale() { return _dcaRealOn() ? _dcaCpi() : null; }
/**
 * 비교 기준 UI 동기화 — 버튼 활성/비활성 + 안내문.
 * 그 통화의 CPI 번들이 없으면 '실질 고정' 버튼을 잠그고, 이미 골라 둔 상태였다면 이유를 밝힌다
 * (조용히 명목으로 계산해 버리면 화면 숫자의 뜻이 달라진 걸 아무도 모른다).
 */
function _dcaSyncBasis() {
  const wrap = document.getElementById('dca-basis');
  const el = document.getElementById('dca-basis-note');
  if (!wrap || !el) return;
  const d = state.dca.d, krw = state.dca.ccy === 'krw';
  const cpiOk = !!_dcaCpi();
  const meta = (d.cpi_meta || {})[krw ? 'krw' : 'usd'] || {};
  wrap.querySelectorAll('button[data-basis]').forEach(b => {
    b.classList.toggle('active', b.dataset.basis === state.dca.basis);
    if (b.dataset.basis === 'real') {
      b.disabled = !cpiOk;
      b.title = cpiOk ? (meta.source || '') : _L('이 통화의 물가지수 데이터가 없습니다', 'No price index data for this currency');
    }
  });
  if (state.dca.basis === 'real') {
    if (!cpiOk) {
      el.innerHTML = IS_EN
        ? `⚠️ <strong>“Fixed in real terms” is unavailable</strong> — this build has no ${krw ? 'KRW' : 'USD'} price index data, so it was <strong>computed as fixed nominal</strong>. ` +
          '<span class="muted">The USD price index comes from <code>data/fred/CPIAUCSL.csv</code>, made by <code>scripts/fetch_macro_bundle.py</code>.</span>'
        : `⚠️ <strong>실질 고정을 쓸 수 없습니다</strong> — ${krw ? '원화' : '달러'} 물가지수 데이터가 ` +
        '이 배포본에 없어 <strong>명목 고정으로 계산</strong>했습니다. ' +
        '<span class="muted">달러 물가는 <code>scripts/fetch_macro_bundle.py</code>가 만드는 ' +
        '<code>data/fred/CPIAUCSL.csv</code>에서 옵니다.</span>';
      return;
    }
    if (IS_EN) {
      el.innerHTML = '<strong>Fixed in real terms</strong> — each month puts in <strong>the same purchasing power</strong>, not <strong>the same amount</strong>. ' +
        'Contributions grow with inflation (<code>input × CPI<sub>t</sub> ÷ CPI<sub>start</sub></code>), ' +
        'and the lump sum puts <strong>that stream converted to start-date value</strong> (= input × number of buys) in the first month — ' +
        'both people invest <strong>the same purchasing power</strong>, so the comparison is fair. ' +
        'DCA stays <strong>100% stocks</strong> throughout, so “monthly DCA” keeps its meaning. ' +
        `<span class="muted">Inflation: ${_esc(_tr(meta.label || 'CPI'))} (${meta.base || ''}, ${meta.source || ''}) · ` +
        `last observation ${meta.last_obs || '-'} — amounts are shown <strong>in start-of-period terms</strong>.</span>`;
      return;
    }
    el.innerHTML = '<strong>실질 고정</strong> — 매달 <strong>같은 금액</strong>이 아니라 <strong>같은 구매력</strong>을 넣습니다. ' +
      '납입액이 물가만큼 증액되고(<code>입력액 × CPI<sub>t</sub> ÷ CPI<sub>시작</sub></code>), ' +
      '거치식은 그 흐름을 <strong>시작 시점 가치로 환산한 합</strong>(= 입력액 × 매수 횟수)을 첫 달에 넣습니다 — ' +
      '두 사람이 <strong>같은 구매력</strong>을 투입한 셈이라 공정한 비교가 됩니다. ' +
      '적립식은 계속 <strong>100% 주식</strong>이라 “월 적립”의 뜻이 그대로 유지됩니다. ' +
      `<span class="muted">물가: ${meta.label || 'CPI'} (${meta.base || ''}, ${meta.source || ''}) · ` +
      `최종관측 ${meta.last_obs || '-'} — 금액 표기는 <strong>구간 시작 시점 기준</strong>입니다.</span>`;
    return;
  }
  if (state.dca.basis === 'cash') {
    const has = krw ? !!d.rf_krw : true;
    if (IS_EN) {
      el.innerHTML = '<strong>Cash interest</strong> — holds the total in cash at t=0, takes out each month’s buy, and earns ' +
        `<strong>${krw ? 'Korean' : 'US'} short-term rates</strong> on the rest` +
        (krw && !has ? ' <span class="muted">(no Korean rate data — US rates used instead)</span>' : '') +
        '. Both people <strong>start with the same wealth</strong>, and DCA also has a single cash flow, so <strong>XIRR = CAGR</strong>. ' +
        '⚠️ <strong>Caveat</strong>: in this mode DCA is largely <strong>a cash portfolio</strong> in its first half — ' +
        'this compares <strong>“same starting wealth, different allocation paths”</strong>, not “same asset, different timing”, ' +
        'and the result also depends on <strong>whether rates beat stock returns</strong> over the period.';
      return;
    }
    el.innerHTML = '<strong>현금 이자</strong> — t=0에 총액을 현금으로 갖고 매달 꺼내 사며, 남은 잔액은 ' +
      `<strong>${krw ? '한국' : '미국'} 단기금리</strong>로 굴립니다` +
      (krw && !has ? ' <span class="muted">(한국 금리 데이터가 없어 미국 금리로 대체)</span>' : '') +
      '. 두 사람의 <strong>출발 부가 같아지고</strong> 적립식도 현금흐름이 1건이 되어 <strong>XIRR = CAGR</strong>입니다. ' +
      '⚠️ <strong>단서</strong>: 이 모드의 적립식은 전반부가 상당 부분 <strong>현금인 포트폴리오</strong>입니다 — ' +
      '“같은 자산, 넣는 시점만 다름”이 아니라 <strong>“같은 출발 부, 자산배분 경로가 다름”</strong>의 비교이고, ' +
      '승패가 그 기간 <strong>금리가 주식 수익을 넘었는지</strong>에도 좌우됩니다.';
    return;
  }
  el.innerHTML = _L('<strong>명목 고정</strong> — 매달 <strong>똑같은 금액</strong>을 넣습니다(물가 미반영). ' +
    '시간가치를 일부러 무시하고 <strong>순수한 시점 효과</strong>만 보는 기준입니다 — ' +
    '30년 적립이라면 마지막 달의 100만원이 첫 달보다 훨씬 가벼운 돈인데도 같은 금액으로 셉니다.',
    '<strong>Fixed nominal</strong> — puts in <strong>exactly the same amount</strong> every month (no inflation adjustment). ' +
    'It deliberately ignores the time value of money to show <strong>the pure timing effect</strong> — ' +
    'over 30 years the last month’s amount is worth far less than the first month’s, yet it counts as the same.');
}
function _dcaAsset(k) { return state.dca.d.assets.find(a => a.key === k); }
function _dcaTicker(a) { return a.label.split(' · ')[0]; }   // "TQQQ · 나스닥100 3x" → "TQQQ"
function _dcaPicked() { return state.dca.d.assets.filter(a => state.dca.picks.has(a.key)); }
function _dcaStartIdx(a) { return state.dca.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
function _dcaMonthly() {
  const v = parseFloat(String(document.getElementById('dca-amount').value).replace(/,/g, ''));
  if (isNaN(v) || v <= 0) return state.dca.ccy === 'usd' ? 1000 : 1000000;
  return v;
}
const DCA_QUICK = { krw: [300000, 500000, 1000000, 2000000], usd: [200, 500, 1000, 2000] };
function _dcaSyncAmountUnit() {
  const usd = state.dca.ccy === 'usd';
  const el = document.getElementById('dca-amount');
  document.getElementById('dca-amount-unit').textContent = usd ? '달러' : '원';
  const df = state.dca.d.defaults || {};
  el.value = (usd ? (df.monthly_usd || 1000) : (df.monthly_krw || 1000000)).toLocaleString('en-US');
  document.getElementById('dca-amount-quick').innerHTML = DCA_QUICK[usd ? 'usd' : 'krw']
    .map(v => `<button type="button" data-amt="${v}">${usd ? '$' + v.toLocaleString('en-US') : _krwCompact(v)}</button>`).join('');
}
/** 로그 금액축용 눈금 — Plotly 기본 SI 접두사(1M·1G)를 한국식 만/억/조로 바꾼다. */
function _dcaMoneyTicks(lo, hi, ccy) {
  if (!(lo > 0) || !(hi > lo)) return null;
  const e0 = Math.floor(Math.log10(lo)), e1 = Math.ceil(Math.log10(hi));
  const vals = [], txt = [];
  for (let e = e0; e <= e1; e++) {
    const v = Math.pow(10, e);
    vals.push(v); txt.push(_moneyCompact(v, ccy));
  }
  return vals.length > 1 && vals.length <= 12 ? { tickvals: vals, ticktext: txt } : null;
}
/**
 * 로그 금액축의 아래끝 — 거치식 곡선이 −99% 소각되면 평가액이 0.001원까지 내려가 축이 17데케이드로
 * 벌어진다(만/억 눈금이 사라지고 적립식 곡선이 납작해진다). 사람이 구분 못 하는 금액(1원/1센트)
 * 아래는 '사실상 0'이므로 축을 거기서 끊는다 — 잘린 값은 표와 위험곡선에 그대로 남는다.
 */
function _dcaLogRange(vals, ccy) {
  let lo = Infinity, hi = -Infinity;
  vals.forEach(v => { if (v > 0 && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } });
  if (!isFinite(lo) || !isFinite(hi) || hi <= 0) return null;
  lo = Math.max(lo, ccy === 'usd' ? 0.01 : 1);
  if (lo >= hi) lo = hi / 10;
  return { lo, hi };
}
function _dcaBuildAssets() {
  const d = state.dca.d, groups = [];
  d.assets.forEach(a => { if (!groups.includes(a.group)) groups.push(a.group); });
  document.getElementById('dca-assets').innerHTML = groups.map(g => {
    const items = d.assets.filter(a => a.group === g).map(a =>
      `<button type="button" data-asset="${a.key}"${state.dca.picks.has(a.key) ? ' class="active"' : ''} title="${a.desc}">${a.label}</button>`).join('');
    return `<div class="dca-chip-group"><span class="dca-chip-lab">${g}</span>${items}</div>`;
  }).join('');
}
function _dcaBuildSweepFams() {
  const d = state.dca.d;
  document.getElementById('dca-sweep-fam').innerHTML = Object.entries(d.families)
    .filter(([, f]) => f.ret.length > 500)
    .map(([k, f]) => `<button type="button" data-fam="${k}"${k === state.dca.sweepFam ? ' class="active"' : ''}>${f.label}</button>`).join('');
}
function _dcaBuildRollAssets() {
  const sel = document.getElementById('dca-roll-asset');
  const picked = _dcaPicked();
  if (!picked.some(a => a.key === state.dca.rollAsset)) state.dca.rollAsset = picked[0].key;
  sel.innerHTML = picked.map(a => `<option value="${a.key}"${a.key === state.dca.rollAsset ? ' selected' : ''}>${a.label}</option>`).join('');
}
/** 현재 선택 종목·데이터소스로 가능한 [시작ISO, 종료ISO]. 선택 종목 중 가장 늦게 시작하는 쪽에 맞춘다. */
function _dcaSpan() {
  const d = state.dca.d, picked = _dcaPicked();
  if (!picked.length) return null;
  const lo = Math.max(...picked.map(_dcaStartIdx));
  return [d.dates[lo], d.dates[d.dates.length - 1]];
}
function _dcaBuildPeriods() {
  const d = state.dca.d, sp = _dcaSpan(); if (!sp) return;
  const btns = (d.presets || []).map(p => {
    const s = _dcaPresetStart(p, sp);
    if (!s || s >= sp[1]) return '';           // 선택 종목 데이터로 불가능한 프리셋은 숨김
    return `<button type="button" data-period="${p.key}"${p.key === state.dca.preset ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
  document.getElementById('dca-period').innerHTML = btns;
  // date 입력에 min/max 를 걸면 Chrome 에서 연도 키보드 입력이 깨진다 → JS 클램프로만 강제.
  ['dca-start', 'dca-end'].forEach(id => {
    const el = document.getElementById(id); if (el) { el.removeAttribute('min'); el.removeAttribute('max'); }
  });
}
function _dcaPresetStart(p, sp) {
  if (!p.start) return sp[0];                                  // 'max'
  if (/^-\d+y$/.test(p.start)) {                               // 상대(최근 N년)
    const y = parseInt(p.start.slice(1), 10);
    const dt = new Date(Date.parse(sp[1]) - y * 365.25 * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    return iso < sp[0] ? null : iso;
  }
  return p.start < sp[0] ? null : p.start;                      // 데이터보다 이른 프리셋은 불가
}
function _dcaApplyPreset(key) {
  const d = state.dca.d, sp = _dcaSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const s = p ? _dcaPresetStart(p, sp) : null;
  state.dca.preset = (p && s) ? key : 'max';
  state.dca.start = s || sp[0];
  state.dca.end = sp[1];
  _dcaSyncPeriodUI();
}
function _dcaClampRange() {
  const sp = _dcaSpan(); if (!sp) return;
  if (!state.dca.start || state.dca.start < sp[0]) state.dca.start = sp[0];
  if (!state.dca.end || state.dca.end > sp[1]) state.dca.end = sp[1];
  _dcaSyncPeriodUI();
}
function _dcaHighlightPeriod() {
  document.querySelectorAll('#dca-period button').forEach(b => b.classList.toggle('active', b.dataset.period === state.dca.preset));
}
function _dcaSyncPeriodUI() {
  _dcaHighlightPeriod();
  document.getElementById('dca-start').value = state.dca.start || '';
  document.getElementById('dca-end').value = state.dca.end || '';
  const sp = _dcaSpan();
  document.getElementById('dca-range').textContent = sp ? `선택 종목 공통 가용: ${sp[0]} ~ ${sp[1]}` : '';
}

/** 현재 기간의 마스터 인덱스 범위. 없으면 null. */
function _dcaRange() {
  const d = state.dca.d;
  return DCASIM.sliceRange(d.dates, state.dca.start, state.dca.end);
}
/**
 * 종목 하나의 시뮬 결과 {asset, sim, m, lump, lm, cmp}. 기간이 그 종목 가용구간과 안 겹치면 null.
 * 적립식과 **같은 총액을 첫 매수일에 한 번에** 넣은 거치식(일시불)도 같이 계산한다 —
 * 매수일·수수료·환전 규약이 완전히 같아 두 결과의 차이는 '언제 넣었는가'뿐이다.
 */
function _dcaRun(a, rng, monthly) {
  const d = state.dca.d;
  const lo = Math.max(rng[0], _dcaStartIdx(a)), hi = rng[1];
  if (hi - lo < 40) return null;                          // 두 달 미만이면 의미 없음
  const useFx = state.dca.ccy === 'krw';
  const ar = DCASIM.assetReturns(d, a, lo, hi, state.dca.source);
  const buy = DCASIM.monthFirstIndices(d.dates, lo, hi);
  const opt = { fee: d.fee, offset: lo, useFx, dpy: d.dpy };
  const rfCash = _dcaRfCash();
  // 비교 기준에 따라 적립식 회계가 갈린다:
  //   현금 이자 → cashGlide(t=0 에 총액 현금 보유), 실질 고정 → simulate(scale=CPI), 그 외 명목.
  //   거치식(lumpSum)은 어느 기준에서도 '같은 총액을 첫 달에' 그대로다(scale 을 내부에서 벗긴다).
  const sim = rfCash ? DCASIM.cashGlide(ar.ret, d.fx, buy, monthly, rfCash, opt)
    : DCASIM.simulate(ar.ret, d.fx, buy, monthly, Object.assign({}, opt, { scale: _dcaScale() }));
  const m = DCASIM.dcaMetrics(d.dates, sim);
  if (!m) return null;
  const lump = DCASIM.lumpSum(ar.ret, d.fx, buy, monthly, opt);
  const lm = DCASIM.dcaMetrics(d.dates, lump);
  return { asset: a, sim, m, lump, lm, cmp: DCASIM.compareDcaLump(m, lm), lo, hi };
}

function _dcaFull() {
  const d = state.dca.d, rng = _dcaRange();
  if (!rng) { setStatus(_L('선택한 기간에 데이터가 없습니다.', 'No data in the selected period.'), true); return; }
  setStatus('');
  const monthly = _dcaMonthly();
  state.dca.monthly = monthly;
  state.dca.runs = _dcaPicked().map(a => _dcaRun(a, rng, monthly)).filter(Boolean);
  _dcaRenderCards();
  _dcaRenderEquity();
  _dcaRenderTable();
  _dcaRenderValid();
  // 아래 세 패널(비교·민감도·레버리지 스윕·롤링)은 창을 수백 번 굴리거나 L 격자를 51번 도는
  // 무거운 계산이다. 첫 페인트 뒤로 미뤄 컨트롤 조작이 즉시 반응하게 하고, 연속 조작 시에는
  // 마지막 것만 계산한다(적립금 입력처럼 빠르게 바뀌는 값에서 특히 체감된다).
  clearTimeout(state.dca._heavyT);
  // 캐시가 비어 있으면(종목·기간·통화·데이터소스를 바꾼 직후) 창을 수백 번 굴리느라 1초 가까이
  // 걸린다 — 그동안 이전 값이 그대로 남아 있으면 오해를 부르므로 계산 중임을 밝힌다.
  if (!state.dca.sensCache.size) {
    document.getElementById('dca-sens-cards').innerHTML =
      _dcaCard(_L('계산 중…', 'Computing…'), '—', _L('같은 길이 창을 이력 전체에서 굴리고 있습니다', 'rolling same-length windows over the whole history'));
    document.getElementById('dca-sens-verdict').textContent = '';
  }
  state.dca._heavyT = setTimeout(_dcaHeavy, 0);
}

/** 무거운 패널 묶음 — _dcaFull 이 한 프레임 뒤로 미뤄 호출한다. */
function _dcaHeavy() {
  if (!state.dca || !state.dca.runs) return;
  _dcaRenderSensitivity();      // 창 길이(state.dca.sensYears)를 먼저 정한다 — 비교표가 그걸 쓴다
  _dcaRenderCompare();
  _dcaRenderSweep();
  _dcaRenderRoll();
}

function _dcaCcy() { return state.dca.ccy === 'usd' ? 'usd' : 'krw'; }
function _dcaMoney(v) { return _moneyCompact(v, _dcaCcy()); }
/**
 * 적립식÷거치식 성과비를 읽을 수 있게 표기.
 * 레버리지 종목은 거치식이 −99% 소각되기도 해 비가 수백~수만이 된다 — 그때 '+2303437%' 는
 * 숫자가 아니라 소음이라, 5배(±400%)를 넘으면 배수 표기로 바꾼다.
 */
function _dcaVs(ratio) {
  if (!isFinite(ratio)) return '—';
  if (ratio >= 5) return `${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(1)}${_L('배', '×')}`;
  if (ratio > 0 && ratio <= 0.2) return `1/${(1 / ratio) >= 100 ? Math.round(1 / ratio) : (1 / ratio).toFixed(1)}${_L('배', '×')}`;
  return fmtPct(ratio - 1);
}
function _dcaCard(l, v, s, cls) {
  return `<div class="ext-card${cls ? ' ' + cls : ''}"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${s || ''}</div></div>`;
}

/**
 * '총 납입원금' 카드의 보조문구 — 비교 기준마다 이 숫자의 뜻이 달라서 반드시 구분해 적는다.
 *   실질 고정: 지갑에서 나간 건 **명목** 합계지만, 거치식과 맞대는 건 **시작시점 실질 합계**다.
 *              두 숫자를 같이 보여주지 않으면 "적립식이 돈을 더 넣고 이겼다"는 오해가 생긴다.
 *   현금 이자: t=0 에 총액을 이미 갖고 있었다는 회계라 '납입'이 아니라 '보유'다.
 */
function _dcaPaidSub(m) {
  if (_dcaRealOn()) {
    return _L(`명목 합계 · 시작시점 가치로는 ${_dcaMoney(m.realCost)}`, `nominal total · ${_dcaMoney(m.realCost)} in start-date value`) +
      ` <span class="muted">(${m.months}${_L('개월', ' months')} × ${_dcaMoney(state.dca.monthly)})</span>`;
  }
  if (_dcaCashOn()) return _L(`t=0에 보유한 총액 · ${m.months}개월에 걸쳐 투입`, `total held at t=0 · invested over ${m.months} months`);
  return `${m.months}${_L('개월', ' months')} × ${_dcaMoney(state.dca.monthly)}`;
}

/**
 * 적립식 기준별 승자 카드(2026-12-02 — '최고 전략' 한눈에 보기를 적립식 시뮬레이터 ①~⑥ 서브탭으로 확장).
 * 적립식은 돈이 매달 들어와 CAGR·시간가중 낙폭으로 줄 세울 수 없다 → XIRR(금액가중) · 평가액 MDD · 원금 밑돈 최장 기간 ·
 * 넣은 돈 대비(최종 ÷ 납입)로. 넣은 총액이 같으면 넣은 돈 대비 대신 최종 평가액을 보여 준다.
 * anchorId 요소 바로 앞에 '<anchorId>-best' 칸을 만들어(없으면) 그린다. items = [{name, xirr, mdd, underDays, final, totalCost}].
 */
function _dcaBest(anchorId, items, o) {
  const anchor = document.getElementById(anchorId); if (!anchor || !window.BEST) return;
  let host = document.getElementById(anchorId + '-best');
  if (!host) {
    host = document.createElement('div'); host.id = anchorId + '-best'; host.className = 'dca-best';
    anchor.parentNode.insertBefore(host, anchor);
  }
  o = o || {};
  const ok = v => v != null && isFinite(v);
  const xs = (items || []).filter(it => it && it.name && ok(it.xirr));
  if (xs.length < 2) { host.innerHTML = ''; host.classList.add('hidden'); return; }
  host.classList.remove('hidden');
  const costs = xs.map(it => it.totalCost).filter(ok);
  const sameCost = costs.length === xs.length && Math.max(...costs) - Math.min(...costs) <= 0.01 * Math.max(...costs);
  const money = o.money || (v => v.toLocaleString());
  const yrs = d => (d / 252).toFixed(1) + _L('년', ' yrs');
  const C = [
    { k: 'xirr', icon: '💰', t: o.aftertax ? _L('최고 수익 (세후)', 'Best return (after tax)') : _L('최고 수익', 'Best return'), sub: o.aftertax ? _L('세후 XIRR · 금액가중 연수익률', 'after-tax XIRR · money-weighted annual return') : _L('XIRR · 금액가중 연수익률', 'XIRR · money-weighted annual return'), dir: 1, f: v => fmtPct(v) },
    { k: 'mdd', icon: '🛡️', t: _L('최소 낙폭', 'Smallest drawdown'), sub: _L('평가액 최대 낙폭 · 납입 포함 계좌 기준', 'max drawdown of value · account including contributions'), dir: 1, f: v => fmtPct(v) },
    { k: 'underDays', icon: '⏱️', t: _L('원금 손실 기간 최단', 'Shortest time below principal'), sub: _L('평가액이 납입원금을 밑돈 최장 연속 기간', 'longest stretch with value below contributions'), dir: -1, f: yrs },
    sameCost ? { k: 'final', icon: '🏦', t: _L('최종 평가액', 'Final value'), sub: o.aftertax ? _L('세후 · 넣은 총액은 같음', 'after tax · same total invested') : _L('넣은 총액은 같음', 'same total invested'), dir: 1, f: money }
             : { k: 'mult', icon: '🏦', t: _L('넣은 돈 대비', 'Per money invested'), sub: _L('최종 평가액 ÷ 납입원금 · 넣은 총액이 서로 다름', 'final value ÷ contributions · totals invested differ'), dir: 1, f: v => v.toFixed(2) + _L('배', '×') },
  ];
  const val = (n, k) => { const it = xs.find(x => x.name === n); if (!it) return null;
    const v = k === 'mult' ? (ok(it.final) && it.totalCost > 0 ? it.final / it.totalCost : null) : it[k]; return ok(v) ? v : null; };
  const W = window.BEST.winners(xs.map(it => it.name), C.map(c => ({ key: c.k, dir: c.dir })), val);
  const cards = W.map((w, i) => {
    const c = C[i]; if (!w.winner) return '';
    return `<div class="best-card" style="cursor:default"><div class="best-h"><span class="best-ic">${c.icon}</span>${c.t}</div>` +
      `<div class="best-name">${_esc(_tr(w.winner))}</div><div class="best-val">${c.f(w.value)}</div><div class="best-sub">${_esc(c.sub)}</div>` +
      (w.runner ? `<div class="best-sub">${_L('2등', 'Runner-up')} ${_esc(_tr(w.runner))} ${c.f(w.runnerValue)}</div>` : '') + '</div>';
  }).join('');
  const fr = window.BEST.efficientFrontier(xs.map(it => ({ name: it.name, risk: ok(it.mdd) ? Math.abs(it.mdd) : null, ret: it.xirr }))).set;
  const eff = xs.filter(it => fr.has(it.name)).map(it => `<strong>${_esc(_tr(it.name))}</strong>`);
  const sweep = xs.length >= 3 && W[0].winner && W.every(w => w.winner === W[0].winner);
  host.innerHTML = `<h3 class="dca-best-h">${_L('기준별 승자', 'Winners by criterion')} <span class="muted">(${_esc(_tr(o.scope || '지금 설정'))}${o.aftertax ? _L(' · 세후', ' · after tax') : ''})</span></h3>` +
    `<div class="best-cards">${cards}</div>` +
    `<p class="period-note">` + (sweep ? `<span class="best-both">🏅 <strong>${_esc(_tr(W[0].winner))}</strong> — ${_L('네 기준 모두 1등', 'first on all four criteria')}</span> ` : '') +
    _L(`XIRR·낙폭 <strong>효율선 위</strong>(다른 전략 하나나 두 전략 조합도 같은 낙폭에서 더 벌지 못함 — 적립식은 근사): `,
      `<strong>On the XIRR · drawdown efficiency line</strong> (no other strategy or mix of two earns more at the same drawdown — approximate for DCA): `) + (eff.join(' · ') || '—') +
    (xs.length < (items || []).length ? _L(' <span class="muted">· 값이 없는 줄은 뺐습니다.</span>', ' <span class="muted">· rows without values were left out.</span>') : '') +
    (o.note ? ` <span class="muted">${o.note}</span>` : '') + '</p>';
}

function _dcaRenderCards() {
  const runs = state.dca.runs || [];
  const el = document.getElementById('dca-cards');
  if (!runs.length) { el.innerHTML = ''; _dcaBest('dca-cards', []); return; }
  const best = runs.reduce((a, b) => (b.m.final > a.m.final ? b : a));
  const worst = runs.reduce((a, b) => (b.m.mdd < a.m.mdd ? b : a));
  const m = best.m, tick = _dcaTicker(best.asset);
  _dcaBest('dca-cards', runs.map(r => ({ name: _dcaTicker(r.asset), ...r.m })), { money: _dcaMoney, scope: _L('고른 종목 · 같은 기간 · 세전', 'selected assets · same period · pre-tax'),
    note: _L('종목마다 상장일이 다르면 기간도 다릅니다 — 위 기간 설정을 확인하세요.', 'assets listed on different dates cover different periods — check the period setting above.') });
  el.innerHTML =
    _dcaCard('총 납입원금', _dcaMoney(m.totalCost), _dcaPaidSub(m)) +
    (_dcaRealOn() ? _dcaCard('월 납입액 (물가 연동)',
      `${_dcaMoney(m.firstAmt)} → ${_dcaMoney(m.lastAmt)}`,
      _L(`첫 달 → 마지막 달 · 같은 구매력 기준 ${(m.lastAmt / m.firstAmt).toFixed(2)}배`, `first → last month · ${(m.lastAmt / m.firstAmt).toFixed(2)}× for the same purchasing power`)) : '') +
    _dcaCard(_L(`최고 성과 · ${tick}`, `Best result · ${tick}`), _dcaMoney(m.final), _L(`원금의 ${m.multiple.toFixed(1)}배`, `${m.multiple.toFixed(1)}× principal`)) +
    _dcaCard(`XIRR · ${tick}`, fmtPct(m.xirr), _L('금액가중 = 적립식의 진짜 수익률', 'money-weighted = the true return of DCA')) +
    (best.lm ? _dcaCard(_L(`거치식이었다면 · ${tick}`, `If lump sum · ${tick}`), _dcaMoney(best.lm.final),
      _L(`같은 총액을 첫 달에 → 적립식의 ${_dcaVs(1 / best.cmp.finalRatio)}`, `same total in month one → ${_dcaVs(1 / best.cmp.finalRatio)} vs DCA`)) : '') +
    _dcaCard(_L('평가액 최대낙폭', 'Max drawdown of value'), fmtPct(m.mdd), _L(`${tick} 기준`, `for ${tick}`) + (best.lm ? _L(` · 거치식 ${fmtPct(best.lm.mdd)}`, ` · lump sum ${fmtPct(best.lm.mdd)}`) : '')) +
    _dcaCard('최대 미실현손실', _dcaMoney(m.maxLoss), '평가액 − 납입원금 최솟값') +
    _dcaCard(_L('원금 하회 최장', 'Longest below principal'), `${(m.underDays / 252).toFixed(1)}${_L('년', ' yrs')}`, _L(`${m.underDays}거래일 연속 손실 상태`, `${m.underDays} trading days in a row at a loss`)) +
    _dcaCard(_L('낙폭이 가장 컸던 종목', 'Asset with the biggest drawdown'), _dcaTicker(worst.asset), _L(`평가액 MDD ${fmtPct(worst.m.mdd)}`, `value MDD ${fmtPct(worst.m.mdd)}`));
}

function _dcaRenderEquity() {
  const d = state.dca.d, runs = state.dca.runs || [];
  if (!runs.length) { Plotly.purge('dca-equity'); return; }
  const ccy = _dcaCcy(), hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const traces = [];
  // 납입원금 계단선은 **시작이 같은** 종목끼리 동일(같은 금액·같은 매수일) → 가장 긴 것 하나만 그린다.
  // 종목마다 상장일이 달라 시작이 갈릴 수 있고, 실질 모드에서는 재기준화 시점까지 달라진다 —
  // 그때 이 선은 '가장 긴 종목의 납입선'이므로 이름에 그 종목을 밝혀 오독을 막는다.
  const ref = runs.reduce((a, b) => (b.sim.cost.length > a.sim.cost.length ? b : a));
  const mixedStart = runs.some(r => r.lo !== ref.lo);
  const rIdx = DCASIM.downsampleIdx(ref.sim.cost.length, 1200);
  traces.push({
    type: 'scatter', mode: 'lines',
    name: '납입 누계(원금)' + (mixedStart ? ` · ${_dcaTicker(ref.asset)} 기준` : ''),
    x: rIdx.map(i => d.dates[ref.lo + i]), y: rIdx.map(i => ref.sim.cost[i]),
    line: { width: 1.6, color: DCA_COL.cost, dash: 'dot' }, hovertemplate: hov + '<extra>납입 누계</extra>',
  });
  const showLump = state.dca.lump !== 'off';
  runs.forEach((r, k) => {
    const idx = DCASIM.downsampleIdx(r.sim.equity.length, 1200);
    traces.push({
      type: 'scatter', mode: 'lines', name: r.asset.label,
      x: idx.map(i => d.dates[r.lo + i]), y: idx.map(i => r.sim.equity[i]),
      line: { width: 1.7, color: PALETTE[k % PALETTE.length] },
      hovertemplate: hov + '<extra>' + r.asset.label + '</extra>',
    });
    // 거치식(같은 총액을 첫 달에 한 번에) — 같은 색 점선. 시작부터 전액이 노출되므로
    // 초반엔 늘 위에 있고, 폭락 구간에서 적립식보다 훨씬 깊게 파인다.
    if (showLump && r.lump) traces.push({
      type: 'scatter', mode: 'lines', name: _tr(r.asset.label) + _L(' 거치식', ' lump sum'),
      x: idx.map(i => d.dates[r.lo + i]), y: idx.map(i => r.lump.equity[i]),
      line: { width: 1.2, color: PALETTE[k % PALETTE.length], dash: 'dash' }, opacity: 0.75,
      hovertemplate: hov + '<extra>' + _tr(r.asset.label) + _L(' 거치식', ' lump sum') + '</extra>',
    });
  });
  // 실질 모드에서는 '매달 X' 가 사실이 아니다(물가만큼 증액) → 첫 달 기준임을 제목에 밝힌다.
  const amtTxt = _dcaRealOn()
    ? `첫 달 ${_dcaMoney(state.dca.monthly)}~ (물가 연동)`
    : `매달 ${_dcaMoney(state.dca.monthly)}`;
  const layout = baseLayout(showLump
    ? `평가액 vs 납입원금 — ${amtTxt} (실선=적립식 · 점선=거치식)`
    : `적립식 평가액 vs 납입원금 — ${amtTxt}`,
    ccy === 'usd' ? '평가액 ($, 로그축)' : '평가액 (원, 로그축)');
  // 1x(수배)와 3x(수백배)를 한 축에 놓으려면 로그가 필수 — 선형이면 1x 곡선이 바닥에 붙어 안 보인다.
  layout.yaxis.type = 'log';
  const rg = _dcaLogRange([].concat(...traces.map(t => t.y)), ccy);
  if (rg) {
    layout.yaxis.range = [Math.log10(rg.lo), Math.log10(rg.hi * 1.3)];
    const tk = _dcaMoneyTicks(rg.lo, rg.hi, ccy);
    if (tk) Object.assign(layout.yaxis, tk);   // Plotly 기본 SI 접두사(1G) → 만/억/조 표기
  }
  Plotly.react('dca-equity', traces, layout, PLOTCFG);
}

function _dcaRenderTable() {
  const runs = state.dca.runs || [];
  const t = document.getElementById('dca-table');
  if (!runs.length) { t.innerHTML = ''; return; }
  const head = ['종목', '기간', '납입원금', '최종 평가액', '배수', 'XIRR', '평가 MDD',
    '최대 미실현손실', '원금하회 최장', '평균단가 이득', '최근5년 비중', '거치식 대비'];
  const sorted = [...runs].sort((a, b) => b.m.final - a.m.final);
  const rows = sorted.map((r, k) => {
    const m = r.m, sw = `<span class="swatch" style="background:${PALETTE[runs.indexOf(r) % PALETTE.length]}"></span>`;
    // 거치식 대비 = 적립식 최종 ÷ 거치식 최종 − 1 (양수면 나눠 넣은 쪽이 이겼다)
    const cells = [
      `<td data-label="${head[0]}">${sw}${r.asset.label}</td>`,
      `<td class="muted" data-label="${head[1]}">${m.start}~${m.end}</td>`,
      `<td data-label="${head[2]}">${_dcaMoney(m.totalCost)}</td>`,
      `<td data-label="${head[3]}"><strong>${_dcaMoney(m.final)}</strong></td>`,
      `<td data-label="${head[4]}">${m.multiple.toFixed(2)}배</td>`,
      `<td data-label="${head[5]}">${fmtPct(m.xirr)}</td>`,
      `<td data-label="${head[6]}">${fmtPct(m.mdd)}</td>`,
      `<td data-label="${head[7]}">${_dcaMoney(m.maxLoss)}</td>`,
      `<td data-label="${head[8]}">${(m.underDays / 252).toFixed(1)}년</td>`,
      `<td data-label="${head[9]}">${fmtPct(m.cheapness)}</td>`,
      `<td data-label="${head[10]}">${fmtPct(m.last5yShare)}</td>`,
      r.cmp ? `<td class="${r.cmp.dcaWins ? 'pos' : 'neg'}" data-label="${head[11]}">${_dcaVs(r.cmp.finalRatio)}</td>`
        : `<td data-label="${head[11]}">—</td>`,
    ];
    return `<tr>${cells.join('')}</tr>`;
  }).join('');
  t.innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;
  document.getElementById('dca-table-note').innerHTML = IS_EN
    ? '<strong>Multiple</strong> is how many times total contributions the result is, and <strong>XIRR</strong> is the annual return reflecting how long each contribution actually worked — ' +
      'a big multiple in DCA comes from investing for a long time, not from a correspondingly high return. ' +
      '<strong>Average-cost gain</strong> is (simple average price on buy dates ÷ actual average cost − 1); positive means splitting the buys bought cheaper than average. ' +
      '<strong>Last-5-yr share</strong> is the share of total contributions made in the last 5 years — the bigger it is, the more the result depends on recent markets. ' +
      '<strong>Vs lump sum</strong> is the final-value difference (%) versus putting the same total in at once in the first month; negative means lump sum did better over that period — see the panel below.' +
      (_dcaRealOn()
        ? ' <strong>The basis is now fixed in real terms</strong>, so <strong>contributions are the nominal total</strong> — later contributions grew with inflation to keep the same purchasing power. ' +
          'What is matched against the lump sum is not this amount but <strong>the total converted to start-date value</strong>; the comparison panel below shows both numbers.'
        : '')
    : '<strong>배수</strong>는 총 납입원금 대비 몇 배인지이고, <strong>XIRR</strong>은 각 납입액이 실제로 일한 기간을 반영한 연수익률입니다 — ' +
    '적립식에서 배수가 커 보이는 건 오래 넣었기 때문이지 수익률이 그만큼 높아서가 아닙니다. ' +
    '<strong>평균단가 이득</strong>은 (매수일 단순평균가 ÷ 실제 평균매수단가 − 1)로, 양수면 분할매수 덕에 평균보다 싸게 담았다는 뜻입니다. ' +
    '<strong>최근5년 비중</strong>은 총 납입원금 중 최근 5년치가 차지하는 비율 — 이게 클수록 결과가 최근 시황에 좌우됩니다. ' +
    '<strong>거치식 대비</strong>는 같은 총액을 첫 달에 한 번에 넣었을 때와의 최종 평가액 차이(%)로, 음수면 그 기간엔 거치식이 유리했다는 뜻입니다 — 아래 패널에서 자세히 봅니다.' +
    (_dcaRealOn()
      ? ' <strong>지금은 실질 고정 기준</strong>이라 <strong>납입원금은 명목 합계</strong>입니다 — 매달 같은 구매력을 넣느라 후반 납입액이 물가만큼 커졌기 때문입니다. ' +
        '거치식과 맞대는 값은 이 금액이 아니라 <strong>시작 시점 가치로 환산한 합계</strong>이고, 아래 비교 패널에 두 숫자를 같이 적어 두었습니다.'
      : '');
}

// ── 시작 시점 민감도 ─────────────────────────────────────────────────────────
// "적립식이 거치식을 이겼다"는 (시작, 종료) 한 쌍의 결과 = 추첨 한 번이다. 선택 기간의 **길이만**
// 유지하고 시작 월을 밀며 같은 비교를 이력 전체에서 반복해 승률·분포·현재 구간의 백분위를 낸다.
/** 선택 기간의 길이(년) = 민감도 창 길이. */
function _dcaWinYears() {
  const s = Date.parse(state.dca.start), e = Date.parse(state.dca.end);
  return (e - s) / 86400000 / 365.25;
}
/**
 * 한 종목의 롤링 창 표본. monthly 는 성과비·승률을 바꾸지 않으므로(둘 다 선형) **1 로 고정** —
 * 덕분에 적립금을 바꿔도 캐시가 그대로 재사용된다. 창이 200개를 넘으면 시작 월을 건너뛴다
 * (분포 추정에는 충분하고, 컨트롤을 만질 때마다 수백 ms 를 쓰지 않기 위해).
 * 범위는 **그 종목의 가용 이력 전체** — 선택 구간 안에서만 굴리면 표본이 몇 개 안 남는다.
 */
function _dcaSens(a, years) {
  if (!(years > 0.5)) return null;
  const d = state.dca.d;
  const lo = _dcaStartIdx(a), hi = d.dates.length - 1;
  const key = `${a.key}|${state.dca.source}|${state.dca.ccy}|${state.dca.basis}|${years.toFixed(4)}`;
  if (state.dca.sensCache.has(key)) return state.dca.sensCache.get(key);
  const usable = DCASIM.monthFirstIndices(d.dates, lo, hi).length - Math.round(years * 12);
  let res = null;
  if (usable >= 8) {                       // 이보다 적으면 '분포'라고 부를 수 없다
    // 창이 겹치면 표본끼리 강하게 자기상관이라 개수를 늘려도 정보가 거의 안 늘어난다.
    // 120개면 승률 표준오차가 ±4.5%p 수준이고, 대신 컨트롤 조작이 즉각 반응한다.
    const step = usable > 120 ? Math.ceil(usable / 120) : 1;
    const ar = DCASIM.assetReturns(d, a, lo, hi, state.dca.source);
    const rows = DCASIM.rollingStarts(d.dates, ar.ret, d.fx, lo, hi, years, 1,
      { fee: d.fee, useFx: state.dca.ccy === 'krw', step, dpy: d.dpy,
        rfCash: _dcaRfCash(), scale: _dcaScale() });
    if (rows.length >= 8) res = { rows, step, years, from: d.dates[lo], to: d.dates[hi] };
  }
  return _dcaCachePut(state.dca.sensCache, key, res);
}
/**
 * 민감도 창 길이 — 선택 기간의 길이를 우선하되, 이력이 짧아 표본을 못 만들면(예: '최장' 프리셋은
 * 창 길이 = 이력 길이라 창이 하나뿐) 더 짧은 표준 창으로 내려간다. 내려갔다는 사실은 화면에 밝힌다.
 */
const DCA_SENS_LADDER = [30, 25, 20, 15, 10, 7, 5, 3];
function _dcaSensYears(a) {
  const want = _dcaWinYears();
  if (_dcaSens(a, want)) return { years: want, fallback: false };
  for (const y of DCA_SENS_LADDER) {
    if (y < want && _dcaSens(a, y)) return { years: y, fallback: true };
  }
  return null;
}
/** 캐시된 표본 + 현재 구간의 성과비 → 요약(백분위 포함). currentRatio 는 캐시하지 않는다. */
function _dcaSensSummary(a, years, currentRatio) {
  const s = _dcaSens(a, years);
  if (!s) return null;
  const sum = DCASIM.sensitivitySummary(s.rows, currentRatio);
  return sum ? Object.assign({}, sum, { step: s.step, years: s.years, from: s.from, to: s.to }) : null;
}
function _dcaStepLabel(step) { return step <= 1 ? _L('매월', 'monthly') : _L(`${step}개월마다`, `every ${step} months`); }
/**
 * 캐시 저장 — 날짜를 드래그하면 키(창 길이)가 계속 새로 생겨 무한히 쌓일 수 있어 상한을 둔다.
 * 넘으면 통째로 비운다(LRU 를 쓸 만큼 재계산이 비싸지 않고, 최근 키는 곧 다시 채워진다).
 */
function _dcaCachePut(map, key, val) {
  if (map.size > 60) map.clear();
  map.set(key, val);
  return val;
}

function _dcaRenderSensitivity() {
  const runs = (state.dca.runs || []).filter(r => r.cmp);
  const cards = document.getElementById('dca-sens-cards');
  const verdict = document.getElementById('dca-sens-verdict');
  if (!runs.length) { cards.innerHTML = ''; verdict.textContent = ''; return; }
  const best = runs.reduce((a, b) => (b.m.final > a.m.final ? b : a));
  const tick = _dcaTicker(best.asset);
  const pick = _dcaSensYears(best.asset);
  const s = pick ? _dcaSensSummary(best.asset, pick.years, best.cmp.finalRatio) : null;
  if (!s) {
    cards.innerHTML = _dcaCard(_L('표본 부족', 'Not enough samples'), '—',
      _L(`${tick} 이력(${state.dca.d.dates[_dcaStartIdx(best.asset)]}~)으로는 창을 8개 이상 만들 수 없습니다 — 기간을 줄이거나 이력이 긴 종목을 고르세요.`,
        `${tick}’s history (${state.dca.d.dates[_dcaStartIdx(best.asset)]}~) cannot make 8 or more windows — shorten the period or pick an asset with a longer history.`));
    verdict.textContent = '';
    state.dca.sensYears = null;
    return;
  }
  const years = pick.years;
  state.dca.sensYears = years;                  // 비교표의 승률 열이 같은 창 길이를 쓰도록
  const top = (1 - s.currentPct) * 100;         // 적립식에 유리한 쪽에서 몇 % 안에 드는가
  // 0%/100% 는 '상위 0%' 처럼 읽히면 이상하다 — 표본 최상단/최하단이라는 뜻으로 바꿔 적는다
  const topTxt = top < 0.5 ? _L('표본 최상위', 'the very top of the sample') : (top > 99.5 ? _L('표본 최하위', 'the very bottom of the sample') : _L(`상위 ${top.toFixed(0)}%`, `top ${top.toFixed(0)}%`));
  const fb = pick.fallback
    ? _L(` <span class="muted">(선택 기간 ${_dcaWinYears().toFixed(1)}년은 이력이 짧아 ${years}년 창으로 대체)</span>`,
      ` <span class="muted">(the selected ${_dcaWinYears().toFixed(1)} yrs is too long for the history, so ${years}-yr windows are used)</span>`) : '';
  cards.innerHTML =
    _dcaCard(_L(`적립식 승률 · ${tick}`, `DCA win rate · ${tick}`), `${(s.winRate * 100).toFixed(1)}%`,
      _L(`${years.toFixed(1)}년 창 ${s.n}개 중 ${s.wins}개 · ${_dcaStepLabel(s.step)} 시작 · ${s.from}~${s.to}`,
        `${s.wins} of ${s.n} ${years.toFixed(1)}-yr windows · starting ${_dcaStepLabel(s.step)} · ${s.from}~${s.to}`)) +
    _dcaCard(_L('거치식 대비 (p10~p90)', 'Vs lump sum (p10~p90)'), `${_dcaVs(s.ratioP10)} ~ ${_dcaVs(s.ratioP90)}`,
      _L(`중앙값 ${_dcaVs(s.ratioP50)} · 최악 ${_dcaVs(s.ratioMin)} · 최고 ${_dcaVs(s.ratioMax)}`, `median ${_dcaVs(s.ratioP50)} · worst ${_dcaVs(s.ratioMin)} · best ${_dcaVs(s.ratioMax)}`)) +
    _dcaCard(_L('지금 고른 구간의 위치', 'Where the selected period sits'), topTxt,
      _L(`이 구간은 거치식 대비 ${_dcaVs(best.cmp.finalRatio)} — 창 ${s.n}개 중 적립식에 유리한 쪽 기준`, `this period is ${_dcaVs(best.cmp.finalRatio)} vs lump sum — ranked from the DCA-favorable side among ${s.n} windows`)) +
    (isFinite(s.corrFirstYear) ? _dcaCard(_L('초기 하락과의 관계', 'Link to an early decline'), s.corrFirstYear.toFixed(2),
      _L('시작 후 1년 손익과 거치식 대비 성과의 상관 — 음수면 “초기 하락이 클수록 적립식이 유리”', 'correlation of the first-year gain/loss with performance vs lump sum — negative means “the bigger the early decline, the better for DCA”')
      + (isFinite(s.negFirstYearShare) ? _L(` · 적립식이 이긴 창의 ${(s.negFirstYearShare * 100).toFixed(0)}%는 첫 해가 마이너스`, ` · in ${(s.negFirstYearShare * 100).toFixed(0)}% of DCA-winning windows the first year was negative`) : '')) : '');

  const wonHere = best.cmp.dcaWins;
  if (IS_EN) {
    verdict.innerHTML = `📌 In the period above <strong>${wonHere ? 'DCA' : 'lump sum'} won</strong>, but ` +
      `widening to <strong>${s.n}</strong> windows of the same length (${years.toFixed(1)} yrs)${fb}, DCA won ` +
      `<strong>${(s.winRate * 100).toFixed(1)}%</strong> of the time, with a median of <strong>${_dcaVs(s.ratioP50)}</strong> vs lump sum. ` +
      `The selected period sits in <strong>${topTxt} for DCA</strong> in that distribution — ` +
      (top <= 25 ? `<strong>on the favorable side</strong>; moving the start date a little could weaken the conclusion.`
        : top >= 75 ? `<strong>on the unfavorable side</strong>; moving the start date, DCA does better in many periods.`
          : `<strong>an ordinary position</strong>; this period’s conclusion does not lean on luck.`) +
      (isFinite(s.corrFirstYear)
        ? ` Winning or losing is structure, not luck — the correlation of the first-year gain/loss with performance vs lump sum is <strong>${s.corrFirstYear.toFixed(2)}</strong>` +
          (isFinite(s.negFirstYearShare)
            ? `, and in <strong>${(s.negFirstYearShare * 100).toFixed(0)}%</strong> of DCA-winning windows the first year was negative. ` +
              `<strong>DCA wins when it starts at a peak</strong> — the problem is that nobody can know that in advance.`
            : ` — no window in this sample was won by DCA, so that condition cannot be checked.`)
        : '');
    return;
  }
  verdict.innerHTML = `📌 위 구간에서는 <strong>${wonHere ? '적립식' : '거치식'}이 이겼지만</strong>, ` +
    `같은 길이(${years.toFixed(1)}년) 창 <strong>${s.n}개</strong>${fb}로 넓혀 보면 적립식이 이긴 건 ` +
    `<strong>${(s.winRate * 100).toFixed(1)}%</strong>이고 거치식 대비 중앙값은 <strong>${_dcaVs(s.ratioP50)}</strong>입니다. ` +
    `지금 고른 구간은 그 분포에서 <strong>적립식에 ${topTxt}</strong>로 ` +
    (top <= 25 ? `<strong>유리한 편</strong>에 속합니다 — 시작 시점을 조금만 옮기면 결론이 약해질 수 있습니다.`
      : top >= 75 ? `<strong>불리한 편</strong>에 속합니다 — 시작 시점을 옮기면 적립식이 더 나은 구간이 많습니다.`
        : `<strong>평범한 위치</strong>입니다 — 이 구간의 결론이 특별히 운에 기댄 건 아닙니다.`) +
    (isFinite(s.corrFirstYear)
      ? ` 승패는 운이 아니라 구조입니다 — 시작 후 1년 손익과 거치식 대비 성과의 상관이 <strong>${s.corrFirstYear.toFixed(2)}</strong>입니다` +
        (isFinite(s.negFirstYearShare)
          ? `, 적립식이 이긴 창의 <strong>${(s.negFirstYearShare * 100).toFixed(0)}%</strong>는 시작 후 1년이 마이너스였습니다. ` +
            `<strong>고점에서 시작할 때 적립식이 이깁니다</strong> — 문제는 그걸 미리 알 수 없다는 것입니다.`
          : ` — 이 표본에서는 적립식이 이긴 창이 없어 그 조건을 확인할 수 없습니다.`)
      : '');
}

// ── 적립식 vs 거치식(일시불) ─────────────────────────────────────────────────
// 같은 기간·같은 총액을 '매달 나눠' 넣었을 때와 '첫 달에 한 번에' 넣었을 때의 대조.
// 계산은 _dcaRun 이 이미 해 뒀다(DCASIM.lumpSum = simulate 재사용이라 규약 동일).
function _dcaRenderCompare() {
  const runs = (state.dca.runs || []).filter(r => r.lm && r.cmp);
  const cards = document.getElementById('dca-cmp-cards');
  const table = document.getElementById('dca-cmp-table');
  const verdict = document.getElementById('dca-cmp-verdict');
  if (!runs.length) { cards.innerHTML = ''; table.innerHTML = ''; verdict.textContent = ''; Plotly.purge('dca-cmp'); return; }

  const wins = runs.filter(r => r.cmp.dcaWins).length;
  const best = runs.reduce((a, b) => (b.m.final > a.m.final ? b : a));   // 적립식 최종 1등 = 대표 종목
  const tick = _dcaTicker(best.asset);
  // 성과비는 **중앙값**으로 — 거치식이 −99% 소각된 종목(레버리지) 하나가 평균을 수천 배로 끌어올린다.
  const ratios = runs.map(r => r.cmp.finalRatio).filter(isFinite).sort((a, b) => a - b);
  const medRatio = ratios.length ? (ratios.length % 2 ? ratios[(ratios.length - 1) / 2]
    : 0.5 * (ratios[ratios.length / 2 - 1] + ratios[ratios.length / 2])) : NaN;
  // 실질 고정에서는 적립식의 **명목** 납입이 거치식 투입액보다 크다(물가만큼 증액되므로).
  // 같은 것은 '시작 시점 가치'다 — 라벨을 '양쪽 동일'로 두면 명백히 틀린 말이 되므로 갈라 적는다.
  const realOn = _dcaRealOn();
  cards.innerHTML =
    (realOn
      ? _dcaCard(_L('총 투자원금(시작시점 가치 동일)', 'Total invested (same start-date value)'), _dcaMoney(best.m.realCost),
        _L(`적립식 명목 납입 ${_dcaMoney(best.m.totalCost)} = 시작시점 ${_dcaMoney(best.m.realCost)} = 거치식 1회 납입액`,
          `DCA nominal contributions ${_dcaMoney(best.m.totalCost)} = ${_dcaMoney(best.m.realCost)} at start = the lump-sum one-off amount`))
      : _dcaCard(_L('총 투자원금(양쪽 동일)', 'Total invested (same for both)'), _dcaMoney(best.m.totalCost),
        _dcaCashOn()
          ? _L(`t=0 에 이 금액을 보유 — 적립식은 매달 ${_dcaMoney(state.dca.monthly)}씩 꺼내 사고 잔액은 이자`, `this amount held at t=0 — DCA takes out ${_dcaMoney(state.dca.monthly)} a month to buy and the rest earns interest`)
          : _L(`적립식 ${best.m.months}개월 × ${_dcaMoney(state.dca.monthly)} = 거치식 1회 납입액`, `DCA ${best.m.months} months × ${_dcaMoney(state.dca.monthly)} = the lump-sum one-off amount`))) +
    _dcaCard(_L(`적립식${_dcaCashOn() ? '(총 부)' : ''} · ${tick}`, `DCA${_dcaCashOn() ? ' (total wealth)' : ''} · ${tick}`), _dcaMoney(best.m.final),
      `${_dcaCashOn() ? 'CAGR' : 'XIRR'} ${fmtPct(best.m.xirr)} · MDD ${fmtPct(best.m.mdd)}`) +
    _dcaCard(_L(`거치식 · ${tick}`, `Lump sum · ${tick}`), _dcaMoney(best.lm.final), `CAGR ${fmtPct(best.lm.xirr)} · MDD ${fmtPct(best.lm.mdd)}`) +
    _dcaCard(_L(`차이 · ${tick}`, `Difference · ${tick}`), _dcaMoney(Math.abs(best.cmp.finalGap)),
      best.cmp.dcaWins ? _L('적립식이 더 많다', 'DCA ends higher') : _L('거치식이 더 많다', 'lump sum ends higher')) +
    _dcaCard(_L('적립식이 이긴 종목', 'Assets where DCA won'), `${wins} / ${runs.length}`, _L('최종 평가액 기준', 'by final value')) +
    // 아래 민감도 절의 '거치식 대비 중앙값'은 **창** 분포의 중앙값이다. 이건 **선택 종목** 간 중앙값 —
    // 같은 이름을 쓰면 두 숫자가 달라 보여 혼동되므로 모집단을 라벨에 박아 둔다.
    _dcaCard(_L('종목별 거치식 대비 중앙값', 'Median vs lump sum across assets'), _dcaVs(medRatio), _L(`선택 종목 ${runs.length}개 기준 · 음수면 거치식이 유리했던 기간`, `across ${runs.length} selected assets · negative = lump sum did better`));

  // 종목별 최종 평가액을 두 방식 나란히. 로그축이 필수 — 레버리지 종목의 거치식은 −99% 소각되기도
  // 해서 선형축이면 1x 막대가 보이지 않는다(비율 막대 하나로 그리면 그 이상치가 전부를 뭉갠다).
  const sorted = [...runs].sort((a, b) => b.m.final - a.m.final);
  const ys = sorted.map(r => _dcaTicker(r.asset));
  const ccy = _dcaCcy(), hovB = ccy === 'usd' ? '$%{x:,.0f}' : '%{x:,.0f}원';
  const bar = [
    { type: 'bar', orientation: 'h', name: '적립식', x: sorted.map(r => r.m.final), y: ys,
      marker: { color: DCA_COL.dca }, text: sorted.map(r => _dcaMoney(r.m.final)),
      textposition: 'auto', hovertemplate: hovB + '<extra>%{y} 적립식</extra>' },
    { type: 'bar', orientation: 'h', name: '거치식(일시불)', x: sorted.map(r => r.lm.final), y: ys,
      marker: { color: DCA_COL.lump }, text: sorted.map(r => _dcaMoney(r.lm.final)),
      textposition: 'auto', hovertemplate: hovB + '<extra>%{y} 거치식</extra>' },
  ];
  const bl = baseLayout(realOn
    ? `같은 구매력(시작시점 ${_dcaMoney(best.m.realCost)})의 최종 평가액 — 적립식 vs 거치식`
    : _L(`같은 총액(${_dcaMoney(best.m.totalCost)})의 최종 평가액 — 적립식 vs 거치식`, `Final value for the same total (${_dcaMoney(best.m.totalCost)}) — DCA vs lump sum`), '');
  const bMuted = cssVar('--chart-muted');
  bl.barmode = 'group';
  bl.xaxis = { type: 'log', title: { text: _L(`최종 평가액 (${ccy === 'usd' ? '$' : '원'}, 로그축)`, `Final value (${ccy === 'usd' ? '$' : '₩'}, log axis)`), font: { color: bMuted } },
    gridcolor: cssVar('--chart-grid'), linecolor: cssVar('--chart-grid'),
    tickfont: { color: bMuted }, automargin: true };
  bl.yaxis = { automargin: true, tickfont: { color: bMuted }, gridcolor: 'rgba(0,0,0,0)' };
  let blo = Infinity, bhi = -Infinity;
  bar.forEach(t => t.x.forEach(v => { if (v > 0) { if (v < blo) blo = v; if (v > bhi) bhi = v; } }));
  const btk = _dcaMoneyTicks(blo, bhi, ccy);
  if (btk) Object.assign(bl.xaxis, btk);
  bl.hovermode = 'closest';
  Plotly.react('dca-cmp', bar, bl, PLOTCFG);

  const head = ['종목', realOn ? '투자원금(명목/시작시점)' : _L('총 투자원금', 'Total invested'), '적립식 최종', '거치식 최종', '차이', '적립식 XIRR',
    '거치식 CAGR', '적립식 MDD', '거치식 MDD', '적립식 원금하회', '거치식 원금하회',
    '승자(총액)', '승자(연율)', '적립식 승률'];
  // 승패를 두 기준으로 나눠 적는다 — 명목 모드에서는 총액으로 거치식이 이기고 연율(XIRR)로는
  // 적립식이 이기는 일이 흔하다(적립식 돈은 평균적으로 절반의 기간만 일하므로). 현금 모드에서는
  // 적립식도 현금흐름이 1건이 되어 두 기준이 반드시 일치한다.
  const cashOn = _dcaCashOn();
  // 승률 = 같은 길이 창을 이력 전체에서 굴렸을 때 적립식이 이긴 비율(이 구간 승패는 표본 1개).
  // 창 길이는 아래 민감도 절이 대표 종목으로 정한 값을 그대로 써 종목 간 비교가 성립하게 한다.
  const winYears = state.dca.sensYears || _dcaWinYears();
  const rows = [...runs].sort((a, b) => b.m.final - a.m.final).map(r => {
    const c = r.cmp, sw = `<span class="swatch" style="background:${PALETTE[state.dca.runs.indexOf(r) % PALETTE.length]}"></span>`;
    const cells = [
      `<td data-label="${head[0]}">${sw}${r.asset.label}</td>`,
      `<td data-label="${head[1]}">${_dcaMoney(r.m.totalCost)}` +
        (realOn ? ` <span class="muted">/ ${_dcaMoney(r.m.realCost)}</span>` : '') + '</td>',
      `<td data-label="${head[2]}"${c.dcaWins ? ' class="pos"' : ''}><strong>${_dcaMoney(r.m.final)}</strong></td>`,
      `<td data-label="${head[3]}"${c.dcaWins ? '' : ' class="pos"'}><strong>${_dcaMoney(r.lm.final)}</strong></td>`,
      `<td data-label="${head[4]}" class="${c.dcaWins ? 'pos' : 'neg'}">${_dcaVs(c.finalRatio)}</td>`,
      `<td data-label="${head[5]}">${fmtPct(r.m.xirr)}</td>`,
      `<td data-label="${head[6]}">${fmtPct(r.lm.xirr)}</td>`,
      `<td data-label="${head[7]}">${fmtPct(r.m.mdd)}</td>`,
      `<td data-label="${head[8]}">${fmtPct(r.lm.mdd)}</td>`,
      `<td data-label="${head[9]}">${(r.m.underDays / 252).toFixed(1)}년</td>`,
      `<td data-label="${head[10]}">${(r.lm.underDays / 252).toFixed(1)}년</td>`,
      `<td data-label="${head[11]}">${c.dcaWins ? _L('적립식', 'DCA') : _L('거치식', 'Lump sum')}</td>`,
      (() => {
        const dcaRate = r.m.xirr > r.lm.xirr;
        const same = dcaRate === c.dcaWins;
        return `<td data-label="${head[12]}"${same ? '' : ' class="neg"'}>${dcaRate ? _L('적립식', 'DCA') : _L('거치식', 'Lump sum')}` +
          (same ? '' : _L(' <span class="muted">(총액과 반대)</span>', ' <span class="muted">(opposite of total)</span>')) + '</td>';
      })(),
      (() => {
        const sw2 = _dcaSensSummary(r.asset, winYears, c.finalRatio);
        return sw2
          ? `<td data-label="${head[13]}">${(sw2.winRate * 100).toFixed(0)}% <span class="muted">(${sw2.n}${_L('창', ' windows')})</span></td>`
          : `<td data-label="${head[13]}" class="muted">${_L('표본부족', 'too few')}</td>`;
      })(),
    ];
    return `<tr>${cells.join('')}</tr>`;
  }).join('');
  table.innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;

  // 판정문 — 승패만 말하지 않고 '왜'와 '무엇을 대가로'까지.
  const b = best, c = b.cmp;
  const mddWorse = b.lm.mdd < b.m.mdd;      // 거치식 낙폭이 더 깊었나
  if (IS_EN) {
    verdict.innerHTML = `📌 Over <strong>${state.dca.start} ~ ${state.dca.end}</strong>, ` +
      `putting a total of <strong>${_dcaMoney(b.m.totalCost)}</strong> into <strong>${_esc(_tr(b.asset.label))}</strong> — ` +
      `DCA split monthly ends at <strong>${_dcaMoney(b.m.final)}</strong>, lump sum invested at once in month one at <strong>${_dcaMoney(b.lm.final)}</strong>. ` +
      (c.dcaWins
        ? `<strong>DCA leads by ${_dcaVs(c.finalRatio)}</strong> — the market fell hard right after the start, so later contributions bought cheap. ` +
          `This result mostly happens <strong>when the start was a peak</strong>.`
        : `<strong>Lump sum leads by ${_dcaVs(1 / c.finalRatio)}</strong> — markets rise on more days than they fall, so ` +
          `<strong>more time in the market</strong> paid off. DCA’s last contribution works for only one month.`) +
      ` Drawdown of value, though, was DCA <strong>${fmtPct(b.m.mdd)}</strong> vs lump sum <strong>${fmtPct(b.lm.mdd)}</strong>` +
      (mddWorse ? ` — <strong>lump sum dug deeper</strong> (fully exposed from day one).`
        : ` — here DCA fell deeper (the value that grew in the later years met a crash).`) +
      ` And this comparison assumes <strong>you had the lump sum from the start</strong> — if you only have monthly income, DCA is the only choice.` +
      (_dcaCashOn()
        ? ` <strong>This result includes interest on uninvested cash</strong> — holding the total at t=0, taking out each buy, with the rest earning ` +
          `${state.dca.ccy === 'krw' ? 'Korean' : 'US'} short-term rates (a fair comparison where both start with the same wealth). ` +
          `In this mode DCA also has a single cash flow, so winning by total and by annual rate always agree. ` +
          `⚠️ <strong>Caveat</strong>: DCA is then largely <strong>a cash portfolio</strong> in its first half — ` +
          `a shallower drawdown is natural, and the final result also depends on <strong>whether rates beat stock returns</strong> over the period. ` +
          `Read it as <strong>“same starting wealth, different allocation paths”</strong>, not “same asset, different timing”.`
        : realOn
          ? ` <strong>This is in real (inflation-adjusted) terms</strong> — DCA puts in the same purchasing power each month, so contributions grew with inflation ` +
            `<strong>${_dcaMoney(b.m.firstAmt)} → ${_dcaMoney(b.m.lastAmt)}</strong> (nominal total ` +
            `${_dcaMoney(b.m.totalCost)}), and the lump sum put that stream converted to start-date value, ` +
            `<strong>${_dcaMoney(b.m.realCost)}</strong>, in month one. So <strong>both invested the same purchasing power</strong>. ` +
            `All amounts are <strong>as of ${state.dca.start}</strong>; changing the reference date does not change multiples, XIRR or the winner. ` +
            `DCA stays <strong>100% stocks</strong> in this mode too, so “monthly DCA” keeps its meaning.`
          : ` ⚠️ The basis is now <strong>“fixed nominal”</strong>, so an amount 30 years later counts the same as in the first month — ` +
            `a pure timing comparison that <strong>ignores the time value of money</strong>. “Fixed in real terms” in the controls above accounts for inflation.`) +
      (b.m.xirr > b.lm.xirr !== c.dcaWins
        ? ` <strong>The two criteria disagree</strong> — by total ${c.dcaWins ? 'DCA' : 'lump sum'} wins, but ` +
          `by annual rate (DCA XIRR ${fmtPct(b.m.xirr)} vs lump-sum CAGR ${fmtPct(b.lm.xirr)}) it is the other way. ` +
          `DCA money works <strong>only about half the period</strong> on average — the total mixes in “how long the money worked”, ` +
          `while the annual rate is “how much it earned per period worked”.`
        : '');
    return;
  }
  verdict.innerHTML = `📌 <strong>${state.dca.start} ~ ${state.dca.end}</strong> 구간, ` +
    `총 <strong>${_dcaMoney(b.m.totalCost)}</strong>을 <strong>${b.asset.label}</strong>에 넣었다면 — ` +
    `매달 나눠 넣은 적립식은 <strong>${_dcaMoney(b.m.final)}</strong>, 첫 달에 한 번에 넣은 거치식은 <strong>${_dcaMoney(b.lm.final)}</strong>. ` +
    (c.dcaWins
      ? `<strong>적립식이 ${_dcaVs(c.finalRatio)} 앞섭니다</strong> — 시작 직후 크게 빠진 구간이라 나중 납입분이 싸게 담겼다는 뜻입니다. ` +
        `이런 결과는 <strong>시작 시점이 고점이었을 때</strong> 주로 나옵니다.`
      : `<strong>거치식이 ${_dcaVs(1 / c.finalRatio)} 앞섭니다</strong> — 시장이 오르는 날이 내리는 날보다 많아 ` +
        `<strong>돈이 시장에 머문 시간</strong>이 길수록 유리했기 때문입니다. 적립식의 마지막 납입금은 한 달밖에 일하지 못합니다.`) +
    ` 다만 평가액 낙폭은 적립식 <strong>${fmtPct(b.m.mdd)}</strong> vs 거치식 <strong>${fmtPct(b.lm.mdd)}</strong>` +
    (mddWorse ? ` — <strong>거치식이 더 깊게 파였습니다</strong>(첫날부터 전액이 노출되므로).`
      : ` — 이 구간에선 적립식 쪽 낙폭이 더 깊었습니다(후반에 커진 평가액이 폭락을 맞은 경우).`) +
    ` 그리고 이 비교는 <strong>목돈이 처음부터 있었다</strong>는 전제 위에 있습니다 — 매달 버는 돈만 있다면 선택지는 적립식뿐입니다.` +
    (_dcaCashOn()
      ? ` <strong>미투입 현금 이자가 반영된 결과</strong>입니다 — t=0에 총액을 갖고 매달 꺼내 사며 잔액은 ` +
        `${state.dca.ccy === 'krw' ? '한국' : '미국'} 단기금리로 굴렸습니다(두 사람의 출발 부가 같아진 공정 비교). ` +
        `이 모드에서는 적립식도 현금흐름이 1건이라 총액 기준과 연율 기준 승패가 일치합니다. ` +
        `⚠️ <strong>단서</strong>: 이때 적립식은 전반부가 상당 부분 <strong>현금인 포트폴리오</strong>입니다 — ` +
        `낙폭이 얕은 건 당연하고, 최종액 승패는 그 기간의 <strong>금리가 주식 수익을 넘었는지</strong>에도 좌우됩니다. ` +
        `“같은 자산, 넣는 시점만 다름”이 아니라 <strong>“같은 출발 부, 자산배분 경로가 다름”</strong>의 비교로 읽어야 합니다.`
      : realOn
        ? ` <strong>물가(실질) 기준 결과</strong>입니다 — 적립식은 매달 같은 구매력을 넣어 납입액이 ` +
          `<strong>${_dcaMoney(b.m.firstAmt)} → ${_dcaMoney(b.m.lastAmt)}</strong>로 물가만큼 늘었고(명목 합계 ` +
          `${_dcaMoney(b.m.totalCost)}), 거치식은 그 흐름을 시작 시점 가치로 환산한 ` +
          `<strong>${_dcaMoney(b.m.realCost)}</strong>을 첫 달에 넣었습니다. 즉 <strong>두 사람이 같은 구매력을 투입</strong>했습니다. ` +
          `금액 표기는 모두 <strong>${state.dca.start} 시점 기준</strong>이며, 기준 시점을 바꿔도 배수·XIRR·승패는 달라지지 않습니다. ` +
          `적립식은 이 모드에서도 <strong>계속 100% 주식</strong>이라 “월 적립”의 뜻이 그대로입니다.`
        : ` ⚠️ 지금은 <strong>‘명목 고정’</strong>이라 30년 뒤의 100만원도 첫 달의 100만원과 같은 금액으로 셉니다 — ` +
          `<strong>돈의 시간가치를 무시</strong>한 순수 시점 효과 비교입니다. 위 컨트롤의 ‘실질 고정’이 물가를 반영합니다.`) +
    (b.m.xirr > b.lm.xirr !== c.dcaWins
      ? ` <strong>두 기준이 엇갈립니다</strong> — 총액으로는 ${c.dcaWins ? '적립식' : '거치식'}이 이기는데 ` +
        `연율(적립식 XIRR ${fmtPct(b.m.xirr)} vs 거치식 CAGR ${fmtPct(b.lm.xirr)})로는 반대입니다. ` +
        `적립식 돈은 평균적으로 <strong>절반의 기간만 일하기</strong> 때문입니다 — 총액은 “돈이 얼마나 오래 일했나”까지 섞인 결과이고, ` +
        `연율은 “일한 기간당 얼마나 벌었나”입니다.`
      : '');
}

function _dcaRenderSweep() {
  const d = state.dca.d, rng = _dcaRange();
  const fam = d.families[state.dca.sweepFam];
  if (!rng || !fam) { Plotly.purge('dca-sweep'); Plotly.purge('dca-sweep-risk'); return; }
  const lo = Math.max(rng[0], fam.start_idx), hi = rng[1];
  if (hi - lo < 250) {
    document.getElementById('dca-sweep-verdict').textContent = _L('선택 기간이 짧아 레버리지 스윕을 계산하지 않습니다(1년 이상 필요).', 'The selected period is too short for the leverage sweep (1 year or more needed).');
    Plotly.purge('dca-sweep'); Plotly.purge('dca-sweep-risk'); return;
  }
  // 스윕은 L 격자 51점 × (적립식+거치식) 시뮬이라 이 탭에서 가장 무거운 계산이다.
  // 평가액은 월 적립금에 **정확히 선형**이므로 monthly=1 로 한 번만 계산해 캐시하고, 금액만
  // 곱해 쓴다 → 적립금을 바꿀 때 재계산이 사라진다(XIRR·MDD·원금하회는 애초에 금액 무관).
  const swKey = `${state.dca.sweepFam}|${state.dca.ccy}|${state.dca.basis}|${lo}|${hi}`;
  let raw = state.dca.sweepCache.get(swKey);
  if (!raw) {
    const famRet = Float64Array.from(fam.ret.slice(lo - fam.start_idx, hi - fam.start_idx + 1));
    raw = DCASIM.sweep(d.dates, famRet, d.rf, d.fx, lo, hi, d.l_grid,
      { monthly: 1, fee: d.fee, expense: fam.expense, spread: fam.spread, dpy: d.dpy,
        useFx: state.dca.ccy === 'krw', rfCash: _dcaRfCash(), scale: _dcaScale() });
    _dcaCachePut(state.dca.sweepCache, swKey, raw);
  }
  const mo = state.dca.monthly;
  const sw = Object.assign({}, raw, {
    dca_final: raw.dca_final.map(v => (v == null ? null : v * mo)),
    lump_final_amt: raw.lump_final_amt.map(v => (v == null ? null : v * mo)),
  });
  const opt = DCASIM.optimal(sw);
  state.dca.sweepOpt = opt;

  // 세로축 3종: 금액 / 연율 / 위험조정(Calmar = XIRR ÷ |MDD|).
  // Calmar 는 거치식 대응값이 없다(거치식 MDD 는 별도 곡선) → 그 모드에서는 적립식 곡선만 그린다.
  const metric = state.dca.sweepMetric;
  const isXirr = metric === 'xirr', isCal = metric === 'calmar';
  const yDca = isCal ? sw.dca_calmar : (isXirr ? sw.dca_xirr : sw.dca_final);
  const yName = isCal ? _L('적립식 Calmar (XIRR ÷ |MDD|)', 'DCA Calmar (XIRR ÷ |MDD|)') : (isXirr ? _L('적립식 XIRR', 'DCA XIRR') : _L('적립식 최종 평가액', 'DCA final value'));
  const dOpt = isCal ? opt.dca_calmar : (isXirr ? opt.dca_xirr : opt.dca_final);
  const lOpt = opt.lump_cagr;
  // 거치식은 같은 총액·같은 규약이라 **적립식과 같은 축**에 놓을 수 있다(금액이면 금액, 연율이면 연율).
  // 이전에는 일시불 CAGR 을 오른쪽 축에 따로 그려 '어느 쪽이 더 컸는지'를 읽을 수 없었다.
  const yLump = isCal ? null : (isXirr ? sw.lump_xirr : sw.lump_final_amt);
  const lumpName = isXirr ? '거치식 CAGR(일시불)' : '거치식 최종 평가액(일시불)';
  const lumpOptVal = (lOpt && !isCal) ? (isXirr ? lOpt.lump_xirr : lOpt.lump_final_amt) : null;
  const fmtY = v => (isCal ? v.toFixed(2) : (isXirr ? fmtPct(v) : _dcaMoney(v)));
  // 견딜 수 있는 낙폭 제약 하의 최적 배수 — 무제약 최적이 −95~−99% 낙폭을 동반하기 때문
  const cap = state.dca.mddCap || 0;
  const cOpt = cap > 0 ? DCASIM.constrainedOptimal(sw, cap, isCal ? 'dca_calmar' : (isXirr ? 'dca_xirr' : 'dca_final')) : null;

  const traces = [
    { type: 'scatter', mode: 'lines', name: yName, x: sw.L, y: yDca,
      line: { width: 2.2, color: DCA_COL.dca },
      hovertemplate: (isCal ? '%{y:.2f}' : (isXirr ? '%{y:.2%}' : '%{y:,.0f}')) + '<extra>%{x}배 적립식</extra>' },
  ];
  if (yLump) traces.push({
    type: 'scatter', mode: 'lines', name: lumpName, x: sw.L, y: yLump,
    line: { width: 1.8, color: DCA_COL.lump, dash: 'dash' },
    hovertemplate: (isXirr ? '%{y:.2%}' : '%{y:,.0f}') + '<extra>%{x}배 거치식</extra>',
  });
  if (dOpt) traces.push({
    type: 'scatter', mode: 'markers+text', name: _L('적립식 최적', 'DCA optimum'), x: [dOpt.L], y: [dOpt.value],
    marker: { size: 12, color: DCA_COL.dca, symbol: 'triangle-up' },
    text: [_L(`적립식 최적 ${dOpt.L}배`, `DCA optimum ${dOpt.L}×`)], textposition: 'top center',
    textfont: { color: DCA_COL.dca, size: 11 }, hoverinfo: 'skip', showlegend: false,
  });
  if (lOpt && lumpOptVal != null) traces.push({
    type: 'scatter', mode: 'markers+text', name: _L('거치식 최적', 'Lump-sum optimum'), x: [lOpt.L], y: [lumpOptVal],
    marker: { size: 11, color: DCA_COL.lump, symbol: 'diamond' },
    text: [_L(`거치식 최적 ${lOpt.L}배`, `Lump-sum optimum ${lOpt.L}×`)], textposition: 'bottom center',
    textfont: { color: DCA_COL.lump, size: 11 }, hoverinfo: 'skip', showlegend: false,
  });
  if (cOpt && cOpt.feasible) traces.push({
    type: 'scatter', mode: 'markers+text', name: _L('제약 최적', 'Constrained optimum'), x: [cOpt.L], y: [cOpt.value],
    marker: { size: 12, color: DCA_COL.opt, symbol: 'square' },
    text: [_L(`낙폭 ${fmtPct(-cap)} 이내 최적 ${cOpt.L}배`, `Best within ${fmtPct(-cap)} drawdown: ${cOpt.L}×`)], textposition: 'bottom center',
    textfont: { color: DCA_COL.opt, size: 11 }, hoverinfo: 'skip', showlegend: false,
  });
  // 실제 상품이 존재하는 배수에 세로 기준선(QQQ 1배 / QLD 2배 / TQQQ 3배 …)
  const famAssets = d.assets.filter(a => a.family === state.dca.sweepFam);
  const muted = cssVar('--chart-muted');
  const layout = baseLayout(
    _L(`${fam.label} — 레버리지별 ${isCal ? '위험조정 성과' : '적립식 vs 거치식'} (${state.dca.start} ~ ${state.dca.end})`,
      `${_tr(fam.label)} — ${isCal ? 'risk-adjusted performance' : 'DCA vs lump sum'} by leverage (${state.dca.start} ~ ${state.dca.end})`),
    isCal ? _L('Calmar (XIRR ÷ |평가액 MDD|)', 'Calmar (XIRR ÷ |value MDD|)')
      : (isXirr ? _L('적립식 XIRR', 'DCA XIRR') : _L(`최종 평가액 (${_dcaCcy() === 'usd' ? '$' : '원'}, 로그축)`, `Final value (${_dcaCcy() === 'usd' ? '$' : '₩'}, log axis)`)));
  layout.xaxis = { title: { text: '레버리지 배수 (L)', font: { color: muted } }, automargin: true,
    gridcolor: cssVar('--chart-grid'), linecolor: cssVar('--chart-grid'), tickfont: { color: muted } };
  if (isCal) {
    layout.yaxis.zeroline = true;
  } else if (isXirr) {
    layout.yaxis.tickformat = '.0%';
    layout.yaxis.title.text = '연수익률 (적립식 XIRR · 거치식 CAGR)';
  } else {
    layout.yaxis.type = 'log';
    const rg2 = _dcaLogRange(yDca.concat(yLump || []), _dcaCcy());
    if (rg2) {
      layout.yaxis.range = [Math.log10(rg2.lo), Math.log10(rg2.hi * 1.6)];   // 최적 마커 텍스트 여백
      const tk2 = _dcaMoneyTicks(rg2.lo, rg2.hi, _dcaCcy());
      if (tk2) Object.assign(layout.yaxis, tk2);
    }
  }
  layout.hovermode = 'x unified';
  layout.shapes = famAssets.map(a => ({
    type: 'line', x0: a.leverage, x1: a.leverage, yref: 'paper', y0: 0, y1: 1,
    line: { color: muted, width: 1, dash: 'dot' },
  }));
  layout.annotations = famAssets.map(a => ({
    x: a.leverage, yref: 'paper', y: 1, yanchor: 'bottom', text: a.label.split(' · ')[0],
    showarrow: false, font: { color: muted, size: 10 },
  }));
  Plotly.react('dca-sweep', traces, layout, PLOTCFG);

  // 위험 곡선 — 레버리지의 대가
  const risk = [
    { type: 'scatter', mode: 'lines', name: '적립식 평가액 MDD', x: sw.L, y: sw.dca_mdd,
      line: { width: 2, color: DCA_COL.risk }, hovertemplate: '%{y:.1%}<extra>%{x}배 적립식 MDD</extra>' },
    { type: 'scatter', mode: 'lines', name: '거치식 평가액 MDD', x: sw.L, y: sw.lump_mdd_amt,
      line: { width: 1.5, color: DCA_COL.lump, dash: 'dash' }, hovertemplate: '%{y:.1%}<extra>%{x}배 거치식 MDD</extra>' },
    { type: 'scatter', mode: 'lines', name: '적립식 원금 하회 최장(년)', x: sw.L, y: sw.dca_under_days.map(v => v / 252), yaxis: 'y2',
      line: { width: 1.6, color: '#9333ea' }, hovertemplate: '%{y:.1f}년<extra>%{x}배 적립식 원금하회</extra>' },
    { type: 'scatter', mode: 'lines', name: '거치식 원금 하회 최장(년)', x: sw.L, y: sw.lump_under_days.map(v => v / 252), yaxis: 'y2',
      line: { width: 1.1, color: '#9333ea', dash: 'dot' }, hovertemplate: '%{y:.1f}년<extra>%{x}배 거치식 원금하회</extra>' },
  ];
  const rl = baseLayout('레버리지의 대가 — 평가액 낙폭과 “원금 못 넘긴 기간” (적립식 실선 · 거치식 점선)', '평가액 최대낙폭');
  rl.xaxis = { title: { text: '레버리지 배수 (L)', font: { color: muted } }, automargin: true,
    gridcolor: cssVar('--chart-grid'), linecolor: cssVar('--chart-grid'), tickfont: { color: muted } };
  rl.yaxis.tickformat = '.0%';
  rl.yaxis2 = { title: { text: '원금 하회 최장(년)', font: { color: '#9333ea' } }, overlaying: 'y', side: 'right',
    tickfont: { color: '#9333ea' }, showgrid: false, automargin: true };
  rl.hovermode = 'x unified';
  Plotly.react('dca-sweep-risk', risk, rl, PLOTCFG);

  // 카드 + 판정문
  const cards = document.getElementById('dca-sweep-cards');
  // 적립식 최적 배수에서 두 방식의 결과를 직접 비교(같은 총액이므로 금액 비교가 성립).
  const dIdx = dOpt ? dOpt.idx : -1;
  const atOptLump = dIdx >= 0 ? (isXirr ? sw.lump_xirr[dIdx] : sw.lump_final_amt[dIdx]) : null;
  const calOpt = opt.dca_calmar;
  const X = _L('배', '×'), YR = _L('년', ' yrs');
  cards.innerHTML =
    (dOpt ? _dcaCard(_L('적립식 최적 배수', 'Optimal DCA multiple'), `${dOpt.L}${X}`, fmtY(dOpt.value)) : '') +
    (lOpt && !isCal ? _dcaCard(_L('거치식 최적 배수', 'Optimal lump-sum multiple'), `${lOpt.L}${X}`, `CAGR ${fmtPct(lOpt.value)}`) : '') +
    (atOptLump != null ? _dcaCard(_L(`그 배수의 거치식`, `Lump sum at that multiple`), isXirr ? fmtPct(atOptLump) : _dcaMoney(atOptLump),
      _L(`같은 총액을 첫 달에 → 적립식은 이 대비 ${fmtPct((dOpt.value / atOptLump) - 1)}`, `same total in month one → DCA ${fmtPct((dOpt.value / atOptLump) - 1)} vs this`)) : '') +
    (dOpt ? _dcaCard(_L('그 배수의 평가액 MDD', 'Value MDD at that multiple'), fmtPct(dOpt.dca_mdd), _L('적립 중에도 이만큼 빠졌다', 'fell this much even while contributing')) : '') +
    (dOpt ? _dcaCard(_L('그 배수의 원금하회 최장', 'Longest below principal at that multiple'), `${(dOpt.dca_under_days / 252).toFixed(1)}${YR}`, _L('이 기간 내내 손실 상태로 계속 납입', 'kept contributing at a loss throughout')) : '') +
    // 위험조정 최적은 무제약 최적보다 훨씬 낮게 나온다 — 그게 이 카드의 요점이다
    (calOpt && !isCal ? _dcaCard(_L('위험조정(Calmar) 최적 배수', 'Risk-adjusted (Calmar) optimal multiple'), `${calOpt.L}${X}`,
      _L(`Calmar ${calOpt.value.toFixed(2)} · MDD ${fmtPct(calOpt.dca_mdd)} — 수익÷낙폭이 가장 좋은 지점`, `Calmar ${calOpt.value.toFixed(2)} · MDD ${fmtPct(calOpt.dca_mdd)} — the best return ÷ drawdown`)) : '') +
    (cOpt ? (cOpt.feasible
      ? _dcaCard(_L(`낙폭 ${fmtPct(-cap)} 이내 최적`, `Best within ${fmtPct(-cap)} drawdown`), `${cOpt.L}${X}`,
        _L(`${fmtY(cOpt.value)} · 실제 MDD ${fmtPct(cOpt.dca_mdd)} · 원금하회 ${(cOpt.dca_under_days / 252).toFixed(1)}년`, `${fmtY(cOpt.value)} · actual MDD ${fmtPct(cOpt.dca_mdd)} · below principal ${(cOpt.dca_under_days / 252).toFixed(1)} yrs`))
      : _dcaCard(_L(`낙폭 ${fmtPct(-cap)} 이내 최적`, `Best within ${fmtPct(-cap)} drawdown`), _L('없음', 'none'),
        _L('이 자산은 0배(전액 현금)조차 그 허용치를 넘습니다 — 허용 낙폭을 넓히세요.', 'even 0× (all cash) exceeds that limit for this asset — widen the allowed drawdown.'))) : '');
  const v = document.getElementById('dca-sweep-verdict');
  if (dOpt && lOpt) {
    const higher = dOpt.L > lOpt.L;
    if (IS_EN) {
      v.innerHTML = `📌 Over this period in <strong>${_esc(_tr(fam.label))}</strong>, the optimal DCA multiple is <strong>${dOpt.L}×</strong>, ` +
        `and the optimal lump-sum multiple is <strong>${lOpt.L}×</strong> — ` +
        (higher
          ? `DCA’s is <strong>${(dOpt.L - lOpt.L).toFixed(1)}× higher</strong>, because it buys more shares in bear markets. ` +
            `<strong>But</strong> that ${dOpt.L}× path sees the value fall to <strong>${fmtPct(dOpt.dca_mdd)}</strong>, ` +
            `and stays below contributions for up to <strong>${(dOpt.dca_under_days / 252).toFixed(1)} yrs</strong>. ` +
            `The number is only yours if you can keep adding new money every month through those years.`
          : `in this period DCA does not have a higher optimal multiple — when a period rises steadily without big crashes, DCA’s buy-low advantage is small.`) +
        (atOptLump != null
          ? ` <strong>Comparing both at the same multiple</strong>: at ${dOpt.L}× DCA ends at ` +
            `<strong>${isXirr ? fmtPct(dOpt.value) : _dcaMoney(dOpt.value)}</strong>, and the lump sum with the same total in month one at ` +
            `<strong>${isXirr ? fmtPct(atOptLump) : _dcaMoney(atOptLump)}</strong> — ` +
            (dOpt.value > atOptLump ? `DCA leads (a period with a big decline right after the start).`
              : `lump sum leads (more time in the market).`)
          : '') +
        (calOpt
          ? ` <strong>Counting risk changes the answer</strong> — the multiple with the best return ÷ drawdown (Calmar) is ` +
            `<strong>${calOpt.L}×</strong> (MDD ${fmtPct(calOpt.dca_mdd)}), ` +
            `${calOpt.L < dOpt.L ? 'lower than' : (calOpt.L > dOpt.L ? 'higher than' : 'the same as')} the return-only ${dOpt.L}×. ` +
            `“Maximum return” and “a return you can bear” are different questions.`
          : '') +
        (cOpt && cOpt.feasible
          ? ` If you can bear a drawdown of only <strong>${fmtPct(-cap)}</strong>, the optimum is <strong>${cOpt.L}×</strong>.`
          : '');
      return;
    }
    v.innerHTML = `📌 이 기간 <strong>${fam.label}</strong>에서 적립식의 최적 배수는 <strong>${dOpt.L}배</strong>, ` +
      `거치식(일시불)의 최적 배수는 <strong>${lOpt.L}배</strong>입니다 — ` +
      (higher
        ? `적립식이 <strong>${(dOpt.L - lOpt.L).toFixed(1)}배 더 높습니다</strong>. 하락장에서 더 많은 주수를 담기 때문입니다. ` +
          `<strong>그러나</strong> 그 ${dOpt.L}배 경로는 평가액이 <strong>${fmtPct(dOpt.dca_mdd)}</strong>까지 빠지고, ` +
          `납입원금을 밑도는 상태가 최장 <strong>${(dOpt.dca_under_days / 252).toFixed(1)}년</strong> 이어집니다. ` +
          `그 몇 년 동안 매달 새 돈을 계속 넣을 수 있어야 이 숫자가 내 것이 됩니다.`
        : `이 구간에서는 적립식이라고 최적 배수가 더 높지는 않습니다 — 큰 폭락 없이 꾸준히 오른 구간이면 적립식의 저가매수 이점이 작습니다.`) +
      (atOptLump != null
        ? ` <strong>같은 배수에서 두 방식을 맞대면</strong>: ${dOpt.L}배에서 적립식은 ` +
          `<strong>${isXirr ? fmtPct(dOpt.value) : _dcaMoney(dOpt.value)}</strong>, 같은 총액을 첫 달에 넣은 거치식은 ` +
          `<strong>${isXirr ? fmtPct(atOptLump) : _dcaMoney(atOptLump)}</strong> — ` +
          (dOpt.value > atOptLump ? `적립식이 앞섭니다(시작 직후 하락이 컸던 구간).`
            : `거치식이 앞섭니다(돈이 시장에 머문 시간이 길어서).`)
        : '') +
      (calOpt
        ? ` <strong>위험까지 보면 답이 달라집니다</strong> — 수익÷낙폭(Calmar)이 가장 좋은 배수는 ` +
          `<strong>${calOpt.L}배</strong>(MDD ${fmtPct(calOpt.dca_mdd)})로, 수익만 본 ${dOpt.L}배보다 ` +
          `${calOpt.L < dOpt.L ? '낮습니다' : (calOpt.L > dOpt.L ? '높습니다' : '같습니다')}. ` +
          `“최대 수익”과 “버틸 수 있는 수익”은 다른 질문입니다.`
        : '') +
      (cOpt && cOpt.feasible
        ? ` 낙폭 <strong>${fmtPct(-cap)}</strong>까지만 견딘다면 최적은 <strong>${cOpt.L}배</strong>입니다.`
        : '');
  } else v.textContent = '';
}

/**
 * 롤링 패널 초기화 — 종목·기간이 바뀌어 표본이 없을 때 이전 결과가 남지 않게 한다.
 * 기간별 승률표는 **선택 기간·창 길이와 무관**(자산 이력 전체 기준)하므로 opts.keepHorizon 으로
 * 살려둘 수 있다 — 선택 기간이 짧아 N년 창이 안 들어갈 때도 그 표는 여전히 유효하다.
 */
function _dcaClearRoll(opts) {
  opts = opts || {};
  if (!opts.keepCards) document.getElementById('dca-roll-cards').innerHTML = '';
  ['dca-roll', 'dca-roll-ratio'].forEach(id => Plotly.purge(id));
  if (!opts.keepHorizon) {
    document.getElementById('dca-roll-horizon').innerHTML = '';
    document.getElementById('dca-roll-horizon-note').textContent = '';
  }
}

function _dcaRenderRoll() {
  const d = state.dca.d, rng = _dcaRange();
  const a = _dcaAsset(state.dca.rollAsset);
  if (!rng || !a) { _dcaClearRoll(); return; }
  // 기간별 승률표는 rollYears·선택 기간과 무관하게 자산 이력 전체로 계산되므로 먼저 그린다
  // (선택 기간이 짧아 아래 롤링 차트를 못 그리는 경우에도 이 표는 살아 있어야 한다).
  _dcaRenderHorizons(a);
  const lo = Math.max(rng[0], _dcaStartIdx(a)), hi = rng[1];
  const years = state.dca.rollYears;
  const el = document.getElementById('dca-roll-cards');
  if (hi - lo < years * 252 + 60) {
    el.innerHTML = _dcaCard(_L('표본 부족', 'Not enough samples'), '—', _L(`${a.label}의 선택 기간이 ${years}년 창을 담기에 짧습니다.`, `The selected period of ${_esc(_tr(a.label))} is too short for a ${years}-yr window.`));
    _dcaClearRoll({ keepCards: true, keepHorizon: true }); return;
  }
  // 이 패널이 보여주는 값(XIRR·배수·MDD·성과비·첫해 손익)은 전부 월 적립금과 무관하므로
  // monthly=1 로 계산해 캐시한다 — 적립금을 바꿀 때 창을 다시 굴리지 않는다.
  const rollKey = `${a.key}|${state.dca.source}|${state.dca.ccy}|${state.dca.basis}|${years}|${lo}|${hi}`;
  let rows = state.dca.rollCache.get(rollKey);
  if (!rows) {
    const ar = DCASIM.assetReturns(d, a, lo, hi, state.dca.source);
    rows = DCASIM.rollingStarts(d.dates, ar.ret, d.fx, lo, hi, years, 1,
      { fee: d.fee, useFx: state.dca.ccy === 'krw', dpy: d.dpy,
        rfCash: _dcaRfCash(), scale: _dcaScale() });
    _dcaCachePut(state.dca.rollCache, rollKey, rows);
  }
  if (!rows.length) { _dcaClearRoll({ keepHorizon: true }); return; }
  const xs = rows.map(r => r.xirr).filter(isFinite).sort((p, q) => p - q);
  const q = f => xs[Math.min(xs.length - 1, Math.max(0, Math.round(f * (xs.length - 1))))];
  const neg = rows.filter(r => r.multiple < 1).length;
  // 창마다 같은 총액을 그 창 첫 달에 한 번에 넣은 거치식과의 승패(rollingStarts 가 동반 계산)
  const cmpRows = rows.filter(r => r.dcaWins != null);
  const wins = cmpRows.filter(r => r.dcaWins).length;
  el.innerHTML =
    _dcaCard(_L('표본(시작 시점)', 'Samples (start dates)'), `${rows.length}`, _L(`${years}년 적립을 한 달씩 밀며 반복`, `${years}-yr DCA repeated, shifting a month at a time`)) +
    _dcaCard(_L('XIRR 중앙값', 'Median XIRR'), fmtPct(q(0.5)), _L(`최악 ${fmtPct(xs[0])} · 최고 ${fmtPct(xs[xs.length - 1])}`, `worst ${fmtPct(xs[0])} · best ${fmtPct(xs[xs.length - 1])}`)) +
    _dcaCard(_L('하위 10% ~ 상위 10%', 'Bottom 10% ~ top 10%'), `${fmtPct(q(0.1))} ~ ${fmtPct(q(0.9))}`, _L('시작 시점만 달랐을 뿐인데 이만큼 벌어진다', 'this wide a gap from the start date alone')) +
    _dcaCard(_L('원금 손실로 끝난 경우', 'Ended below principal'), `${(neg / rows.length * 100).toFixed(1)}%`, _L(`${neg}/${rows.length}개 시작 시점`, `${neg}/${rows.length} start dates`)) +
    (cmpRows.length ? _dcaCard(_L('적립식이 거치식을 이긴 비율', 'Share where DCA beat lump sum'), `${(wins / cmpRows.length * 100).toFixed(1)}%`,
      _L(`${wins}/${cmpRows.length}개 시작 시점 · 같은 총액을 창 첫 달에 한 번에 넣은 경우와 비교`, `${wins}/${cmpRows.length} start dates · vs the same total invested at once in the window’s first month`)) : '');
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L(`${years}년 적립 XIRR`, `${years}-yr DCA XIRR`), x: rows.map(r => r.start), y: rows.map(r => r.xirr),
      line: { width: 1.8, color: DCA_COL.dca }, hovertemplate: `%{y:.2%}<extra>${_L('%{x} 시작', 'start %{x}')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L(`${years}년 거치식 CAGR`, `${years}-yr lump-sum CAGR`), x: rows.map(r => r.start), y: rows.map(r => (r.lumpXirr == null ? null : r.lumpXirr)),
      line: { width: 1.4, color: DCA_COL.lump, dash: 'dash' }, hovertemplate: `%{y:.2%}<extra>${_L('%{x} 시작 거치식', 'start %{x} · lump sum')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('기간 중 평가액 MDD(적립식)', 'Value MDD during the period (DCA)'), x: rows.map(r => r.start), y: rows.map(r => r.mdd), yaxis: 'y2',
      line: { width: 1.2, color: DCA_COL.risk, dash: 'dot' }, hovertemplate: `%{y:.1%}<extra>${_L('%{x} 시작 MDD', 'start %{x} · MDD')}</extra>` },
  ];
  const layout = baseLayout(`${a.label} — 시작 시점별 ${years}년 적립식 vs 거치식`, '연수익률 (적립식 XIRR · 거치식 CAGR)');
  layout.yaxis.tickformat = '.0%';
  layout.yaxis2 = { title: { text: '평가액 MDD', font: { color: DCA_COL.risk } }, overlaying: 'y', side: 'right',
    tickformat: '.0%', tickfont: { color: DCA_COL.risk }, showgrid: false, automargin: true };
  layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 0, y1: 0, line: { color: cssVar('--chart-muted'), width: 1, dash: 'dash' } }];
  Plotly.react('dca-roll', traces, layout, PLOTCFG);
  _dcaRenderRollRatio(a, rows, years);
}

/** 시작 월별 성과비(적립식÷거치식) — 1.0 기준선 위면 적립식 승. 위 rows 를 그대로 재사용. */
function _dcaRenderRollRatio(a, rows, years) {
  const rs = rows.filter(r => r.finalRatio != null && isFinite(r.finalRatio) && r.finalRatio > 0);
  if (rs.length < 3) { Plotly.purge('dca-roll-ratio'); return; }
  const traces = [{
    type: 'scatter', mode: 'lines', name: _L(`적립식 ÷ 거치식 (${years}년 창)`, `DCA ÷ lump sum (${years}-yr window)`),
    x: rs.map(r => r.start), y: rs.map(r => r.finalRatio),
    line: { width: 1.8, color: DCA_COL.dca },
    hovertemplate: `%{y:.3f}${_L('배', '×')}<extra>${_L('%{x} 시작', 'start %{x}')}</extra>`,
  }, {
    // 시작 후 1년 손익 — 성과비가 1을 넘는 구간이 왜 생기는지 눈으로 확인시키는 보조축
    type: 'scatter', mode: 'lines', name: _L('시작 후 1년 손익(거치식)', 'First-year P&L after start (lump sum)'), yaxis: 'y2',
    x: rs.map(r => r.start), y: rs.map(r => (r.firstYear == null ? null : r.firstYear)),
    line: { width: 1.1, color: DCA_COL.lump, dash: 'dot' },
    hovertemplate: `%{y:.1%}<extra>${_L('%{x} 시작 후 1년', 'first year after %{x}')}</extra>`,
  }];
  const muted = cssVar('--chart-muted');
  const layout = baseLayout(`${a.label} — 시작 월별 성과비 (1.0 위 = 적립식 승)`, '적립식 ÷ 거치식 (로그축)');
  layout.yaxis.type = 'log';
  // 로그축 범위를 명시한다 — 선형 y2 를 겹치면 Plotly 가 로그축을 10^-48 까지 자동확장해
  // 곡선이 맨 위에 붙어버린다. 1.0(동률) 기준선은 항상 화면 안에 들어오게 잡는다.
  const rv = rs.map(r => r.finalRatio);
  const rlo = Math.min(0.92, Math.min(...rv)), rhi = Math.max(1.09, Math.max(...rv));
  layout.yaxis.range = [Math.log10(rlo / 1.12), Math.log10(rhi * 1.12)];
  layout.yaxis2 = { title: { text: '시작 후 1년 손익', font: { color: DCA_COL.lump } }, overlaying: 'y',
    side: 'right', tickformat: '.0%', tickfont: { color: DCA_COL.lump }, showgrid: false,
    zeroline: false, automargin: true };
  layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: Math.log10(1), y1: Math.log10(1),
    line: { color: muted, width: 1.2, dash: 'dash' } }];
  // 1.0 기준선에 라벨은 달지 않는다 — 어디에 놓아도 곡선과 겹친다. 제목과 축 눈금(1)으로 충분.

  Plotly.react('dca-roll-ratio', traces, layout, PLOTCFG);
}

/** 창 길이별 승률 — 적립 기간이 길어지면 거치식 쪽으로 기운다(시장에 머문 시간 차이가 누적). */
const DCA_HORIZONS = [1, 3, 5, 10, 20, 30];
function _dcaRenderHorizons(a) {
  const t = document.getElementById('dca-roll-horizon');
  const note = document.getElementById('dca-roll-horizon-note');
  const rowsOut = [];
  for (const y of DCA_HORIZONS) {
    const s = _dcaSensSummary(a, y, null);
    if (!s) continue;
    rowsOut.push({ y, s });
  }
  if (!rowsOut.length) { t.innerHTML = ''; note.textContent = ''; return; }
  const head = ['적립 기간', '표본(창)', '적립식 승률', '거치식 대비 중앙값', '거치식 대비 p10~p90',
    '적립식이 이긴 창의 첫 해'];
  const body = rowsOut.map(({ y, s }) => {
    const cells = [
      `<td data-label="${head[0]}">${y}${_L('년', ' yrs')}</td>`,
      `<td data-label="${head[1]}">${s.n} <span class="muted">(${_dcaStepLabel(s.step)})</span></td>`,
      `<td data-label="${head[2]}" class="${s.winRate >= 0.5 ? 'pos' : 'neg'}">${(s.winRate * 100).toFixed(1)}%</td>`,
      `<td data-label="${head[3]}">${_dcaVs(s.ratioP50)}</td>`,
      `<td data-label="${head[4]}">${_dcaVs(s.ratioP10)} ~ ${_dcaVs(s.ratioP90)}</td>`,
      `<td data-label="${head[5]}">${isFinite(s.negFirstYearShare) ? `${(s.negFirstYearShare * 100).toFixed(0)}% ${_L('마이너스', 'negative')}` : '—'}</td>`,
    ];
    return `<tr>${cells.join('')}</tr>`;
  }).join('');
  t.innerHTML = `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody>`;
  const first = rowsOut[0], last = rowsOut[rowsOut.length - 1];
  if (IS_EN) {
    note.innerHTML = `Based on the whole available history of <strong>${_esc(_tr(a.label))}</strong> (${first.s.from}~${first.s.to}). ` +
      `With ${first.y}-yr DCA the DCA win rate is <strong>${(first.s.winRate * 100).toFixed(1)}%</strong>, ` +
      `with ${last.y} yrs <strong>${(last.s.winRate * 100).toFixed(1)}%</strong> — ` +
      (last.s.winRate < first.s.winRate
        ? `the longer the period, the more it <strong>tilts toward lump sum</strong>, as the gap in “time in the market” accumulates.`
        : `for this asset and history the DCA win rate does not fall with longer periods — the history contains several big crashes.`) +
      ` <span class="muted">Above 200 samples, start months are skipped (same distribution, faster response).</span>`;
    return;
  }
  note.innerHTML = `<strong>${a.label}</strong>의 가용 이력 전체(${first.s.from}~${first.s.to}) 기준입니다. ` +
    `${first.y}년 적립에서는 적립식 승률이 <strong>${(first.s.winRate * 100).toFixed(1)}%</strong>, ` +
    `${last.y}년에서는 <strong>${(last.s.winRate * 100).toFixed(1)}%</strong> — ` +
    (last.s.winRate < first.s.winRate
      ? `기간이 길어질수록 <strong>거치식으로 기웁니다</strong>. 오래 굴릴수록 “돈이 시장에 머문 시간”의 차이가 누적되기 때문입니다.`
      : `이 종목·이력에서는 기간을 늘려도 적립식 승률이 떨어지지 않습니다 — 큰 폭락이 이력 안에 여러 번 있었다는 뜻입니다.`) +
    ` <span class="muted">표본이 200개를 넘으면 시작 월을 건너뛰어 계산합니다(분포는 그대로, 반응 속도만 확보).</span>`;
}

function _dcaRenderValid() {
  const v = state.dca.d.validation || {};
  document.getElementById('dca-valid-note').innerHTML = _esc(_tr(v.note || '')) +
    _L(' 아래는 합성 레버리지를 <strong>실제 상장 이후 구간</strong>에서 실제 펀드와 대조한 수치입니다 — 상관이 1에 가깝고 누적비가 1이면 합성이 실제를 잘 재현한다는 뜻입니다.',
      ' Below, synthetic leverage is checked against the real fund over <strong>the actual post-listing stretch</strong> — a correlation near 1 and a cumulative ratio of 1 mean the synthetic data reproduces the real fund well.');
  const t = document.getElementById('dca-valid-table');
  const cases = v.cases || [];
  if (!cases.length) { t.innerHTML = ''; return; }
  const rows = cases.map(c => c.error
    ? `<tr><td>${c.label}</td><td colspan="6" class="muted">${_L('검증 실패', 'Check failed')}: ${c.error}</td></tr>`
    : `<tr><td>${c.label}</td><td>${c.base} → ${_L(`합성 ${c.L}배`, `synthetic ${c.L}×`)}</td><td>${c.fund}</td>` +
      `<td>${_anum(c.corr, 4)}</td><td>${_anum(c.ratio, 4)}</td><td>${_apct(c.te, 1)}</td><td>${c.overlap}${_L('일', ' days')}</td></tr>`).join('');
  t.innerHTML = '<thead><tr><th>구분</th><th>합성 방식</th><th>실제 펀드</th><th>일간수익 상관</th>' +
    '<th>누적수익비<br><span class="muted">합성/실제</span></th><th>연 추적오차</th><th>겹침</th></tr></thead>' +
    `<tbody>${rows}</tbody>`;
}

// ---------------------------------------------------------------------------
// 시군구 조회 (molit_explore) — 거래량·전세가율 월간 추이(절대값) + 최근 실거래 상세표.
// 곡선 백테스트가 아니라 raw 레벨/표라 전용 렌더(도구 모드처럼 백테스트 섹션 숨김).
// ---------------------------------------------------------------------------
function _meLayout(title, ysuffix) {
  return {
    title: { text: title, font: { size: 13, color: cssVar('--fg') } },
    margin: { l: 52, r: 14, t: 36, b: 38 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
    xaxis: { type: 'date', gridcolor: cssVar('--chart-grid'), linecolor: cssVar('--chart-grid'),
             tickfont: { color: cssVar('--chart-muted') } },
    yaxis: { gridcolor: cssVar('--chart-grid'), ticksuffix: ysuffix || '',
             tickfont: { color: cssVar('--chart-muted') } },
    legend: { font: { size: 10, color: cssVar('--chart-muted') }, orientation: 'h' },
    showlegend: true, hovermode: 'x unified',
  };
}

function renderMolitExplore(d) {
  const dates = d.dates || [], regions = d.regions || [];
  const cfg = { displaylogo: false, responsive: true };
  const line = (key, suffix) => regions.map((r, i) => ({
    type: 'scatter', mode: 'lines', name: r, x: dates, y: (d[key][r] || []),
    line: { width: 1.3, color: PALETTE[i % PALETTE.length] },
    hovertemplate: `${r} %{x|%Y-%m}: %{y}${suffix}<extra></extra>`,
  }));
  Plotly.react('me-volume', line('volume', '건'), _meLayout('월별 매매 거래량 (건)', ''), cfg);
  Plotly.react('me-jeonse', line('jeonse_ratio', '%'), _meLayout('전세가율 추이 (전세 ㎡보증금 / 매매 ㎡가, %)', '%'), cfg);
  const hasW = d.wolse_count && regions.some(r => (d.wolse_count[r] || []).some(v => v > 0));
  setHidden('me-wolse', !hasW); setHidden('me-convr', !hasW);
  if (hasW) {
    Plotly.react('me-wolse', line('wolse_count', '건'), _meLayout('월별 월세 거래량 (건)', ''), cfg);
    Plotly.react('me-convr', line('conversion', '%'),     // 전월세전환율(연%·㎡정규화)
      _meLayout('전월세 전환율 추이 (월세×12 / 전세−월세 보증금차, %)', '%'), cfg);
  }

  const aptEntry = state.manifest.find(mf => mf.mode === 'molit_apt' && mf.category === 're_' + d.city);
  const rows = (d.recent || []).map(t =>
    `<tr><td>${t.region}</td><td class="name">${aptEntry
      ? `<a href="#" class="me-apt-link" data-region="${t.region}" data-apt="${t.apt}"` +
        ` data-umd="${t.umd || ''}" data-area="${t.area}">${t.apt}</a>`
      : t.apt}</td><td>${t.umd || '-'}</td>` +
    `<td>${t.area}㎡</td><td>${t.floor == null ? '-' : t.floor + '층'}</td>` +
    `<td>${t.build == null ? '-' : t.build}</td><td>${(t.price / 10000).toFixed(1)}억</td></tr>`).join('');
  const head = '<tr><th>구</th><th class="name">단지</th><th>법정동</th><th>전용</th><th>층</th><th>건축년</th><th>거래가</th></tr>';
  document.getElementById('me-recent').innerHTML =
    `<table class="metrics"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  document.getElementById('me-recent').onclick = (e) => {     // 단지 클릭 → 단지 조회 뷰로 점프
    const a = e.target.closest('a.me-apt-link');
    if (!a) return;
    e.preventDefault();
    _jumpToApt(d.city, a.dataset.region, a.dataset.apt, a.dataset.umd, parseFloat(a.dataset.area));
  };
  document.getElementById('me-recent-cap').textContent =
    `최근 실거래 — ${d.recent_ym || '-'} 거래금액 상위 ${(d.recent || []).length}건 (국토교통부 실거래가)`;
  document.getElementById('me-desc').textContent =
    `${d.city} 시군구별 월간 매매 거래량·전세가율·월세 거래량·전월세전환율 추이(실거래 집계) + 최근 실거래 상세. ` +
    '전월세전환율(연%) = 월세×12 / (전세−월세 보증금차), ㎡ 정규화로 면적 통제. ' +
    '⚠ 시군구 월별값은 거래 단지 구성에 따라 출렁임(구성편향)·소지역/최근월 희박 주의.' +
    (aptEntry ? ' 단지명을 클릭하면 단지 조회(추이·백테스트)로 이동합니다.' : '');
}

// ---------------------------------------------------------------------------
// 단지 조회 (molit_apt) — 개별 아파트 월 중위가 추이·전세가율 + 매수후보유 백테스트.
// 인덱스 payload(도시) → 구 선택 시 data/apt/{sgg}.json 레이지 로드(캐시), 단지 선택 시
// 거래상세 data/apt/{sgg}_tx.json 로드. NAV 수학은 web/re_apt.js(RE_APT — Python 패리티 검증).
// ---------------------------------------------------------------------------
function _aptKeyJs(s) {                                  // src/data/re/apt.py name_key 미러
  return String(s).normalize('NFC').replace(/\s+/g, '').toLowerCase();
}
function _aptMiIso(mi) {                                 // 월 인덱스 → ISO(월초; 차트 월 표시용)
  const d = state.apt.index;
  const t = +d.months0.slice(0, 4) * 12 + (+d.months0.slice(5, 7) - 1) + mi;
  return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0') + '-01';
}
function _aptBundle() { const s = state.apt; return s.sel.sgg ? s.bundles[s.sel.sgg] : null; }
function _aptComplex() {
  const b = _aptBundle(), s = state.apt.sel;
  return (b && s.ci >= 0) ? b.complexes[s.ci] : null;
}
function _aptBand() {
  const c = _aptComplex(), s = state.apt.sel;
  return c ? c.bands.find(x => x.b === s.band) : null;
}
async function _aptFetchJson(file, cacheName, sgg) {
  const cache = state.apt[cacheName];
  if (cache[sgg]) return cache[sgg];
  const fl = state.apt._inflight, key = cacheName + ':' + sgg;   // 동시 중복 다운로드 방지
  if (!fl[key]) {
    fl[key] = fetch('data/' + file, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(d => { cache[sgg] = d; return d; })
      .finally(() => { delete fl[key]; });
  }
  return fl[key];
}

function enterMolitApt(d) {
  state.apt.index = d;
  document.getElementById('ma-desc').textContent =
    `${d.city} 개별 단지 실거래 — 구 → 단지 → 전용면적 순으로 고르면 월 중위가 추이·전세가율과 ` +
    '매수후보유 백테스트(브라우저 계산)를 보여줍니다. ⚠ 단지 월 중위가는 층·동·상태 미통제 ' +
    '(동일주택 반복거래 지수가 아님) — 구성편향 주의.';
  document.getElementById('ma-bt-cost').textContent =
    `(취득 ${(d.costs.entry * 100).toFixed(1)}% + 보유세 연 ${(d.costs.holding_annual * 100).toFixed(2)}% 차감 — 브라우저 계산)`;
  document.getElementById('ma-gu').innerHTML =
    d.regions.map(r => `<option value="${r.sgg}">${r.name} (${r.complexes}단지)</option>`).join('');
  if (!state.apt._wired) { _wireApt(); state.apt._wired = true; }
  const pre = state.apt.preselect;
  state.apt.preselect = null;
  let sgg = d.regions.length ? d.regions[0].sgg : '';
  if (pre) { const r = d.regions.find(x => x.name === pre.region); if (r) sgg = r.sgg; }
  else if (state.apt.sel.sgg && d.regions.some(r => r.sgg === state.apt.sel.sgg)) sgg = state.apt.sel.sgg;  // 재진입 유지
  document.getElementById('ma-gu').value = sgg;
  _aptSelectGu(sgg, pre);
}

function _wireApt() {
  document.getElementById('ma-gu').addEventListener('change', e => _aptSelectGu(e.target.value, null));
  const input = document.getElementById('ma-apt');
  input.addEventListener('change', _aptResolveInput);            // IME 안전 — 확정은 change 에서만
  input.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;              // 한글 조합 중 Enter 무시
    if (e.key === 'Enter') { e.preventDefault(); _aptResolveInput(); }
  });
  document.getElementById('ma-bt-start').addEventListener('change', e => {
    state.apt.sel.startMi = e.target.value === '' ? null : parseInt(e.target.value, 10);
    _renderAptBacktest();
  });
}

async function _aptSelectGu(sgg, pre) {
  const d = state.apt.index;
  if (!d) return;
  const region = d.regions.find(r => r.sgg === sgg);
  if (!region) return;
  state.apt.sel = { sgg, ci: -1, band: null, startMi: null };
  setStatus('단지 번들 불러오는 중…');
  let b;
  try { b = await _aptFetchJson(region.file, 'bundles', sgg); }
  catch (e) {                                                    // 스테일 응답이 활성 뷰를 덮지 않게
    if (state.apt.sel.sgg === sgg) setStatus(`${region.name} 단지 번들 로딩 실패: ${e.message}`, true);
    return;
  }
  if (state.apt.sel.sgg !== sgg) return;                         // 로딩 중 구 변경 — 무시
  setStatus('');
  document.getElementById('ma-apt-list').innerHTML =             // 거래수순(번들 정렬) + 동명 구분
    b.complexes.map(c => `<option value="${c.apt} (${c.umd})"></option>`).join('');
  document.getElementById('ma-apt').value = '';
  const top = document.getElementById('ma-top');
  top.innerHTML = b.complexes.slice(0, 10)
    .map((c, i) => `<button type="button" data-ci="${i}">${c.apt}</button>`).join('');
  top.querySelectorAll('button').forEach(btn =>
    btn.addEventListener('click', () => { state.apt.sel.band = null; _aptSelectComplex(+btn.dataset.ci); }));
  _renderAptSelect(b);                                           // 구 내 단지 선택 전략(연구용)
  let ci = -1;
  if (pre) {                                                     // explore 표 클릭 프리셀렉트
    const k = _aptKeyJs(pre.apt);
    ci = b.complexes.findIndex(c => _aptKeyJs(c.apt) === k && (!pre.umd || c.umd === pre.umd));
    if (ci < 0) ci = b.complexes.findIndex(c => _aptKeyJs(c.apt) === k);
    if (ci >= 0 && pre.area != null && !isNaN(pre.area)) {
      // explore 표 면적은 1자리 반올림(84.97→85.0)이라 floor 가 경계에서 빗나감 —
      // 대표 전용면적이 가장 가까운 밴드로 매칭(±1㎡ 이내일 때만).
      let best = null, dmin = Infinity;
      for (const x of b.complexes[ci].bands) {
        const dd = Math.abs(x.area - pre.area);
        if (dd < dmin) { dmin = dd; best = x.b; }
      }
      if (best != null && dmin <= 1) state.apt.sel.band = best;
    }
  }
  if (ci >= 0) _aptSelectComplex(ci);
  else _aptClearView();
}

function _aptSelectComplex(ci) {
  const b = _aptBundle();
  if (!b || !b.complexes[ci]) return;
  const c = b.complexes[ci];
  state.apt.sel.ci = ci;
  if (!c.bands.some(x => x.b === state.apt.sel.band)) {          // 기본 = 매매 최다 밴드
    let best = c.bands[0], bestN = -1;
    for (const bd of c.bands) {
      const n = bd.sale.n.reduce((a, x) => a + x, 0);
      if (n > bestN) { bestN = n; best = bd; }
    }
    state.apt.sel.band = best.b;
  }
  state.apt.sel.startMi = null;
  document.getElementById('ma-apt').value = `${c.apt} (${c.umd})`;
  _renderAptBands();
  renderAptAll();
  _aptEnsureTx();                                                // 거래상세 비동기 — 도착 시 갱신
}

function _aptResolveInput() {
  const b = _aptBundle();
  if (!b) return;
  const v = document.getElementById('ma-apt').value.trim();
  if (!v) return;
  const exact = b.complexes.findIndex(c => `${c.apt} (${c.umd})` === v);
  if (exact >= 0) { state.apt.sel.band = null; return _aptSelectComplex(exact); }
  const k = _aptKeyJs(v.replace(/\s*\(.*\)\s*$/, ''));           // "(법정동)" 접미 제거 후 prefix 매칭
  const hits = b.complexes.reduce((acc, c, i) => (_aptKeyJs(c.apt).startsWith(k) && acc.push(i), acc), []);
  if (hits.length === 1) { state.apt.sel.band = null; _aptSelectComplex(hits[0]); }
}

async function _aptEnsureTx() {
  const d = state.apt.index, sgg = state.apt.sel.sgg;
  const region = d && d.regions.find(r => r.sgg === sgg);
  if (!region || state.apt.txCache[sgg]) return;
  delete state.apt.txFail[sgg];                                  // 재선택 시 재시도 허용
  try { await _aptFetchJson(region.tx_file, 'txCache', sgg); }
  catch (e) { state.apt.txFail[sgg] = true; }                    // 거래상세 없음 — 시계열만 표시
  if (state.apt.sel.sgg === sgg) renderAptAll();                 // 도착/실패 후 산점도·표·캡션 갱신
}

function _aptClearView() {
  state.apt.sel.ci = -1; state.apt.sel.band = null; state.apt.sel.startMi = null;
  document.getElementById('ma-bands').innerHTML = '';
  document.getElementById('ma-meta').textContent = '단지명을 검색하거나 위 상위 단지 버튼을 누르세요.';
  ['ma-price', 'ma-jr', 'ma-wolse', 'ma-bt'].forEach(id => { const el = document.getElementById(id); if (el) Plotly.purge(el); });
  document.getElementById('ma-jr').style.display = 'none';
  document.getElementById('ma-wolse').style.display = 'none';
  document.getElementById('ma-bt-cards').innerHTML = '';
  document.getElementById('ma-bt-note').textContent = '';
  document.getElementById('ma-bt-start').innerHTML = '';
  document.getElementById('ma-tx').innerHTML = '';
  document.getElementById('ma-tx-cap').textContent = '';
}

function _renderAptBands() {
  const c = _aptComplex(), el = document.getElementById('ma-bands');
  if (!c) { el.innerHTML = ''; return; }
  el.innerHTML = c.bands.map(bd => {
    const n = bd.sale.n.reduce((a, x) => a + x, 0);
    return `<button type="button" data-b="${bd.b}" class="${bd.b === state.apt.sel.band ? 'active' : ''}">` +
      `${bd.area}㎡ (${n}건)</button>`;
  }).join('');
  el.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
    state.apt.sel.band = parseInt(btn.dataset.b, 10);
    state.apt.sel.startMi = null;
    _renderAptBands();
    renderAptAll();
  }));
}

function renderAptAll() {
  const d = state.apt.index, b = _aptBundle(), c = _aptComplex(), bd = _aptBand();
  if (!d || !b || !c || !bd) return;
  document.getElementById('ma-meta').textContent =
    `${b.name} ${c.umd} · ${c.apt} · 전용 ${bd.area}㎡ · 건축 ${c.build == null ? '-' : c.build}년 · ` +
    `누적 매매 ${c.sale_n.toLocaleString()}건 / 전세 ${c.jeonse_n.toLocaleString()}건` +
    (c.wolse_n ? ` / 월세 ${c.wolse_n.toLocaleString()}건` : '');
  _renderAptPrice();
  _renderAptJr();
  _renderAptWolse();
  _renderAptStartOptions();
  _renderAptBacktest();
  _renderAptTx();
}

function _renderAptPrice() {
  const b = _aptBundle(), bd = _aptBand();
  if (!bd) return;
  const traces = [{
    type: 'scatter', mode: 'lines+markers', name: '단지 중위 ㎡가',
    x: bd.sale.mi.map(_aptMiIso), y: bd.sale.px.map(p => +(p / bd.area).toFixed(1)),
    customdata: bd.sale.n, line: { width: 2, color: cssVar('--accent') }, marker: { size: 5 },
    hovertemplate: '%{x|%Y-%m} %{y}만원/㎡ (%{customdata}건)<extra>단지</extra>',
  }];
  const tx = state.apt.txCache[state.apt.sel.sgg];
  if (tx) {                                                      // 개별 실거래 산점(매매)
    const xs = [], ys = [], cd = [];
    for (let i = 0; i < tx.tx.ci.length; i++) {
      if (tx.tx.ci[i] !== state.apt.sel.ci || tx.tx.side[i] !== 0) continue;
      if (Math.floor(tx.tx.area[i] / 10) !== bd.b || tx.tx.price[i] == null) continue;
      xs.push(_aptMiIso(tx.tx.mi[i]).slice(0, 8) + String(tx.tx.day[i] || 15).padStart(2, '0'));
      ys.push(+(tx.tx.price[i] / (tx.tx.area[i] / 10)).toFixed(1));
      cd.push([tx.tx.floor[i] == null ? '-' : tx.tx.floor[i] + '층', (tx.tx.price[i] / 10000).toFixed(1)]);
    }
    if (xs.length) traces.push({
      type: 'scatter', mode: 'markers', name: `실거래 (최근 ${tx.window_years}년)`,
      x: xs, y: ys, customdata: cd, marker: { size: 5, opacity: 0.45, color: PALETTE[3] },
      hovertemplate: '%{x|%Y-%m-%d} · %{customdata[0]} · %{customdata[1]}억<extra></extra>',
    });
  }
  traces.push({
    type: 'scatter', mode: 'lines', name: `${b.name} 중위`, connectgaps: false,
    x: b.gu.sale_ppa.map((_, i) => _aptMiIso(i)), y: b.gu.sale_ppa,
    line: { width: 1.2, dash: 'dot', color: cssVar('--chart-muted') },
    hovertemplate: '%{x|%Y-%m} %{y}만원/㎡<extra>' + b.name + '</extra>',
  });
  Plotly.react('ma-price', traces,
    _meLayout('매매 중위 ㎡가 (만원/㎡) — 마커=실거래 발생월', ''), { displaylogo: false, responsive: true });
}

function _renderAptJr() {
  const d = state.apt.index, b = _aptBundle(), bd = _aptBand();
  const el = document.getElementById('ma-jr');
  const hasJ = bd && bd.jeonse.mi.length > 0;
  el.style.display = hasJ ? '' : 'none';
  if (!hasJ) return;
  // 단지 전세가율 = 전세 중위보증금 / 매매 평활레벨(같은 달, 희박월은 직전가) ×100
  const dense = RE_APT.denseSeries(bd.sale, d.n_months, { smooth: d.smooth });
  const xs = [], ys = [];
  for (let k = 0; k < bd.jeonse.mi.length; k++) {
    const lvl = dense[bd.jeonse.mi[k]];
    if (lvl == null) continue;
    xs.push(_aptMiIso(bd.jeonse.mi[k]));
    ys.push(+((bd.jeonse.depo[k] / lvl) * 100).toFixed(1));
  }
  const traces = [
    { type: 'scatter', mode: 'lines+markers', name: '단지 전세가율', x: xs, y: ys,
      line: { width: 2, color: cssVar('--accent') }, marker: { size: 5 },
      hovertemplate: '%{x|%Y-%m} %{y}%<extra>단지</extra>' },
    { type: 'scatter', mode: 'lines', name: `${b.name} 중위`, connectgaps: false,
      x: b.gu.jeonse_ratio.map((_, i) => _aptMiIso(i)), y: b.gu.jeonse_ratio,
      line: { width: 1.2, dash: 'dot', color: cssVar('--chart-muted') },
      hovertemplate: '%{x|%Y-%m} %{y}%<extra>' + b.name + '</extra>' }];
  Plotly.react('ma-jr', traces,
    _meLayout('전세가율 (전세 중위보증금 / 매매 평활가, %)', '%'), { displaylogo: false, responsive: true });
}

// 단지 월세 추이 + 전월세전환율 — 중위 월세(만원, 좌축) + 전환율(%, 우축, 같은 밴드라 면적 통제).
// 전환율 = 월세×12 / (전세 중위보증금 − 월세 중위보증금) × 100, 두 보증금이 같은 달에 있을 때.
function _renderAptWolse() {
  const bd = _aptBand(), el = document.getElementById('ma-wolse');
  const hasW = bd && bd.wolse && bd.wolse.mi.length > 0;
  el.style.display = hasW ? '' : 'none';
  if (!hasW) return;
  const rx = bd.wolse.mi.map(_aptMiIso), rent = bd.wolse.rent;
  const jdepo = {};                                  // 전세 중위보증금: mi → depo (전환율 분모용)
  for (let k = 0; k < bd.jeonse.mi.length; k++) jdepo[bd.jeonse.mi[k]] = bd.jeonse.depo[k];
  const cx = [], cy = [];
  for (let k = 0; k < bd.wolse.mi.length; k++) {
    const jd = jdepo[bd.wolse.mi[k]], wd = bd.wolse.depo[k];
    if (jd == null || jd - wd <= 0) continue;        // 전세보증금 데이터 없거나 분모 ≤0 → 건너뜀
    cx.push(_aptMiIso(bd.wolse.mi[k]));
    cy.push(+(bd.wolse.rent[k] * 12 / (jd - wd) * 100).toFixed(2));
  }
  const traces = [
    { type: 'scatter', mode: 'lines+markers', name: '중위 월세(만원)', x: rx, y: rent,
      line: { width: 2, color: cssVar('--accent') }, marker: { size: 5 },
      hovertemplate: '%{x|%Y-%m} 월 %{y}만원<extra>월세</extra>' },
    { type: 'scatter', mode: 'lines+markers', name: '전월세전환율(%)', x: cx, y: cy, yaxis: 'y2',
      line: { width: 1.6, color: PALETTE[3], dash: 'dot' }, marker: { size: 4 },
      hovertemplate: '%{x|%Y-%m} %{y}%<extra>전환율</extra>' }];
  const layout = _meLayout('월세·전월세전환율 (좌: 중위 월세 만원 · 우: 전환율 %)', '');
  layout.yaxis2 = { overlaying: 'y', side: 'right', ticksuffix: '%', showgrid: false,
                    tickfont: { color: cssVar('--chart-muted') } };
  Plotly.react('ma-wolse', traces, layout, { displaylogo: false, responsive: true });
}

function _renderAptStartOptions() {
  const bd = _aptBand(), sel = document.getElementById('ma-bt-start');
  if (!bd) { sel.innerHTML = ''; return; }
  sel.innerHTML = bd.sale.mi.map(mi => `<option value="${mi}">${_aptMiIso(mi).slice(0, 7)}</option>`).join('');
  if (state.apt.sel.startMi == null || !bd.sale.mi.includes(state.apt.sel.startMi))
    state.apt.sel.startMi = bd.sale.mi[0];
  sel.value = String(state.apt.sel.startMi);
}

function _renderAptBacktest() {
  const d = state.apt.index, b = _aptBundle(), bd = _aptBand();
  if (!d || !b || !bd) return;
  const note = document.getElementById('ma-bt-note');
  const cards = document.getElementById('ma-bt-cards');
  const startMi = state.apt.sel.startMi;
  const g = RE_APT.guards(bd, d.bt_guards, bd.bt ? startMi : null);
  if (!bd.bt || !g.ok) {                                         // 희박 가드 — 추이만 제공
    cards.innerHTML = '';
    Plotly.purge(document.getElementById('ma-bt'));
    note.textContent = `⚠ 데이터 부족으로 백테스트 생략 — ${g.reason || '거래 희박'}. 위 추이 차트만 참고하세요.`;
    return;
  }
  note.textContent = `⚠ 단지 월 중위가는 거래 희박월 직전가 유지(ffill)·${d.smooth}개월 평활 — ` +
    '실제 체결 변동보다 부드럽게 보이고, 동일주택 반복거래가 아니라 구성편향이 남습니다. ' +
    '세 곡선 모두 같은 비용을 차감해 비교합니다(양도세 미반영).';
  const costs = { entry: d.costs.entry, holdingAnnual: d.costs.holding_annual, exitCost: 0 };
  const dense = RE_APT.denseSeries(bd.sale, d.n_months, { smooth: d.smooth });
  const rng = RE_APT.validRange(dense);
  const s0 = Math.max(rng.first, startMi == null ? rng.first : startMi);
  if (rng.last - s0 < 12) {
    cards.innerHTML = '';
    Plotly.purge(document.getElementById('ma-bt'));
    note.textContent = '⚠ 선택한 매수 시점 이후 데이터가 12개월 미만 — 시점을 앞당겨 보세요.';
    return;
  }
  const dates = [];
  for (let i = s0; i <= rng.last; i++) dates.push(_aptMiIso(i));
  const series = [{ name: `단지 (전용 ${bd.area}㎡)`, color: cssVar('--accent'), w: 2,
                    nav: RE_APT.netNav(dense.slice(s0, rng.last + 1), costs) }];
  const guSparse = { mi: [], px: [] };                           // 시군구 중위 — 같은 평활·같은 비용
  b.gu.sale_ppa.forEach((v, i) => { if (v != null) { guSparse.mi.push(i); guSparse.px.push(v); } });
  const guDense = RE_APT.denseSeries(guSparse, d.n_months, { smooth: d.smooth });
  if (guDense[s0] != null && guDense[rng.last] != null)
    series.push({ name: `${b.name} 중위`, color: PALETTE[1], w: 1.3,
                  nav: RE_APT.netNav(guDense.slice(s0, rng.last + 1), costs) });
  if (b.index && b.index.values[s0] != null) {                   // 부동산원 실거래지수(도시)
    const iv = b.index.values.slice(s0, rng.last + 1);
    if (!iv.some(v => v == null))
      series.push({ name: b.index.name, color: PALETTE[2], w: 1.3, nav: RE_APT.netNav(iv, costs) });
  }
  // 갭투자 오버레이: 매수 시점 전세가율로 전세 무이자 레버리지(1/(1−전세가율)) 적용한 자기자본 NAV.
  // 이 프로젝트의 '살아남은 엣지' — 전세보증금 무이자 레버리지를 단지 단위로 적용.
  let gapRatio = null;
  if (bd.jeonse.mi.length) {
    const jDense = RE_APT.denseSeries({ mi: bd.jeonse.mi, px: bd.jeonse.depo }, d.n_months, { smooth: d.smooth });
    for (let k = s0; k <= rng.last; k++) {        // 매수시점 이후 전세가 처음 잡히는 달의 전세가율(진입 레버)
      if (jDense[k] != null && dense[k]) { gapRatio = jDense[k] / dense[k]; break; }
    }
  }
  if (gapRatio != null && gapRatio > 0.2 && gapRatio < 0.95) {
    series.push({ name: `갭 매수 (전세레버 ${(1 / (1 - gapRatio)).toFixed(1)}x)`, color: PALETTE[4], w: 1.6,
                  nav: RE_APT.gapEquityNav(dense.slice(s0, rng.last + 1), gapRatio, costs), gap: true });
    note.textContent += ` 갭 매수선은 매수월 전세가율 ${(gapRatio * 100).toFixed(0)}%(레버 ` +
      `${(1 / (1 - gapRatio)).toFixed(1)}x)로 집값 변동을 증폭 — ⚠ 자기자본 가치만 표시하며 역전세 시 보증금 반환 현금부담은 별도 리스크.`;
  }
  cards.innerHTML = series.map(s => {
    const mt = computeMetrics(dates, s.nav, 12);
    return `<div class="ext-card"><div class="lab">${s.name}</div>` +
      `<div class="val">${_apct(mt.CAGR)}</div>` +
      `<div class="sub">연복리 · MDD ${_apct(mt.mdd)} · 총 ${_apct(mt.total, 0)}</div></div>`;
  }).join('');
  const traces = series.map((s, i) => ({
    type: 'scatter', mode: 'lines', name: s.name, x: dates, y: s.nav,
    line: { width: s.w, color: s.color, dash: s.gap ? 'dash' : (i === 0 ? undefined : 'dot') },
    hovertemplate: '%{x|%Y-%m} %{y:.3f}<extra>' + s.name + '</extra>',
  }));
  Plotly.react('ma-bt', traces,
    _meLayout(`매수후보유 NAV (${dates[0].slice(0, 7)} 매수 = 1.0, 비용 차감)`, ''),
    { displaylogo: false, responsive: true });
}

function _renderAptTx() {
  const tx = state.apt.txCache[state.apt.sel.sgg];
  const bd = _aptBand(), c = _aptComplex();
  const cap = document.getElementById('ma-tx-cap'), wrap = document.getElementById('ma-tx');
  if (!bd || !c) { cap.textContent = ''; wrap.innerHTML = ''; return; }
  if (!tx) {
    cap.textContent = state.apt.txFail[state.apt.sel.sgg]
      ? '거래 상세를 불러오지 못했습니다 — 시계열·백테스트만 표시' : '거래 상세 불러오는 중…';
    wrap.innerHTML = '';
    return;
  }
  const idxs = [];
  let total = 0;
  for (let i = tx.tx.ci.length - 1; i >= 0; i--) {               // 파일은 오름차순 → 역순=최신순
    if (tx.tx.ci[i] !== state.apt.sel.ci || Math.floor(tx.tx.area[i] / 10) !== bd.b) continue;
    total++;
    if (idxs.length < 1000) idxs.push(i);
  }
  const SIDE = { 0: '매매', 1: '전세', 2: '월세' };
  const rentArr = tx.tx.rent || [];                              // 월세(만원) — side=2 에만 의미
  const body = idxs.map(i => {
    const a = tx.tx.area[i] / 10, p = tx.tx.price[i], side = tx.tx.side[i];
    const dayS = tx.tx.day[i] == null ? '' : '-' + String(tx.tx.day[i]).padStart(2, '0');
    // 가격: 매매=거래가(억), 전세=보증금(억), 월세=보증금(억)/월세(만원)
    const priceCell = p == null ? '-' : (side === 2
      ? `${(p / 10000).toFixed(1)}억 / 월 ${(rentArr[i] || 0).toLocaleString()}만`
      : `${(p / 10000).toFixed(1)}억`);
    return `<tr><td>${_aptMiIso(tx.tx.mi[i]).slice(0, 7)}${dayS}</td>` +
      `<td>${SIDE[side] || '전세'}</td><td>${a}㎡</td>` +
      `<td>${tx.tx.floor[i] == null ? '-' : tx.tx.floor[i] + '층'}</td>` +
      `<td>${priceCell}</td></tr>`;
  }).join('');
  wrap.innerHTML = '<table class="metrics"><thead><tr><th>거래일</th><th>구분</th><th>전용</th>' +
    `<th>층</th><th>가격(억)·월세</th></tr></thead><tbody>${body}</tbody></table>`;
  cap.textContent = `${c.apt} 전용 ${bd.area}㎡ 실거래 — 최근 ${tx.window_years}년 ${total.toLocaleString()}건` +
    (total > idxs.length ? ` 중 최신 ${idxs.length}건 표시` : '') + ' (국토교통부, 매매가·전세/월세 보증금·월세)';
}

// 구 내 단지 횡단면 선택 전략(연구용) — 번들의 사전계산 NAV(동일비중·모멘텀·밸류·콤보)를 그린다.
// 단지 선택과 무관(구 단위) — 구 번들 로드 시 1회 렌더. 거래 가능 전략이 아니라 신호 연구.
function _renderAptSelect(b) {
  const note = document.getElementById('ma-sel-note');
  const cards = document.getElementById('ma-sel-cards');
  const el = document.getElementById('ma-sel');
  const sel = b && b.select;
  if (!sel || !sel.curves || !sel.dates) {
    cards.innerHTML = ''; note.textContent = `${b ? b.name + ' — ' : ''}선택 전략 표본 부족(장기 거래 단지 8개 미만) — 생략.`;
    Plotly.purge(el); return;
  }
  note.textContent = `${b.name} 최근 ${Math.round(sel.dates.length / 12)}년 내내 거래된 단지 ${sel.universe}개를 ` +
    '매월 신호로 Top10 동일비중 보유(연 1회 리밸·부동산 라운드트립 비용 차감), 벤치=동일비중. ' +
    '⚠ 아파트는 비유동·통째 매수라 월별 리밸이 비현실적이고, 구간 내내 거래된 단지만 남겨 생존편향이 있는 ' +
    '**신호 예측력 연구**입니다(거래 가능 전략 아님). 선택 신호가 동일비중을 못 이기면 "분산 보유" 손이 낫다는 뜻.';
  const names = Object.keys(sel.curves);
  cards.innerHTML = names.map((nm, i) => {
    const mt = computeMetrics(sel.dates, sel.curves[nm], 12);
    return `<div class="ext-card"><div class="lab">${nm}</div><div class="val">${_apct(mt.CAGR)}</div>` +
      `<div class="sub">연복리 · MDD ${_apct(mt.mdd)} · 총 ${_apct(mt.total, 0)}</div></div>`;
  }).join('');
  const traces = names.map((nm, i) => ({
    type: 'scatter', mode: 'lines', name: nm, x: sel.dates, y: sel.curves[nm],
    line: { width: i === 0 ? 2.2 : 1.4, color: i === 0 ? cssVar('--accent') : PALETTE[i],
            dash: i === 0 ? undefined : 'dot' },
    hovertemplate: '%{x|%Y-%m} %{y:.3f}<extra>' + nm + '</extra>',
  }));
  Plotly.react(el, traces, _meLayout(`${b.name} 단지 선택 전략 NAV (시작=1.0, 비용 차감)`, ''),
    { displaylogo: false, responsive: true });
}

function _jumpToApt(city, regionShort, aptName, umd, area) {     // explore 표 → 단지 뷰 점프
  const entry = state.manifest.find(mf => mf.mode === 'molit_apt' && mf.category === 're_' + city);
  if (!entry) return;
  state.apt.preselect = { region: regionShort, apt: aptName, umd: umd || '', area: isNaN(area) ? null : area };
  if (state.nav.group === entry.group) loadTool(entry, 'molit_apt');
  else setGroup(entry.group);                                    // setGroup→setCurrency→loadTool 체인
}

// 시장심리 분류 (signals.py와 동일 임계·설명) — {l:라벨, c:색, d:설명}.
function _fgClass(v) { if (v == null) return null; return v <= 24 ? { l: '극단적 공포', c: '#dc2626', d: '시장에 강한 공포 — 종종 매수 기회' } : v <= 44 ? { l: '공포', c: '#ea580c', d: '투자자들이 위험을 회피 중' } : v <= 55 ? { l: '중립', c: '#6b7280', d: '균형 잡힌 시장 심리' } : v <= 74 ? { l: '탐욕', c: '#84cc16', d: '강한 매수 심리 — 주의 필요' } : { l: '극단적 탐욕', c: '#10b981', d: '시장 과열 — 종종 매도 기회' }; }
function _vixClass(v) { if (v == null) return null; return v < 15 ? { l: '평온', c: '#10b981', d: '시장 안정 / 변동성 낮음' } : v < 20 ? { l: '정상', c: '#84cc16', d: '평소 변동성 수준' } : v < 30 ? { l: '불안', c: '#ea580c', d: '변동성 상승 / 투자자 우려' } : v < 40 ? { l: '공포', c: '#dc2626', d: '큰 변동성 / 시장 스트레스' } : { l: '패닉', c: '#991b1b', d: '극단적 변동성 / 위기 상황' }; }
function _dxyClass(v) { if (v == null) return null; return v < 95 ? { l: '약달러', c: '#10b981', d: '위험자산(주식·코인) 유리' } : v < 105 ? { l: '정상 범위', c: '#6b7280', d: '평소 달러 강도' } : { l: '강달러', c: '#ea580c', d: '위험자산 부담 / Risk-off' }; }
function _gsrClass(v) { if (v == null) return null; return v < 50 ? { l: 'Silver 강세', c: '#10b981', d: '위험 선호 / 산업 수요 강함' } : v < 80 ? { l: '정상 범위', c: '#6b7280', d: '평소 금/은 비율' } : { l: 'Gold 강세', c: '#ea580c', d: '위험 회피 / 안전자산 선호' }; }
function _kimchiClass(p) { if (p == null) return null; return p >= 20 ? { l: '극단적 과열', c: '#991b1b', d: '한국 시장 매우 과열 — 매수 주의' } : p >= 15 ? { l: '과열', c: '#dc2626', d: '한국 매수세 강함' } : p >= 10 ? { l: '약간 높음', c: '#ea580c', d: '한국이 글로벌 대비 비쌈' } : p > -10 ? { l: '정상', c: '#6b7280', d: '글로벌과 동조' } : p > -15 ? { l: '약간 낮음', c: '#84cc16', d: '한국이 글로벌 대비 쌈' } : p > -20 ? { l: '역김프', c: '#10b981', d: 'Risk-off / 청산 압박' } : { l: '극단적 역김프', c: '#14b8a6', d: '한국 시장 매우 저평가' }; }
const SIG_COLOR = { red: '#dc2626', yellow: '#eab308', green: '#16a34a', na: '#9ca3af' };

// 공포·탐욕 게이지 바(0~100 그라디언트 + 현재값 바늘). cls={l,c,d}, subhtml=추가행.
function _fgGauge(title, value, cls, subhtml) {
  if (value == null || isNaN(value)) return '';
  const pct = Math.max(0, Math.min(100, value)), col = cls ? cls.c : 'var(--fg)';
  return `<div class="fg-gauge"><div class="fg-head"><span class="fg-title">${title}</span>` +
    `<span class="fg-val" style="color:${col}">${Math.round(value)}</span>` +
    `<span class="fg-lab" style="color:${col}">${cls ? cls.l : ''}</span></div>` +
    `<div class="fg-bar"><span class="fg-needle" style="left:${pct}%"></span></div>` +
    `<div class="fg-scale"><span>0 극공포</span><span>25</span><span>50 중립</span><span>75</span><span>100 극탐욕</span></div>` +
    (cls && cls.d ? `<div class="fg-desc">${cls.d}</div>` : '') + (subhtml || '') + `</div>`;
}

// 시장심리 추세 차트 — 분류 임계와 동일한 컬러 존(_vixClass/_dxyClass/_gsrClass/_fgClass 대응)
const VIX_ZONES = [[0, 15, '#10b981'], [15, 20, '#84cc16'], [20, 30, '#ea580c'], [30, 40, '#dc2626'], [40, 200, '#991b1b']];
const DXY_ZONES = [[0, 95, '#10b981'], [95, 105, '#6b7280'], [105, 200, '#ea580c']];
const GSR_ZONES = [[0, 50, '#10b981'], [50, 80, '#6b7280'], [80, 400, '#ea580c']];
const CRYPTO_ZONES = [[0, 25, '#dc2626'], [25, 45, '#ea580c'], [45, 55, '#6b7280'], [55, 75, '#84cc16'], [75, 100, '#10b981']];

// .chart 컨테이너의 '내용영역' 높이(전체 − 패딩 − 보더). Plotly SVG 를 이 높이로 그려야 박스 안에
// 꼭 맞는다 — clientHeight(=내용+패딩)로 그리면 SVG 가 패딩만큼 박스 밑으로 넘쳐 바로 아래 캡션
// (#senti-note)을 덮는다(헤드리스 측정: clientHeight +7px 침범 vs 내용영역 −9px 여유). 높이를 안
// 주면 Plotly 가 컨테이너를 못 재 기본 450px 로 그릴 수도 있어, 어느 경우든 이 값으로 명시한다.
function _chartBodyHeight(elId) {
  const el = document.getElementById(elId);
  const cs = getComputedStyle(el);
  const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const body = el.clientHeight - padV;                 // 보일 때: 정확한 내용영역 높이
  if (body > 40) return body;
  // 조상 숨김 등으로 측정 0 → 지정 height(border-box) − 패딩 − 보더로 추정, 없으면 282(=300px 박스).
  const borderV = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
  const styleH = parseFloat(cs.height);
  return styleH > 40 ? (styleH - padV - borderV) : 282;
}

// 범용 추세 라인 차트(+ 선택적 임계 컬러 존). points: [{t,v}]. 숨김 div 0폭 회피 위해 보일 때 호출.
function _sentiChart(elId, title, points, zones, opts = {}) {
  const pts = (points || []).filter(p => p && p.v != null);
  if (!pts.length) { setHidden(elId, true); return; }
  setHidden(elId, false);   // 보여야 컨테이너 높이를 잴 수 있음(숨김 상태면 0 → _chartBodyHeight 폴백)
  const layout = baseLayout(title, opts.ytitle || '');
  layout.height = _chartBodyHeight(elId);   // 내용영역 높이로 그려 캡션 겹침 방지(+패딩 오버플로 제거)
  if (opts.yrange) layout.yaxis.range = opts.yrange;
  if (zones) layout.shapes = zones.map(([y0, y1, c]) =>
    ({ type: 'rect', xref: 'paper', x0: 0, x1: 1, yref: 'y', y0, y1, fillcolor: c, opacity: 0.1, line: { width: 0 }, layer: 'below' }));
  Plotly.react(elId, [{ type: 'scatter', mode: 'lines', x: pts.map(p => p.t), y: pts.map(p => p.v),
    line: { color: cssVar('--chart-fg'), width: 2 }, hovertemplate: '%{y:,.2f}<extra>%{x}</extra>' }], layout, PLOTCFG);
}

// 금·은 가격 2축(스케일 차이 큼: 금 ~$수천/oz · 은 ~$수십/oz)
function _metalPriceChart(elId, gold, silver) {
  const g = (gold || []).filter(p => p && p.v != null), s = (silver || []).filter(p => p && p.v != null);
  if (!g.length && !s.length) { setHidden(elId, true); return; }
  setHidden(elId, false);   // 보여야 컨테이너 높이를 잴 수 있음 — _sentiChart 와 동일 이유
  const muted = cssVar('--chart-muted');
  const layout = baseLayout('금·은 가격 (5년)', '금 $/oz');
  layout.height = _chartBodyHeight(elId);   // 내용영역 높이로 그려 캡션 겹침 방지
  layout.yaxis2 = { title: { text: '은 $/oz', font: { color: muted } }, overlaying: 'y', side: 'right', showgrid: false, tickfont: { color: muted } };
  const tr = [];
  if (g.length) tr.push({ type: 'scatter', mode: 'lines', name: '금', x: g.map(p => p.t), y: g.map(p => p.v), line: { color: '#f59e0b', width: 2 }, hovertemplate: '금 $%{y:,.0f}<extra></extra>' });
  if (s.length) tr.push({ type: 'scatter', mode: 'lines', name: '은', x: s.map(p => p.t), y: s.map(p => p.v), yaxis: 'y2', line: { color: '#9ca3af', width: 2 }, hovertemplate: '은 $%{y:,.2f}<extra></extra>' });
  Plotly.react(elId, tr, layout, PLOTCFG);
}

function _cryptoFgChart(elId, cf) {
  if (!cf || !cf.history || !cf.history.length) { setHidden(elId, true); return; }
  const pts = [...cf.history].reverse().map(p => ({ t: new Date(p.timestamp * 1000).toISOString().slice(0, 10), v: p.value }));
  _sentiChart(elId, '크립토 공포·탐욕 30일', pts, CRYPTO_ZONES, { ytitle: '지수', yrange: [0, 100] });
}

// 카드 1장 HTML(색·라벨·설명·임계)
function _sentiCard(title, val, cls, hint, thresh) {
  const col = cls ? cls.c : 'var(--fg)';
  return `<div class="senti-card"><div class="senti-t">${title}</div>` +
    `<div class="senti-v" style="color:${col}">${val}</div>` +
    `<div class="senti-l" style="color:${col}">${cls ? cls.l : ''}</div>` +
    (cls && cls.d ? `<div class="senti-s">${cls.d}</div>` : (hint ? `<div class="senti-s">${hint}</div>` : '')) +
    (thresh ? `<div class="senti-th">${thresh}</div>` : '') + `</div>`;
}

function renderSentiment(d) {
  // 게이지·카드(순수 HTML)를 주제별 컨테이너에 분배 — 차트는 setSentimentView 에서 보일 때 렌더
  // 미국 증시: CNN 공포·탐욕 게이지 + VIX 카드
  let usFg = '';
  if (d.cnn_fg && d.cnn_fg.score != null) {
    const prev = [['전일', d.cnn_fg.previous_close], ['1주전', d.cnn_fg.previous_1_week], ['1달전', d.cnn_fg.previous_1_month]]
      .filter(([, v]) => v != null).map(([k, v]) => `<span><b>${_anum(v, 0)}</b> ${k}</span>`).join('');
    usFg = _fgGauge('CNN 공포·탐욕', d.cnn_fg.score, _fgClass(d.cnn_fg.score),
      `<div class="fg-prev">🇺🇸 미국 주식${d.cnn_fg.rating ? ' · ' + d.cnn_fg.rating : ''}${prev ? ' · ' + prev : ''}</div>`);
  }
  document.getElementById('senti-fg-us').innerHTML = usFg;
  document.getElementById('senti-cards-us').innerHTML =
    _sentiCard('VIX 변동성', _anum(d.vix), _vixClass(d.vix), 'S&P500 향후 30일 내재변동성', '평온&lt;15 · 정상15-20 · 불안20-30 · 공포30-40 · 패닉≥40');

  // 달러·환율: DXY 카드
  document.getElementById('senti-cards-fx').innerHTML =
    _sentiCard('달러 인덱스 (DXY)', _anum(d.dxy), _dxyClass(d.dxy), '6통화 대비 달러 강도', '약달러&lt;95 · 정상95-105 · 강달러≥105');

  // 귀금속: 금/은비 카드 + 금 김프 카드
  let metalCards = _sentiCard('금/은 비율', _anum(d.gold_silver_ratio), _gsrClass(d.gold_silver_ratio),
    `금 $${_anum(d.gold, 0)} · 은 $${_anum(d.silver)}`, 'Silver&lt;50 · 정상50-80 · Gold≥80(위험회피)');
  if (d.gold_kimchi) metalCards += _sentiCard('금 김프', _apct(d.gold_kimchi.premium_pct / 100), _kimchiClass(d.gold_kimchi.premium_pct),
    'KRX 금 vs 국제(USD 환산)', '양수=한국이 비쌈');
  document.getElementById('senti-cards-metal').innerHTML = metalCards;

  // 코인: 크립토 공포·탐욕 게이지 + 비트 김프 카드
  let coinFg = '';
  if (d.crypto_fg && d.crypto_fg.value != null) {
    coinFg = _fgGauge('크립토 공포·탐욕', d.crypto_fg.value, _fgClass(d.crypto_fg.value),
      `<div class="fg-prev">🪙 코인${d.crypto_fg.classification ? ' · ' + d.crypto_fg.classification : ''}</div>`);
  }
  document.getElementById('senti-fg-coin').innerHTML = coinFg;
  document.getElementById('senti-cards-coin').innerHTML = d.btc_kimchi
    ? _sentiCard('비트코인 김프', _apct(d.btc_kimchi.premium_pct / 100), _kimchiClass(d.btc_kimchi.premium_pct),
        `업비트 ${_krwCompact(d.btc_kimchi.upbit_krw)}`, '정상|값|&lt;10% · 과열15-20% · 극단≥20%') : '';

  const errs = Object.keys(d.errors || {});
  document.getElementById('senti-note').textContent = errs.length
    ? _L(`미수신 지표: ${errs.join(', ')} (소스 일시 차단/지역제한 가능 — best-effort)`, `Not received: ${errs.join(', ')} (source may be temporarily blocked or region-limited — best-effort)`) : '';

  if (!state._sentiWired) {                  // 내부 탭 1회 와이어링(낙원계산기 모드 토글과 동일 방식)
    document.querySelectorAll('#senti-subtabs button').forEach(b =>
      b.addEventListener('click', () => setSentimentView(b.dataset.view)));
    state._sentiWired = true;
  }
  setSentimentView(state.sentimentView || 'us');
}

function setSentimentView(view) {
  state.sentimentView = view;
  ['us', 'fx', 'metal', 'coin'].forEach(v => setHidden('senti-' + v, v !== view));
  document.querySelectorAll('#senti-subtabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const d = state.tool && state.tool.data; if (!d) return;
  const S = d.series || {};
  if (view === 'us') _sentiChart('chart-vix', 'VIX 변동성 (5년)', S.vix, VIX_ZONES, { ytitle: 'VIX' });
  else if (view === 'fx') _sentiChart('chart-dxy', '달러 인덱스 DXY (5년)', S.dxy, DXY_ZONES, { ytitle: 'DXY' });
  else if (view === 'metal') { _sentiChart('chart-gsr', '금/은 비율 (5년)', S.gold_silver_ratio, GSR_ZONES, { ytitle: '배' }); _metalPriceChart('chart-metal', S.gold, S.silver); }
  else if (view === 'coin') _cryptoFgChart('chart-crypto', d.crypto_fg);
}

const TREND_CT = [
  ['surge', '급등', '3주(15거래일) 종가 변화율 — 15%/25% 임계'],
  ['volume', '거래량', '최근 5일 평균 / 이전 45일 평균 — 1.5×/2.5× 임계'],
  ['consecutive', '연속상승', '최근 10거래일 중 상승일 수 — 6/8 임계'],
  ['gap_reversal', '갭반전', '갭상승 후 전일저가 이탈 횟수(10일) — 1/2회 임계'],
  ['ma200_distance', 'MA200이격', '200일선 대비 이격도 — +30%/+70% 임계'],
  ['ma30week', '30주선', '150일선 대비 위치(Stage 분석) — ±2% 임계']];
const TREND_RE = [
  ['ma30_slope', '30주↗', '30주선(150MA) 4주 슬로프 — 전환구간 +0.3~+2.0% 🟢'],
  ['ma30_position', '30주위', '30주선 대비 위치 — 방금 돌파 0~+10% 🟢'],
  ['base_width', '베이스', '8주 베이스 폭 (max−min)/min — ≤15% 🟢'],
  ['from_low52w', '저점', '52주 저점 대비 — +20~+50% 🟢'],
  ['breakout_volume', '거래량', 'Breakout 거래량 5일/직전20일 — ≥1.5× 🟢'],
  ['ma200_slope', '200d↗', '200일선 4주 슬로프 — +0.3~+1.5% 🟢']];

function _trendDot(sig, lab) {
  return `<td data-label="${lab}" style="text-align:center"><span class="sig-dot" style="background:${SIG_COLOR[sig] || SIG_COLOR.na}" title="${sig}"></span></td>`;
}
function _trendBadge(cls, txt, lab) {
  return `<td data-label="${lab}" style="text-align:center"><span class="grade ${cls}">${txt}</span></td>`;
}
function _trendTableHTML(order, assets, SIGN, getSignals, compHead, compCell) {
  const head = '<thead><tr><th class="name">자산</th>' + SIGN.map(s => `<th title="${s[2]}">${s[1]}</th>`).join('') + compHead + '</tr></thead>';
  const rows = order.filter(s => assets[s]).map(sym => {
    const a = assets[sym], sigs = getSignals(a) || {};
    return `<tr><td class="name" data-label="자산">${a.label || sym}</td>` +
      SIGN.map(s => _trendDot(sigs[s[0]], s[1])).join('') + compCell(a) + '</tr>';
  }).join('');
  return head + '<tbody>' + rows + '</tbody>';
}

function renderTrend(d) {
  const order = d.order || Object.keys(d.assets || {});
  // 천장(매도) 표 — 6신호 + 경보
  document.getElementById('trend-table').innerHTML = _trendTableHTML(order, d.assets, TREND_CT,
    a => a.signals,
    '<th title="빨간 신호 개수: 0개 🟢 안전 / 1~2개 🟡 주의 / 3개+ 🔴 경보">경보</th>',
    a => a.composite === 'red' ? _trendBadge('low', '경보', '경보')
      : a.composite === 'yellow' ? _trendBadge('medium', '주의', '경보') : _trendBadge('high', '안전', '경보'));
  // 재진입(매수) 표 — Stage-2 6신호 + 종합
  const ret = document.getElementById('trend-reentry-table');
  if (ret) ret.innerHTML = _trendTableHTML(order, d.assets, TREND_RE,
    a => (a.reentry && a.reentry.signals) || {},
    '<th title="초록 신호 개수: 3개+ 🟢 재진입 영역 / 1~2개 🟡 / 0개 🔴">종합</th>',
    a => { const r = (a.reentry && a.reentry.composite) || 'na'; return r === 'green' ? _trendBadge('high', '재진입', '종합')
      : r === 'yellow' ? _trendBadge('medium', '관찰', '종합') : _trendBadge('low', '아직', '종합'); });
  const errs = Object.keys(d.errors || {});
  document.getElementById('trend-meta').textContent =
    _L(`기준일 ${d.as_of || '-'} · 천장(매도)·재진입(매수) 각 6신호. 정보용(투자권유 아님).`, `As of ${d.as_of || '-'} · 6 signals each for top (sell) and re-entry (buy). For information only (not investment advice).`)
    + (errs.length ? _L(` · 미수신: ${errs.join(', ')}`, ` · not received: ${errs.join(', ')}`) : '');
  setupBacktest(d);
}

// ── 시그널 정확도 백테스트 (사전계산 결과 렌더; 모드 토글 + 자산 드롭다운) ──
function setupBacktest(d) {
  const bt = d.backtest || {};
  const sel = document.getElementById('bt-asset');
  if (!sel) return;
  const syms = (d.order || Object.keys(bt)).filter(s => bt[s]);
  if (!syms.length) { setHidden('backtest-block', true); return; }
  setHidden('backtest-block', false);
  sel.innerHTML = syms.map(s => `<option value="${s}">${bt[s].label || s}</option>`).join('');
  if (!state.trendBt || !bt[state.trendBt.sym]) state.trendBt = { sym: syms[0], mode: 'climax_top' };
  sel.value = state.trendBt.sym;
  document.querySelectorAll('#bt-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === state.trendBt.mode));
  state._btData = d;
  if (!state._btWired) {
    sel.addEventListener('change', () => { state.trendBt.sym = sel.value; renderBacktest(); });
    document.querySelectorAll('#bt-mode button').forEach(b => b.addEventListener('click', () => {
      state.trendBt.mode = b.dataset.mode;
      document.querySelectorAll('#bt-mode button').forEach(x => x.classList.toggle('active', x === b));
      renderBacktest();
    }));
    state._btWired = true;
  }
  renderBacktest();
}

function renderBacktest() {
  const d = state._btData; if (!d) return;
  const { sym, mode } = state.trendBt;
  const rep = ((d.backtest || {})[sym] || {})[mode];
  if (!rep) return;
  const isCT = mode === 'climax_top', markColor = isCT ? '#dc2626' : '#16a34a';
  const ps = rep.price_series || [], trigs = ps.filter(p => p.triggered);
  const traces = [
    { type: 'scatter', mode: 'lines', name: '종가', x: ps.map(p => p.date), y: ps.map(p => p.close),
      line: { color: cssVar('--chart-muted'), width: 1.3 }, hoverinfo: 'skip' },
    { type: 'scatter', mode: 'markers', name: isCT ? '천장 신호' : '바닥 신호',
      x: trigs.map(p => p.date), y: trigs.map(p => p.close),
      marker: { size: 10, color: markColor, symbol: isCT ? 'triangle-down' : 'triangle-up', line: { width: 1, color: cssVar('--chart-paper') } },
      hovertemplate: '%{x}<br>%{y}<extra></extra>' },
  ];
  const layout = baseLayout('', '종가 (로그)'); layout.yaxis.type = 'log';
  layout.legend = { orientation: 'h', y: -0.18, font: { size: 10, color: cssVar('--chart-fg') } };
  Plotly.react('bt-chart', traces, layout, PLOTCFG);

  const s = rep.summary || {}, H = ['d20', 'd60', 'd120', 'd250'], HL = ['+20일', '+60일', '+120일', '+250일'];
  const srow = (label, obj) => `<tr><td class="name" data-label="구분">${label}</td>` +
    H.map((h, i) => `<td data-label="${HL[i]}">${_apct(obj[h])}</td>`).join('') + '</tr>';
  const hr = s.hit_rate || {};
  document.getElementById('bt-summary').innerHTML =
    '<thead><tr><th class="name">구분</th>' + HL.map(l => `<th>${l}</th>`).join('') + '</tr></thead><tbody>' +
    srow('신호 평균 수익', s.trigger_avg_fwd || {}) + srow('베이스라인 평균', s.baseline_avg_fwd || {}) +
    `<tr><td class="name" data-label="구분">${isCT ? '적중률 (≤−5/−10%)' : '적중률 (≥+5/+10%)'}</td>` +
    `<td data-label="+20일">${_apct(hr.d20)}</td><td data-label="+60일">${_apct(hr.d60)}</td>` +
    `<td data-label="+120일">${_apct(hr.d120)}</td><td data-label="+250일">–</td></tr></tbody>`;

  const evs = (rep.events || []).slice().reverse();
  document.getElementById('bt-events').innerHTML =
    '<thead><tr><th class="name">날짜</th><th>신호</th><th>+20일</th><th>+60일</th><th>+120일</th><th>+250일</th></tr></thead><tbody>' +
    (evs.length ? evs.map(e => `<tr><td class="name" data-label="날짜">${e.date}</td>` +
      `<td data-label="신호">${e.trigger_count}/6 ${(e.trigger_labels || []).join('')}</td>` +
      `<td data-label="+20일">${_apct(e.fwd.d20)}</td><td data-label="+60일">${_apct(e.fwd.d60)}</td>` +
      `<td data-label="+120일">${_apct(e.fwd.d120)}</td><td data-label="+250일">${_apct(e.fwd.d250)}</td></tr>`).join('')
      : '<tr><td class="muted" colspan="6">트리거 이벤트 없음 (표본 부족 또는 신호 미발생)</td></tr>') + '</tbody>';

  const meta = document.getElementById('bt-meta');
  if (meta) meta.textContent = _L(`${rep.start_date}~${rep.end_date} · 평가 ${rep.evaluated_days}일 · 트리거 ${s.total_triggers || 0}건 · ` +
    (isCT ? '🔴 천장: 신호 평균이 베이스라인보다 낮을수록(음수) 적중' : '🟢 바닥: 신호 평균이 베이스라인보다 높을수록(양수) 적중'),
    `${rep.start_date}~${rep.end_date} · ${rep.evaluated_days} days evaluated · ${s.total_triggers || 0} triggers · ` +
    (isCT ? '🔴 Top: a hit when the signal average is below the baseline (negative)' : '🟢 Bottom: a hit when the signal average is above the baseline (positive)'));
}

function enterAnalytics(payload) {
  state.playground = false;
  setAnalyticsMode(true);
  _crosslink('an-crosslink', payload.link_playground, '🧮 이 조합으로 직접 백테스트 (플레이그라운드) →');
  // 폴백: returns 미동봉(구 JSON)이거나 엔진 미로드 → 사전계산 그대로(기간 고정).
  if (!payload.returns || !payload.dates || typeof ANALYTICS === 'undefined') {
    state.analyticsActive = false; state.analyticsPayload = null; state.data = payload;
    document.getElementById('meta').textContent =
      `${payload.title || '정량분석'} · 생성일 ${payload.generated_at || '-'} · ${payload.n_months || 0}개월`;
    renderAnalytics(payload); return;
  }
  // 인터랙티브: 월수익 행렬을 보관하고 선택 구간을 브라우저에서 즉석 재계산.
  const wasAnalytics = state._analyticsCur != null;     // 직전도 정량분석(통화 토글)이면 구간 유지
  state.analyticsActive = true; state.analyticsPayload = payload;
  // 기간 범위 = 모든 데이터 기간 모드의 합집합(긴 기간 모드가 더 이르게 시작 — 브라우저가 고른 자산 구간으로 다시 자른다)
  const dts = payload.dates, ld = (payload.data_modes && payload.data_modes.long && payload.data_modes.long.dates) || dts;
  state.globalStart = ld[0] < dts[0] ? ld[0] : dts[0];
  state.globalEnd = ld[ld.length - 1] > dts[dts.length - 1] ? ld[ld.length - 1] : dts[dts.length - 1];
  const sEl = document.getElementById('start'), eEl = document.getElementById('end');
  sEl.min = state.globalStart; sEl.max = state.globalEnd; eEl.min = state.globalStart; eEl.max = state.globalEnd;
  if (wasAnalytics) {                                   // 통화 토글: 기존 선택 구간 유지(유효 범위로 클램프)
    if (!sEl.value || sEl.value < state.globalStart || sEl.value > state.globalEnd) sEl.value = state.globalStart;
    if (!eEl.value || eEl.value > state.globalEnd || eEl.value < state.globalStart) eEl.value = state.globalEnd;
  } else {                                              // 새 진입: 전체기간 기본(‘전체’ 프리셋)
    setActivePreset(0);
  }
  state._analyticsCur = payload.currency || '';
  // 분석 자산: 같은 자산 유니버스(=같은 데이터셋 통화 토글)면 선택 유지, 다른 데이터셋(예: 부동산 포함)이면 전체로 리셋.
  const allKeys = (payload.assets || []).map(a => a.key);
  const sameUniverse = Array.isArray(state._analyticsKeys)
    && state._analyticsKeys.length === allKeys.length
    && state._analyticsKeys.every((k, i) => k === allKeys[i]);
  if (!sameUniverse || !(state.selectedAssets || []).length) state.selectedAssets = allKeys.slice();
  state._analyticsKeys = allKeys;
  if (!sameUniverse) state.anMode = payload.default_mode || null;   // 데이터셋이 바뀌면 기본 모드로
  renderAnalyticsToggles();
  renderAssetSelector();
  recomputeAnalytics();
}

// 정량분석 전통 포트폴리오 유니버스 프리셋(자산 부분집합). keys=null → 전체.
const ANALYTICS_UNIVERSES = [
  { label: '전체', keys: null, tip: '현재 데이터셋의 전 자산' },
  { label: '미국 60/40', keys: ['us_stock', 'us_bond'], tip: '미국 주식·장기국채(클래식 60/40)' },
  { label: '영구 포트폴리오', keys: ['us_stock', 'us_bond', 'gold'], tip: '해리 브라운 — 주식·장기채·금(+현금)' },
  { label: '올웨더 근사', keys: ['us_stock', 'us_bond', 'gold', 'silver'], tip: '레이 달리오 풍 — 주식·채권·금·은' },
  { label: '글로벌 주식', keys: ['us_stock', 'kr_stock', 'cn_stock', 'in_stock'], tip: '미·한·중·인 주식' },
  { label: '글로벌 주식+채권', keys: ['us_stock', 'kr_stock', 'cn_stock', 'in_stock', 'us_bond', 'kr_bond'], tip: '4국 주식 + 미·한 채권' },
  { label: '부동산 비교', keys: ['re_seoul', 're_kr', 'kr_stock', 'us_stock', 'gold', 'kr_bond'], tip: '부동산(서울·전국) vs 주식·금·채권 (부동산 포함 데이터셋에서)' },
];

// 미국 ETF 정량분석용 묶음(키 = 티커). 전역 8자산 묶음(us_stock 등)은 이 유니버스에 없어 눌러도 0개가 됐다(2026-12-02 수정).
const ANALYTICS_UNIVERSES_USETF = [
  { label: '전체', keys: null, tip: '현재 데이터셋의 전 자산' },
  { label: '미국 60/40', keys: ['SPY', 'TLT'], tip: 'S&P 500 + 미국 장기국채' },
  { label: '영구 포트폴리오', keys: ['SPY', 'TLT', 'GLD'], tip: '주식·장기채·금(+현금)' },
  { label: 'SCHD·SPY·QQQ', keys: ['SCHD', 'SPY', 'QQQ'], tip: '미국 ETF 3분할' },
  { label: 'SCHD·QQQ·금', keys: ['SCHD', 'QQQ', 'GLD'], tip: '4:4:2 의 자산' },
  { label: '주식 + 금', keys: ['SCHD', 'SPY', 'QQQ', 'GLD'], tip: '정적 배분 전략 4자산(긴 기간 모드에서 1985-10~)' },
  { label: '섹터', keys: ['XLK', 'XLE', 'XLV'], tip: '기술·에너지·헬스케어' },
];
function _analyticsUniverses(p) {
  return (p.assets || []).some(a => a.key === 'SPY') ? ANALYTICS_UNIVERSES_USETF : ANALYTICS_UNIVERSES;
}

function renderAssetSelector() {
  const p = state.analyticsPayload; if (!p) return;
  const uh = document.getElementById('an-universe'), ah = document.getElementById('an-assets');
  const univ = _analyticsUniverses(p), ukind = univ === ANALYTICS_UNIVERSES_USETF ? 'usetf' : 'global';
  if (uh && uh.dataset.built !== ukind) {      // 데이터셋 종류가 바뀌면 버튼을 다시 만든다
    uh.innerHTML = univ.map((u, i) => `<button type="button" data-univ="${i}" title="${u.tip || ''}">${u.label}</button>`).join('');
    uh.dataset.built = ukind;
  }
  if (ah) {
    const sel = new Set(state.selectedAssets);
    ah.innerHTML = (p.assets || []).map(a => {
      const col = a.color || (typeof CAT_COLOR !== 'undefined' && CAT_COLOR[a.key]) || 'var(--muted)';
      return `<label class="an-asset${sel.has(a.key) ? ' on' : ''}"><input type="checkbox" data-asset="${a.key}"${sel.has(a.key) ? ' checked' : ''}/>` +
        `<span class="swatch" style="background:${col}"></span>${a.label}</label>`;
    }).join('');
  }
  if (!state._assetWired) {
    if (ah) ah.addEventListener('change', e => {
      const pp = state.analyticsPayload; if (!pp) return;   // 현재 데이터셋 기준(스테일 클로저 방지)
      const cb = e.target.closest('input[data-asset]'); if (!cb) return;
      const s = new Set(state.selectedAssets); cb.checked ? s.add(cb.dataset.asset) : s.delete(cb.dataset.asset);
      state.selectedAssets = (pp.assets || []).map(a => a.key).filter(k => s.has(k));
      recomputeAnalytics(); renderAssetSelector();
    });
    if (uh) uh.addEventListener('click', e => {
      const pp = state.analyticsPayload; if (!pp) return;
      const b = e.target.closest('button[data-univ]'); if (!b) return;
      const all = (pp.assets || []).map(a => a.key), u = _analyticsUniverses(pp)[+b.dataset.univ];
      state.selectedAssets = (u.keys || all).filter(k => all.includes(k));
      renderAssetSelector(); recomputeAnalytics();
    });
    state._assetWired = true;
  }
}

// 정량분석 토글(2026-12-02) — 리밸런싱 주기(포트폴리오 평가용, 기본 반기)와 데이터 기간(미국 ETF: 신뢰/긴 기간).
const AN_REBAL_LABEL = { monthly: '월간', quarterly: '분기', semiannual: '반기' };
function _anRebal() {
  if (!state.anRebal) { let v = null; try { v = localStorage.getItem('ql.anRebal'); } catch (e) { /* ignore */ }
    state.anRebal = AN_REBAL_LABEL[v] ? v : 'semiannual'; }
  return state.anRebal;
}
function _anModePayload(p) {                  // 선택한 데이터 기간 모드의 수익률로 바꾼 payload(얕은 복사)
  const dm = p && p.data_modes, mode = state.anMode || (p && p.default_mode) || 'reliable';
  if (!dm || !dm[mode] || !dm[mode].returns) return p;
  return Object.assign({}, p, { returns: dm[mode].returns, dates: dm[mode].dates });
}
function renderAnalyticsToggles() {
  const p = state.analyticsPayload; if (!p) return;
  const rb = document.getElementById('an-rebal'), mrow = document.getElementById('an-mode-row'), mh = document.getElementById('an-mode');
  if (rb) rb.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.rebal === _anRebal()));
  const dm = p.data_modes;
  if (mrow) mrow.classList.toggle('hidden', !dm);   // hidden 속성은 .an-select-row 의 display 에 덮인다 → 클래스
  if (dm && mh) {
    const mode = state.anMode || p.default_mode || 'reliable';
    mh.innerHTML = Object.entries(dm).map(([k, v]) =>
      `<button type="button" data-anmode="${k}" class="${k === mode ? 'active' : ''}" title="${_esc(v.note || '')}">${_esc(v.label || k)}</button>`).join('');
  }
  if (!state._anToggleWired) {
    if (rb) rb.addEventListener('click', e => {
      const b = e.target.closest('button[data-rebal]'); if (!b) return;
      state.anRebal = b.dataset.rebal; try { localStorage.setItem('ql.anRebal', state.anRebal); } catch (er) { /* ignore */ }
      renderAnalyticsToggles(); recomputeAnalytics();
    });
    if (mh) mh.addEventListener('click', e => {
      const b = e.target.closest('button[data-anmode]'); if (!b) return;
      state.anMode = b.dataset.anmode; renderAnalyticsToggles(); recomputeAnalytics();
    });
    state._anToggleWired = true;
  }
}
// 데이터 기간 안내 — 모드 설명 + 고른 자산 중 시작이 가장 늦은 자산(= 공통 구간 시작을 정하는 자산).
function _anModeNote(p, sel) {
  const el = document.getElementById('an-mode-note'), dm = p && p.data_modes; if (!el) return;
  if (!dm) { el.classList.add('hidden'); return; }
  const mode = state.anMode || p.default_mode || 'reliable', info = dm[mode] || {}, st = info.asset_start || {};
  const lab = Object.fromEntries((p.assets || []).map(a => [a.key, a.label]));
  let lim = null; for (const k of sel) if (st[k] && (!lim || st[k] > st[lim])) lim = k;
  el.classList.remove('hidden');
  el.innerHTML = (mode === 'long' ? '⚠️ ' : '') + _esc(_tr(info.note || '')) +
    (lim ? ` <span class="muted">` + _L(`· 고른 자산의 시작을 정하는 자산: <strong>${_esc(lab[lim] || lim)}</strong>(${_esc(st[lim].slice(0, 7))}~) — 빼면 기간이 길어집니다.`,
      `· The asset that sets the start of your selection: <strong>${_esc(_tr(lab[lim] || lim))}</strong> (${_esc(st[lim].slice(0, 7))}~) — remove it for a longer period.`) + '</span>' : '');
}

// 선택 구간(start/end) + 선택 자산 → 클라이언트 재계산(상관·프론티어·접점·결과지표·리스크패리티).
function recomputeAnalytics() {
  const p0 = state.analyticsPayload; if (!p0) return;
  const p = _anModePayload(p0), rebal = _anRebal();
  const allKeys = (p.assets || []).map(a => a.key);
  const sel = (state.selectedAssets && state.selectedAssets.length) ? state.selectedAssets : allKeys;
  const an = document.getElementById('an-assets-note');
  if (sel.length < 2) {                       // 프론티어엔 2개 이상 필요 — 직전 뷰 유지
    if (an) { an.classList.remove('hidden'); an.textContent = '분석할 자산을 2개 이상 선택하세요.'; }
    return;
  }
  if (an) an.classList.add('hidden');
  const { s, e } = currentWindow();
  const d = ANALYTICS.buildAnalytics(p, { s, e }, sel, { rebal });
  state.data = d; state.explorer = null;     // 탐색기 마커는 아래에서 재설정
  _anModeNote(p0, sel);
  const full = isFullPeriod(s, e), subset = sel.length < allKeys.length;
  document.getElementById('meta').textContent =
    `${d.title || '정량분석'} · ${d.n_months}개월 · ${d.period}` + (full ? ' (전체기간)' : ' · 조절구간') +
    (subset ? ` · ${sel.length}자산 선택` : '') + ` · 리밸런싱 ${AN_REBAL_LABEL[rebal]}` +
    (p0.data_modes ? ` · ${(p0.data_modes[state.anMode || p0.default_mode || 'reliable'] || {}).label || ''}` : '');
  renderAnalytics(d);
  const note = document.getElementById('an-range-note');
  if (note) {
    const small = d.n_months < 24;
    note.classList.toggle('hidden', !small);
    if (small) note.textContent = _L(`⚠️ 표본 ${d.n_months}개월 — 구간이 짧아 효율적 프론티어·접점이 불안정할 수 있습니다(24개월 이상 권장).`,
      `⚠️ Sample of ${d.n_months} months — with a short range the efficient frontier and tangency point can be unstable (24+ months recommended).`);
  }
  // 전략 탐색기: 같은 구간·자산으로 재생성 → 기본(접점) 비중·슬라이더 세팅 → 렌더
  state.explorerCtx = ANALYTICS.makeExplorer(p, { s, e }, sel, { rebal });
  initExplorer();
  renderExplorer();
}

function renderAnalytics(d) {
  document.getElementById('an-period').textContent = d.period ? `· ${d.period}` : '';
  const note = document.getElementById('an-frontier-note');
  const hasMk = d.frontier && d.frontier.markowitz && (d.frontier.markowitz.curve_mv || []).length;
  const _netTail = _L(' 프론티어·최적점은 총수익(거래비용 전) 최적화 — 아래 「포트폴리오 결과」 표에 비용 반영(월 리밸) 수치를 병기.',
    ' The frontier and optimal points optimize total return (before trading costs) — the “Portfolio results” table below also shows figures with costs (monthly rebalancing).');
  if (note && d.frontier && IS_EN) note.textContent = (hasMk
    ? `Markowitz frontier (exact, scipy) + ${(d.frontier.n_sims || 0).toLocaleString()} Monte Carlo cloud (feasible region) · ★ tangency (Max Sharpe) · ◆ min variance (GMV) · ● single assets · ◇ presets (risk-free ${_apct(d.rf, 0)}).`
    : `${(d.frontier.n_sims || 0).toLocaleString()} long-only random weights · ★ Max Sharpe · ◆ Min Variance · ● single assets · ◇ presets (risk-free ${_apct(d.rf, 0)}).`) + _netTail;
  else if (note && d.frontier) note.textContent = (hasMk
    ? `마코위츠 경계(정확, scipy) + 몬테카를로 ${(d.frontier.n_sims || 0).toLocaleString()}회 구름(실현가능영역) · ★ 접점(Max Sharpe) · ◆ 최소분산(GMV) · ● 단일자산 · ◇ 프리셋 (무위험 ${_apct(d.rf, 0)}).`
    : `long-only 랜덤 비중 ${(d.frontier.n_sims || 0).toLocaleString()}회 · ★ Max Sharpe · ◆ Min Variance · ● 단일자산 · ◇ 프리셋 (무위험 ${_apct(d.rf, 0)}).`) + _netTail;
  renderRiskReturn(d);
  renderCorrelation(d);
  renderFrontier(d);
  renderFrontierStats(d);
  renderRiskParity(d);
  renderDescription();
}

function renderRiskReturn(d) {
  const html = (d.risk_return || []).map(r => {
    const col = r.color || 'var(--accent)';
    return `<div class="ext-card"><div class="lab"><span class="swatch" style="background:${col}"></span>${r.label}</div>` +
           `<div class="val">${_apct(r.ann_return)}</div>` +
           `<div class="sub">변동성 ${_apct(r.ann_vol)} · Sharpe ${_anum(r.sharpe)}</div>` +
           `<div class="sub">Sortino ${_anum(r.sortino)} · MDD ${_apct(-r.mdd)}</div></div>`;
  }).join('');
  document.getElementById('an-riskreturn').innerHTML = html;
}

function renderCorrelation(d, el = 'an-corr') {
  const c = d.correlation || {}; const keys = c.assets || [];
  const labelOf = k => ((d.assets || []).find(a => a.key === k) || {}).label || k;
  const labels = keys.map(labelOf);
  const z = c.matrix || [];
  const text = z.map(row => row.map(v => (v === null || v === undefined) ? '' : v.toFixed(2)));
  const muted = cssVar('--chart-muted');
  const trace = {
    type: 'heatmap', z, x: labels, y: labels, text, texttemplate: '%{text}',
    textfont: { size: 11, color: '#0f172a' }, zmin: -1, zmax: 1, zmid: 0,
    colorscale: [[0, '#dc2626'], [0.25, '#fca5a5'], [0.5, '#f1f5f9'], [0.75, '#93c5fd'], [1, '#2563eb']],
    xgap: 2, ygap: 2, colorbar: { tickfont: { color: muted }, outlinewidth: 0, len: 0.92, thickness: 12 },
    hovertemplate: '%{y} · %{x}<br>상관 %{z:.2f}<extra></extra>',
  };
  const layout = baseLayout('', '');
  layout.margin = { l: 110, r: 10, t: 8, b: 100 };
  layout.xaxis = { tickfont: { color: muted, size: 10 }, tickangle: -40, automargin: true };
  layout.yaxis = { tickfont: { color: muted, size: 10 }, automargin: true, autorange: 'reversed' };
  delete layout.legend; layout.hovermode = 'closest';
  Plotly.react(el, [trace], layout, PLOTCFG);
}

function renderFrontier(d, opts = {}) {
  const el = opts.el || 'an-frontier';
  const mineName = opts.mineName || '내 포트폴리오';
  const f = d.frontier || {}; const pts = f.points || [];
  const muted = cssVar('--chart-muted'), fg = cssVar('--chart-fg'), grid = cssVar('--chart-grid');
  const traces = [];
  traces.push({ type: 'scattergl', mode: 'markers', name: '시뮬', showlegend: false,
    x: pts.map(p => p[0] * 100), y: pts.map(p => p[1] * 100),
    marker: { size: 3, color: grid, opacity: 0.55 }, hoverinfo: 'skip' });
  const mk = f.markowitz;
  const hasMk = mk && mk.curve_mv && mk.curve_mv.length;
  const cv = hasMk ? mk.curve_mv : (f.curve || []);
  traces.push({ type: 'scatter', mode: 'lines', name: hasMk ? '마코위츠 경계' : '효율적 경계',
    x: cv.map(p => p[0] * 100), y: cv.map(p => p[1] * 100),
    line: { color: hasMk ? cssVar('--accent') : muted, width: 2, dash: hasMk ? 'solid' : 'dot' }, hoverinfo: 'skip' });
  const sa = f.single_asset || [];
  traces.push({ type: 'scatter', mode: 'markers+text', name: '단일자산',
    x: sa.map(s => s.vol * 100), y: sa.map(s => s.ret * 100), text: sa.map(s => s.label),
    textposition: 'top center', textfont: { size: 9, color: muted },
    marker: { size: 9, color: sa.map(s => s.color || muted), line: { width: 1, color: cssVar('--chart-paper') } },
    hovertemplate: '%{text}<br>수익 %{y:.1f}% · 변동성 %{x:.1f}%<extra></extra>' });
  const pr = f.presets || [];
  traces.push({ type: 'scatter', mode: 'markers', name: '프리셋',
    x: pr.map(p => p.vol * 100), y: pr.map(p => p.ret * 100), text: pr.map(p => p.label),
    customdata: pr.map(p => p.sharpe),
    marker: { size: 11, symbol: 'diamond-open', color: cssVar('--accent'), line: { width: 1.5 } },
    hovertemplate: '%{text}<br>수익 %{y:.1f}% · 변동성 %{x:.1f}% · Sharpe %{customdata:.2f}<extra></extra>' });
  const ms = hasMk ? mk.tangency : f.max_sharpe, mv = hasMk ? mk.gmv : f.min_var;
  const msName = hasMk ? '접점 (Max Sharpe)' : 'Max Sharpe', mvName = hasMk ? '최소분산 (GMV)' : 'Min Variance';
  if (ms) traces.push({ type: 'scatter', mode: 'markers', name: msName, x: [ms.vol * 100], y: [ms.ret * 100],
    marker: { size: 17, symbol: 'star', color: '#f59e0b', line: { width: 1, color: cssVar('--chart-paper') } },
    hovertemplate: `${msName}<br>CAGR %{y:.1f}% · 변동성 %{x:.1f}%` + (ms.stats ? ` · MDD ${(ms.stats.mdd * 100).toFixed(1)}% · Sharpe ${(+ms.sharpe).toFixed(2)}` : '') + '<extra></extra>' });
  if (mv) traces.push({ type: 'scatter', mode: 'markers', name: mvName, x: [mv.vol * 100], y: [mv.ret * 100],
    marker: { size: 13, symbol: 'diamond', color: '#10b981', line: { width: 1, color: cssVar('--chart-paper') } },
    hovertemplate: `${mvName}<br>CAGR %{y:.1f}% · 변동성 %{x:.1f}%` + (mv.stats ? ` · MDD ${(mv.stats.mdd * 100).toFixed(1)}%` : '') + '<extra></extra>' });
  // 내 포트폴리오/블렌드 점(◇) — opts.mine 우선, 없으면 전략 탐색기 state.explorer.mine
  const mine = (opts.mine !== undefined) ? opts.mine : (state.explorer && state.explorer.mine);
  if (mine) traces.push({ type: 'scatter', mode: 'markers', name: mineName,
    x: [mine.vol * 100], y: [mine.ret * 100],
    marker: { size: 16, symbol: 'diamond-open', color: '#e11d48', line: { width: 2.5, color: '#e11d48' } },
    hovertemplate: mineName + '<br>CAGR %{y:.1f}% · 변동성 %{x:.1f}%<extra></extra>' });
  const layout = baseLayout('', '');
  layout.xaxis = { title: { text: '연환산 변동성 %', font: { color: muted } }, automargin: true, gridcolor: grid, zerolinecolor: grid, tickfont: { color: muted }, zeroline: false };
  layout.yaxis = { title: { text: '연환산 수익률 %', font: { color: muted } }, automargin: true, gridcolor: grid, zerolinecolor: grid, tickfont: { color: muted } };
  layout.hovermode = 'closest';
  layout.legend = { orientation: 'h', y: -0.16, font: { size: 10, color: fg } };
  Plotly.react(el, traces, layout, PLOTCFG);
}

// ── 전략 탐색기 (위험성향 슬라이더 + 내 비중 점 찍기) ───────────────────────
function _expInputs() { return Array.from(document.querySelectorAll('#exp-weights input')); }
function _expSetWeights(wObj) { _expInputs().forEach(i => { i.value = ((wObj[i.dataset.asset] || 0) * 100).toFixed(1); }); }
function _expNormalize() { const inps = _expInputs(); let s = 0; inps.forEach(i => s += parseFloat(i.value) || 0); if (s > 0) inps.forEach(i => i.value = ((parseFloat(i.value) || 0) / s * 100).toFixed(1)); }
function _expReadWeights() { const w = {}; let s = 0; _expInputs().forEach(i => { const v = (parseFloat(i.value) || 0) / 100; w[i.dataset.asset] = v; s += v; }); return { w, s }; }

function initExplorer() {
  const ex = state.explorerCtx, host = document.getElementById('exp-weights');
  if (!ex || !host) return;
  host.innerHTML = ex.keys.map((k, j) => {
    const col = ((state.data.assets || []).find(a => a.key === k) || {}).color || (typeof CAT_COLOR !== 'undefined' && CAT_COLOR[k]) || PALETTE[j % PALETTE.length];
    return `<label class="pg-w"><span class="swatch" style="background:${col}"></span>${ex.labels[k]}` +
      `<input type="number" data-asset="${k}" min="0" max="100" step="0.5" value="0" /></label>`;
  }).join('');
  _expSetWeights(ex.tangency.weights);    // 기본 = 접점(Max Sharpe)
  const rng = document.getElementById('exp-risk');
  if (rng && ex.maxReturn > ex.gmvReturn) {
    const t = (ex.tangencyReturn - ex.gmvReturn) / (ex.maxReturn - ex.gmvReturn);
    rng.value = String(Math.round(Math.max(0, Math.min(1, t)) * 100));
  }
  if (!state._expWired) {
    host.addEventListener('input', renderExplorer);
    if (rng) rng.addEventListener('input', onRiskSlider);
    const nb = document.getElementById('exp-normalize'); if (nb) nb.addEventListener('click', () => { _expNormalize(); renderExplorer(); });
    document.querySelectorAll('#explorer-section [data-set]').forEach(b => b.addEventListener('click', () => applyExpPreset(b.dataset.set)));
    state._expWired = true;
  }
}
function onRiskSlider() {
  const ex = state.explorerCtx; if (!ex) return;
  const t = (+document.getElementById('exp-risk').value) / 100;
  const target = ex.gmvReturn + t * (ex.maxReturn - ex.gmvReturn);
  _expSetWeights(ex.efficientForReturn(target).weights);
  renderExplorer();
}
function applyExpPreset(which) {
  const ex = state.explorerCtx; if (!ex) return;
  const p = { tangency: ex.tangency, gmv: ex.gmv, equal: ex.equalWeight }[which];
  if (p) { _expSetWeights(p.weights); renderExplorer(); }
}
function renderExplorer() {
  const ex = state.explorerCtx; if (!ex) return;
  const { w, s } = _expReadWeights();
  const sumEl = document.getElementById('exp-sum');
  if (sumEl) { sumEl.textContent = `합계 ${(s * 100).toFixed(1)}%`; sumEl.className = 'pg-sum' + (Math.abs(s - 1) <= 0.001 ? ' ok' : ' warn'); }
  const mine = ex.evalWeights(w); const st = mine.stats;
  state.explorer = { mine: { vol: mine.vol, ret: mine.ret } };
  const fr = ex.frontierReturnAt(mine.vol), gap = fr != null ? fr - mine.ret : null;
  const gapTxt = gap == null ? '' : (gap <= 0.0005
    ? '✓ 효율적 경계 위 — 같은 위험에서 거의 최적'
    : `효율 갭 −${(gap * 100).toFixed(2)}%p · 같은 위험(${_apct(mine.vol)})에서 경계 최대수익 ${_apct(fr)}`);
  const ro = document.getElementById('exp-risk-readout');
  if (ro) ro.textContent = `→ 변동성 ${_apct(mine.vol)} · 수익(CAGR) ${_apct(mine.ret)} · Sharpe ${_anum(mine.sharpe)}`;
  document.getElementById('exp-result').innerHTML =
    `<div class="fstat-card"><div class="fstat-h"><span class="swatch" style="background:#e11d48"></span>내 포트폴리오</div>` +
    `<div class="fstat-grid"><div><b>${_apct(mine.ret)}</b><span>CAGR</span></div><div><b>${_apct(mine.vol)}</b><span>변동성</span></div>` +
    `<div><b>${_anum(mine.sharpe)}</b><span>Sharpe</span></div><div><b>${_anum(st.sortino)}</b><span>Sortino</span></div>` +
    `<div><b>${_apct(st.mdd)}</b><span>MDD</span></div><div><b>${_apct(st.total_return)}</b><span>총수익</span></div></div>` +
    `<div class="exp-gap ${gap != null && gap > 0.0005 ? 'warn' : 'ok'}">${gapTxt}</div></div>`;
  if (state.data) renderFrontier(state.data);   // 프론티어에 ◇ 내 점 갱신
}

// 포트폴리오 결과 카드(접점·GMV·강건 대안) + 성장 곡선. (마코위츠 없으면 MC max_sharpe/min_var 폴백.)
const _ALT_COLOR = { equal_weight: '#64748b', min_variance: '#10b981', risk_parity: '#9333ea' };
function renderFrontierStats(d) {
  const host = document.getElementById('an-frontier-stats');
  if (!host) return;
  const f = d.frontier || {}, mk = f.markowitz;
  let ports = [];
  if (mk) {
    if (mk.tangency) ports.push({ label: '접점 (Max Sharpe)', color: '#f59e0b', p: mk.tangency });
    if (mk.gmv) ports.push({ label: '최소분산 (GMV)', color: '#10b981', p: mk.gmv });
    (mk.alternatives || []).filter(a => !(mk.gmv && a.name === 'min_variance')).forEach((a, i) =>
      ports.push({ label: a.label, color: _ALT_COLOR[a.name] || PALETTE[i % PALETTE.length], p: a }));
  } else {
    if (f.max_sharpe) ports.push({ label: 'Max Sharpe', color: '#f59e0b', p: f.max_sharpe });
    if (f.min_var) ports.push({ label: 'Min Variance', color: '#10b981', p: f.min_var });
  }
  const ap = document.getElementById('an-fstats-period');
  if (ap) ap.textContent = d.period || '';
  const labelOf = k => ((d.assets || []).find(a => a.key === k) || {}).label || k;
  const colorOf = k => ((d.assets || []).find(a => a.key === k) || {}).color;
  host.innerHTML = ports.map(({ label, color, p }) => {
    const st = p.stats || {};
    const wbars = Object.entries(p.weights || {}).sort((a, b) => b[1] - a[1]).map(([k, w]) =>
      `<div class="wbar-row"><span class="wbar-lab">${labelOf(k)}</span>` +
      `<span class="wbar-track"><span class="wbar-fill" style="width:${(w * 100).toFixed(0)}%;background:${colorOf(k) || color}"></span></span>` +
      `<span class="wbar-val">${(w * 100).toFixed(0)}%</span></div>`).join('');
    const netLine = p.net
      ? `<div class="fstat-net">💸 비용 반영(월 리밸): CAGR <b>${_apct(p.net.ret)}</b> · Sharpe <b>${_anum(p.net.sharpe)}</b> · MDD <b>${_apct(p.net.mdd)}</b></div>`
      : '';
    return `<div class="fstat-card"><div class="fstat-h"><span class="swatch" style="background:${color}"></span>${label}</div>` +
      `<div class="fstat-grid">` +
      `<div><b>${_apct(p.ret)}</b><span>CAGR</span></div><div><b>${_apct(p.vol)}</b><span>변동성</span></div>` +
      `<div><b>${_anum(p.sharpe)}</b><span>Sharpe</span></div><div><b>${_anum(st.sortino)}</b><span>Sortino</span></div>` +
      `<div><b>${_apct(st.mdd)}</b><span>MDD</span></div><div><b>${_apct(st.total_return)}</b><span>총수익</span></div>` +
      `</div>${netLine}<div class="wbars">${wbars}</div></div>`;
  }).join('');

  if (mk && mk.dates && mk.dates.length) {
    const x = mk.dates;
    const traces = ports.filter(({ p }) => p.nav && p.nav.length).map(({ label, color, p }) =>
      ({ type: 'scatter', mode: 'lines', name: label, x, y: p.nav, line: { width: 1.8, color } }));
    const layout = baseLayout('', '성장 배수 (로그)');
    layout.yaxis.type = 'log';
    layout.legend = { orientation: 'h', y: -0.2, font: { size: 10, color: cssVar('--chart-fg') } };
    Plotly.react('an-frontier-growth', traces, layout, PLOTCFG);
    setHidden('an-frontier-growth', false);
  } else setHidden('an-frontier-growth', true);
}

// 데이터 정확도 (도구·지표) — 자산별 신뢰도·실측범위·프록시 출처(기간별)·오차추정·포트폴리오 영향.
function renderReliability(d) {
  const assetRows = (d.assets || []).map(a => {
    const grade = a.grade ? `<span class="grade ${a.grade}">${GRADE_LABEL[a.grade] || a.grade}</span>` : '';
    const segs = (a.segments || []).map(s =>
      `${s.label}${s.since ? ` <span class="muted">(${s.since}~)</span>` : ''}${s.transform ? ` <span class="muted">[${s.transform}]</span>` : ''}`).join(' ← ');
    return `<tr><td class="name">${a.label || a.key}</td><td data-label="신뢰도">${grade}</td><td data-label="실측 범위">${a.range || ''}</td>` +
      `<td class="muted" data-label="프록시 출처">${segs}</td><td class="muted" data-label="비고">${a.note || ''}</td></tr>`;
  }).join('');
  const assetTable = '<table class="diag-table"><thead><tr><th class="name">자산</th><th>신뢰도</th>' +
    '<th>실측 범위</th><th>프록시 출처 (최신 ← 과거)</th><th>비고</th></tr></thead><tbody>' + assetRows + '</tbody></table>';
  const errRows = (d.error_rows || []).map(r =>
    `<tr><td class="name">${CAT_LABEL[r.asset] || r.asset}</td><td class="muted" data-label="주된 오차 원인">${r.cause}</td>` +
    `<td data-label="CAGR 오차">${r.cagr_err}</td><td class="muted" data-label="비고">${r.note || ''}</td></tr>`).join('');
  const errTable = errRows ? '<h3>오차 추정</h3><table class="diag-table"><thead><tr><th class="name">자산</th>' +
    '<th>주된 오차 원인</th><th>CAGR 오차</th><th>비고</th></tr></thead><tbody>' + errRows + '</tbody></table>' : '';
  const impact = (d.error_impact || []).map(t => `<li>${t}</li>`).join('');
  const impactBlock = impact ? '<h3>포트폴리오 영향</h3><ul class="diag-impact">' + impact + '</ul>' : '';
  document.getElementById('reliability-body').innerHTML = assetTable + errTable + impactBlock;
  document.getElementById('reliability-meta').textContent =
    `생성일 ${d.generated_at || '-'} · 신뢰도 등급: 높음 / 보통 / 낮음`;
}

function renderRiskParity(d) {
  const rows = d.risk_parity || [];
  let maxw = 0.01;
  for (const r of rows) maxw = Math.max(maxw, r.weight || 0, r.target || 0);
  const html = rows.map(r => {
    const col = r.color || 'var(--accent)';
    const w = (r.weight || 0) * 100, t = (r.target || 0) * 100;
    return `<div class="rp-row">` +
      `<span class="rp-lab"><span class="swatch" style="background:${col}"></span><span class="txt">${r.label}</span></span>` +
      `<span class="rp-track"><span class="rp-fill" style="width:${(r.weight / maxw * 100).toFixed(1)}%;background:${col}"></span>` +
      `<span class="rp-target" style="left:${Math.min(100, r.target / maxw * 100).toFixed(1)}%" title="목표 ${t.toFixed(1)}%"></span></span>` +
      `<span class="rp-nums"><b>${w.toFixed(1)}%</b> vs ${t.toFixed(1)}%</span></div>`;
  }).join('');
  document.getElementById('an-riskparity').innerHTML = html;
}

/**
 * 여러 데이터셋을 한 화면에 오버레이한다.
 *
 * opts.only  — 남길 시리즈 이름 Set. 리더보드에서 고른 비교는 **시리즈 단위**인데 한 데이터셋에
 *              여러 전략이 들어 있어, 파일을 통째로 겹치면 안 고른 전략까지 끌려온다.
 * opts.commonWindow — 모든 시리즈가 **동시에 존재하는 구간**으로 창을 좁힌다. 시작일이 다른 전략을
 *              각자 전체 기간으로 겹치면 "2008 을 겪은 전략"과 "안 겪은 전략"을 나란히 놓는 셈이라
 *              비교가 성립하지 않는다. 이 프로젝트가 일관되게 지켜 온 '같은 조건에서 비교' 원칙.
 * opts.window — {lo, hi}: 이 기간으로 연다(랭킹에서 기간을 골라 비교한 경우 — 2026-12-03).
 * opts.fromRanking — 랭킹에서 온 비교: '← 랭킹으로 돌아가기'(선택·기간 유지)를 보인다.
 */
async function loadMultiDatasets(files, title, opts) {
  opts = opts || {};
  const mn = document.getElementById('multi-note'); if (mn) mn.classList.add('hidden');
  const lv = document.getElementById('laoer-view-row'); if (lv) lv.classList.add('hidden');   // 라오어 데이터셋이면 applyLaoerView 가 다시 켠다
  const ll = document.getElementById('laoer-lessons'); if (ll) ll.classList.add('hidden');    // render 를 안 거치는 화면(정량분석 등)에 남지 않게
  const lk = document.getElementById('laoer-links'); if (lk) lk.classList.add('hidden');
  const token = ++state._navToken;   // 로드 시작 = 최신 표식(우회 호출부 포함)
  setStatus('여러 데이터셋 불러오는 중…');
  setAnalyticsMode(false); setToolsMode(false);
  state.playground = false; setHidden('playground', true);
  state.allocCtx = null; _showAllocRebal(false);
  try {
    const ds = await Promise.all(files.map(f =>
      fetch('data/' + f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })));
    if (token !== state._navToken) return;   // 더 최신 내비게이션 시작됨 → 폐기
    const base = ds[0];
    const merged = {
      schema_version: 1, title: title || '전략 비교', freq: base.freq,
      periods_per_year: base.periods_per_year, generated_at: base.generated_at,
      full_period_only_cols: base.full_period_only_cols || [], table_columns: base.table_columns,
      pct_cols: base.pct_cols, ratio_cols: base.ratio_cols, metric_to_col: base.metric_to_col,
      series: [], table_display: {}, metrics_raw: {},
    };
    // 벤치마크(KOSPI·S&P 등)는 데이터셋마다 자기 구간으로 재정규화돼 총수익이 다르다. 같은 이름이면
    // **비결측 NAV가 가장 긴(=가장 완전한 이력)** 버전을 곡선·표·지표 모두에서 채택 → 비교 구성이 같으면
    // 항상 같은(전체이력) 벤치마크가 결정적으로 표시되고 곡선=표가 일치. 전략(고유명)은 1개뿐이라 무영향.
    const chosen = new Map();   // name -> { len, series, td, mr, file }
    const srcMap = {};          // 이름 → 원본 파일(표에서 이름을 누르면 그 탭으로)
    const srcPref = {};         // 이름 → 전용(합본 아닌) 데이터셋 파일
    const navLen = s => (s.nav || []).reduce((a, v) => a + (v != null ? 1 : 0), 0);
    const order = [];
    ds.forEach((d, fi) => { for (const s of (d.series || [])) {
      if (!chosen.has(s.name)) order.push(s.name);
      const len = navLen(s), cur = chosen.get(s.name);
      if (!cur || len > cur.len) chosen.set(s.name, { len, series: s, td: (d.table_display || {})[s.name], mr: (d.metrics_raw || {})[s.name], file: files[fi] });
      // 이름 클릭 이동은 합본(…_all_…)보다 그 전략의 전용 데이터셋을 우선한다(합본은 여러 전략을 겹친 화면이라)
      if (!srcPref[s.name] && !/_all(_|\.|$)/.test(files[fi])) srcPref[s.name] = files[fi];
    } });
    for (const nm of order) {
      if (opts.only && !opts.only.has(nm)) continue;   // 고른 전략만(같은 파일의 다른 전략 배제)
      const c = chosen.get(nm);
      merged.series.push(c.series);
      if (c.td) merged.table_display[nm] = c.td;
      if (c.mr) merged.metrics_raw[nm] = c.mr;
      srcMap[nm] = srcPref[nm] || c.file;
    }
    if (!merged.series.length) { setStatus('선택한 전략의 시리즈를 찾지 못했습니다.', true); return; }
    state.data = merged;
    state.colToMetric = buildColToMetric(merged);
    buildStrategyList(merged);
    setGlobalRange(merged);
    setActivePreset(0);
    // 전략 비교 보기(applyCompareView): 밴드·MA200 변형 숨김(토글로 표시) · 동일 기간 토글 · 기본 정렬 CAGR 높은 순.
    // 리더보드에서 고른 비교(opts.only)는 사용자가 고른 전략이라 변형을 숨기지 않고, 예전처럼 동일 기간으로 연다.
    state.compareSrc = srcMap;
    state.compareCtx = { only: !!opts.only, fromRanking: !!opts.fromRanking,
      hasBand: merged.series.some(x => CMP_BAND_RE.test(x.name)), hasMa: merged.series.some(x => CMP_MA_RE.test(x.name)),
      hasRebal: _hasBothRebal(merged.series) };
    state.cmp.common = opts.only ? !!opts.commonWindow : !!state._cmpTabCommon;
    if (!state.sort.col || state._sortByCompare) { state.sort = { col: 'CAGR', dir: -1 }; state._sortByCompare = true; }
    document.getElementById('meta').textContent = `${merged.title} · ${merged.series.length}개 시리즈 오버레이`;
    setStatus('');
    applyCompareView(false, true);
    if (opts.window) {                       // 랭킹에서 고른 기간 그대로(데이터 범위 안으로 자름)
      const lo = opts.window.lo > state.globalStart ? opts.window.lo : state.globalStart;
      const hi = opts.window.hi < state.globalEnd ? opts.window.hi : state.globalEnd;
      if (lo < hi) {
        document.getElementById('start').value = lo; document.getElementById('end').value = hi; clearPresetActive();
        const mn2 = document.getElementById('multi-note');
        if (mn2) { mn2.innerHTML = `📅 랭킹에서 고른 기간 <b>${lo} ~ ${hi}</b> 으로 맞췄습니다 — 고른 전략은 모두 이 기간 전체에 데이터가 있습니다. 기간 버튼·날짜로 바꿀 수 있습니다.`; mn2.classList.remove('hidden'); state.compareCtx.winNote = true; }
      }
    }
    render();
    _syncSingleChoice();
  } catch (err) {
    setStatus('전략 비교 로딩 실패: ' + err.message, true);
  }
}

// ---------------------------------------------------------------------------
// 플레이그라운드 (임의 비중 즉석 백테스트 — web/alloc.js 엔진)
// ---------------------------------------------------------------------------
const STD_COLS = ['기간', 'CAGR', '연변동성', 'Sharpe', 'Sortino', 'MDD', 'Calmar', '월승률', '총수익'];
const STD_PCT = ['CAGR', '연변동성', 'MDD', '월승률', '총수익'];
const STD_RATIO = ['Sharpe', 'Sortino', 'Calmar'];
const STD_M2C = { CAGR: 'CAGR', ann_vol: '연변동성', sharpe: 'Sharpe', sortino: 'Sortino',
                  mdd: 'MDD', calmar: 'Calmar', win_rate: '월승률', total: '총수익' };

function _synthDataset(curves, title) {
  // curves: [{name, dates, nav}] → app.js 표준 데이터셋(table_display/metrics_raw 계산).
  const series = [], table_display = {}, metrics_raw = {};
  for (const c of curves) {
    const nav = c.nav, dates = c.dates;
    series.push({ name: c.name, period: `${dates[0]}~${dates[dates.length - 1]}`, dates, nav });
    const mm = computeMetrics(dates, nav, 12);
    metrics_raw[c.name] = mm;
    table_display[c.name] = {
      '기간': `${dates[0]}~${dates[dates.length - 1]}`,
      'CAGR': mm.CAGR * 100, '연변동성': mm.ann_vol * 100, 'Sharpe': mm.sharpe,
      'Sortino': mm.sortino, 'MDD': mm.mdd * 100, 'Calmar': mm.calmar,
      '월승률': mm.win_rate * 100, '총수익': mm.total * 100,
    };
  }
  return {
    schema_version: 1, title, freq: 'M', periods_per_year: 12,
    generated_at: '', full_period_only_cols: [], table_columns: STD_COLS,
    pct_cols: STD_PCT, ratio_cols: STD_RATIO, metric_to_col: STD_M2C,
    series, table_display, metrics_raw,
  };
}

function enterPlayground(panel) {
  setAnalyticsMode(false); setToolsMode(false);
  state.playground = true;
  state.panel = panel;
  setHidden('playground', false);
  _crosslink('pg-crosslink', panel.link_analytics, '📊 이 ETF들의 상관·최적 조합 분석 보기 (정량분석) →');
  setHidden('pg-pension', !panel.link_analytics);   // 연금·IRP 국내 대체 ETF 안내(미국 ETF 패널에서만)
  const pgProxy = _proxyInfoHtml(panel.proxy_info);   // 대체(합성) 데이터 설명 — 미국 ETF 패널(SCHD·SPY·QQQ·GLD 확장)
  setHidden('pg-proxy', !pgProxy);
  document.getElementById('pg-proxy-body').innerHTML = pgProxy;
  document.getElementById('pg-proxy-summary').textContent = (panel.proxy_info && panel.proxy_info.summary)
    || '📎 상장 전 기간은 대체(합성) 데이터 — 무엇을 어떻게 썼나';
  state.etfDaily = null; _showDailyLens(false);   // 일별 렌즈·포인터 초기화(패널 전환)
  if (panel.daily_file) {                            // ETF 패널: 일별 가격 로드(레이지) → 조합 일별 낙폭 렌즈
    fetch('data/' + panel.daily_file, { cache: 'no-cache' }).then(r => r.json())
      .then(d => { state.etfDaily = d; renderPgDailyLens(); }).catch(() => {});
  }
  // 프리셋 버튼
  document.getElementById('pg-presets').innerHTML = Object.entries(panel.presets || {})
    .map(([k, p]) => `<button type="button" data-preset="${k}">${p.label}</button>`).join('');
  // 비중 입력 (기본값 = default_weights)
  const dw = panel.default_weights || {};
  document.getElementById('pg-weights').innerHTML = panel.assets.map((a, j) => {
    const col = CAT_COLOR[a.id] || PALETTE[j % PALETTE.length];
    const v = ((dw[a.id] || 0) * 100).toFixed(1);
    return `<label class="pg-w"><span class="swatch" style="background:${col}"></span>${a.label}` +
           `<input type="number" data-asset="${a.id}" min="0" max="100" step="0.5" value="${v}" /></label>`;
  }).join('');
  // 리밸런싱 옵션
  const RMODE = { never: '없음(Buy&Hold)', monthly: '월', quarterly: '분기', semiannual: '반기', yearly: '연' };
  document.getElementById('pg-rebalance').innerHTML = (panel.rebalance_modes || ['quarterly'])
    .map(r => `<option value="${r}"${r === 'quarterly' ? ' selected' : ''}>${RMODE[r] || r}</option>`).join('');
  // 글로벌 기간 범위
  state.globalStart = panel.dates[0]; state.globalEnd = panel.dates[panel.dates.length - 1];
  const sEl = document.getElementById('start'), eEl = document.getElementById('end');
  sEl.min = state.globalStart; sEl.max = state.globalEnd; eEl.min = state.globalStart; eEl.max = state.globalEnd;
  sEl.value = state.globalStart; eEl.value = state.globalEnd;
  setActivePreset(0);
  // 200일선 필터 체크박스: 신호 없는(구버전) 패널이면 숨김
  const pgMa = document.getElementById('pg-ma');
  if (pgMa) {
    const has = !!panel.ma_signal;
    if (!has) pgMa.checked = false;
    if (pgMa.parentElement) pgMa.parentElement.classList.toggle('hidden', !has);
  }
  // 핸들러 (1회 바인딩)
  if (!state._pgWired) {
    document.getElementById('pg-weights').addEventListener('input', runPlayground);
    document.getElementById('pg-rebalance').addEventListener('change', runPlayground);
    document.getElementById('pg-band').addEventListener('input', runPlayground);
    if (pgMa) pgMa.addEventListener('change', runPlayground);
    const pgLev = document.getElementById('pg-leverage');
    if (pgLev) pgLev.addEventListener('input', runPlayground);
    document.getElementById('pg-normalize').addEventListener('click', () => { _pgNormalize(); runPlayground(); });
    document.getElementById('pg-presets').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const p = state.panel.presets[b.dataset.preset]; if (!p) return;
      _pgSetWeights(p.weights); runPlayground();
    });
    state._pgWired = true;
  }
  document.getElementById('meta').textContent =
    _L(`${panel.title || ''} · 생성일 ${panel.generated_at || '-'} · 사용자 입력 백테스트`,
      `${_tr(panel.title || '')} · generated ${panel.generated_at || '-'} · custom-input backtest`);
  runPlayground();
}

function _pgWeightInputs() { return Array.from(document.querySelectorAll('#pg-weights input')); }
function _pgSetWeights(w) {
  _pgWeightInputs().forEach(inp => { inp.value = ((w[inp.dataset.asset] || 0) * 100).toFixed(1); });
}
function _pgNormalize() {
  const inps = _pgWeightInputs();
  let sum = 0; inps.forEach(i => { sum += parseFloat(i.value) || 0; });
  if (sum > 0) inps.forEach(i => { i.value = ((parseFloat(i.value) || 0) / sum * 100).toFixed(1); });
}
// 월별 NAV에 상수 레버리지 적용(플레이그라운드 근사): r_L = L·r − (L−1)·rf/12. rf=연,소수(월말).
// 일별 정확 분석은 '정량분석 · 최적 레버리지' 탭. L≤1 또는 rf 없으면 원본 그대로.
function _leverNav(navArr, win, rfMonthly, L) {
  if (!(L > 1.0001) || !rfMonthly) return navArr;
  const out = new Array(navArr.length);
  out[0] = navArr[0] == null ? null : 1.0;
  let v = 1.0;
  for (let k = 1; k < navArr.length; k++) {
    if (navArr[k] == null || navArr[k - 1] == null || navArr[k - 1] === 0) { out[k] = null; continue; }
    const rm = navArr[k] / navArr[k - 1] - 1;
    const rf = (rfMonthly[win[k]] || 0) / 12;
    let rl = L * rm - (L - 1) * rf;
    if (rl < -0.99) rl = -0.99;
    v *= (1 + rl); out[k] = v;
  }
  return out;
}

// 공유: 비중·주기·밴드 → alloc.js 즉석 백테스트 → 통화곡선+벤치마크 → synth 데이터셋 → render.
// 플레이그라운드와 정적 프리셋 리밸런싱 셀렉터가 공유. opts={selfName,title,desc,leverage}.
function _allocRun(panel, w, rebalance, band, ccy, opts) {
  opts = opts || {};
  const ids = panel.assets.map(a => a.id);
  const baseOpts = { rebalance, bandRatio: band, costs: panel.costs };
  const res = ALLOC.runBacktest(panel.dates, panel.krw_prices, ids, w, baseOpts);
  if (!res) { setStatus('선택한 자산의 공통 데이터가 부족합니다(비중>0 자산을 확인하세요).', true); return false; }
  setStatus('');
  const lev = opts.leverage || 1;
  const fxWin = res.win.map(t => panel.fx[t]);
  const self = opts.selfName || '내 배분';
  const navKrw = _leverNav(res.navKrw, res.win, panel.rf_monthly, lev);
  const curves = [{ name: self, dates: res.dates, nav: ALLOC.navToCcy(navKrw, fxWin, ccy) }];
  if (opts.maSignal) {                                 // 200일선 필터 ON → 두 변형 모두 표시
    const resMa = ALLOC.runBacktest(panel.dates, panel.krw_prices, ids, w,
      Object.assign({ maSignal: opts.maSignal }, baseOpts));
    if (resMa) curves.push({ name: self + MA_SUFFIX, dates: resMa.dates,
                             nav: ALLOC.navToCcy(_leverNav(resMa.navKrw, resMa.win, panel.rf_monthly, lev), resMa.win.map(t => panel.fx[t]), ccy) });
  }
  for (const [name, b] of Object.entries(panel.benchmarks || {})) {
    curves.push({ name, dates: res.dates, nav: ALLOC.benchCurve(b.price, b.ccy, panel.fx, ccy, res.win) });
  }
  state.data = _synthDataset(curves, opts.title || '사용자 배분');
  state.data.target_weights = res.weights;            // 정규화 비중 → 구성 표
  state.data.rebalance = rebalance; state.data.band_ratio = band;   // 설명에 주기 표기
  state.data.ma_on = !!opts.maSignal;                 // 설명 배지
  if (opts.desc != null) state.data.description = opts.desc;
  state.colToMetric = buildColToMetric(state.data);
  buildStrategyList(state.data);
  render();
  return true;
}

function runPlayground() {
  const panel = state.panel; if (!panel) return;
  const w = {}; let sum = 0;
  _pgWeightInputs().forEach(i => { const v = (parseFloat(i.value) || 0) / 100; w[i.dataset.asset] = v; sum += v; });
  document.getElementById('pg-sum').textContent = `합계 ${(sum * 100).toFixed(1)}%`;
  document.getElementById('pg-sum').className = 'pg-sum' + (Math.abs(sum - 1) <= 0.001 ? ' ok' : ' warn');
  const rebalance = document.getElementById('pg-rebalance').value;
  const band = (parseFloat(document.getElementById('pg-band').value) || 0) / 100;
  const maEl = document.getElementById('pg-ma');
  const maOn = !!(maEl && maEl.checked && panel.ma_signal);
  const levEl = document.getElementById('pg-leverage');
  const lev = levEl ? (parseFloat(levEl.value) || 1) : 1;
  const ro = document.getElementById('pg-lev-readout'); if (ro) ro.textContent = lev.toFixed(1) + '×';
  const selfName = lev > 1.0001 ? `내 배분 (${lev.toFixed(1)}×)` : '내 배분';
  _allocRun(panel, w, rebalance, band, state.nav.currency || 'krw',
    { selfName, title: '사용자 배분', maSignal: maOn ? panel.ma_signal : null, leverage: lev });
  renderPgDailyLens();   // ETF 조합이면 일별 vs 월별 낙폭 렌즈 갱신(일별 데이터 로드 시)
}

// ETF 조합 일별 리스크 렌즈 — 현재 비중을 일별로 재구성해 #inline-daily-lens 에 렌더(없으면 숨김).
function renderPgDailyLens() {
  const panel = state.panel;
  if (!panel || !panel.daily_file || !state.etfDaily || typeof ROTATION === 'undefined') { _showDailyLens(false); return; }
  const w = {};
  _pgWeightInputs().forEach(i => { const v = (parseFloat(i.value) || 0) / 100; if (v > 0) w[i.dataset.asset] = v; });
  const rebalance = (document.getElementById('pg-rebalance') || {}).value || 'quarterly';
  const b = ROTATION.etfDailyRisk(state.etfDaily, w, { currency: state.nav.currency || 'krw', rebalance });
  if (!b) { _showDailyLens(false); return; }
  _showDailyLens(true);
  _renderDailyRiskInto(b, { verdict: 'idl-verdict', chart: 'idl-chart', metrics: 'idl-metrics' });
}

// 정적 프리셋 리밸런싱 셀렉터 ─────────────────────────────────────────────
function _showAllocRebal(show) {
  const el = document.querySelector('.ctl-rebal');
  if (el) el.classList.toggle('hidden', !show);
  setHidden('sweep-section', !show);                  // 리밸 민감도 스윕도 정적 프리셋에서만
  if (!show) {                                        // 데이터셋 변경 시 이전 스윕 결과 초기화
    state.sweep = null;
    const t = document.getElementById('sweep-table'); if (t) t.innerHTML = '';
    const c = document.getElementById('chart-sweep'); if (c) c.innerHTML = '';
  }
}

// 리밸런싱 민감도 스윕 — 주기×밴드 격자를 alloc.js 로 재백테스트(전체 기간) ───────────
const SWEEP_METRIC = { CAGR: { key: 'CAGR', pct: true }, MDD: { key: 'mdd', pct: true }, Sharpe: { key: 'sharpe', pct: false } };
const SWEEP_REBALS = ['never', 'monthly', 'quarterly', 'semiannual', 'yearly'];
const SWEEP_BANDS = [0, 0.10, 0.20, 0.30];
async function runRebalSweep() {
  const ctx = state.allocCtx; if (!ctx) return;
  setStatus('스윕 계산 중…');
  const panel = await _ensurePanel();
  if (!panel) { setStatus('panel.json 로드 실패 — 스윕 불가', true); return; }
  const maEl = document.getElementById('alloc-ma');
  const maSignal = (maEl && maEl.checked && panel.ma_signal) ? panel.ma_signal : null;
  const ids = panel.assets.map(a => a.id), ccy = state.nav.currency || 'krw', ppy = panel.periods_per_year || 12;
  const grid = SWEEP_BANDS.map(band => SWEEP_REBALS.map(rebalance => {
    const res = ALLOC.runBacktest(panel.dates, panel.krw_prices, ids, ctx.weights,
      { rebalance, bandRatio: band, costs: panel.costs, maSignal });
    if (!res) return null;
    const nav = ALLOC.navToCcy(res.navKrw, res.win.map(t => panel.fx[t]), ccy);
    return computeMetrics(res.dates, nav, ppy);
  }));
  state.sweep = { grid, ma: !!maSignal };
  const note = document.getElementById('sweep-ma-note');
  if (note) note.textContent = maSignal ? '(200일선 필터 적용)' : '';
  setStatus('');
  renderSweep();
}
// MA 토글로 기존 스윕이 무의미해지면 결과 비움(재실행 유도).
function _staleSweepCheck(maOn) {
  if (state.sweep && state.sweep.ma !== maOn) {
    state.sweep = null;
    const t = document.getElementById('sweep-table'); if (t) t.innerHTML = '';
    const c = document.getElementById('chart-sweep'); if (c) c.innerHTML = '';
    const n = document.getElementById('sweep-ma-note'); if (n) n.textContent = '';
  }
}
function renderSweep() {
  if (!state.sweep) return;
  const m = SWEEP_METRIC[state.sweepMetric] || SWEEP_METRIC.CAGR;
  const grid = state.sweep.grid;
  const x = SWEEP_REBALS.map(r => REBAL_KOR[r] || r);
  const y = SWEEP_BANDS.map(b => b === 0 ? '밴드 OFF' : `±${(b * 100).toFixed(0)}%`);
  const val = c => (c && isFinite(c[m.key])) ? c[m.key] : null;
  const text = grid.map(row => row.map(c => { const v = val(c); return v == null ? '' : (m.pct ? (v * 100).toFixed(1) + '%' : v.toFixed(2)); }));
  const muted = cssVar('--chart-muted');
  const trace = { type: 'heatmap', z: grid.map(r => r.map(c => { const v = val(c); return v == null ? null : (m.pct ? v * 100 : v); })),
    x, y, text, texttemplate: '%{text}', textfont: { size: 11, color: '#0f172a' },
    colorscale: [[0, '#dc2626'], [0.5, '#fde68a'], [1, '#16a34a']], xgap: 2, ygap: 2,
    colorbar: { tickfont: { color: muted }, outlinewidth: 0, len: 0.92, thickness: 12 },
    hovertemplate: `%{y} · %{x}<br>${state.sweepMetric} %{text}<extra></extra>` };
  const layout = baseLayout('', '');
  layout.margin = { l: 74, r: 10, t: 8, b: 36 };
  layout.xaxis = { tickfont: { color: muted, size: 11 }, automargin: true };
  layout.yaxis = { tickfont: { color: muted, size: 11 }, automargin: true };
  delete layout.legend; layout.hovermode = 'closest';
  Plotly.react('chart-sweep', [trace], layout, PLOTCFG);
  document.querySelectorAll('#sweep-metric button').forEach(b => b.classList.toggle('active', b.dataset.metric === (state.sweepMetric || 'CAGR')));
  const head = '<thead><tr><th class="name">밴드 \\ 주기</th>' + x.map(c => `<th>${c}</th>`).join('') + '</tr></thead>';
  const body = SWEEP_BANDS.map((b, bi) => `<tr><td class="name" data-label="밴드">${y[bi]}</td>` +
    SWEEP_REBALS.map((r, ri) => { const v = val(grid[bi][ri]); return `<td data-label="${x[ri]}">${v == null ? '—' : (m.pct ? fmtPct(v) : fmtRatio(v))}</td>`; }).join('') + '</tr>').join('');
  document.getElementById('sweep-table').innerHTML = head + '<tbody>' + body + '</tbody>';
}
// ── 이평선 필터 민감도 (과최적화 점검) — panel.ma_signals 다중 창 + ALLOC 라이브 스윕. 정적·추천 탭 공용.
// 특정 일수(200) 튜닝이 아니라 넓은 창(50~300)에서 낙폭이 줄어드는지 보여 강건성/과최적화를 점검한다.
function _maSweepCompute(panel, weights, ccy) {
  const ids = panel.assets.map(a => a.id);
  const base = { rebalance: 'quarterly', bandRatio: 0.2, costs: panel.costs };
  const metricsOf = maSignal => {
    const res = ALLOC.runBacktest(panel.dates, panel.krw_prices, ids, weights, Object.assign({ maSignal }, base));
    if (!res) return null;
    const nav = ALLOC.navToCcy(res.navKrw, res.win.map(t => panel.fx[t]), ccy), cn = [], cd = [];
    nav.forEach((v, i) => { if (v != null) { cn.push(v); cd.push(res.dates[i]); } });
    if (cn.length < 3) return null;
    const b0 = cn[0];
    return computeMetrics(cd, cn.map(v => v / b0), 12);
  };
  const baseline = metricsOf(null), sigs = panel.ma_signals || {};
  const rows = (panel.ma_windows || [50, 100, 150, 200, 250, 300]).map(w => {
    const m = sigs[String(w)] ? metricsOf(sigs[String(w)]) : null;
    return m ? { w, cagr: m.CAGR, mdd: m.mdd, sharpe: m.sharpe, calmar: m.calmar } : null;
  }).filter(Boolean);
  return { baseline, rows };
}
function _drawMaSweep(el, sweep, activeW) {
  if (!el || typeof Plotly === 'undefined' || !sweep || !sweep.rows.length) return;
  const xs = sweep.rows.map(r => r.w);
  const acc = cssVar('--accent'), muted = cssVar('--chart-muted'), neg = cssVar('--neg') || '#ef4444';
  const traces = [
    { type: 'bar', name: 'MDD', x: xs, y: sweep.rows.map(r => r.mdd * 100), yaxis: 'y',
      marker: { color: xs.map(w => (w === activeW ? acc : muted)) },
      hovertemplate: '창 %{x}일 · MDD %{y:.1f}%<extra></extra>' },
    { type: 'scatter', mode: 'lines+markers', name: 'Sharpe', x: xs, y: sweep.rows.map(r => r.sharpe),
      yaxis: 'y2', line: { color: acc, width: 2 }, marker: { size: 6 },
      hovertemplate: '창 %{x}일 · Sharpe %{y:.2f}<extra></extra>' },
  ];
  const layout = baseLayout('이평선 창별 낙폭(MDD)·Sharpe — 넓은 범위서 개선되면 강건', 'MDD (%)');
  layout.xaxis.type = 'linear';
  layout.xaxis.title = { text: '이동평균 창 (거래일)', font: { color: muted } };
  layout.yaxis2 = { overlaying: 'y', side: 'right', title: { text: 'Sharpe', font: { color: acc } },
    tickfont: { color: muted }, showgrid: false, zeroline: false };
  if (sweep.baseline && sweep.baseline.mdd != null) {
    const bm = sweep.baseline.mdd * 100;
    layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, yref: 'y', y0: bm, y1: bm,
      line: { color: neg, dash: 'dot', width: 1.5 } }];
    layout.annotations = [{ xref: 'paper', x: 0.02, yref: 'y', y: bm, yanchor: 'bottom',
      text: `무필터 MDD ${bm.toFixed(0)}%`, showarrow: false, font: { color: neg, size: 11 } }];
  }
  Plotly.react(el, traces, layout, PLOTCFG);
}
function _maReadout(hostId, sweep, w) {
  const el = document.getElementById(hostId + '-readout'); if (!el) return;
  const r = sweep.rows.find(x => x.w === w), b = sweep.baseline;
  const p = x => (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%';
  const rr = x => (x == null || !isFinite(x)) ? '—' : Number(x).toFixed(2);
  if (!r) { el.textContent = ''; return; }
  el.innerHTML = `선택 <strong>${w}일선</strong> — CAGR ${p(r.cagr)} · MDD ${p(r.mdd)} · Sharpe ${rr(r.sharpe)} · Calmar ${rr(r.calmar)}` +
    (b ? ` <span class="muted">vs 무필터 CAGR ${p(b.CAGR)} · MDD ${p(b.mdd)} · Sharpe ${rr(b.sharpe)}</span>` : '');
}
// 분석 코멘트(과최적화 판정) — 무필터 대비 개선 창 비율 + 최적 창(Sharpe/Calmar)·최소낙폭 창 요약.
function _maVerdict(sweep, unit) {
  if (!sweep || !sweep.rows.length) return '';
  unit = unit || '일';
  const rows = sweep.rows, b = sweep.baseline, n = rows.length;
  const p = x => (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%';
  const bMdd = b ? b.mdd : null;
  let improved = 0;
  if (bMdd != null) rows.forEach(r => { if (r.mdd - bMdd > 0.03) improved++; });   // 낙폭 ≥3%p 얕아진 창
  const bySharpe = [...rows].sort((a, c) => c.sharpe - a.sharpe)[0];
  const byCalmar = [...rows].sort((a, c) => (c.calmar || -9) - (a.calmar || -9))[0];
  const shallow = [...rows].sort((a, c) => c.mdd - a.mdd)[0];
  let head, cls;
  if (bMdd == null) { head = _L('기준(무필터) 없음 — 창 간 상대 비교만', 'No baseline (unfiltered) — relative comparison between windows only'); cls = ''; }
  else if (improved >= Math.ceil(n * 0.8)) { head = _L('✅ 강건 — 특정 일수 과최적화가 아님', '✅ Robust — not overfitted to a particular number of days'); cls = 'ok'; }
  else if (improved >= Math.ceil(n * 0.5)) { head = _L('◐ 대체로 강건 — 일부 창에서만 개선', '◐ Mostly robust — improves in only some windows'); cls = ''; }
  else if (improved >= 1) { head = _L('⚠ 과최적화 의심 — 소수 창에서만 개선', '⚠ Possible overfitting — improves in only a few windows'); cls = 'warn'; }
  else { head = _L('✗ 이평선 필터 효과 미미', '✗ The moving-average filter has little effect'); cls = 'warn'; }
  const parts = [];
  const U = IS_EN ? (unit === '일' ? '-day' : ' ' + _tr(unit)) : unit;   // 영어: 200-day
  if (bMdd != null) parts.push(_L(`${rows[0].w}~${rows[n - 1].w}${unit} 중 <strong>${improved}/${n}개</strong> 창에서 낙폭이 무필터(${p(bMdd)}) 대비 뚜렷이 얕아짐`,
    `In <strong>${improved}/${n}</strong> windows of ${rows[0].w}–${rows[n - 1].w}${U} the drawdown is clearly shallower than unfiltered (${p(bMdd)})`));
  parts.push(_L(`Sharpe 최고 <strong>${bySharpe.w}${unit}</strong>(${bySharpe.sharpe.toFixed(2)})`, `best Sharpe <strong>${bySharpe.w}${U}</strong> (${bySharpe.sharpe.toFixed(2)})`));
  if (byCalmar && byCalmar.calmar != null) parts.push(_L(`Calmar 최고 ${byCalmar.w}${unit}(${byCalmar.calmar.toFixed(2)})`, `best Calmar ${byCalmar.w}${U} (${byCalmar.calmar.toFixed(2)})`));
  parts.push(_L(`낙폭 최소 ${shallow.w}${unit}(${p(shallow.mdd)})`, `shallowest drawdown ${shallow.w}${U} (${p(shallow.mdd)})`));
  return `<div class="ma-verdict ${cls}"><strong>${head}.</strong> ${parts.join(' · ')}.</div>`;
}
// 공용 렌더: 창 선택기 → 선택값 읽기 → 분석 판정 → 차트. 텍스트를 차트 위에 둬 가려지지 않게 한다.
function _renderMaSweepBlock(hostId, sweep, opts) {
  opts = opts || {};
  const host = document.getElementById(hostId); if (!host) return;
  if (!sweep || !sweep.rows.length) { host.innerHTML = '<p class="period-note">' + _L('민감도 데이터를 계산할 수 없습니다(패널·시리즈 확인).', 'Sensitivity data cannot be computed (check the panel and series).') + '</p>'; return; }
  const wins = sweep.rows.map(r => r.w), unit = opts.unit || '일';
  const activeW = wins.includes(200) ? 200 : wins[Math.floor(wins.length / 2)];
  if (host._maReady !== true) {
    host.innerHTML =
      '<div class="bt-toggle ma-sel">' + wins.map(w => `<button type="button" data-maw="${w}">${w}${unit}</button>`).join('') + '</div>' +
      `<p class="period-note ma-readout" id="${hostId}-readout"></p>` +
      `<div id="${hostId}-verdict"></div>` +
      `<div class="chart" id="${hostId}-chart" style="height:300px;margin-top:0.4rem"></div>`;
    host.addEventListener('click', e => {
      const btn = e.target.closest('button[data-maw]'); if (!btn || !host._sweep) return;
      host._active = +btn.dataset.maw;
      host.querySelectorAll('button[data-maw]').forEach(x => x.classList.toggle('active', +x.dataset.maw === host._active));
      _drawMaSweep(document.getElementById(hostId + '-chart'), host._sweep, host._active);
      _maReadout(hostId, host._sweep, host._active);
    });
    host._maReady = true;
  }
  host._sweep = sweep; host._active = activeW; host._unit = unit;
  host.querySelectorAll('button[data-maw]').forEach(x => x.classList.toggle('active', +x.dataset.maw === activeW));
  const vEl = document.getElementById(hostId + '-verdict'); if (vEl) vEl.innerHTML = _maVerdict(sweep, unit);
  _drawMaSweep(document.getElementById(hostId + '-chart'), sweep, activeW);
  _maReadout(hostId, sweep, activeW);
}
// 정적 자산배분: panel + ALLOC 로 창별 라이브 스윕. state.panelCache 필요(_ensurePanel 선행).
function renderMaSensitivity(hostId, weights, ccy) {
  const panel = state.panelCache;
  if (!document.getElementById(hostId) || !panel || typeof ALLOC === 'undefined' || !weights) return;
  _renderMaSweepBlock(hostId, _maSweepCompute(panel, weights, ccy || 'krw'), { unit: '일' });
}
// 코인: 로드된 대시보드의 'N일선 · <통화>신호' 시리즈 지표에서 스윕 구성(엔진 재계산 불필요). 기준=매수후보유.
function _hasCryptoMa(d) {
  return !!(d && d.metrics_raw && Object.keys(d.metrics_raw).some(k => /^\d+일선 · (달러|원화)신호$/.test(k)));
}
function _cryptoMaSweep(d, ccy) {
  const mr = d.metrics_raw || {}, sig = (ccy === 'usd') ? '달러신호' : '원화신호';
  const rows = [20, 60, 120, 200].map(w => {
    const m = mr[`${w}일선 · ${sig}`];
    return m ? { w, cagr: m.CAGR, mdd: m.mdd, sharpe: m.sharpe, calmar: m.calmar } : null;
  }).filter(Boolean);
  const bh = mr['매수후보유'];
  return { baseline: bh ? { CAGR: bh.CAGR, mdd: bh.mdd, sharpe: bh.sharpe } : null, rows };
}
function _maybeCryptoMaSensitivity(d) {
  if (!_hasCryptoMa(d)) { setHidden('crypto-ma-section', true); return; }
  setHidden('crypto-ma-section', false);
  _renderMaSweepBlock('crypto-ma-host', _cryptoMaSweep(d, state.nav.currency || 'krw'), { unit: '일' });
}

async function _ensurePanel() {
  if (state.panelCache) return state.panelCache;
  try {
    const r = await fetch('data/panel.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    state.panelCache = await r.json();
    return state.panelCache;
  } catch (e) { return null; }
}
const _REBAL_KR = { never: '리밸 없음', monthly: '월', quarterly: '분기', semiannual: '반기', yearly: '연' };
function _allocName(base, rebalance, band) {     // allocation.py 와 동일 포맷: "프리셋 · 주기(· 밴드%)"
  return `${base} · ${_REBAL_KR[rebalance] || rebalance}` + (band > 0 ? ` · 밴드 ${Math.round(band * 100)}%` : '');
}
async function onAllocRebalChange() {
  const ctx = state.allocCtx; if (!ctx) return;
  const rebalance = document.getElementById('alloc-rebal').value;
  const bandOn = document.getElementById('alloc-band-on').checked;
  document.getElementById('alloc-band').disabled = !bandOn;   // 끄면 % 입력 비활성
  const band = bandOn ? (parseFloat(document.getElementById('alloc-band').value) || 0) / 100 : 0;
  const maEl = document.getElementById('alloc-ma');
  const maOn = !!(maEl && maEl.checked);
  const semiPre = ctx.hasSemi && rebalance === 'semiannual';
  if ((rebalance === ctx.defaultRebal || semiPre) && Math.abs(band - ctx.defaultBand) < 1e-9 && !maOn) {
    // 기본값 + 필터 OFF → 사전계산 풀 뷰 복원(MA200 곡선·ma_ab 포함). 반기도 사전계산본이 있으면 그것을 보여 준다
    // (위 '리밸런싱 주기' 버튼과 같은 선택 — 둘이 서로 다른 주기를 가리키지 않게).
    if (ctx.hasSemi) _setRebalView(semiPre ? 'semiannual' : 'quarterly');
    return loadDataset(ctx.file);
  }
  setStatus('재계산 중…');
  const panel = await _ensurePanel();
  if (!panel) { setStatus('panel.json 로드 실패 — 기본(분기) 결과만 가능', true); return; }
  if (maOn && !panel.ma_signal) {   // 구버전 panel.json 가드
    if (maEl) maEl.checked = false;
    setStatus('panel.json에 200일선 신호가 없어 필터를 사용할 수 없습니다(데이터 재배포 필요).', true);
    return;
  }
  _rebalRowShow(false);             // 즉석 재계산 화면 — 사전계산 분기/반기 곡선 보기와 섞지 않는다
  const name = _allocName(ctx.base, rebalance, band);   // 선택 주기를 이름에 반영
  const title = name + (maOn ? MA_SUFFIX : '');
  _allocRun(panel, ctx.weights, rebalance, band, state.nav.currency || 'krw',
    { selfName: name, title, desc: ctx.desc, maSignal: maOn ? panel.ma_signal : null });
  _staleSweepCheck(maOn);
  _showAllocRebal(true);            // render 후에도 컨트롤 유지
}

// ---------------------------------------------------------------------------
// 전략 블렌딩 + 적립식 (클라이언트) — 여러 전략 NAV를 합성, 적립식 XIRR.
// ---------------------------------------------------------------------------
function xirr(flows) {                       // flows: [[iso, amount]] 투자<0 / 회수>0. metrics.xirr 미러.
  if (flows.length < 2) return NaN;
  const t0 = new Date(flows[0][0]);
  const ts = flows.map(f => (new Date(f[0]) - t0) / 86400000 / 365.25), amt = flows.map(f => f[1]);
  if (!amt.some(a => a > 0) || !amt.some(a => a < 0)) return NaN;
  const npv = r => amt.reduce((s, a, i) => s + a / Math.pow(1 + r, ts[i]), 0);
  let lo = -0.9999, hi = 10, flo = npv(lo), fhi = npv(hi);
  if (flo * fhi > 0) {                       // 브래킷 실패 → Newton
    let r = 0.1;
    for (let i = 0; i < 80; i++) {
      const f = npv(r), df = amt.reduce((s, a, k) => s - ts[k] * a / Math.pow(1 + r, ts[k] + 1), 0);
      if (Math.abs(df) < 1e-12) break;
      const nr = r - f / df;
      if (!isFinite(nr) || nr <= -0.9999) break;
      if (Math.abs(nr - r) < 1e-9) return nr;
      r = nr;
    }
    return (isFinite(r) && r > -0.9999) ? r : NaN;
  }
  for (let i = 0; i < 120; i++) {            // bisection
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (flo * fm < 0) hi = mid; else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}
function _periodMaskYM(ym, mode) {           // YYYY-MM 배열 → 리밸 발생 여부(첫 달 true)
  return ym.map((k, i) => {
    if (i === 0) return true;
    const m = +k.slice(5, 7);
    if (mode === 'monthly') return true;
    if (mode === 'quarterly') return [1, 4, 7, 10].includes(m);
    if (mode === 'semiannual') return [1, 7].includes(m);
    if (mode === 'yearly') return k.slice(0, 4) !== ym[i - 1].slice(0, 4);
    return false;
  });
}
function _alignSeries(comps) {               // 월말 정렬 · 공통 YYYY-MM 교집합 · 1.0 리베이스
  const maps = comps.map(c => { const me = new Map(); for (let i = 0; i < c.dates.length; i++) me.set(c.dates[i].slice(0, 7), c.nav[i]); return me; });
  let common = null;
  for (const m of maps) { const ks = new Set(m.keys()); common = common ? new Set([...common].filter(k => ks.has(k))) : ks; }
  const months = [...(common || [])].sort();
  if (months.length < 2) return null;
  const navByName = comps.map((c, ci) => { const base = maps[ci].get(months[0]); return months.map(mk => maps[ci].get(mk) / base); });
  return { months, navByName };
}
function blendNav(aligned, weights, rebalance) {
  const { months, navByName } = aligned, n = months.length;
  const wsum = weights.reduce((s, w) => s + w, 0) || 1, w = weights.map(x => x / wsum);
  const nav = new Array(n), dates = months.map(m => m + '-01');
  if (rebalance === 'none') {                // 일시불 가중합(드리프트)
    for (let t = 0; t < n; t++) nav[t] = w.reduce((s, wi, k) => s + wi * navByName[k][t], 0);
    return { dates, nav };
  }
  const mask = _periodMaskYM(months, rebalance);
  let shares = w.slice(); nav[0] = 1;
  for (let t = 1; t < n; t++) {
    const grown = shares.map((sh, k) => sh * (navByName[k][t] / navByName[k][t - 1]));
    const tot = grown.reduce((s, x) => s + x, 0);
    nav[t] = nav[t - 1] * tot;
    shares = mask[t] ? w.slice() : grown.map(x => x / tot);   // 리밸 월 목표 복귀, 아니면 표류
  }
  return { dates, nav };
}
function dcaResult(dates, nav, amount) {     // 매월 amount 매수 → 평가액·XIRR
  let units = 0; const invested = [], value = [], flows = [];
  for (let t = 0; t < nav.length; t++) {
    units += amount / nav[t];
    invested.push(amount * (t + 1)); value.push(units * nav[t]); flows.push([dates[t], -amount]);
  }
  flows.push([dates[nav.length - 1], units * nav[nav.length - 1]]);
  return { dates, invested, value, final: value[value.length - 1], totalInvested: invested[invested.length - 1], xirr: xirr(flows) };
}
function _blendOptions() {                    // 현재 통화의 단일곡선 전략 데이터셋
  return state.manifest.filter(m => m.file && !m.mode && m.currency === state.blendCcy);
}
function _blendRowHtml(opts, selFile, weight) {
  const o = opts.map(x => `<option value="${x.file}"${x.file === selFile ? ' selected' : ''}>${x.label}</option>`).join('');
  return `<div class="blend-row"><select class="blend-sel">${o}</select>` +
    `<input type="number" class="blend-w" min="0" max="100" step="5" value="${weight}" />%` +
    `<button type="button" class="rm" title="제거">×</button></div>`;
}
function _wireBlendRows() {
  document.querySelectorAll('#blend-pick .blend-row').forEach(row => {
    if (row._wired) return; row._wired = true;
    row.querySelector('.rm').addEventListener('click', () => { row.remove(); _updateBlendSum(); });
    row.querySelector('.blend-w').addEventListener('input', _updateBlendSum);
  });
}
function _updateBlendSum() {
  let sum = 0; document.querySelectorAll('#blend-pick .blend-w').forEach(i => sum += parseFloat(i.value) || 0);
  const el = document.getElementById('blend-sum');
  el.textContent = `합계 ${sum.toFixed(0)}%`;
  el.className = 'pg-sum' + (Math.abs(sum - 100) <= 0.1 ? ' ok' : ' warn');
}
function _populateBlendRows() {
  const opts = _blendOptions(), pick = document.getElementById('blend-pick');
  if (!opts.length) { pick.innerHTML = '<p class="period-note">이 통화의 전략 데이터셋이 없습니다.</p>'; return; }
  pick.innerHTML = _blendRowHtml(opts, opts[0].file, 50) + _blendRowHtml(opts, (opts[1] || opts[0]).file, 50);
  _wireBlendRows(); _updateBlendSum();
}
function _addBlendRow() {
  const opts = _blendOptions(); if (!opts.length) return;
  document.getElementById('blend-pick').insertAdjacentHTML('beforeend', _blendRowHtml(opts, opts[0].file, 0));
  _wireBlendRows(); _updateBlendSum();
}
// 추천 전략: 기존 전략들을 큐레이션한 블렌드 프리셋. base tag(통화접미사 제외) → ${base}_${ccy}.json 로 해석.
const RECO_LABEL = {
  multi_dynamic_baa_b: 'BAA 균형', multi_dynamic_daa_g12: 'DAA-G12',
  multi_dynamic_nrp: '리스크패리티', multi_dynamic_baa_g: 'BAA 공격', multi_dynamic_adm: 'ADM(가속듀얼)',
};
// 지표(statKrw)를 문자열로 들고 있던 필드는 뺐다 — 이 카드들은 런타임 지표 뱃지가 없어서 그 문자열이
// 곧 화면 숫자인데, 재백테스트 때 같이 안 바뀌어 실제와 어긋난 채 남아 있었다. 조합 지표는 블렌딩이
// 실제로 합성해 내는 값이므로 그쪽으로 안내한다(카드에 런타임 계산을 다시 넣는 건 별도 작업).
const RECO_BLENDS = [
  { key: 'safe', title: '🛡 안전형', rebal: 'quarterly', desc: '낮은 MDD 우선',
    legs: [{ base: 'multi_dynamic_baa_b', w: 40 }, { base: 'multi_dynamic_daa_g12', w: 30 }, { base: 'multi_dynamic_nrp', w: 30 }] },
  { key: 'balanced', title: '⚖ 균형형', rebal: 'quarterly', desc: '적당한 수익·적당한 MDD',
    legs: [{ base: 'multi_dynamic_baa_g', w: 60 }, { base: 'multi_dynamic_adm', w: 40 }] },
];
function renderRecoPresets() {                   // 추천 카드 렌더(통화 무관 정적 텍스트)
  const el = document.getElementById('blend-reco-presets'); if (!el) return;
  const card = r => `<div class="reco-card"><div class="reco-head">` +
    `<span class="reco-title">${r.title}</span>` +
    `<button type="button" class="reco-apply" data-reco-preset="${r.key}">적용</button></div>` +
    `<div class="reco-w">${r.legs.map(l => `${RECO_LABEL[l.base] || l.base} ${l.w}%`).join(' · ')}</div>` +
    `<div class="reco-stat">${r.desc} · 적용하면 지표가 계산됩니다</div></div>`;
  el.innerHTML = RECO_BLENDS.map(card).join('');
}
function applyRecoPreset(key) {                   // 추천 조합을 블렌드 입력에 채우고 실행
  const r = RECO_BLENDS.find(x => x.key === key); if (!r) return;
  const opts = _blendOptions(), optFiles = new Set(opts.map(o => o.file));
  const legs = r.legs.map(l => ({ file: `${l.base}_${state.blendCcy}.json`, w: l.w })).filter(l => optFiles.has(l.file));
  if (!legs.length) { setStatus('추천 전략 데이터셋을 현재 통화에서 찾을 수 없습니다.', true); return; }
  document.getElementById('blend-pick').innerHTML = legs.map(l => _blendRowHtml(opts, l.file, l.w)).join('');
  document.getElementById('blend-rebal').value = r.rebal;
  _wireBlendRows(); _updateBlendSum(); runBlend();
}
function enterBlend() {
  setAnalyticsMode(false); setToolsMode(false);
  state.playground = false; state.allocCtx = null; _showAllocRebal(false);
  _showDailyLens(false);   // 블렌드는 일별 렌즈 대상 아님 — 이전 뷰 잔상 숨김
  document.getElementById('meta').textContent = '전략 블렌딩 · 적립식 (클라이언트 합성)';
  setStatus('');
  if (!state._blendWired) {
    document.getElementById('blend-add').addEventListener('click', _addBlendRow);
    document.getElementById('blend-run').addEventListener('click', runBlend);
    document.getElementById('blend-rebal').addEventListener('change', runBlend);
    document.querySelectorAll('#blend-ccy button').forEach(b => b.addEventListener('click', () => {
      state.blendCcy = b.dataset.ccy;
      document.querySelectorAll('#blend-ccy button').forEach(x => x.classList.toggle('active', x === b));
      _populateBlendRows();
    }));
    document.querySelectorAll('#blend-mode-toggle button').forEach(b => b.addEventListener('click', () => {
      state.blendMode = b.dataset.bm;
      document.querySelectorAll('#blend-mode-toggle button').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('blend-amount-wrap').classList.toggle('hidden', state.blendMode !== 'dca');
      runBlend();
    }));
    _attachComma('blend-amount', runBlend);
    document.getElementById('blend-reco').addEventListener('click', e => {   // 추천 비중 적용(위임)
      const b = e.target.closest('button[data-reco]'); if (b) applyBlendWeights(b.dataset.reco);
    });
    document.getElementById('blend-reco-presets').addEventListener('click', e => {   // 추천 전략 적용(위임)
      const b = e.target.closest('button[data-reco-preset]'); if (b) applyRecoPreset(b.dataset.recoPreset);
    });
    state._blendWired = true;
  }
  renderRecoPresets();
  _populateBlendRows();
  runBlend();
}
// 블렌드 벤치마크 오버레이: 통화별 S&P 500·KOSPI(allocation_balanced 데이터셋의 벤치 시리즈)를
// 블렌드 월 그리드(YYYY-MM)에 재색인 + 시작=1 리베이스해 깨끗한 배열로 반환(결측 월은 제외 → computeMetrics 안전).
function _blendBenchmarkCurve(label, bench, blendDates) {
  const m = {};
  (bench.dates || []).forEach((dt, i) => { m[dt.slice(0, 7)] = bench.nav[i]; });
  const dates = [], raw = [];
  blendDates.forEach(dt => { const v = m[dt.slice(0, 7)]; if (v != null) { dates.push(dt); raw.push(v); } });
  if (raw.length < 2) return null;
  const base = raw[0];
  return { name: label, dates, nav: raw.map(v => v / base) };
}
async function _blendBenchmarks(ccy, blendDates) {
  state.benchCache = state.benchCache || {};
  const file = `multi_allocation_balanced_${ccy}.json`;   // 이 데이터셋은 통화별로 'S&P 500'·'KOSPI' 벤치 시리즈 보유
  if (!(file in state.benchCache)) {
    try { state.benchCache[file] = ((await (await fetch('data/' + file, { cache: 'no-cache' })).json()).series) || []; }
    catch (e) { state.benchCache[file] = []; }
  }
  const series = state.benchCache[file], out = [];
  [['S&P 500', 'S&P 500 (벤치마크)'], ['KOSPI', 'KOSPI (벤치마크)']].forEach(([src, label]) => {
    const s = series.find(x => x.name === src);
    if (s && s.dates && s.nav) { const c = _blendBenchmarkCurve(label, s, blendDates); if (c) out.push(c); }
  });
  return out;
}
async function runBlend() {
  const rows = [...document.querySelectorAll('#blend-pick .blend-row')].map(r => ({
    file: r.querySelector('.blend-sel').value, w: (parseFloat(r.querySelector('.blend-w').value) || 0) / 100,
  })).filter(r => r.file && r.w > 0);
  if (!rows.length) { setStatus('블렌드할 전략을 1개 이상 선택하세요.', true); return; }
  setStatus('블렌드 계산 중…');
  state.blendCache = state.blendCache || {};
  const comps = [];
  for (const r of rows) {
    if (!(r.file in state.blendCache)) {
      try { const d = await (await fetch('data/' + r.file, { cache: 'no-cache' })).json();
        const s = (d.series || [])[0]; state.blendCache[r.file] = s ? { name: d.title || s.name, dates: s.dates, nav: s.nav } : null;
      } catch (e) { state.blendCache[r.file] = null; }
    }
    const c = state.blendCache[r.file];
    if (c) comps.push({ ...c, w: r.w });
  }
  if (!comps.length) { setStatus('전략 데이터 로드 실패.', true); return; }
  const aligned = _alignSeries(comps);
  if (!aligned) { setStatus('전략들의 공통 구간이 2개월 미만입니다(통화·기간 확인).', true); return; }
  const rebalance = document.getElementById('blend-rebal').value;
  const blended = blendNav(aligned, comps.map(c => c.w), rebalance);
  setStatus('');
  const curves = [{ name: '블렌드', dates: blended.dates, nav: blended.nav }];
  comps.forEach((c, ci) => curves.push({ name: c.name, dates: blended.dates, nav: aligned.navByName[ci] }));
  (await _blendBenchmarks(state.blendCcy, blended.dates)).forEach(c => curves.push(c));   // S&P500·KOSPI 벤치마크 오버레이(그래프+표)
  state.data = _synthDataset(curves, '전략 블렌딩');
  const wsum = comps.reduce((s, c) => s + c.w, 0) || 1;
  state.data.target_weights = Object.fromEntries(comps.map(c => [c.name, c.w / wsum]));
  state.colToMetric = buildColToMetric(state.data);
  buildStrategyList(state.data);
  state.globalStart = blended.dates[0]; state.globalEnd = blended.dates[blended.dates.length - 1];
  const sEl = document.getElementById('start'), eEl = document.getElementById('end');
  sEl.min = eEl.min = state.globalStart; sEl.max = eEl.max = state.globalEnd;
  sEl.value = state.globalStart; eEl.value = state.globalEnd; setActivePreset(0);
  render();
  if (state.blendMode === 'dca') {
    const amt = _pgv('blend-amount', 1000000), dca = dcaResult(blended.dates, blended.nav, amt);
    setHidden('blend-dca', false);
    const card = (l, v, s) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${s || ''}</div></div>`;
    document.getElementById('blend-dca-cards').innerHTML =
      card('최종 평가액', _krwCompact(dca.final), `${dca.dates.length}개월 적립`) +
      card('총 납입액', _krwCompact(dca.totalInvested), '') +
      card('평가손익', _krwCompact(dca.final - dca.totalInvested), '') +
      card('XIRR (금액가중)', fmtPct(dca.xirr), '연율');
    const muted = cssVar('--chart-muted');
    Plotly.react('blend-invested', [
      { type: 'scatter', mode: 'lines', name: '평가액', x: dca.dates, y: dca.value, line: { width: 2, color: cssVar('--accent') }, hovertemplate: '%{y:,.0f}원<extra>평가액</extra>' },
      { type: 'scatter', mode: 'lines', name: '납입 누계', x: dca.dates, y: dca.invested, line: { width: 1.4, color: muted, dash: 'dot' }, hovertemplate: '%{y:,.0f}원<extra>납입</extra>' },
    ], baseLayout('적립식 — 납입 누계 vs 평가액', '금액 (원)'), PLOTCFG);
  } else setHidden('blend-dca', true);
  renderBlendFrontier(comps, aligned);
}

// ── 블렌딩 효율적 프론티어 · 상관 (정량분석 엔진 ANALYTICS 재사용) ──────────────
function renderBlendFrontier(comps, aligned) {
  const sec = document.getElementById('blend-frontier-section');
  const ok = typeof ANALYTICS !== 'undefined' && comps && comps.length >= 2
    && aligned && aligned.months.length >= 6;
  if (!ok) { state.blendFrontier = null; if (sec) sec.classList.add('hidden'); return; }
  // 선택 전략들의 월수익률 → 정량분석 payload 포맷
  const dates = aligned.months.slice(1);
  const returns = {};
  comps.forEach((c, i) => {
    const nav = aligned.navByName[i], r = [];
    for (let t = 1; t < nav.length; t++) r.push(nav[t] / nav[t - 1] - 1);
    returns[c.name] = r;
  });
  const assets = comps.map((c, i) => ({ key: c.name, label: c.name,
    color: (state.colorOf && state.colorOf[c.name]) || PALETTE[i % PALETTE.length] }));
  const payload = { dates, assets, returns, periods_per_year: 12, rf: 0.02, preset_defs: {} };
  const d = ANALYTICS.buildAnalytics(payload, null, null);          // 상관·프론티어(GMV·MaxSharpe)
  const exp = ANALYTICS.makeExplorer(payload, null, null);          // 추천 비중 + 임의 비중 평가
  const wsum = comps.reduce((s, c) => s + c.w, 0) || 1;
  const mine = exp.evalWeights(Object.fromEntries(comps.map(c => [c.name, c.w / wsum])));
  state.blendFrontier = { d, mine, exp };
  if (sec) sec.classList.remove('hidden');
  const per = document.getElementById('blend-fr-period');
  if (per) per.textContent = `— ${d.period} · ${d.n_months}개월 · 무위험 2%`;
  _drawBlendFrontier();
}
function _drawBlendFrontier() {                  // state.blendFrontier 캐시로 (재)렌더(테마 변경 대응)
  const bf = state.blendFrontier; if (!bf) return;
  renderBlendReco(bf.exp);
  renderCorrelation(bf.d, 'blend-corr');
  renderFrontier(bf.d, { el: 'blend-frontier', mine: bf.mine, mineName: '내 블렌드' });
}
function _blendWeightsStr(exp, rec) {
  return exp.keys.map(k => ({ k, w: rec.weights[k] || 0 })).filter(x => x.w > 0.005)
    .sort((a, b) => b.w - a.w).map(x => `${x.k} ${(x.w * 100).toFixed(0)}%`).join(' · ') || '—';
}
function renderBlendReco(exp) {
  const el = document.getElementById('blend-reco'); if (!el) return;
  const card = (key, title, rec) => `<div class="reco-card"><div class="reco-head">` +
    `<span class="reco-title">${title}</span>` +
    `<button type="button" class="reco-apply" data-reco="${key}">이 비중 적용</button></div>` +
    `<div class="reco-w">${_blendWeightsStr(exp, rec)}</div>` +
    `<div class="reco-stat">CAGR ${(rec.ret * 100).toFixed(1)}% · 변동성 ${(rec.vol * 100).toFixed(1)}% · ` +
    `Sharpe ${(+rec.sharpe).toFixed(2)}</div></div>`;
  el.innerHTML = card('tangency', '★ Max Sharpe (위험대비 최적)', exp.tangency)
    + card('gmv', '◆ 최소분산 (GMV)', exp.gmv);
}
function applyBlendWeights(which) {              // 추천 비중을 블렌드 행 입력에 채우고 재실행
  const bf = state.blendFrontier; if (!bf) return;
  const rec = which === 'gmv' ? bf.exp.gmv : bf.exp.tangency;
  const w = rec.weights || {};
  document.querySelectorAll('#blend-pick .blend-row').forEach(row => {
    const c = state.blendCache[row.querySelector('.blend-sel').value];
    const name = c ? c.name : null;
    row.querySelector('.blend-w').value = (name && w[name]) ? Math.round(w[name] * 100) : 0;
  });
  _updateBlendSum(); runBlend();
}

// ---------------------------------------------------------------------------
// 적립식 시뮬레이터 ② VIX 연동 적립 — dca.json 을 그대로 재사용한다(마스터 날짜축 공유).
// (예전엔 🧪 실험실의 독립 분류였다 — 지금은 분류 'dca' 의 서브탭이다. 화면·엔진 분리 원칙은 그대로.)
//
// **총액 기준 3택(basis)** — 무엇을 같게 두고 비교하느냐가 결론을 가른다.
//   flex   : 현금을 아예 안 들고 매달 전액을 주식에 넣되 금액만 VIX 로 바꾼다(기본).
//   budget : 같은 주식 총액이지만 재원이 현금풀이라 규칙이 지시한 배수를 못 채우는 달이 생긴다.
//   inflow : 지갑에서 나가는 돈만 고정 — 주식에 들어간 총액이 대조군보다 적어진다.
// 같은 규칙이 budget 에서는 지고 flex 에서는 이긴다. 어느 쪽이 옳은 게 아니라 다른 질문이다.
//
// **flex 의 함정과 그 대조군** — 고VIX 달에 앞당겨 넣으면 총액이 같아도 돈이 시장에 머문 기간이
// 늘어난다. 그 이득은 신호가 아니라 '앞당김'이므로, VIX 를 전혀 안 보면서 같은 달러가중 보유기간을
// 갖는 **시간기울기 대조군**을 함께 돌리고 그 대비 성과를 결론으로 쓴다(vsTilt).
//
// **왜 기본 적립 서브탭과 화면을 나눴나** — 그쪽 엔진의 전제는 "적립식엔 신호가 없다 →
// 룩어헤드가 원천적으로 없다"(dca_sim.py 모듈 독스트링)이다. VIX 규칙은 신호 기반이라 그 전제를
// 깬다. 같은 화면에 섞으면 기존 7개 패널(종목비교·최적레버리지·롤링·민감도)이 전부 '월 고정액'
// 전제 위에 서 있는 것과도 충돌한다. 데이터·엔진은 공유하되 화면만 나눈다.
//
// 계산 정본은 src/strategies/us/dca_sim.py (poolSimulate·vixMultiplier·compareFundingModes·
// vixEpisodes·leaveOneEpisodeOut) 이고 web/dca.js 가 미러한다 — 패리티 테스트가 강제한다.
// ---------------------------------------------------------------------------
const VX_COL = { pool: '#2563eb', fixed: '#9ca3af', lump: '#ea580c', cash: '#16a34a' };

function enterVixDca(d) {
  setToolsMode(true, 'dca_vix');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  const df = d.vix_defaults || {};
  state.vx = {
    d,
    picks: new Set((df.assets || ['qqq', 'qld', 'spy']).filter(k => d.assets.some(a => a.key === k))),
    ccy: _defCcy(d.defaults && d.defaults.currency),
    source: df.source || 'real',
    seed: String(df.seed_months == null ? 0 : df.seed_months),
    preset: df.preset || 'pct_standard',
    // 총액 기준 — 'flex'(현금 미보유·월납입 변동, 기본) | 'budget'(주식 투자액 고정·현금풀)
    //           | 'inflow'(납입액 고정·현금풀)
    basis: df.basis || 'flex',
    // 물가 기준 — 'real'(실질 고정, 기본) | 'nominal'(명목 고정). 적립식 시뮬레이터와 같은 규약.
    price: df.price || 'real',
    start: null, end: null, period: 'max', _mult: {},
  };
  if (!state.vx.picks.size && d.assets.length) state.vx.picks.add(d.assets[0].key);
  document.getElementById('meta').textContent =
    `적립식 시뮬레이터 · VIX 연동 적립 · 생성일 ${d.generated_at || '-'}`;

  // VIX 가 없으면(번들·라이브·야후 전부 실패) 이 화면은 계산할 게 없다 — 조용히 고정 적립으로
  // 퇴각해 "결과가 나왔다"고 보이게 하는 쪽이 훨씬 나쁘다. 이유를 적고 멈춘다.
  if (!_vxHasVix()) {
    document.getElementById('vx-verdict').className = 'lab-verdict verdict-tie';
    document.getElementById('vx-verdict').innerHTML =
      _L('VIX 데이터가 이 빌드에 없습니다 — 이 실험은 계산할 수 없습니다.', 'VIX data is missing from this build — this experiment cannot be computed.') +
      '<div class="lab-verdict-sub">' + _L('FRED:VIXCLS 번들(data/fred/VIXCLS.csv)을 만들거나 ' +
      '빌드 환경에서 FRED·야후 접속이 되어야 합니다. ', 'Build the FRED:VIXCLS bundle (data/fred/VIXCLS.csv), or the build environment needs access to FRED · Yahoo. ') +
      '<code>python scripts/fetch_macro_bundle.py --ids VIXCLS</code></div>';
    ['vx-cards', 'vx-table', 'vx-episodes', 'vx-grid', 'vx-buckets', 'vx-thresholds'].forEach(id => {
      const el = document.getElementById(id); if (el) el.innerHTML = '';
    });
    return;
  }

  _vxBuildPresets();
  _vxSyncSeedLock();
  _vxBuildAssets();
  _vxSyncAmountUnit();
  _vxBuildPeriods();
  _vxApplyPreset(state.vx.period);

  if (!state.vx._wired) {
    document.getElementById('vx-ccy').addEventListener('click', e => _vxToggle(e, 'ccy', () => {
      _vxSyncAmountUnit(); _vxFull();
    }));
    document.getElementById('vx-source').addEventListener('click', e => _vxToggle(e, 'source', () => {
      _vxBuildPeriods();
      if (state.vx.period) _vxApplyPreset(state.vx.period); else _vxClampRange();
      _vxFull();
    }));
    document.getElementById('vx-seed').addEventListener('click', e => _vxToggle(e, 'seed', _vxFull));
    document.getElementById('vx-basis').addEventListener('click', e => _vxToggle(e, 'basis', () => {
      _vxSyncSeedLock(); _vxFull();
    }));
    document.getElementById('vx-price').addEventListener('click', e => _vxToggle(e, 'price', _vxFull));
    document.getElementById('vx-preset').addEventListener('click', e => _vxToggle(e, 'preset', () => {
      _vxSyncPresetNote(); _vxFull();
    }));
    document.getElementById('vx-assets').addEventListener('click', e => {
      const b = e.target.closest('button[data-asset]'); if (!b) return;
      const k = b.dataset.asset, p = state.vx.picks;
      if (p.has(k)) { if (p.size > 1) p.delete(k); } else p.add(k);
      _vxBuildAssets();
      _vxBuildPeriods();
      if (state.vx.period) _vxApplyPreset(state.vx.period); else _vxClampRange();
      _vxFull();
    });
    let t;
    _attachComma('vx-amount', () => { clearTimeout(t); t = setTimeout(() => _vxFull(), 260); });
    document.getElementById('vx-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _vxApplyPreset(b.dataset.period); _vxFull();
    });
    ['vx-start', 'vx-end'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => {
        const sp = _vxSpan(); if (!sp) return;
        const sv = document.getElementById('vx-start').value, ev = document.getElementById('vx-end').value;
        state.vx.start = (sv && sv >= sp[0] && sv <= sp[1]) ? sv : sp[0];
        state.vx.end = (ev && ev >= sp[0] && ev <= sp[1]) ? ev : sp[1];
        if (state.vx.start >= state.vx.end) { state.vx.start = sp[0]; state.vx.end = sp[1]; }
        state.vx.period = null;
        _vxSyncPeriodUI(); _vxFull();
      });
    });
    state.vx._wired = true;
  }
  _vxSyncPresetNote();
  _vxFull();
}

/** 현금 미보유 모드인가 — 시드·현금풀 관련 UI 가 전부 이 값으로 갈린다. */
function _vxFlex() { return state.vx.basis === 'flex'; }
/**
 * flex 에는 현금풀이 없어 '시작 시드'(= 풀에 미리 넣어 둘 탄약)가 정의되지 않는다.
 * 토글을 남겨 두면 눌러도 아무 일이 없어 화면이 거짓말을 하게 되므로 잠그고 이유를 적는다.
 */
function _vxSyncSeedLock() {
  const box = document.getElementById('vx-seed');
  if (!box) return;
  const off = _vxFlex();
  box.classList.toggle('is-disabled', off);
  box.querySelectorAll('button').forEach(b => { b.disabled = off; });
  box.title = off ? _L('현금 미보유 모드에는 현금풀이 없어 시작 시드가 의미를 갖지 않습니다.', 'No-cash-held mode has no cash pool, so a starting seed has no meaning.') : '';
}
function _vxHasVix() {
  const d = state.vx.d;
  return !!(d.vix && d.vix.length === d.dates.length && (d.vix_meta || {}).n_obs);
}
function _vxToggle(e, field, after) {
  const b = e.target.closest('button[data-' + field + ']'); if (!b) return;
  state.vx[field] = b.dataset[field];
  b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
  after && after();
}
function _vxPicked() { return state.vx.d.assets.filter(a => state.vx.picks.has(a.key)); }
function _vxCcy() { return state.vx.ccy === 'usd' ? 'usd' : 'krw'; }
function _vxMoney(v) { return _moneyCompact(v, _vxCcy()); }
function _vxMonthly() {
  const v = parseFloat(String(document.getElementById('vx-amount').value).replace(/,/g, ''));
  if (isNaN(v) || v <= 0) return state.vx.ccy === 'usd' ? 1000 : 1000000;
  return v;
}
function _vxSyncAmountUnit() {
  const usd = state.vx.ccy === 'usd';
  document.getElementById('vx-amount-unit').textContent = usd ? _L('달러', 'USD') : _L('원', 'KRW');
  const el = document.getElementById('vx-amount');
  const df = state.vx.d.defaults || {};
  el.value = (usd ? (df.monthly_usd || 1000) : (df.monthly_krw || 1000000)).toLocaleString('en-US');
}
/**
 * 적립통화의 물가지수(마스터 축) — '실질 고정'이면 매달 같은 **구매력**을 넣는다.
 * 적립식 시뮬레이터의 '비교 기준 = 실질 고정'과 같은 규약이라 두 화면 숫자를 나란히 볼 수 있다.
 * 해당 통화 CPI 가 페이로드에 없으면 null → 엔진이 명목 고정으로 안전 퇴각한다.
 */
function _vxScale() {
  if (state.vx.price === 'nominal') return null;
  const d = state.vx.d;
  const cpi = state.vx.ccy === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (cpi && cpi.length) ? cpi : null;
}
/** 실질 고정이 실제로 걸렸는가 — CPI 가 없어 명목으로 퇴각했으면 화면이 그 사실을 밝혀야 한다. */
function _vxRealActive() { return state.vx.price !== 'nominal' && !!_vxScale(); }
/** 적립통화의 현금 이자율(마스터 축) — 현금풀은 **항상** 이자를 받는다(장롱에 두지 않는다). */
function _vxRfCash() {
  const d = state.vx.d;
  return state.vx.ccy === 'krw' ? (d.rf_krw || d.rf) : d.rf;
}
function _vxPreset() {
  const list = state.vx.d.vix_presets || [];
  return list.find(p => p.key === state.vx.preset) || list[0];
}
/**
 * 배수 배열(마스터 축 전체). 프리셋별로 캐시한다 — 확장창 백분위는 O(n log n) 이라
 * 슬라이더/토글마다 다시 계산할 이유가 없다(입력이 VIX 뿐이라 사용자 입력과 무관하다).
 *
 * **반드시 마스터 축 전체로 계산한다.** 기간을 2010~ 로 좁혀도 2010년의 투자자는 1990년대
 * VIX 를 알고 있었으므로, 확장창 백분위의 분모는 잘린 창이 아니라 전체 이력이어야 한다.
 */
function _vxMult(key) {
  key = key || state.vx.preset;
  if (state.vx._mult[key]) return state.vx._mult[key];
  const d = state.vx.d;
  const p = (d.vix_presets || []).find(x => x.key === key);
  const m = DCASIM.vixMultiplier(d.vix, p ? {
    mode: p.mode, edges: p.edges, mults: p.mults,
    lag: (d.vix_defaults || {}).lag, minObs: (d.vix_defaults || {}).min_obs,
  } : { mode: 'off' });
  state.vx._mult[key] = m;
  return m;
}
function _vxBuildPresets() {
  const d = state.vx.d;
  document.getElementById('vx-preset').innerHTML = (d.vix_presets || []).map(p =>
    `<button type="button" data-preset="${p.key}"${p.key === state.vx.preset ? ' class="active"' : ''} ` +
    `title="${p.desc}">${p.label}</button>`).join('');
}
function _vxSyncPresetNote() {
  const p = _vxPreset(), el = document.getElementById('vx-preset-note');
  if (!p) { el.textContent = ''; return; }
  const kind = p.mode === 'pct'
    ? _L('<strong>확장창 백분위</strong> — 그 시점까지 관측된 VIX 분포에서의 순위로 판단합니다(룩어헤드 없음).',
      '<strong>Expanding-window percentile</strong> — judged by rank within the VIX distribution observed up to that point (no look-ahead).')
    : (p.mode === 'level'
      ? _L('<strong>고정 임계</strong> — 20·30·40 같은 숫자는 VIX의 장기 분포를 이미 아는 사람만 고를 수 있습니다. 대조군으로만 보세요.',
        '<strong>Fixed thresholds</strong> — numbers like 20 · 30 · 40 can only be chosen by someone who already knows VIX’s long-run distribution. Treat it as a control only.')
      : _L('배수 없이 매달 같은 금액을 넣는 <strong>대조군</strong>입니다.', 'A <strong>control</strong> that puts the same amount in every month, with no multiple.'));
  el.innerHTML = `${_esc(_tr(p.desc || ''))} ${kind} ` + _L('판단은 언제나 <strong>전일 종가 VIX</strong>로 합니다.', 'The call is always made on <strong>the previous day’s closing VIX</strong>.');
}
function _vxBuildAssets() {
  const d = state.vx.d, groups = [];
  d.assets.forEach(a => { if (!groups.includes(a.group)) groups.push(a.group); });
  document.getElementById('vx-assets').innerHTML = groups.map(g => {
    const items = d.assets.filter(a => a.group === g).map(a =>
      `<button type="button" data-asset="${a.key}"${state.vx.picks.has(a.key) ? ' class="active"' : ''} ` +
      `title="${a.desc}">${a.label}</button>`).join('');
    return `<div class="dca-chip-group"><span class="dca-chip-lab">${g}</span>${items}</div>`;
  }).join('');
}
function _vxStartIdx(a) { return state.vx.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
/**
 * 가능한 [시작ISO, 종료ISO]. 선택 종목 중 가장 늦게 시작하는 쪽 **그리고 VIX 시작**에 맞춘다.
 * VIX 이전 구간을 포함하면 그 기간의 배수가 1.0 이라 "VIX 전략인데 실은 고정 적립"인 구간이
 * 섞인다 — 결과를 조용히 희석시키므로 애초에 못 고르게 막는다.
 */
function _vxSpan() {
  const d = state.vx.d, picked = _vxPicked();
  if (!picked.length) return null;
  const vixLo = ((d.vix_meta || {}).start_idx || 0) + ((d.vix_defaults || {}).lag || 1);
  const lo = Math.max(vixLo, ...picked.map(_vxStartIdx));
  if (lo >= d.dates.length - 260) return null;
  return [d.dates[lo], d.dates[d.dates.length - 1]];
}
function _vxBuildPeriods() {
  const d = state.vx.d, sp = _vxSpan();
  const el = document.getElementById('vx-period');
  if (!sp) { el.innerHTML = ''; return; }
  el.innerHTML = (d.presets || []).map(p => {
    const s = _vxPresetStart(p, sp);
    if (!s || s >= sp[1]) return '';
    return `<button type="button" data-period="${p.key}"${p.key === state.vx.period ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
}
function _vxPresetStart(p, sp) {
  if (!p.start) return sp[0];
  if (/^-\d+y$/.test(p.start)) {
    const y = parseInt(p.start.slice(1), 10);
    const iso = new Date(Date.parse(sp[1]) - y * 365.25 * 86400000).toISOString().slice(0, 10);
    return iso < sp[0] ? null : iso;
  }
  return p.start < sp[0] ? null : p.start;
}
function _vxApplyPreset(key) {
  const d = state.vx.d, sp = _vxSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const s = p ? _vxPresetStart(p, sp) : null;
  state.vx.period = (p && s) ? key : 'max';
  state.vx.start = s || sp[0];
  state.vx.end = sp[1];
  _vxSyncPeriodUI();
}
function _vxClampRange() {
  const sp = _vxSpan(); if (!sp) return;
  if (!state.vx.start || state.vx.start < sp[0]) state.vx.start = sp[0];
  if (!state.vx.end || state.vx.end > sp[1]) state.vx.end = sp[1];
  _vxSyncPeriodUI();
}
function _vxSyncPeriodUI() {
  document.querySelectorAll('#vx-period button').forEach(b =>
    b.classList.toggle('active', b.dataset.period === state.vx.period));
  document.getElementById('vx-start').value = state.vx.start || '';
  document.getElementById('vx-end').value = state.vx.end || '';
  const sp = _vxSpan();
  document.getElementById('vx-range').textContent = sp
    ? _L(`가용: ${sp[0]} ~ ${sp[1]} (VIX 시작 ${(state.vx.d.vix_meta || {}).start || '?'} 이후로 제한)`,
      `Available: ${sp[0]} ~ ${sp[1]} (limited to after the VIX start, ${(state.vx.d.vix_meta || {}).start || '?'})`) : '';
}
function _vxRange() {
  const d = state.vx.d;
  return DCASIM.sliceRange(d.dates, state.vx.start, state.vx.end);
}
/** 종목 하나의 3파전 결과. 기간이 그 종목 가용구간과 안 겹치면 null. */
function _vxRun(a, rng, monthly, multKey) {
  const d = state.vx.d;
  const lo = Math.max(rng[0], _vxStartIdx(a)), hi = rng[1];
  if (hi - lo < 40) return null;
  const useFx = state.vx.ccy === 'krw';
  const ar = DCASIM.assetReturns(d, a, lo, hi, state.vx.source);
  const buy = DCASIM.monthFirstIndices(d.dates, lo, hi);
  const opt = { fee: d.fee, offset: lo, useFx, dpy: d.dpy,
    // flex 는 현금풀이 없어 시드가 정의되지 않는다 — 엔진도 무시하지만 여기서 먼저 0 으로 못박는다.
    seedMonths: _vxFlex() ? 0 : (parseFloat(state.vx.seed) || 0),
    scale: _vxScale(), basis: state.vx.basis, budget: state.vx.basis === 'budget' };
  const cmp = DCASIM.compareFundingModes(d.dates, ar.ret, d.fx, buy, monthly,
    _vxMult(multKey), _vxRfCash(), opt);
  return Object.assign({ asset: a, lo, hi, ar, buy, opt }, cmp);
}

function _vxFull() {
  if (!state.vx || !_vxHasVix()) return;
  const d = state.vx.d, rng = _vxRange();
  if (!rng) { setStatus(_L('선택한 기간에 데이터가 없습니다.', 'No data in the selected period.'), true); return; }
  setStatus('');
  const monthly = _vxMonthly();
  const picked = _vxPicked();
  const runs = picked.map(a => _vxRun(a, rng, monthly)).filter(Boolean);
  if (!runs.length) { setStatus(_L('선택한 종목·기간 조합에 데이터가 부족합니다.', 'Not enough data for the selected assets and period.'), true); return; }
  const head = runs[0];
  _vxRenderCards(head, monthly);
  _vxRenderEquity(head);
  _vxRenderFlow(head);
  _vxRenderTable(runs);
  _vxRenderEpisodes(head, monthly);
  _vxRenderGrid(picked, rng, monthly);
  _vxRenderBuckets(head);
  _vxRenderThresholds(head, monthly);
}

function _vxRenderCards(r, monthly) {
  const card = (l, v, s) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${s || ''}</div></div>`;
  const p = r.pool, vs = r.vsFixed, vl = r.vsLump, vt = r.vsTilt;
  const seed = parseFloat(state.vx.seed) || 0;
  const flex = _vxFlex();
  const realOn = _vxRealActive();

  _dcaBest('vx-cards', [{ name: 'VIX 연동', ...r.vix }, { name: '단순 적립', ...r.fixed }].concat(flex && r.tilt ? [{ name: '시간기울기 대조군', ...r.tilt }] : []),
    { money: _vxMoney, scope: _L('VIX 연동 vs 단순 적립' + (flex ? ' vs 시간대조군' : ''), 'VIX-linked vs plain DCA' + (flex ? ' vs time-tilt control' : '')),
      note: _L('거치식(첫날 일괄)은 적립식이 아니라 뺐습니다.', 'Lump sum (all on day one) is left out because it is not DCA.') });
  const X = _L('배', '×'), TIMES = _L('회', ' buys'), FIRST = realOn ? _L(' (첫 달 가치)', ' (first-month value)') : '';
  document.getElementById('vx-cards').innerHTML =
    card(_L('VIX 연동', 'VIX-linked'), _vxMoney(r.vix.final),
      `${flex ? _L('현금 미보유', 'no cash held') : _L('현금풀', 'cash pool')} · MDD ${fmtPct(r.vix.mdd)}`) +
    card(_L('단순 적립', 'Plain DCA'), _vxMoney(r.fixed.final), `${_L('매달 정액', 'fixed monthly')} · MDD ${fmtPct(r.fixed.mdd)}`) +
    (flex ? card(_L('시간기울기 대조군', 'Time-tilt control'), _vxMoney(r.tilt.final),
      _L(`VIX 안 봄 · 보유기간만 동일`, `ignores VIX · same holding time only`)) : '') +
    card(_L('거치식', 'Lump sum'), _vxMoney(r.lump.final), `${_L('첫날 일괄', 'all on day one')} · MDD ${fmtPct(r.lump.mdd)}`) +
    (flex
      ? card(_L('주식 투입 총액', 'Total put into stocks'), _vxMoney(p.budgetReal),
          `${_vxMoney(monthly)} × ${r.vix.months}${TIMES}${FIRST} · ` +
          _L(`네 방식 동일 · 남은 현금 0`, `same for all four · cash left 0`))
      : p.budget
        ? card(_L('주식 투자액', 'Stock investment'), _vxMoney(p.budgetReal),
            `${_vxMoney(monthly)} × ${r.vix.months}${TIMES}${FIRST} · ` +
            _L(`세 방식 동일 · 달성 ${fmtPct(p.fillRate)}`, `same for all three · filled ${fmtPct(p.fillRate)}`))
        : card(_L('총 납입액', 'Total contributed'), _vxMoney(r.vix.totalCost),
            `${_vxMoney(monthly)} × ${r.vix.months}${TIMES}${seed ? _L(` + 시드 ${seed}개월`, ` + seed ${seed} mo`) : ''} · ${_L('세 방식 동일', 'same for all three')}`)) +
    card(_L('÷ 단순 적립', '÷ Plain DCA'), _vxVs(vs.finalRatio), vs.dcaWins ? _L('VIX 연동 승', 'VIX-linked wins') : _L('단순 적립 승', 'Plain DCA wins')) +
    (flex ? card(_L('÷ 시간대조군', '÷ Time-tilt control'), _vxVs(vt.finalRatio),
      vt.dcaWins ? _L('VIX 신호의 순수 기여', 'the VIX signal’s pure contribution') : _L('앞당김을 빼면 열세', 'behind once front-loading is removed')) : '') +
    card(_L('÷ 거치식', '÷ Lump sum'), _vxVs(vl.finalRatio), vl.dcaWins ? _L('VIX 연동 승', 'VIX-linked wins') : _L('거치식 승', 'Lump sum wins')) +
    (flex
      ? card(_L('월 납입 범위', 'Monthly contribution range'),
          `${isFinite(p.minRatio) ? p.minRatio.toFixed(2) : '—'}~${isFinite(p.maxRatio) ? p.maxRatio.toFixed(2) : '—'}${X}`,
          _L(`최대 ${_vxMoney(monthly * (p.maxRatio || 1))} — 그달 지갑에서 실제로 나가야 합니다`,
            `up to ${_vxMoney(monthly * (p.maxRatio || 1))} — it really has to leave your wallet that month`))
      : card(_L('평균 배수', 'Average multiple'), isFinite(p.multMean) ? p.multMean.toFixed(2) + X : '—',
          p.budget ? _L(`규칙 지시 ${isFinite(p.multTargetMean) ? p.multTargetMean.toFixed(2) : '—'}배 · 고갈 ${p.starved}회`,
                        `rule called for ${isFinite(p.multTargetMean) ? p.multTargetMean.toFixed(2) : '—'}× · starved ${p.starved} times`)
                   : _L(`투입률 ${fmtPct(p.investRate)} · 고갈 ${p.starved}회`, `invested share ${fmtPct(p.investRate)} · starved ${p.starved} times`))) +
    (flex
      ? card(_L('돈이 일한 기간', 'Time the money worked'), isFinite(p.dwYears) ? p.dwYears.toFixed(1) + _L('년', ' yrs') : '—',
          _L(`단순 적립 ${isFinite(p.dwYearsFixed) ? p.dwYearsFixed.toFixed(1) : '—'}년 · 달러가중 평균 (길수록 유리)`,
            `plain DCA ${isFinite(p.dwYearsFixed) ? p.dwYearsFixed.toFixed(1) : '—'} yrs · dollar-weighted average (longer is better)`))
      : '') +
    card(_L('평균단가', 'Average cost'), _vxCheap(r.vix, r.fixed), _L('단순 적립 대비 (−면 싸게 담음)', 'vs plain DCA (− means bought cheaper)'));

  // ── 판정문 — flex 에서는 '고정 적립 대비'가 아니라 **시간대조군 대비**가 결론이다 ──────
  const vb = document.getElementById('vx-verdict');
  const gainF = vs.finalRatio - 1, gainL = vl.finalRatio - 1;
  const gainT = flex ? vt.finalRatio - 1 : NaN;
  const lead = flex ? gainT : gainF;
  const tie = Math.abs(lead) < 0.02;
  const pc = g => (g * 100 >= 0 ? '+' : '') + (g * 100).toFixed(1) + '%';
  vb.className = 'lab-verdict ' + (tie ? 'verdict-tie' : (lead > 0 ? 'verdict-win' : 'verdict-lose'));
  if (IS_EN) {
    const en = _vxNotesEn(r, monthly, flex, realOn, gainF, gainL, gainT, tie, pc);
    vb.innerHTML = en.verdict;
    document.getElementById('vx-pool-note').innerHTML = en.pool;
    document.getElementById('vx-basis-note').innerHTML = en.basis;
    return;
  }
  vb.innerHTML = flex
    ? `<b>${r.asset.label}</b> · ${r.vix.start}~${r.vix.end} — 같은 돈을 주식에 넣고 <b>시점만</b> VIX로 바꾸면 ` +
      `단순 적립 대비 <b>${pc(gainF)}</b>, 그런데 <b>시간기울기 대조군 대비는 ${pc(gainT)}</b>` +
      `<div class="lab-verdict-sub">` +
      `VIX 규칙은 공포 달에 앞당겨 넣으므로 총액이 같아도 <b>돈이 일한 기간이 늘어납니다</b> ` +
      `(${isFinite(p.dwYearsFixed) ? p.dwYearsFixed.toFixed(1) : '—'}년 → ${isFinite(p.dwYears) ? p.dwYears.toFixed(1) : '—'}년). ` +
      `오른쪽 숫자는 <b>VIX를 전혀 안 보면서 같은 기간만큼 앞당긴</b> 스케줄과 견준 것이라, ` +
      `그 '앞당김' 몫을 걷어낸 <b>신호의 순수 기여</b>입니다. ` +
      (Math.abs(gainF - gainT) > 0.01
        ? `두 숫자가 ${pc(gainF)} vs ${pc(gainT)}로 갈린다면 이득의 상당 부분은 '싸게 샀다'가 아니라 <b>'그냥 일찍 넣었다'</b>입니다. `
        : '') +
      `아래 <b>사건 분해</b>에서 이 차이가 사건 몇 개에서 왔는지도 반드시 확인하세요.</div>`
    : `<b>${r.asset.label}</b> · ${r.vix.start}~${r.vix.end} — 같은 총액으로 ` +
      `VIX 연동이 단순 적립 대비 <b>${pc(gainF)}</b>, 거치식 대비 <b>${pc(gainL)}</b>` +
      `<div class="lab-verdict-sub">` +
      (tie ? '차이가 2% 미만 — 사실상 무승부입니다. ' : '') +
      `평가액 MDD는 ${fmtPct(r.vix.mdd)}(VIX 연동) vs ${fmtPct(r.fixed.mdd)}(단순 적립). ` +
      `아래 <b>사건 분해</b>에서 이 차이가 사건 몇 개에서 왔는지 반드시 확인하세요.</div>`;

  // ── 회계 설명 ────────────────────────────────────────────────────────────
  const leftover = p.totalInflow ? p.leftoverCash / p.totalInflow : 0;
  const priceBit = realOn
    ? `납입액은 <b>실질 고정</b>입니다 — 매달 같은 금액이 아니라 같은 <b>구매력</b>을 넣습니다. ` +
      `적립식 시뮬레이터의 '실질 고정'과 같은 규약입니다. `
    : (state.vx.price === 'real'
        ? `<b>이 통화의 물가지수가 빌드에 없어 명목 고정으로 돌았습니다.</b> `
        : `납입액은 <b>명목 고정</b>입니다 — 매달 같은 금액을 넣습니다(물가 보정 없음). `);
  document.getElementById('vx-pool-note').innerHTML = priceBit + (flex
    ? `회계: <b>현금풀이 없습니다.</b> 주식에 넣을 총액을 <b>${_vxMoney(p.budgetReal)}</b>로 먼저 고정하고, ` +
      `매수일마다 <b>남은 예산 ÷ 남은 횟수 × 배수</b>를 지갑에서 바로 넣습니다 — 많이 썼으면 기준이 줄고 ` +
      `아꼈으면 늘어나는 <b>자기보정</b>이라 총액이 저절로 맞춰지고(남은 예산·남은 횟수는 그 시점 정보뿐이라 ` +
      `룩어헤드가 없습니다), 마지막 매수일은 잔여를 소진합니다. 그래서 <b>현금 잔고가 항상 0, 예산 달성률 100%</b>입니다. ` +
      `<b>대신 유동성이 듭니다</b> — 이 규칙은 어느 달엔 기준액의 <b>${isFinite(p.maxRatio) ? p.maxRatio.toFixed(2) : '—'}배` +
      `(${_vxMoney(monthly * (p.maxRatio || 1))})</b>를 요구했습니다. 감당할 수 없으면 실행할 수 없는 규칙입니다. ` +
      `<br><b>배수는 금액이 아니라 '예산 소진 속도'입니다</b> — 전 구간 배수가 2배면 앞달마다 2배씩 써서 예산이 일찍 ` +
      `바닥나고, 매수 횟수만큼 키우면 첫날 전액(= 거치식)이 됩니다. 즉 배수의 <b>수준</b>은 적립식↔거치식 사이의 ` +
      `손잡이이고, 배수의 <b>모양</b>만이 VIX 신호입니다. 이 둘을 가르는 게 <b>시간기울기 대조군</b>입니다.`
    : p.budget
      ? `예산 회계: 주식에 넣을 총액을 <b>${_vxMoney(p.budgetReal)}</b>로 먼저 고정하고, 매수일마다 ` +
        `<b>남은 예산 ÷ 남은 횟수 × 배수</b>만큼 삽니다 — 많이 썼으면 기준이 줄고 아꼈으면 늘어나는 ` +
        `<b>자기보정</b>이라 총액이 저절로 맞춰집니다. 마지막 매수일은 잔여를 소진합니다. ` +
        `<b>다만 재원이 현금풀이라</b> 규칙이 지시한 배수를 그달에 못 채우는 일이 잦습니다 ` +
        `(<b>고갈 ${p.starved}회</b> · 지시 평균 ${isFinite(p.multTargetMean) ? p.multTargetMean.toFixed(2) : '—'}배 → ` +
        `실현 ${isFinite(p.multMean) ? p.multMean.toFixed(2) : '—'}배) — 총액은 맞지만 <b>투입이 뒤로 밀립니다</b>. ` +
        `실제 달성 <b>${fmtPct(p.fillRate)}</b>, 기말 잔여 현금 ${_vxMoney(p.leftoverCash)}. ` +
        `현금을 아예 안 들고 싶으면 위 토글을 <b>현금 미보유</b>로 바꿔 보세요.`
      : `현금풀 회계: 매달 ${_vxMoney(monthly)}씩 풀로 들어오고, 거기서 <b>${_vxMoney(monthly)} × 배수</b>만큼 꺼내 삽니다. ` +
        `풀 잔고보다 많이 사려 한 달(<b>고갈 ${p.starved}회</b>)은 잔고까지만 삽니다 — 신용이 아닙니다. ` +
        `남은 현금은 적립통화 단기금리로 굴러가고 <b>최종 평가액에 포함</b>됩니다(기말 잔여 ${_vxMoney(p.leftoverCash)}, 총 유입의 ${fmtPct(leftover)}). ` +
        `<b>주의 — 주식에 실제로 들어간 돈은 대조군보다 ${fmtPct(1 - p.fillRate)} 적습니다</b>(투입률 ${fmtPct(p.investRate)}). ` +
        `'덜 넣어서 진 것'과 '타이밍이 틀려서 진 것'을 가르려면 위 토글을 <b>현금 미보유</b>나 <b>주식 투자액 고정</b>으로 바꿔 보세요.`);

  document.getElementById('vx-basis-note').innerHTML = flex
    ? `<b>현금 미보유</b> — 현금풀 없이 <b>매달 전액을 주식에 넣되 금액만</b> VIX로 바꿉니다. 세 방식이 주식에 넣는 ` +
      `실질 총액이 같고 아무도 현금을 들지 않아, 차이가 오직 <b>언제 넣었는가</b>에서만 옵니다. ` +
      `대신 공포 달에는 지갑에서 평소의 몇 배가 나가야 합니다(위 '월 납입 범위' 카드).`
    : p.budget
      ? `<b>주식 투자액 고정</b> — 세 방식이 주식에 넣는 총액이 같습니다. 다만 재원이 <b>현금풀</b>이라 규칙이 지시한 ` +
        `배수를 못 채우는 달이 생기고, 그만큼 투입이 뒤로 밀립니다(고갈 ${p.starved}회).`
      : `<b>납입액 고정</b> — 지갑에서 나가는 돈이 매달 같습니다. VIX 전략은 아낀 돈을 끝까지 다 쓰지 못해 ` +
        `<b>주식에 들어간 총액이 대조군보다 적습니다</b>. "내 지갑 제약이 같을 때 어느 쪽이 낫나"를 묻습니다.`;
}
/** 영어판 — VIX 판정문 · 회계 설명 · 기준 설명(한국어 원문과 같은 분기). */
function _vxNotesEn(r, monthly, flex, realOn, gainF, gainL, gainT, tie, pc) {
  const p = r.pool, M = _vxMoney;
  const f1 = v => (isFinite(v) ? v.toFixed(1) : '—'), f2 = v => (isFinite(v) ? v.toFixed(2) : '—');
  const label = _esc(_tr(r.asset.label));
  const verdict = flex
    ? `<b>${label}</b> · ${r.vix.start}~${r.vix.end} — putting the same money into stocks and changing <b>only the timing</b> with VIX gives ` +
      `<b>${pc(gainF)}</b> vs plain DCA, but <b>${pc(gainT)} vs the time-tilt control</b>` +
      `<div class="lab-verdict-sub">` +
      `The VIX rule front-loads money in fear months, so even with the same total <b>the money works longer</b> ` +
      `(${f1(p.dwYearsFixed)} yrs → ${f1(p.dwYears)} yrs). ` +
      `The second number compares against a schedule that <b>never looks at VIX but front-loads by the same amount</b>, ` +
      `so it is <b>the signal’s pure contribution</b> with that front-loading share removed. ` +
      (Math.abs(gainF - gainT) > 0.01
        ? `When the two numbers split like ${pc(gainF)} vs ${pc(gainT)}, much of the gain is not “bought cheap” but <b>“simply invested earlier”</b>. `
        : '') +
      `Be sure to check in the <b>event breakdown</b> below how many events this difference came from.</div>`
    : `<b>${label}</b> · ${r.vix.start}~${r.vix.end} — with the same total, ` +
      `VIX-linked is <b>${pc(gainF)}</b> vs plain DCA and <b>${pc(gainL)}</b> vs lump sum` +
      `<div class="lab-verdict-sub">` +
      (tie ? 'The gap is under 2% — effectively a tie. ' : '') +
      `Value MDD is ${fmtPct(r.vix.mdd)} (VIX-linked) vs ${fmtPct(r.fixed.mdd)} (plain DCA). ` +
      `Be sure to check in the <b>event breakdown</b> below how many events this difference came from.</div>`;
  const leftover = p.totalInflow ? p.leftoverCash / p.totalInflow : 0;
  const priceBit = realOn
    ? `Contributions are <b>real fixed</b> — not the same amount each month but the same <b>purchasing power</b>. ` +
      `The same convention as “Real fixed” in the DCA simulator. `
    : (state.vx.price === 'real'
        ? `<b>This currency’s price index is missing from the build, so it ran as nominal fixed.</b> `
        : `Contributions are <b>nominal fixed</b> — the same amount every month (no inflation adjustment). `);
  const pool = priceBit + (flex
    ? `Accounting: <b>there is no cash pool.</b> The total going into stocks is fixed first at <b>${M(p.budgetReal)}</b>, and ` +
      `on each buy date <b>remaining budget ÷ remaining buys × multiple</b> goes in straight from the wallet — spend a lot and the base shrinks, ` +
      `save and it grows; this <b>self-correction</b> makes the total line up by itself (remaining budget and remaining buys are known at that point, ` +
      `so there is no look-ahead), and the last buy date uses up the rest. Hence <b>the cash balance is always 0 and the budget is 100% filled</b>. ` +
      `<b>Liquidity is the price</b> — in one month this rule demanded <b>${f2(p.maxRatio)}× the base ` +
      `(${M(monthly * (p.maxRatio || 1))})</b>. If you cannot afford that, you cannot run the rule. ` +
      `<br><b>The multiple is not an amount but the “budget burn rate”</b> — a 2× multiple throughout spends twice as fast early on and runs the budget dry ` +
      `early; scale it up to the number of buys and you get everything on day one (= lump sum). So the <b>level</b> of the multiple is a knob ` +
      `between DCA and lump sum, and only its <b>shape</b> is the VIX signal. The <b>time-tilt control</b> separates the two.`
    : p.budget
      ? `Budget accounting: the total going into stocks is fixed first at <b>${M(p.budgetReal)}</b>, and on each buy date it buys ` +
        `<b>remaining budget ÷ remaining buys × multiple</b> — spend a lot and the base shrinks, save and it grows; ` +
        `this <b>self-correction</b> makes the total line up by itself. The last buy date uses up the rest. ` +
        `<b>But since the funding is a cash pool</b>, the rule often cannot fill the multiple it calls for that month ` +
        `(<b>starved ${p.starved} times</b> · called-for average ${f2(p.multTargetMean)}× → ` +
        `realized ${f2(p.multMean)}×) — the total matches, but <b>investing gets pushed later</b>. ` +
        `Actual fill <b>${fmtPct(p.fillRate)}</b>, cash left at the end ${M(p.leftoverCash)}. ` +
        `If you would rather hold no cash at all, switch the toggle above to <b>No cash held</b>.`
      : `Cash-pool accounting: ${M(monthly)} flows into the pool each month, and it takes out <b>${M(monthly)} × multiple</b> to buy. ` +
        `In months where it tried to buy more than the pool held (<b>starved ${p.starved} times</b>) it buys only up to the balance — no borrowing. ` +
        `Leftover cash earns the contribution currency’s short-term rate and is <b>included in the final value</b> (left at the end ${M(p.leftoverCash)}, ${fmtPct(leftover)} of total inflow). ` +
        `<b>Note — the money actually put into stocks is ${fmtPct(1 - p.fillRate)} less than the control’s</b> (invested share ${fmtPct(p.investRate)}). ` +
        `To separate “lost by investing less” from “lost on timing”, switch the toggle above to <b>No cash held</b> or <b>Fixed stock investment</b>.`);
  const basis = flex
    ? `<b>No cash held</b> — no cash pool; <b>everything goes into stocks every month, only the amount</b> changes with VIX. All three methods put the same ` +
      `real total into stocks and nobody holds cash, so the difference comes only from <b>when the money went in</b>. ` +
      `In exchange, fear months need several times the usual amount from your wallet (the “Monthly contribution range” card above).`
    : p.budget
      ? `<b>Fixed stock investment</b> — all three methods put the same total into stocks. But since the funding is a <b>cash pool</b>, some months cannot fill ` +
        `the multiple the rule calls for, and investing is pushed later by that much (starved ${p.starved} times).`
      : `<b>Fixed contributions</b> — the money leaving your wallet is the same every month. The VIX strategy cannot spend all the money it saved, so ` +
        `<b>the total put into stocks is less than the control’s</b>. It asks “which is better under the same wallet constraint?”`;
  return { verdict, pool, basis };
}
function _vxVs(ratio) {
  if (!isFinite(ratio)) return '—';
  if (ratio >= 5) return `${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(1)}${_L('배', '×')}`;
  return (ratio >= 1 ? '+' : '') + ((ratio - 1) * 100).toFixed(1) + '%';
}
function _vxCheap(a, b) {
  if (!a || !b || !isFinite(a.avgCost) || !isFinite(b.avgCost) || !b.avgCost) return '—';
  const g = a.avgCost / b.avgCost - 1;
  return (g >= 0 ? '+' : '') + (g * 100).toFixed(2) + '%';
}

function _vxRenderEquity(r) {
  const d = state.vx.d;
  const x = d.dates.slice(r.lo, r.hi + 1);
  const hov = '%{x|%Y-%m-%d}<br>%{y:,.0f}';
  const flex = _vxFlex();
  const traces = [
    { type: 'scatter', mode: 'lines', name: flex ? _L('VIX 연동(현금 미보유)', 'VIX-linked (no cash held)') : _L('VIX 연동(현금풀)', 'VIX-linked (cash pool)'),
      x, y: Array.from(r.sims.vix.equity),
      line: { width: 2, color: VX_COL.pool }, hovertemplate: hov + `<extra>${_L('VIX 연동', 'VIX-linked')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('단순 적립식', 'Plain DCA'), x, y: Array.from(r.sims.fixed.equity),
      line: { width: 1.6, color: VX_COL.fixed }, hovertemplate: hov + `<extra>${_L('단순 적립', 'Plain DCA')}</extra>` },
  ];
  // 시간기울기 대조군 — VIX 를 안 보면서 보유기간만 같게 맞춘 곡선. VIX 곡선이 이 선 위로
  // 못 올라가면 그 이득은 신호가 아니라 '앞당김'이다. 그래서 판정문과 같은 자리에 그린다.
  if (flex && r.sims.tilt) {
    traces.push({ type: 'scatter', mode: 'lines', name: _L('시간기울기 대조군(VIX 안 봄)', 'Time-tilt control (ignores VIX)'),
      x, y: Array.from(r.sims.tilt.equity),
      line: { width: 1.6, color: VX_COL.cash, dash: 'dash' },
      hovertemplate: hov + `<extra>${_L('시간대조군', 'Time-tilt control')}</extra>` });
  }
  traces.push(
    { type: 'scatter', mode: 'lines', name: _L('거치식(첫날 일괄)', 'Lump sum (all on day one)'), x, y: Array.from(r.sims.lump.equity),
      line: { width: 1.6, color: VX_COL.lump }, hovertemplate: hov + `<extra>${_L('거치식', 'Lump sum')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('누적 납입액', 'Cumulative contributions'), x, y: Array.from(r.sims.vix.cost),
      line: { width: 1.2, color: VX_COL.fixed, dash: 'dot' }, hovertemplate: hov + `<extra>${_L('납입', 'Contributed')}</extra>` });
  const layout = baseLayout('', _L(`평가액 (${_vxCcy() === 'usd' ? '달러' : '원'})`, `Value (${_vxCcy() === 'usd' ? 'USD' : 'KRW'})`));
  Plotly.react('vx-equity', traces, layout, PLOTCFG);
  if (IS_EN) {
    document.getElementById('vx-equity-note').innerHTML =
      (flex ? `<b>The dotted line (cumulative contributions) follows VIX-linked</b> — in real-fixed mode each method’s nominal contribution dates differ, so ` +
              `nominal totals can differ slightly, but <b>the real total put into stocks is the same for all four</b>. ` : '') +
      `The ${flex ? 'four' : 'three'} curves put <b>exactly the same total into stocks</b>. But lump sum needs that money <b>in hand on day one</b>, so ` +
      `wealth at t=0 differs — keep that in mind when reading it on the same axis as the two DCA methods. ` +
      `The fair DCA ↔ lump-sum comparison itself is covered in more detail by the “Comparison basis” toggle on the <b>DCA simulator</b> screen.`;
    return;
  }
  document.getElementById('vx-equity-note').innerHTML =
    (flex ? `<b>점선(누적 납입액)은 VIX 연동 기준입니다</b> — 실질 고정 모드에서는 방식마다 명목 납입 시점이 달라 ` +
            `명목 합계가 조금씩 다를 수 있지만, <b>주식에 들어간 실질 총액은 네 방식 모두 같습니다</b>. ` : '') +
    `${flex ? '네' : '세'} 곡선의 <b>주식 투입 총액이 완전히 같습니다</b>. 다만 거치식은 그 돈을 <b>첫날 이미 갖고 있어야</b> 하므로 ` +
    `t=0 시점의 부(富)가 다릅니다 — 적립식 두 방식과 같은 축에서 보려면 이 점을 감안하세요. ` +
    `적립식↔거치식의 공정 비교 자체는 <b>적립식 시뮬레이터</b> 화면의 '비교 기준' 토글이 더 자세히 다룹니다.`;
}

function _vxRenderFlow(r) {
  const d = state.vx.d;
  const sim = r.sims.vix;
  const bx = sim.flows.map(f => d.dates[f[0]]);
  const by = Array.from(sim.buyAmts);
  const x = d.dates.slice(r.lo, r.hi + 1);
  const flex = _vxFlex();
  const traces = [
    { type: 'bar', name: _L('그달 투입액', 'Invested that month'), x: bx, y: by, marker: { color: VX_COL.pool },
      hovertemplate: `%{x|%Y-%m}<br>%{y:,.0f}<extra>${_L('투입', 'Invested')}</extra>` },
  ];
  // flex 에는 잔고가 없다(항상 0) — 대신 '단순 적립이었다면 넣었을 금액'을 기준선으로 깐다.
  // 막대가 그 선 위로 얼마나 튀는지가 곧 그달 지갑에서 더 나가야 하는 돈이다.
  if (flex) {
    traces.push({ type: 'scatter', mode: 'lines', name: _L('기준액(단순 적립)', 'Base amount (plain DCA)'),
      x: bx, y: Array.from(r.sims.fixed.buyAmts),
      line: { width: 1.6, color: VX_COL.fixed, dash: 'dot' },
      hovertemplate: `%{x|%Y-%m}<br>%{y:,.0f}<extra>${_L('기준액', 'Base amount')}</extra>` });
  } else {
    traces.push({ type: 'scatter', mode: 'lines', name: _L('현금풀 잔고', 'Cash-pool balance'), x, y: Array.from(sim.cash),
      line: { width: 1.6, color: VX_COL.cash }, yaxis: 'y2',
      hovertemplate: `%{x|%Y-%m-%d}<br>%{y:,.0f}<extra>${_L('풀 잔고', 'Pool balance')}</extra>` });
  }
  const layout = baseLayout('', _L(`투입액 (${_vxCcy() === 'usd' ? '달러' : '원'})`, `Invested (${_vxCcy() === 'usd' ? 'USD' : 'KRW'})`));
  if (!flex) {
    layout.yaxis2 = { title: { text: _L('현금풀 잔고', 'Cash-pool balance') }, overlaying: 'y', side: 'right',
      gridcolor: 'rgba(0,0,0,0)', color: cssVar('--chart-muted') };
  }
  const sub = document.getElementById('vx-flow-sub');
  if (sub) {
    sub.textContent = flex ? _L('(막대 = 그달 투입액, 점선 = 단순 적립이었다면 넣었을 금액)', '(bars = invested that month, dotted = what plain DCA would have put in)')
                           : _L('(막대 = 그달 투입액, 선 = 현금풀 잔고)', '(bars = invested that month, line = cash-pool balance)');
  }
  layout.legend = Object.assign({}, layout.legend, { orientation: 'h' });
  Plotly.react('vx-flow', traces, layout, PLOTCFG);
}

function _vxRenderTable(runs) {
  const num = v => (v == null || !isFinite(v)) ? '—' : v.toFixed(2);
  const row = r => {
    const win = r.vsFixed.finalRatio > 1;
    return `<tr><td class="name">${_esc(_tr(r.asset.label))}</td>` +
      `<td>${_vxMoney(r.vix.final)}</td><td>${_vxMoney(r.fixed.final)}</td><td>${_vxMoney(r.lump.final)}</td>` +
      `<td class="${win ? 'pos' : 'neg'}">${_vxVs(r.vsFixed.finalRatio)}</td>` +
      (flexMode
        ? `<td class="${r.vsTilt.finalRatio > 1 ? 'pos' : 'neg'}">${_vxVs(r.vsTilt.finalRatio)}</td>` : '') +
      `<td>${_vxVs(r.vsLump.finalRatio)}</td>` +
      `<td>${fmtPct(r.vix.xirr)}</td><td>${fmtPct(r.fixed.xirr)}</td>` +
      `<td>${fmtPct(r.vix.mdd)}</td><td>${fmtPct(r.fixed.mdd)}</td>` +
      // 예산 모드에서 '투입률'(= 투자액 ÷ 유입액)은 이자까지 투자되면 100% 를 넘어 오독을 부른다.
      // 그 모드가 묻는 건 '예산을 얼마나 채웠나'이므로 달성률을 보여 준다.
      // flex 는 정의상 현금이 없어 둘 다 의미가 없다 — 대신 **요구 유동성**을 낸다.
      (flexMode
        ? `<td>${num(r.pool.maxRatio)}${_L('배', '×')}</td><td>${num(r.pool.dwYears)}${_L('년', ' yrs')}</td></tr>`
        : `<td>${num(r.pool.multMean)}${_L('배', '×')}</td>` +
          `<td>${fmtPct(budgetMode ? r.pool.fillRate : r.pool.investRate)}</td></tr>`);
  };
  const budgetMode = !!(runs[0] && runs[0].pool && runs[0].pool.budget);
  const flexMode = !!(runs[0] && runs[0].pool && runs[0].pool.basis === 'flex');
  document.getElementById('vx-table').innerHTML =
    _L('<thead><tr><th class="name">종목</th><th>VIX 연동</th><th>단순 적립</th><th>거치식</th>',
      '<thead><tr><th class="name">Asset</th><th>VIX-linked</th><th>Plain DCA</th><th>Lump sum</th>') +
    `<th>${_L('÷단순', '÷Plain')}</th>${flexMode ? `<th>${_L('÷시간대조군', '÷Time-tilt')}</th>` : ''}<th>${_L('÷거치', '÷Lump')}</th><th>XIRR(VIX)</th><th>${_L('XIRR(단순)', 'XIRR(plain)')}</th>` +
    `<th>MDD(VIX)</th><th>${_L('MDD(단순)', 'MDD(plain)')}</th>` +
    (flexMode ? _L('<th>최대 월납입</th><th>돈이 일한 기간</th>', '<th>Max monthly contribution</th><th>Time the money worked</th>')
              : `<th>${_L('평균배수', 'Avg multiple')}</th><th>${budgetMode ? _L('예산 달성', 'Budget filled') : _L('투입률', 'Invested share')}</th>`) +
    '</tr></thead><tbody>' + runs.map(row).join('') + '</tbody>';
  const wins = runs.filter(r => r.vsFixed.finalRatio > 1).length;
  const winsT = runs.filter(r => r.vsTilt && r.vsTilt.finalRatio > 1).length;
  if (IS_EN) {
    document.getElementById('vx-table-note').innerHTML =
      `Of the ${runs.length} selected assets, VIX-linked beat plain DCA in <b>${wins}</b>` +
      (flexMode ? ` — but only <b>${winsT}</b> also beat the <b>time-tilt control</b>. The gap between the two numbers is the share that came ` +
                  `not from “bought cheap” but from <b>“simply invested earlier”</b>. ` : '. ') +
      `If assets start on different dates (actual ETF listing dates), each row’s period can differ — ` +
      `this screen asks about <b>comparing the three methods within a row</b>, rather than comparing assets directly. ` +
      (flexMode
        ? `Look at the MDD columns too: no-cash-held mode is always 100% stocks, so <b>drawdowns do not get shallower as with a cash pool</b> — ` +
          `if anything, buying big in fear periods can make them deeper. The “Max monthly contribution” column is how many times the base amount ` +
          `you had to pay in some month to run the rule.`
        : `Look at the MDD columns too: a cash pool tends to make drawdowns shallower because it holds cash in bear markets.`) +
      (budgetMode
        ? ` <b>What to watch especially in budget mode — average cost</b>: with fixed contributions VIX-linked buys cheaper than plain DCA, ` +
          `but once stock investment is matched it usually buys <b>more expensively</b>. The saved budget is invested later in the end, and markets ` +
          `mostly rise, so “later” means “pricier” — in other words, the low average cost was not the rule’s achievement but <b>the result of spending less</b>.`
        : '');
    return;
  }
  document.getElementById('vx-table-note').innerHTML =
    `선택 종목 ${runs.length}개 중 <b>${wins}개</b>에서 VIX 연동이 단순 적립을 이겼습니다` +
    (flexMode ? ` — 그런데 <b>시간기울기 대조군</b>까지 이긴 건 <b>${winsT}개</b>입니다. 두 숫자가 갈리는 만큼이 ` +
                `'싸게 샀다'가 아니라 <b>'그냥 일찍 넣었다'</b>에서 온 몫입니다. ` : '. ') +
    `종목마다 시작일이 다르면(실제 ETF 상장일) 각 행의 기간이 다를 수 있습니다 — ` +
    `종목 간 직접 비교보다 <b>같은 행 안의 세 방식 비교</b>가 이 화면의 질문입니다. ` +
    (flexMode
      ? `MDD 열도 함께 보세요: 현금 미보유 모드는 항상 100% 주식이라 <b>현금풀처럼 낙폭이 얕아지지 않습니다</b> — ` +
        `오히려 공포 구간에 크게 담은 만큼 낙폭이 깊어질 수 있습니다. '최대 월납입' 열은 그 규칙을 실행하려면 ` +
        `어느 달에 기준액의 몇 배를 내야 했는지입니다.`
      : `MDD 열도 함께 보세요: 현금풀은 하락장에 현금을 들고 있어 낙폭이 얕아지는 경향이 있습니다.`) +
    (budgetMode
      ? ` <b>예산 모드에서 특히 볼 것 — 평균단가</b>: 납입액 고정에서는 VIX 연동이 단순 적립보다 ` +
        `싸게 담지만, 주식 투자액을 맞추면 대개 <b>더 비싸게</b> 담습니다. 아껴 둔 예산이 결국 ` +
        `나중에 투입되는데 시장은 대체로 우상향이라 '나중'이 '비쌈'이기 때문입니다 — ` +
        `즉 낮은 평균단가는 규칙의 성과가 아니라 <b>돈을 덜 쓴 결과</b>였던 셈입니다.`
      : '');
}

function _vxRenderEpisodes(r, monthly) {
  const d = state.vx.d;
  const mult = _vxMult();
  const all = DCASIM.vixEpisodes(d.vix, mult);
  // 현재 창과 겹치는 사건만 — 창 밖 사건을 빼 봐야 이 결과는 안 변한다.
  const eps = all.filter(e => e.hi >= r.lo && e.lo <= r.hi);
  const el = document.getElementById('vx-episodes'), vb = document.getElementById('vx-loo-verdict');
  if (!eps.length) {
    el.innerHTML = '';
    vb.className = 'lab-verdict verdict-tie';
    vb.innerHTML = _L('이 기간·규칙에서는 최고 배수 구간(공포 사건)이 없습니다 — 배수가 거의 작동하지 않았습니다.',
      'With this period and rule there is no top-multiple stretch (fear event) — the multiple barely kicked in.');
    return;
  }
  const loo = DCASIM.leaveOneEpisodeOut(d.dates, r.ar.ret, d.fx, r.buy, monthly, mult,
    _vxRfCash(), eps, r.opt);
  // flex 에서는 '고정 적립 대비'가 아니라 **시간기울기 대조군 대비**가 결론이다(앞당김 몫을 걷어낸 값).
  // 그쪽으로 기준을 안 바꾸면 "사건을 빼도 여전히 이긴다"는 표가 실은 '앞당김'을 세고 있게 된다.
  const flexMode = _vxFlex();
  const pick = x => flexMode ? x.ratioWithoutTilt : x.ratioWithout;
  const pickShare = x => flexMode ? x.shareTilt : x.share;
  const base = flexMode ? r.vsTilt.finalRatio : r.vsFixed.finalRatio;
  // base < 1 이면 이 전략은 지고 있다 — 그때 'share' 는 초과분이 아니라 **부족분**의 기여다.
  // 같은 수식이지만 뜻이 뒤집히므로 라벨을 바꾼다(이기지도 않았는데 '초과분'이라 적으면 오독한다).
  const winning = base > 1;
  const shareLab = winning ? _L('초과분 기여', 'Share of the excess') : _L('부족분 기여', 'Share of the shortfall');
  el.innerHTML =
    _L('<thead><tr><th class="name">공포 사건</th><th>거래일</th><th>VIX 최고</th>', '<thead><tr><th class="name">Fear event</th><th>Trading days</th><th>VIX peak</th>') +
    `<th>${_L('이 사건을 빼면', 'Without this event')}</th><th>${shareLab}</th></tr></thead><tbody>` +
    loo.map(x => `<tr><td class="name">${x.start} ~ ${x.end}</td><td>${x.days}</td>` +
      `<td>${isFinite(x.peakVix) ? x.peakVix.toFixed(1) : '—'}</td>` +
      `<td>${_vxVs(pick(x))}</td>` +
      `<td class="${pickShare(x) > 0.5 ? 'neg' : ''}">${isFinite(pickShare(x)) ? (pickShare(x) * 100).toFixed(0) + '%' : '—'}</td></tr>`).join('') +
    `<tr class="lab-row-best"><td class="name">${_L('전부 포함(기준)', 'All included (baseline)')}</td><td>—</td><td>—</td>` +
    `<td>${_vxVs(base)}</td><td>100%</td></tr></tbody>`;
  // 이기는 경우엔 '초과분을 가장 많이 만든' 사건(=share 최대)이 맞다. 하지만 지는 경우엔
  // share 가 대개 0 이하라 최댓값을 고르면 **아무 영향도 없던 사건**(0%)이 대표로 뽑힌다 —
  // 그때는 성과비를 가장 크게 움직인 사건(|share| 최대)을 지목해야 표와 문장이 어긋나지 않는다.
  const _rank = winning ? (x => pickShare(x)) : (x => Math.abs(pickShare(x)));
  const top = loo.reduce((a, b) => (isFinite(pickShare(b)) && (!a || _rank(b) > _rank(a))) ? b : a, null);
  const fragile = top && isFinite(pickShare(top)) && pickShare(top) > 0.5;
  // 이기지도 못했으면 '취약하다/견고하다'를 따질 대상 자체가 없다 — 그 경우는 중립으로 적는다.
  vb.className = 'lab-verdict ' + (!winning ? 'verdict-lose' : (fragile ? 'verdict-lose' : 'verdict-win'));
  if (IS_EN) {
    vb.innerHTML = top
      ? `Of <b>${eps.length}</b> fear events, <b>${top.start}~${top.end}</b>` +
        ` (VIX peak ${isFinite(top.peakVix) ? top.peakVix.toFixed(0) : '?'}) ` +
        (winning
          ? `alone made <b>${(pickShare(top) * 100).toFixed(0)}%</b> of the excess — `
          : `moved this performance ratio the most — `) +
        `without it, ${_vxVs(base)} → <b>${_vxVs(pick(top))}</b>` +
        (flexMode ? `<div class="lab-verdict-sub">The baseline is the performance ratio <b>vs the time-tilt control</b> — `
                    + `the front-loading share is already removed, so if it collapses here the signal itself rests on a single event.</div>` : '') +
        `<div class="lab-verdict-sub">${!winning
          ? (flexMode
              ? 'It never beat the time-tilt control in the first place — simply front-loading by the same amount without looking at VIX did as well or better. Removing or adding events does not change that conclusion.'
              : 'It never beat plain DCA in the first place — removing or adding events does not change that conclusion. The gains in fear periods did not exceed the opportunity cost of sitting in cash the rest of the time.')
          : (fragile
            ? 'The conclusion rests on a single event. There is no guarantee a fear of the same size will come again, so do not read this ratio as an expected return.'
            : 'The contribution is spread over several events — somewhat less fragile, but the number of events is still in single digits.')}</div>`
      : '';
    return;
  }
  vb.innerHTML = top
    ? `공포 사건 <b>${eps.length}개</b> 중 <b>${top.start}~${top.end}</b>` +
      `(VIX 최고 ${isFinite(top.peakVix) ? top.peakVix.toFixed(0) : '?'}) ` +
      (winning
        ? `하나가 초과분의 <b>${(pickShare(top) * 100).toFixed(0)}%</b>를 만들었습니다 — `
        : `이 성과비를 가장 크게 움직였습니다 — `) +
      `이 사건을 빼면 ${_vxVs(base)} → <b>${_vxVs(pick(top))}</b>` +
      (flexMode ? `<div class="lab-verdict-sub">기준은 <b>시간기울기 대조군 대비</b> 성과비입니다 — `
                  + `'앞당김' 몫을 이미 걷어낸 숫자라, 여기서 무너지면 신호 자체가 사건 하나에 얹혀 있다는 뜻입니다.</div>` : '') +
      `<div class="lab-verdict-sub">${!winning
        ? (flexMode
            ? '애초에 시간기울기 대조군을 못 이겼습니다 — VIX를 보지 않고 같은 기간만큼 앞당기기만 해도 같거나 더 나았다는 뜻입니다. 사건을 빼고 더해 봐야 결론은 바뀌지 않습니다.'
            : '애초에 단순 적립을 못 이겼습니다 — 사건을 빼고 더해 봐야 결론은 바뀌지 않습니다. 공포 구간의 이득이 평상시에 현금으로 비켜 있던 기회비용을 넘지 못한 것입니다.')
        : (fragile
          ? '결론이 사건 하나에 얹혀 있습니다. 다음에도 같은 크기의 공포가 온다는 보장이 없으므로 이 성과비를 기대수익으로 읽으면 안 됩니다.'
          : '기여가 여러 사건에 분산돼 있습니다 — 그나마 덜 취약한 편이지만, 사건 수 자체가 한 자릿수라는 점은 그대로입니다.')}</div>`
    : '';
}

function _vxRenderGrid(picked, rng, monthly) {
  const d = state.vx.d;
  const presets = (d.vix_presets || []).filter(p => p.mode !== 'off');
  const cells = {};
  const flexMode = _vxFlex();
  const tcells = {};
  presets.forEach(p => {
    const runs = picked.map(a => _vxRun(a, rng, monthly, p.key));
    cells[p.key] = runs.map(r => r ? r.vsFixed.finalRatio : NaN);
    tcells[p.key] = runs.map(r => (r && r.vsTilt) ? r.vsTilt.finalRatio : NaN);
  });
  const fmt = v => !isFinite(v) ? '—' : (v >= 1 ? '+' : '') + ((v - 1) * 100).toFixed(1) + '%';
  let nWin = 0, nTot = 0, nWinT = 0;
  presets.forEach(p => cells[p.key].forEach(v => { if (isFinite(v)) { nTot++; if (v > 1) nWin++; } }));
  presets.forEach(p => tcells[p.key].forEach(v => { if (isFinite(v) && v > 1) nWinT++; }));
  document.getElementById('vx-grid').innerHTML =
    `<thead><tr><th class="name">${_L('배수 규칙', 'Multiple rule')}</th>` + picked.map(a => `<th>${_esc(_tr(a.label))}</th>`).join('') +
    '</tr></thead><tbody>' +
    presets.map(p => `<tr><td class="name">${_esc(_tr(p.label))}</td>` +
      cells[p.key].map((v, k) => {
        // flex 에서는 대조군 대비를 괄호로 같이 적는다 — 색도 그쪽으로 칠한다(그게 결론이므로).
        const t = tcells[p.key][k];
        const lead = flexMode && isFinite(t) ? t : v;
        return `<td class="${isFinite(lead) ? (lead > 1 ? 'pos' : 'neg') : ''}">${fmt(v)}` +
          (flexMode ? `<span class="muted"> (${fmt(t)})</span>` : '') + '</td>';
      }).join('') +
      '</tr>').join('') + '</tbody>';
  if (IS_EN) {
    document.getElementById('vx-grid-note').innerHTML =
      `Of ${nTot} grid cells, VIX-linked beat plain DCA in <b>${nWin}</b>` +
      (nTot ? ` (${(nWin / nTot * 100).toFixed(0)}%)` : '') +
      (flexMode ? ` — the parentheses are <b>vs the time-tilt control</b>, and <b>${nWinT}</b> cells beat that too (colors follow this baseline). `
                : `. `) +
      `The first number is <b>the final-value difference vs plain DCA</b>, and the total put into stocks is the same everywhere. ` +
      `The <b>expanding-window percentile</b> rows are the reference — if the fixed-threshold rows look better, that is most likely ` +
      `because the thresholds were picked to fit history.`;
    return;
  }
  document.getElementById('vx-grid-note').innerHTML =
    `격자 ${nTot}칸 중 <b>${nWin}칸</b>에서 VIX 연동이 단순 적립을 이겼습니다` +
    (nTot ? ` (${(nWin / nTot * 100).toFixed(0)}%)` : '') +
    (flexMode ? ` — 괄호는 <b>시간기울기 대조군 대비</b>이고, 그쪽까지 이긴 칸은 <b>${nWinT}칸</b>입니다(색은 이 기준). `
              : `. `) +
    `앞 숫자는 <b>단순 적립 대비 최종 평가액 차이</b>이고 주식 투입 총액은 전부 같습니다. ` +
    `<b>확장창 백분위</b> 행이 정본입니다 — 고정 임계 행이 더 좋아 보인다면 그건 임계값을 ` +
    `역사에 맞춰 고른 결과일 가능성이 큽니다.`;
}

/**
 * 🧪 VIX 구간별 '이후 수익률' — "그래서 VIX 몇이면 더 넣나"에 **전략 껍데기 없이** 답한다.
 *
 * 배수 스케줄·예산 규칙·환율·수수료를 다 통과한 최종 평가액으로 이 질문에 답하면, 규칙 설계의
 * 우연(어느 해에 고VIX 가 몰렸는가)과 신호의 정보가 뒤섞인다. 여기서는 매수일마다 **그날의
 * 전일 종가 VIX** 로 구간을 나누고, 그날부터 h년 뒤까지의 연율수익률만 본다.
 * 계산 정본은 dca_sim.signal_bucket_forward, 미러는 web/dca.js signalBucketForward.
 */
function _vxRenderBuckets(r) {
  const d = state.vx.d;
  const el = document.getElementById('vx-buckets');
  if (!el) return;
  const rows = DCASIM.signalBucketForward(d.vix, r.ar.ret, r.buy, {
    offset: r.lo, dpy: d.dpy, lag: (d.vix_defaults || {}).lag,
    edges: [15, 20, 25, 30, 40], horizons: [1, 3, 5],
  });
  const pc = v => isFinite(v) ? (v * 100).toFixed(1) + '%' : '—';
  // 색은 '전 구간 중앙값'과의 비교로 칠한다 — 절대 수익률이 높다고 좋은 구간이 아니다.
  const all = rows.flatMap(x => x.fwd[5].n ? [x.fwd[5].median] : []);
  const mid = all.length ? all.slice().sort((a, b) => a - b)[all.length >> 1] : NaN;
  el.innerHTML =
    _L('<thead><tr><th class="name">매수시점 VIX</th><th>매수 월수</th><th>독립 사건</th>' +
      '<th>이후 1년</th><th>이후 3년</th><th>이후 5년</th><th>5년 최악</th></tr></thead><tbody>',
      '<thead><tr><th class="name">VIX at purchase</th><th>Buy months</th><th>Independent events</th>' +
      '<th>Next 1 yr</th><th>Next 3 yrs</th><th>Next 5 yrs</th><th>Worst 5 yrs</th></tr></thead><tbody>') +
    rows.map(x => {
      const m5 = x.fwd[5].median;
      const cls = !isFinite(m5) || !isFinite(mid) ? '' : (m5 > mid ? 'pos' : (m5 < mid ? 'neg' : ''));
      return `<tr><td class="name">${x.label}</td><td>${x.n}</td>` +
        `<td class="${x.nEpisodes <= 6 ? 'neg' : ''}">${x.nEpisodes}</td>` +
        `<td>${pc(x.fwd[1].median)}</td><td>${pc(x.fwd[3].median)}</td>` +
        `<td class="${cls}">${pc(m5)}</td><td>${pc(x.fwd[5].worst)}</td></tr>`;
    }).join('') + '</tbody>';
  // 상위 구간(30+ · 40+)이 실제로 더 나았는지, 중간 구간(20~30)이 오히려 나빴는지를 문장으로 못박는다.
  const by = {}; rows.forEach(x => { by[x.label] = x; });
  const hi = ['30-40', '40+'].map(k => by[k]).filter(x => x && isFinite(x.fwd[5].median));
  const mids = ['20-25', '25-30'].map(k => by[k]).filter(x => x && isFinite(x.fwd[5].median));
  const avg = a => a.reduce((s, x) => s + x.fwd[5].median, 0) / a.length;
  // 버킷별 사건 수는 **더하지 않는다** — 한 위기가 30-40 과 40+ 를 오가면 양쪽에 따로 잡혀
  // 합계가 실제 위기 수보다 커진다(dca_sim.signal_bucket_forward 독스트링 참조).
  const epTxt = hi.map(x => `${x.label} ${x.nEpisodes}${_L('개', '')}`).join(' · ');
  if (IS_EN) {
    document.getElementById('vx-buckets-note').innerHTML =
      `Every figure is <b>the median annualized return afterwards of money bought in that band</b> (by buy date, previous day’s closing VIX). ` +
      (hi.length && mids.length
        ? `In this sample the next 5 years from the <b>VIX 30+</b> bands returned <b>${pc(avg(hi))}</b>, ` +
          `and from the <b>VIX 20~30</b> bands <b>${pc(avg(mids))}</b> — ` +
          (avg(hi) > avg(mids)
            ? `if “buy more in fear” works, it works <b>at 30 and above</b>, not around 20. `
            : `the top bands were not better either. `)
        : '') +
      `<b>But the “Independent events” column is this table’s real limit</b> — the forward-return windows overlap, so the month count is ` +
      `not the number of independent observations. Grouping a band’s buy months by a 60-trading-day rule leaves only ${epTxt ? `<b>${epTxt}</b>` : 'a few clusters'}. ` +
      `(A crisis that moves between two bands is counted in both, so <b>do not add these up</b> — read them only as a cap within each band.) ` +
      `And the <b>numbers 20 · 30 · 40 themselves are hindsight</b> (an investor in 1990 did not know VIX’s long-run distribution) — ` +
      `the look-ahead-free version is the “expanding-window percentile” preset of the <b>multiple rule</b> toggle above.`;
    return;
  }
  document.getElementById('vx-buckets-note').innerHTML =
    `모든 수치는 <b>그 구간에서 산 돈의 이후 연율수익률 중앙값</b>입니다(매수일 기준, 전일 종가 VIX). ` +
    (hi.length && mids.length
      ? `이 표본에서 <b>VIX 30 이상</b> 구간의 이후 5년은 <b>${pc(avg(hi))}</b>, ` +
        `<b>VIX 20~30</b> 구간은 <b>${pc(avg(mids))}</b>입니다 — ` +
        (avg(hi) > avg(mids)
          ? `"공포에 더 산다"가 통한다면 그건 <b>30 이상</b>에서지 20 언저리가 아닙니다. `
          : `상위 구간이 더 낫지도 않았습니다. `)
      : '') +
    `<b>다만 '독립 사건' 열이 이 표의 진짜 한계입니다</b> — 이후 수익률 창이 서로 겹치므로 월 수는 ` +
    `독립 관측 수가 아닙니다. 같은 버킷의 매수월을 60거래일 규칙으로 묶으면 ${epTxt ? `<b>${epTxt}</b>` : '몇 덩어리'}뿐입니다. ` +
    `(한 위기가 두 버킷을 오가면 양쪽에 따로 잡히므로 <b>이 값들을 더하면 안 됩니다</b> — 버킷 안에서의 상한으로만 읽으세요.) ` +
    `그리고 20·30·40 이라는 <b>숫자 자체가 사후정보</b>입니다(1990년의 투자자는 VIX의 장기 분포를 몰랐습니다) — ` +
    `룩어헤드 없는 판본은 위 <b>배수 규칙</b> 토글의 '확장창 백분위' 프리셋입니다.`;
}

/**
 * 🧪 임계 × 배수 격자 — `VIX ≥ T 면 k배` 를 쓸어 보되 **두 대조군을 같이** 적는다.
 * vsFixed 만 보면 "임계는 낮을수록·배수는 클수록 좋다"는 결론에 이르는데, 그건 전략이 아니라
 * 예산을 앞으로 당겨 거치식에 가까워진 것뿐이다. 괄호의 vsTilt 가 그 몫을 걷어낸다.
 */
function _vxRenderThresholds(r, monthly) {
  const d = state.vx.d;
  const el = document.getElementById('vx-thresholds');
  if (!el) return;
  if (!_vxFlex()) {
    el.innerHTML = '';
    document.getElementById('vx-thresholds-note').innerHTML = _L(
      `이 표는 <b>현금 미보유</b> 모드에서만 의미가 있습니다 — 현금풀에서는 "VIX ≥ T 면 k배"가 ` +
      `평소에 아껴 둔 잔액이 없어 <b>대부분 실행되지 못하기</b> 때문입니다. 위 토글을 바꿔 보세요.`,
      `This table only means something in <b>No cash held</b> mode — with a cash pool, “k× when VIX ≥ T” ` +
      `<b>mostly cannot be carried out</b> because there is no balance saved up beforehand. Switch the toggle above.`);
    return;
  }
  const opts = Object.assign({}, r.opt, { lag: (d.vix_defaults || {}).lag,
    thresholds: [20, 25, 30, 35, 40], mults: [1.5, 2, 3, 5] });
  const g = DCASIM.thresholdGrid(r.ar.ret, d.fx, r.buy, monthly, d.vix, opts);
  const fmt = v => !isFinite(v) ? '—' : (v >= 1 ? '+' : '') + ((v - 1) * 100).toFixed(1) + '%';
  const at = (t, k) => g.rows.find(x => x.threshold === t && x.mult === k);
  el.innerHTML =
    `<thead><tr><th class="name">${_L('임계', 'Threshold')}</th>` + g.mults.map(k => `<th>${k}${_L('배', '×')}</th>`).join('') +
    _L('<th>해당 월수</th><th>최대 월납입</th></tr></thead><tbody>', '<th>Months hit</th><th>Max monthly contribution</th></tr></thead><tbody>') +
    g.thresholds.map(t => {
      const last = at(t, g.mults[g.mults.length - 1]);
      return `<tr><td class="name">VIX ≥ ${t}</td>` +
        g.mults.map(k => {
          const x = at(t, k);
          if (!x) return '<td>—</td>';
          return `<td class="${x.vsTilt > 1 ? 'pos' : 'neg'}">${fmt(x.vsFixed)}` +
            `<span class="muted"> (${fmt(x.vsTilt)})</span></td>`;
        }).join('') +
        `<td>${last ? last.nHigh : '—'}</td>` +
        `<td>${last && isFinite(last.maxRatio) ? last.maxRatio.toFixed(1) + _L('배', '×') : '—'}</td></tr>`;
    }).join('') + '</tbody>';
  const winsT = g.rows.filter(x => x.vsTilt > 1).length;
  const winsF = g.rows.filter(x => x.vsFixed > 1).length;
  // 대조군 기준 최고 칸 — 수익률이 아니라 '신호의 순수 기여'로 고른다.
  const best = g.rows.reduce((a, b) => (isFinite(b.vsTilt) && (!a || b.vsTilt > a.vsTilt)) ? b : a, null);
  if (IS_EN) {
    document.getElementById('vx-thresholds-note').innerHTML =
      `The first number is <b>vs plain DCA</b>, the parentheses <b>vs the time-tilt control</b> (colors follow the parentheses). ` +
      `Of ${g.rows.length} cells, <b>${winsF}</b> beat plain DCA, but only <b>${winsT}</b> also beat the control. ` +
      (best ? `The best against the control is <b>VIX ≥ ${best.threshold} → ${best.mult}×</b> (${fmt(best.vsTilt)}, ` +
              `max monthly contribution ${isFinite(best.maxRatio) ? best.maxRatio.toFixed(1) : '—'}×). ` : '') +
      `<b>Judging by the first number alone, lower thresholds and bigger multiples look better — but that is not a strategy</b>: ` +
      `high-VIX months cluster early in this sample (1999~2002 · 2008), so it is the effect of pulling the budget forward, and scaling the multiple ` +
      `up to the number of buys ends up as <b>lump sum</b>. The numbers in parentheses remove that share. ` +
      `Note too that rows where “Months hit” is in single digits to a few dozen are conclusions standing on <b>three or four events</b>.`;
    return;
  }
  document.getElementById('vx-thresholds-note').innerHTML =
    `앞 숫자는 <b>단순 적립 대비</b>, 괄호는 <b>시간기울기 대조군 대비</b>입니다(색은 괄호 기준). ` +
    `${g.rows.length}칸 중 단순 적립을 이긴 칸은 <b>${winsF}칸</b>이지만, 대조군까지 이긴 칸은 <b>${winsT}칸</b>입니다. ` +
    (best ? `대조군 기준 최고는 <b>VIX ≥ ${best.threshold} → ${best.mult}배</b>(${fmt(best.vsTilt)}, ` +
            `최대 월납입 ${isFinite(best.maxRatio) ? best.maxRatio.toFixed(1) : '—'}배)입니다. ` : '') +
    `<b>앞 숫자만 보면 임계가 낮고 배수가 클수록 좋아 보이는데, 그건 전략이 아닙니다</b> — ` +
    `고VIX 달이 이 표본의 앞쪽(1999~2002·2008)에 몰려 있어 예산을 앞으로 당긴 효과이고, 배수를 매수 횟수만큼 ` +
    `키우면 결국 <b>거치식</b>이 됩니다. 괄호 숫자가 그 몫을 걷어낸 값입니다. ` +
    `'해당 월수'가 한 자릿수~수십인 행은 <b>사건 서너 개</b> 위에 선 결론이라는 점도 같이 보세요.`;
}

// ---------------------------------------------------------------------------
// 적립식 시뮬레이터 ⑥ 낙폭 방어 적립 — 레버리지 ETF 를 적립하면서 '레버리지 + 낙폭 방어' 비교의 방어 규칙
// (200일선·관리 변동성 15·20%·결합)을 계좌 전체에 **매일** 적용한다. ③과 같은 세후 원장(토스 비용·양도세).
// 계산 정본 src/strategies/us/dca_defense.py ↔ web/dca.js(volWeight·defenseWeights·defenseSimulate·compareDefense),
// 패리티 테스트가 강제한다. 데이터는 dca.json 공유. 2026-12-02 사용자 요청("적립식에도 낙폭 방어를 적용해 볼 수 있어?").
// ---------------------------------------------------------------------------
const DD_COL = { hold_risk: '#dc2626', hold_under: '#9ca3af', ma200: '#2563eb', mv15: '#16a34a', mv20: '#0d9488', combo: '#ea580c' };
['ma200', 'mv15', 'mv20', 'combo'].forEach(k => { DD_COL[k + '_keep'] = DD_COL[k]; });   // 기존분만 = 같은 색 · 점선/빈 점
const DD_UNDER = { qld: 'qqq', tqqq: 'qqq', sso: 'spy', upro: 'spy', soxl: 'soxx' };
const DD_GROUP = (() => {
  const B = _L('기준선', 'Baseline'), K = _L('기존분만 방어', 'Defend existing holdings only'), MV = _L('관리 변동성', 'Managed volatility');
  return { hold_risk: B, hold_under: B, ma200: _L('추세 필터', 'Trend filter'), mv15: MV, mv20: MV, combo: _L('결합', 'Combined'),
    ma200_keep: K, mv15_keep: K, mv20_keep: K, combo_keep: K };
})();
const _ddIsKeep = k => k.endsWith('_keep');
/** '방어 대상' 보기 — both: 둘 다 · all: 계좌 전체(새 돈 포함) · keep: 기존 적립분만(새 돈은 늘 매수). 대조군은 늘 보인다. */
function _ddVisible() {
  const v = (state.dd && state.dd.view) || 'both';
  return DCASIM.DEFENSES.filter(k => k.startsWith('hold') || v === 'both' || (v === 'keep') === _ddIsKeep(k));
}

function enterDefenseDca(d) {
  setToolsMode(true, 'dca_defense');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  const prev = state.dd && state.dd.d === d ? state.dd : null;     // 서브탭을 오가도 고른 조건 유지
  state.dd = prev || {
    d, ccy: _defCcy(d.defaults && d.defaults.currency), source: 'real', price: 'real', risk: 'tqqq',
    band: 0.05, harvest: 'off', view: 'both', period: 'max', start: null, end: null, _w: {},
  };
  document.getElementById('meta').textContent = `적립식 시뮬레이터 · 낙폭 방어 적립(세후) · 생성일 ${d.generated_at || '-'}`;
  _ddSyncToggles();
  _ddSyncAmountUnit(!prev);
  _ddBuildPeriods();
  if (prev) _ddClampRange(); else _ddApplyPreset(state.dd.period);
  if (!state._ddWired) {
    const tg = (id, field, after) => document.getElementById(id).addEventListener('click', e => {
      const b = e.target.closest('button[data-' + field + ']'); if (!b) return;
      state.dd[field] = field === 'band' ? +b.dataset[field] : b.dataset[field];
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      after && after();
    });
    const rebuild = () => { _ddBuildPeriods(); if (state.dd.period) _ddApplyPreset(state.dd.period); else _ddClampRange(); _ddFull(); };
    tg('dd-ccy', 'ccy', () => { _ddSyncAmountUnit(true); _ddFull(); });
    tg('dd-source', 'source', rebuild);
    tg('dd-price', 'price', _ddFull);
    tg('dd-risk', 'risk', rebuild);
    tg('dd-band', 'band', _ddFull);
    tg('dd-harvest', 'harvest', _ddFull);
    tg('dd-view', 'view', () => {                  // 보기만 바꾼다 — 다시 계산하지 않는다
      const r = state.dd._last; if (!r) return;
      _ddRenderVerdict(r); _ddRenderScatter(r); _ddRenderTable(r); _ddRenderEquity(r); _ddRenderWeight(r);
    });
    let t;
    _attachComma('dd-amount', () => { clearTimeout(t); t = setTimeout(_ddFull, 260); });
    document.getElementById('dd-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _ddApplyPreset(b.dataset.period); _ddFull();
    });
    ['dd-start', 'dd-end'].forEach(id => document.getElementById(id).addEventListener('change', () => {
      const sp = _ddSpan(); if (!sp) return;
      const sv = document.getElementById('dd-start').value, ev = document.getElementById('dd-end').value;
      state.dd.start = (sv && sv >= sp[0] && sv <= sp[1]) ? sv : sp[0];
      state.dd.end = (ev && ev >= sp[0] && ev <= sp[1]) ? ev : sp[1];
      if (state.dd.start >= state.dd.end) { state.dd.start = sp[0]; state.dd.end = sp[1]; }
      state.dd.period = null;
      _ddSyncPeriodUI(); _ddFull();
    }));
    state._ddWired = true;
  }
  _ddFull();
}

function _ddSyncToggles() {
  const s = state.dd;
  [['dd-ccy', 'ccy'], ['dd-source', 'source'], ['dd-price', 'price'], ['dd-risk', 'risk'], ['dd-band', 'band'], ['dd-harvest', 'harvest'], ['dd-view', 'view']].forEach(([id, f]) => {
    const v = String(s[f]);
    document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset[f] === v));
  });
}
function _ddCcy() { return state.dd.ccy === 'usd' ? 'usd' : 'krw'; }
function _ddMoney(v) { return _moneyCompact(v, _ddCcy()); }
function _ddSyncAmountUnit(resetValue) {
  const usd = _ddCcy() === 'usd';
  document.getElementById('dd-amount-unit').textContent = usd ? _L('달러', 'USD') : _L('원', 'KRW');
  if (!resetValue) return;
  const df = state.dd.d.defaults || {};
  document.getElementById('dd-amount').value = (usd ? (df.monthly_usd || 1000) : (df.monthly_krw || 1000000)).toLocaleString('en-US');
}
function _ddMonthly() {
  const v = parseFloat(String(document.getElementById('dd-amount').value).replace(/,/g, ''));
  return (isNaN(v) || v <= 0) ? (_ddCcy() === 'usd' ? 1000 : 1000000) : v;
}
function _ddAsset(key) { return state.dd.d.assets.find(a => a.key === key); }
function _ddStartIdx(a) { return state.dd.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
/** 방어 규칙 목표 비중(마스터 축) — 기초 1배 자산의 **가장 긴 이력** 가격으로(신호는 정보라 지수 시절도 쓴다). 캐시. */
function _ddWeights() {
  const s = state.dd, d = s.d, rk = s.risk, key = rk;
  if (s._w[key]) return s._w[key];
  const u = _ddAsset(DD_UNDER[rk]), r = _ddAsset(rk), n = d.dates.length, lo = u.hist_start_idx;
  const full = new Float64Array(n);
  full.set(DCASIM.assetReturns(d, u, lo, n - 1, 'mixed').ret, lo);
  const price = DCASIM.priceFromReturns(full, lo);
  s._w[key] = DCASIM.defenseWeights(price, r.leverage, { dpy: d.dpy });
  return s._w[key];
}
/** 가용 [시작, 종료] — 적립 종목·1배 기초 상장(데이터 토글) · 200일선·변동성 판정 가능일 중 가장 늦은 날부터. */
function _ddSpan() {
  const s = state.dd, d = s.d, n = d.dates.length;
  const r = _ddAsset(s.risk), u = _ddAsset(DD_UNDER[s.risk]);
  if (!r || !u) return null;
  const w = _ddWeights();
  let wLo = 0; while (wLo < n && (isNaN(w.ma200[wLo]) || isNaN(w.mv20[wLo]))) wLo++;
  const lo = Math.max(_ddStartIdx(r), _ddStartIdx(u), wLo);
  if (lo >= n - 260) return null;
  return [d.dates[lo], d.dates[n - 1]];
}
function _ddBuildPeriods() {
  const d = state.dd.d, sp = _ddSpan(), el = document.getElementById('dd-period');
  if (!sp) { el.innerHTML = ''; return; }
  el.innerHTML = (d.presets || []).map(p => {
    const st = _vxPresetStart(p, sp);
    if (!st || st >= sp[1]) return '';
    return `<button type="button" data-period="${p.key}"${p.key === state.dd.period ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
}
function _ddApplyPreset(key) {
  const d = state.dd.d, sp = _ddSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const st = p ? _vxPresetStart(p, sp) : null;
  state.dd.period = (p && st) ? key : 'max';
  state.dd.start = st || sp[0];
  state.dd.end = sp[1];
  _ddSyncPeriodUI();
}
function _ddClampRange() {
  const sp = _ddSpan(); if (!sp) return;
  if (!state.dd.start || state.dd.start < sp[0]) state.dd.start = sp[0];
  if (!state.dd.end || state.dd.end > sp[1]) state.dd.end = sp[1];
  _ddSyncPeriodUI();
}
function _ddSyncPeriodUI() {
  document.querySelectorAll('#dd-period button').forEach(b => b.classList.toggle('active', b.dataset.period === state.dd.period));
  document.getElementById('dd-start').value = state.dd.start || '';
  document.getElementById('dd-end').value = state.dd.end || '';
  const sp = _ddSpan();
  document.getElementById('dd-range').textContent = sp ? _L(`가용: ${sp[0]} ~ ${sp[1]} (적립 종목 상장 · 200일선·변동성 판정 가능일 이후)`,
    `Available: ${sp[0]} ~ ${sp[1]} (after the DCA asset’s listing and once the 200-day MA · volatility can be judged)`) : '';
}
function _ddScale() {
  if (state.dd.price === 'nominal') return null;
  const d = state.dd.d, cpi = _ddCcy() === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (cpi && cpi.length) ? cpi : null;
}
function _ddLabels() {
  const s = state.dd, rk = _dcaTicker(_ddAsset(s.risk)), uk = _dcaTicker(_ddAsset(DD_UNDER[s.risk]));
  const L = IS_EN
    ? { hold_risk: `${rk} plain DCA`, hold_under: `${uk} plain DCA (1x)`, ma200: '200-day MA trend filter',
        mv15: 'Managed volatility 15%', mv20: 'Managed volatility 20%', combo: '200-day MA + managed volatility 20%' }
    : { hold_risk: `${rk} 그냥 적립`, hold_under: `${uk} 그냥 적립(1배)`, ma200: '200일선 추세 필터',
        mv15: '관리 변동성 15%', mv20: '관리 변동성 20%', combo: '200일선 + 관리 변동성 20%' };
  for (const k of ['ma200', 'mv15', 'mv20', 'combo']) L[k + '_keep'] = `${L[k]} · ${_L('기존분만', 'existing holdings only')}`;
  return L;
}
function _ddRun() {
  const s = state.dd, d = s.d, sp = _ddSpan();
  const rng = DCASIM.sliceRange(d.dates, s.start, s.end);
  if (!rng || !sp) return null;
  const lo = Math.max(rng[0], d.dates.indexOf(sp[0])), hi = rng[1];
  if (hi - lo < 40) return null;
  const monthly = _ddMonthly();
  const rR = DCASIM.assetReturns(d, _ddAsset(s.risk), lo, hi, s.source).ret;
  const rU = DCASIM.assetReturns(d, _ddAsset(DD_UNDER[s.risk]), lo, hi, s.source).ret;
  const buy = DCASIM.monthFirstIndices(d.dates, lo, hi);
  const opts = { offset: lo, rf: d.rf, krw: _ddCcy() === 'krw', scale: _ddScale(), harvest: s.harvest === 'on', band: s.band, dpy: d.dpy };
  const cmp = DCASIM.compareDefense(d.dates, rR, rU, d.fx, buy, monthly, _ddWeights(), opts);
  // '세금이 없었다면' — 매매·환전 비용은 그대로 두고 양도세·이자소득세만 0. 결과표의 '세전 XIRR'(청산 전 평가액 기준)은
  // 이미 낸 세금이 빠진 값이라 레버리지 + 낙폭 방어(세전 곡선)와 견줄 수 없었다(2026-12-02 사용자 질문으로 확인).
  const notax = DCASIM.compareDefense(d.dates, rR, rU, d.fx, buy, monthly, _ddWeights(),
    Object.assign({}, opts, { costs: { cgt_rate: 0, interest_tax: 0 } }));
  return Object.assign({ lo, hi, monthly, notax: notax.metrics }, cmp);
}
function _ddFull() {
  if (!state.dd) return;
  const r = _ddRun();
  if (!r) { setStatus(_L('선택한 조합·기간에 데이터가 부족합니다.', 'Not enough data for the selected combination and period.'), true); return; }
  setStatus('');
  state.dd._last = r;
  _ddRenderVerdict(r); _ddRenderScatter(r); _ddRenderTable(r); _ddRenderEquity(r); _ddRenderWeight(r);
}
function _ddRenderVerdict(r) {
  const m = r.metrics, L = _ddLabels();
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  const def = _ddVisible().filter(k => !k.startsWith('hold'));
  const bestDd = def.reduce((a, k) => (m[k].mdd > m[a].mdd ? k : a), def[0]);
  const twin = _ddIsKeep(bestDd) ? bestDd.slice(0, -5) : bestDd + '_keep';
  const ratio = m[bestDd].final / m.hold_risk.final;
  _dcaBest('dd-verdict', _ddVisible().filter(k => m[k]).map(k => ({ name: L[k], ...m[k] })),
    { money: _ddMoney, aftertax: true, scope: _L('그냥 적립 vs 낙폭 방어', 'plain DCA vs drawdown defense') });
  const vb = document.getElementById('dd-verdict');
  vb.className = 'lab-verdict ' + (ratio >= 1 ? 'verdict-win' : 'verdict-lose');
  if (IS_EN) {
    vb.innerHTML =
      `<b>${m.hold_risk.start}~${m.hold_risk.end}</b> · ${_ddMoney(r.monthly)} every month${_ddScale() ? ' (inflation-linked)' : ''} — ` +
      `${_esc(L.hold_risk)}: after tax ${_ddMoney(m.hold_risk.final)} (XIRR ${xr(m.hold_risk.xirr)}) · value MDD <b>${fmtPct(m.hold_risk.mdd)}</b>. ` +
      `The one that cut drawdowns most, <b>${_esc(L[bestDd])}</b>: after tax ${_ddMoney(m[bestDd].final)} (XIRR ${xr(m[bestDd].xirr)}) · MDD <b>${fmtPct(m[bestDd].mdd)}</b>` +
      `<div class="lab-verdict-sub">The after-tax result is <b>${(ratio * 100).toFixed(0)}%</b> of plain DCA. DCA gains a lot from buying cheap in crashes, so cutting exposure for defense cuts returns too — ` +
      `defense is not a way to earn more but <b>insurance you buy to be able to bear drawdowns</b>. Longest stretch below principal: plain DCA ${m.hold_risk.underDays.toLocaleString()} trading days → ${_esc(L[bestDd])} ${m[bestDd].underDays.toLocaleString()} trading days.` +
      (m[twin] ? ` Applying the same rule ${_ddIsKeep(twin) ? 'to <b>existing holdings only</b> (new money always buys)' : 'to <b>the whole account</b> (incl. new money)'} gives after tax ${_ddMoney(m[twin].final)} (XIRR ${xr(m[twin].xirr)}) · MDD ${fmtPct(m[twin].mdd)}.` : '') +
      (r.notax && r.notax[bestDd] ? `<br><b>Without taxes</b> (only capital-gains and interest tax set to 0; fees and FX unchanged): ${_esc(L.hold_risk)} XIRR ${xr(r.notax.hold_risk.xirr)} · MDD ${fmtPct(r.notax.hold_risk.mdd)}, ` +
        `${_esc(L[bestDd])} XIRR ${xr(r.notax[bestDd].xirr)} · MDD ${fmtPct(r.notax[bestDd].mdd)}. Defense rules adjust exposure often and lock in gains every year, creating capital-gains tax that year, ` +
        `and that tax is paid next May <b>by selling holdings</b>, so when it coincides with a bear market the value drawdown grows too. Compare the CAGR · MDD on the “Leverage + drawdown defense” screen with this “no tax” side.` : '') +
      `</div>`;
    return;
  }
  vb.innerHTML =
    `<b>${m.hold_risk.start}~${m.hold_risk.end}</b> · 매달 ${_ddMoney(r.monthly)}${_ddScale() ? '(물가 연동)' : ''} — ` +
    `${L.hold_risk}: 세후 ${_ddMoney(m.hold_risk.final)}(XIRR ${xr(m.hold_risk.xirr)}) · 평가액 MDD <b>${fmtPct(m.hold_risk.mdd)}</b>. ` +
    `낙폭을 가장 많이 줄인 <b>${L[bestDd]}</b>: 세후 ${_ddMoney(m[bestDd].final)}(XIRR ${xr(m[bestDd].xirr)}) · MDD <b>${fmtPct(m[bestDd].mdd)}</b>` +
    `<div class="lab-verdict-sub">세후 결과는 그냥 적립의 <b>${(ratio * 100).toFixed(0)}%</b>입니다. 적립식은 폭락 때 싸게 사는 효과가 커서 방어로 비중을 줄이면 수익도 함께 줄어듭니다 — ` +
    `방어는 더 버는 방법이 아니라 <b>낙폭을 견딜 수 있게 사는 보험</b>입니다. 원금을 밑돈 최장 기간: 그냥 적립 ${m.hold_risk.underDays.toLocaleString()}거래일 → ${L[bestDd]} ${m[bestDd].underDays.toLocaleString()}거래일.` +
    (m[twin] ? ` 같은 규칙을 ${_ddIsKeep(twin) ? '<b>기존 적립분에만</b>(새 돈은 늘 매수)' : '<b>계좌 전체</b>(새 돈 포함)'} 걸면 세후 ${_ddMoney(m[twin].final)}(XIRR ${xr(m[twin].xirr)}) · MDD ${fmtPct(m[twin].mdd)}.` : '') +
    (r.notax && r.notax[bestDd] ? `<br><b>세금이 없었다면</b>(양도세·이자소득세만 0, 수수료·환전은 그대로): ${L.hold_risk} XIRR ${xr(r.notax.hold_risk.xirr)} · MDD ${fmtPct(r.notax.hold_risk.mdd)}, ` +
      `${L[bestDd]} XIRR ${xr(r.notax[bestDd].xirr)} · MDD ${fmtPct(r.notax[bestDd].mdd)}. 방어 규칙은 비중을 자주 조절하며 해마다 이익을 확정해 그해 양도세가 생기고, ` +
      `그 세금을 이듬해 5월 <b>보유분을 팔아</b> 내므로 하락장과 겹치면 평가액 낙폭도 커집니다. '레버리지 + 낙폭 방어' 화면의 CAGR·MDD 는 이 '세금 없음' 쪽과 견주세요.` : '') +
    `</div>`;
}
function _ddRenderScatter(r) {
  const el = document.getElementById('dd-scatter'); if (!el || typeof Plotly === 'undefined') return;
  const m = r.metrics, L = _ddLabels();
  const keys = _ddVisible().filter(k => m[k] && isFinite(m[k].xirr) && isFinite(m[k].mdd));
  const X = k => Math.abs(m[k].mdd) * 100, Y = k => m[k].xirr * 100, lbl = k => L[k];
  const byG = {};
  for (const k of keys) (byG[DD_GROUP[k]] = byG[DD_GROUP[k]] || []).push(k);
  const groups = Object.entries(byG);
  const narrow = (el.clientWidth || 800) < 560;
  const traces = groups.map(([g, ks]) => ({
    type: 'scatter', mode: narrow ? 'markers' : 'markers+text', name: g, x: ks.map(X), y: ks.map(Y),
    text: ks.map(lbl), customdata: ks.map(lbl), textposition: 'top center', textfont: { size: 10 },
    marker: { size: 11, color: ks.map(k => DD_COL[k]), symbol: ks.map(k => (_ddIsKeep(k) ? 'circle-open' : 'circle')),
      line: { width: ks.map(k => (_ddIsKeep(k) ? 2.5 : 0)), color: ks.map(k => DD_COL[k]) } },
    hovertemplate: _L('%{customdata}<br>평가액 MDD −%{x:.1f}% · 세후 XIRR %{y:.1f}%<extra></extra>', '%{customdata}<br>value MDD −%{x:.1f}% · after-tax XIRR %{y:.1f}%<extra></extra>') }));
  const lay = baseLayout('', _L('세후 XIRR %', 'After-tax XIRR %'));
  lay.height = 400; lay.hovermode = 'closest'; lay.showlegend = true;
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.22 });
  lay.xaxis = Object.assign({}, lay.xaxis || {}, { title: { text: _L('평가액 최대 낙폭 % (왼쪽일수록 덜 빠짐)', 'Max value drawdown % (further left = smaller fall)') }, type: 'linear', zeroline: false });
  lay.annotations = [_goodArrow()];
  const fl = _frontierLine(keys, X, Y); if (fl) traces.push(fl);
  const drawn = Plotly.react(el, traces, lay, PLOTCFG);
  if (!narrow && drawn && drawn.then) drawn.then(() => _placeScatterLabels(el, groups.map(([, ks]) => ks), X, Y, lbl));
}
function _ddRenderTable(r) {
  const m = r.metrics, L = _ddLabels();
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  const rows = _ddVisible().filter(k => m[k]);
  const best = Math.max(...rows.filter(k => k !== 'hold_under').map(k => m[k].mdd));
  document.getElementById('dd-table').innerHTML =
    (IS_EN
      ? '<thead><tr><th class="name">Strategy</th><th>After-tax liquidation value</th><th>vs money in</th><th>After-tax XIRR</th><th>Value MDD</th>' +
        '<th title="Recomputed with only capital-gains and interest tax at 0 (fees and FX unchanged) — the value to compare with the pre-tax CAGR · MDD on the Leverage + drawdown defense screen">XIRR · MDD without tax</th>' +
        '<th>Longest below principal</th><th>Rebalancing</th><th>Avg risk weight</th><th>Fees · FX</th><th>Capital-gains tax (paid + at liquidation)</th></tr></thead><tbody>'
      : '<thead><tr><th class="name">전략</th><th>세후 청산가치</th><th>넣은 돈 대비</th><th>세후 XIRR</th><th>평가액 MDD</th>' +
        '<th title="양도세·이자소득세만 0(수수료·환전은 그대로)으로 다시 계산 — 레버리지 + 낙폭 방어 화면의 세전 CAGR·MDD 와 견줄 값">세금 없었다면 XIRR · MDD</th>' +
        '<th>원금 밑돈 최장</th><th>리밸런싱</th><th>평균 위험 비중</th><th>수수료·환전</th><th>양도세(낸 것 + 청산 시)</th></tr></thead><tbody>') +
    rows.map(k => { const x = m[k], z = (r.notax || {})[k];
      return `<tr><td class="name"><span class="swatch" style="background:${DD_COL[k]}"></span> ${_esc(L[k])}</td>` +
        `<td>${_ddMoney(x.final)}</td><td>${x.multiple.toFixed(2)}${_L('배', '×')}</td><td>${xr(x.xirr)}</td>` +
        `<td${x.mdd === best && k !== 'hold_under' ? ' class="lv-best"' : ''}>${fmtPct(x.mdd)}</td>` +
        `<td class="muted">${z ? `${xr(z.xirr)} · ${fmtPct(z.mdd)}` : '—'}</td>` +
        `<td>${x.underDays.toLocaleString()}${_L('일', ' days')}</td>` +
        `<td>${x.switches.toLocaleString()}${_L('일', ' days')}</td><td>${(x.riskShare * 100).toFixed(0)}%</td>` +
        `<td>${_ddMoney(x.fees)}</td><td>${_ddMoney(x.taxTotal)}</td></tr>`; }).join('') + '</tbody>';
}
function _ddRenderEquity(r) {
  const d = state.dd.d, L = _ddLabels(), ccy = _ddCcy();
  const hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200), x = idx.map(i => d.dates[r.lo + i]);
  const traces = _ddVisible().map(k => ({
    type: 'scatter', mode: 'lines', name: L[k], x, y: idx.map(i => r.sims[k].liq[i]),
    line: { color: DD_COL[k], width: k === 'hold_risk' ? 2.2 : 1.6, dash: k === 'hold_under' ? 'dot' : (_ddIsKeep(k) ? 'dash' : 'solid') },
    hovertemplate: `${L[k]}<br>%{x}<br>${hov}<extra></extra>` }));
  const IN = _L('넣은 돈', 'Money in');
  traces.push({ type: 'scatter', mode: 'lines', name: IN, x, y: idx.map(i => r.sims.hold_risk.cost[i]),
    line: { color: '#94a3b8', width: 1.2, dash: 'dash' }, hovertemplate: `${IN}<br>%{x}<br>${hov}<extra></extra>` });
  const lay = baseLayout('', ccy === 'usd' ? _L('세후 청산가치 ($, log)', 'After-tax liquidation value ($, log)') : _L('세후 청산가치 (원, log)', 'After-tax liquidation value (₩, log)'));
  lay.height = 420; lay.yaxis = Object.assign({}, lay.yaxis || {}, { type: 'log' });
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.15 });
  Plotly.react('dd-equity', traces, lay, PLOTCFG);
}
function _ddRenderWeight(r) {
  // 매일 값은 수십 년이면 빽빽해 읽을 수 없다 → **월평균** 비중(그달 위험자산에 있던 정도)으로 그린다.
  const d = state.dd.d, L = _ddLabels(), n = r.hi - r.lo + 1;
  const months = [], at = new Map();
  for (let i = 0; i < n; i++) {
    const ym = d.dates[r.lo + i].slice(0, 7);
    if (!at.has(ym)) { at.set(ym, months.length); months.push({ ym, idx: [] }); }
    months[at.get(ym)].idx.push(i);
  }
  const x = months.map(m => m.ym + '-15');
  const vis = _ddVisible();
  const traces = ['ma200', 'mv15', 'combo', 'ma200_keep', 'mv15_keep', 'combo_keep'].filter(k => vis.includes(k)).map(k => ({
    type: 'scatter', mode: 'lines', name: L[k], x,
    y: months.map(m => m.idx.reduce((a, i) => a + r.sims[k].wpath[i], 0) / m.idx.length * 100),
    line: { color: DD_COL[k], width: 1.5, shape: 'spline', smoothing: 0.3, dash: _ddIsKeep(k) ? 'dash' : 'solid' }, opacity: 0.9,
    hovertemplate: `${L[k]}<br>%{x|%Y-%m}<br>${_L('그달 평균 위험자산', 'risk asset, month average')} %{y:.0f}%<extra></extra>` }));
  const lay = baseLayout('', _L('위험자산 비중 %', 'Risk-asset weight %'));
  lay.height = 280; lay.yaxis = Object.assign({}, lay.yaxis || {}, { range: [0, 105] });
  lay.legend = Object.assign({}, lay.legend || {}, { orientation: 'h', y: -0.25 });
  Plotly.react('dd-weight', traces, lay, PLOTCFG);
}

// ---------------------------------------------------------------------------
// 적립식 시뮬레이터 ③ 이평 필터 전환 — QLD·TQQQ 를 적립하되 QQQ 가 N일선 아래면 QQQ/현금으로 갈아탄다.
// 이 서브탭만 **매도·수수료·양도세**가 있다. 그래서 모든 금액을 세후 청산가치(오늘 전부 팔아 원화로
// 찾으면 손에 쥐는 돈)로 비교한다 — 그냥 보유도 마지막 청산 때 세금을 낸다(과세 '이연'일 뿐 면제가 아니다).
// 계산 정본은 src/strategies/us/dca_switch.py 이고 web/dca.js(switchSimulate·compareSwitch·
// rollingSwitch)가 미러한다 — 패리티 테스트가 강제한다. 데이터는 dca.json 공유(① ② 와 같은 마스터 축).
// ---------------------------------------------------------------------------
const SW_COL = { hold_risk: '#dc2626', hold_safe: '#9ca3af', all: '#2563eb', new: '#16a34a' };
// 비용 입력칸: [키, 화면 배율(%면 100), 소수 자리]
const SW_COST_FIELDS = [['commission', 100, 3], ['slippage', 100, 3], ['sec_fee', 100, 5], ['fx_spread', 100, 3],
  ['cgt_rate', 100, 1], ['exemption_krw', 1, 0], ['interest_tax', 100, 1]];

function enterSwitchDca(d) {
  setToolsMode(true, 'dca_switch');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  const prev = state.sw && state.sw.d === d ? state.sw : null;   // 서브탭을 오가도 고른 조건은 유지
  state.sw = prev || {
    d, ccy: _defCcy(d.defaults && d.defaults.currency), source: 'real', price: 'real',
    risk: 'qld', safe: 'asset', window: 200, band: 0, harvest: 'off', period: 'max', start: null, end: null,
    rollYears: 10, costs: Object.assign({}, DCASIM.SWITCH_COSTS), _sig: {}, _roll: new Map(), _q: null,
  };
  document.getElementById('meta').textContent =
    `적립식 시뮬레이터 · 이평 필터 전환(세후) · 생성일 ${d.generated_at || '-'}`;
  _swSyncToggles();
  _swSyncAmountUnit(!prev);
  _swFillCosts();
  _swBuildPeriods();
  if (prev) _swClampRange(); else _swApplyPreset(state.sw.period);

  if (!state._swWired) {
    const tg = (id, field, after) => document.getElementById(id).addEventListener('click', e => {
      const b = e.target.closest('button[data-' + field + ']'); if (!b) return;
      const v = b.dataset[field];
      state.sw[field] = field === 'window' || field === 'years' || field === 'band' ? +v : v;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      after && after();
    });
    const rebuild = () => {
      _swBuildPeriods();
      if (state.sw.period) _swApplyPreset(state.sw.period); else _swClampRange();
      _swFull();
    };
    tg('sw-ccy', 'ccy', () => { _swSyncAmountUnit(true); _swFull(); });
    tg('sw-source', 'source', rebuild);
    tg('sw-price', 'price', _swFull);
    tg('sw-risk', 'risk', rebuild);
    tg('sw-safe', 'safe', rebuild);
    tg('sw-window', 'window', rebuild);
    tg('sw-band', 'band', rebuild);
    tg('sw-harvest', 'harvest', _swFull);
    document.getElementById('sw-roll-years').addEventListener('click', e => {
      const b = e.target.closest('button[data-years]'); if (!b) return;
      state.sw.rollYears = +b.dataset.years;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      _swRenderRoll();
    });
    let t;
    _attachComma('sw-amount', () => { clearTimeout(t); t = setTimeout(_swFull, 260); });
    _attachComma('sw-c-exemption_krw', () => { clearTimeout(t); t = setTimeout(() => { _swReadCosts(); _swFull(); }, 260); });
    SW_COST_FIELDS.forEach(([k]) => {
      if (k === 'exemption_krw') return;
      document.getElementById('sw-c-' + k).addEventListener('change', () => { _swReadCosts(); _swFull(); });
    });
    document.getElementById('sw-c-reset').addEventListener('click', () => {
      state.sw.costs = Object.assign({}, DCASIM.SWITCH_COSTS); _swFillCosts(); _swFull();
    });
    document.getElementById('sw-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _swApplyPreset(b.dataset.period); _swFull();
    });
    ['sw-start', 'sw-end'].forEach(id => document.getElementById(id).addEventListener('change', () => {
      const sp = _swSpan(); if (!sp) return;
      const sv = document.getElementById('sw-start').value, ev = document.getElementById('sw-end').value;
      state.sw.start = (sv && sv >= sp[0] && sv <= sp[1]) ? sv : sp[0];
      state.sw.end = (ev && ev >= sp[0] && ev <= sp[1]) ? ev : sp[1];
      if (state.sw.start >= state.sw.end) { state.sw.start = sp[0]; state.sw.end = sp[1]; }
      state.sw.period = null;
      _swSyncPeriodUI(); _swFull();
    }));
    state._swWired = true;
  }
  _swFull();
}

function _swSyncToggles() {
  const s = state.sw;
  [['sw-ccy', 'ccy'], ['sw-source', 'source'], ['sw-price', 'price'], ['sw-risk', 'risk'], ['sw-safe', 'safe'],
    ['sw-window', 'window'], ['sw-band', 'band'], ['sw-harvest', 'harvest'], ['sw-roll-years', 'years']].forEach(([id, f]) => {
    const v = String(f === 'years' ? s.rollYears : s[f]);
    document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset[f] === v));
  });
}
function _swCcy() { return state.sw.ccy === 'usd' ? 'usd' : 'krw'; }
function _swMoney(v) { return _moneyCompact(v, _swCcy()); }
function _swSyncAmountUnit(resetValue) {
  const usd = _swCcy() === 'usd';
  document.getElementById('sw-amount-unit').textContent = usd ? '달러' : '원';
  if (!resetValue) return;
  const df = state.sw.d.defaults || {};
  document.getElementById('sw-amount').value = (usd ? (df.monthly_usd || 1000) : (df.monthly_krw || 1000000)).toLocaleString('en-US');
}
function _swMonthly() {
  const v = parseFloat(String(document.getElementById('sw-amount').value).replace(/,/g, ''));
  return (isNaN(v) || v <= 0) ? (_swCcy() === 'usd' ? 1000 : 1000000) : v;
}
function _swFillCosts() {
  const c = state.sw.costs;
  SW_COST_FIELDS.forEach(([k, mul, dp]) => {
    const el = document.getElementById('sw-c-' + k);
    const v = c[k] * mul;
    el.value = k === 'exemption_krw' ? Math.round(v).toLocaleString('en-US') : +v.toFixed(dp);
  });
  _swCostsSummary();
}
function _swReadCosts() {
  const c = state.sw.costs;
  SW_COST_FIELDS.forEach(([k, mul]) => {
    const raw = String(document.getElementById('sw-c-' + k).value).replace(/,/g, '');
    const v = parseFloat(raw);
    if (isFinite(v) && v >= 0) c[k] = v / mul;
  });
  _swCostsSummary();
}
function _swCostsSummary() {
  const c = state.sw.costs, p = x => +(x * 100).toFixed(4) + '%';
  document.getElementById('sw-costs-sum').textContent = _L(
    `— 수수료 ${p(c.commission)} · 슬리피지 ${p(c.slippage)} · 환전 ${p(c.fx_spread)} · 양도세 ${p(c.cgt_rate)}` +
    ` (공제 ${_krwCompact(c.exemption_krw)}/년)`,
    `— commission ${p(c.commission)} · slippage ${p(c.slippage)} · FX ${p(c.fx_spread)} · capital-gains tax ${p(c.cgt_rate)}` +
    ` (allowance ${_krwCompact(c.exemption_krw)}/yr)`);
}
function _swAsset(key) { return state.sw.d.assets.find(a => a.key === key); }
function _swStartIdx(a) { return state.sw.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
/** QQQ 신호용 가격(마스터 축) — 데이터 소스 토글과 무관하게 **가장 긴 이력**(지수 연결)으로 만든다. */
function _swQ() {
  const s = state.sw;
  if (s._q) return s._q;
  const d = s.d, q = _swAsset('qqq'), n = d.dates.length;
  const lo = q.hist_start_idx;
  const ar = DCASIM.assetReturns(d, q, lo, n - 1, 'mixed').ret;
  const full = new Float64Array(n);
  full.set(ar, lo);
  s._q = { lo, price: DCASIM.priceFromReturns(full, lo) };
  return s._q;
}
function _swSignal(w, band) {
  const s = state.sw;
  w = w == null ? s.window : w;
  band = band == null ? (s.band || 0) : band;
  const key = w + '|' + band;
  // band>0 은 삼값 신호(1/0/NaN=직전 유지 — 히스테리시스), band=0 은 기존 이진 신호가 정본.
  if (!s._sig[key]) s._sig[key] = band > 0 ? DCASIM.maBandSignal(_swQ().price, w, band) : DCASIM.maSignal(_swQ().price, w);
  return s._sig[key];
}
/** '200일선±3%' 같은 신호 라벨 — verdict·차트 제목 공용. */
function _swSigLabel() {
  const s = state.sw;
  return _L(`${s.window}일선`, `${s.window}-day MA`) + (s.band ? `±${(s.band * 100).toFixed(0)}%` : '');
}
/** 가용 [시작, 종료] — 적립 종목 · (QQQ로 전환 시) QQQ · 신호 판정 가능일 중 가장 늦은 날부터. */
function _swSpan() {
  const s = state.sw, d = s.d, n = d.dates.length;
  const r = _swAsset(s.risk), q = _swAsset('qqq');
  if (!r || !q) return null;
  const on = _swSignal();
  let sigLo = 0; while (sigLo < n && isNaN(on[sigLo])) sigLo++;
  const lo = Math.max(_swStartIdx(r), s.safe === 'asset' ? _swStartIdx(q) : 0, sigLo);
  if (lo >= n - 260) return null;
  return [d.dates[lo], d.dates[n - 1]];
}
function _swBuildPeriods() {
  const d = state.sw.d, sp = _swSpan(), el = document.getElementById('sw-period');
  if (!sp) { el.innerHTML = ''; return; }
  el.innerHTML = (d.presets || []).map(p => {
    const st = _vxPresetStart(p, sp);
    if (!st || st >= sp[1]) return '';
    return `<button type="button" data-period="${p.key}"${p.key === state.sw.period ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
}
function _swApplyPreset(key) {
  const d = state.sw.d, sp = _swSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const st = p ? _vxPresetStart(p, sp) : null;
  state.sw.period = (p && st) ? key : 'max';
  state.sw.start = st || sp[0];
  state.sw.end = sp[1];
  _swSyncPeriodUI();
}
function _swClampRange() {
  const sp = _swSpan(); if (!sp) return;
  if (!state.sw.start || state.sw.start < sp[0]) state.sw.start = sp[0];
  if (!state.sw.end || state.sw.end > sp[1]) state.sw.end = sp[1];
  _swSyncPeriodUI();
}
function _swSyncPeriodUI() {
  document.querySelectorAll('#sw-period button').forEach(b =>
    b.classList.toggle('active', b.dataset.period === state.sw.period));
  document.getElementById('sw-start').value = state.sw.start || '';
  document.getElementById('sw-end').value = state.sw.end || '';
  const sp = _swSpan();
  document.getElementById('sw-range').textContent = sp
    ? _L(`가용: ${sp[0]} ~ ${sp[1]} (적립 종목 상장 · QQQ ${_swSigLabel()} 판정 가능일 이후)`,
      `Available: ${sp[0]} ~ ${sp[1]} (after the DCA asset’s listing and once QQQ’s ${_swSigLabel()} can be judged)`) : '';
}
function _swScale() {
  if (state.sw.price === 'nominal') return null;
  const d = state.sw.d, cpi = _swCcy() === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (cpi && cpi.length) ? cpi : null;
}
function _swLabels() {
  const s = state.sw, rk = _dcaTicker(_swAsset(s.risk)), safeTxt = s.safe === 'cash' ? _L('달러 현금', 'USD cash') : 'QQQ';
  if (IS_EN) return {
    hold_risk: `${rk} plain hold`,
    hold_safe: s.safe === 'cash' ? 'Cash-only DCA' : 'QQQ plain hold',
    all: `Filter · switch all (${rk}↔${safeTxt})`,
    new: `Filter · new money only (${rk}/${safeTxt})`,
  };
  return {
    hold_risk: `${rk} 그냥 보유`,
    hold_safe: s.safe === 'cash' ? '현금만 적립' : 'QQQ 그냥 보유',
    all: `필터 · 전량 전환(${rk}↔${safeTxt})`,
    new: `필터 · 신규분만(${rk}/${safeTxt})`,
  };
}
function _swOpts(lo, costs) {
  const s = state.sw;
  return { offset: lo, safe: s.safe, rf: s.d.rf, krw: _swCcy() === 'krw', costs: costs || s.costs,
    scale: _swScale(), harvest: s.harvest === 'on', dpy: s.d.dpy };
}
/** 선택 구간의 4파전 + 비용·세금 0 가정 4파전(세후 대비 '무엇이 빠졌나' 분해용). */
function _swRun() {
  const s = state.sw, d = s.d, sp = _swSpan();
  const rng = DCASIM.sliceRange(d.dates, s.start, s.end);
  if (!rng || !sp) return null;
  const spLo = d.dates.indexOf(sp[0]);
  const lo = Math.max(rng[0], spLo), hi = rng[1];
  if (hi - lo < 40) return null;
  const monthly = _swMonthly();
  const rR = DCASIM.assetReturns(d, _swAsset(s.risk), lo, hi, s.source).ret;
  const rS = DCASIM.assetReturns(d, _swAsset('qqq'), lo, hi, s.source).ret;
  const buy = DCASIM.monthFirstIndices(d.dates, lo, hi);
  const on = _swSignal();
  const cmp = DCASIM.compareSwitch(d.dates, rR, rS, d.fx, buy, monthly, on, _swOpts(lo));
  const zero = { commission: 0, slippage: 0, sec_fee: 0, fx_spread: 0, cgt_rate: 0, interest_tax: 0 };
  const gross = DCASIM.compareSwitch(d.dates, rR, rS, d.fx, buy, monthly, on, _swOpts(lo, Object.assign({}, s.costs, zero)));
  return Object.assign({ lo, hi, buy, on, monthly, gross }, cmp);
}

function _swFull() {
  if (!state.sw) return;
  const r = _swRun();
  if (!r) { setStatus(_L('선택한 조합·기간에 데이터가 부족합니다.', 'Not enough data for the selected combination and period.'), true); return; }
  setStatus('');
  state.sw._last = r;
  _swRenderCards(r);
  _swRenderEquity(r);
  _swRenderSignal(r);
  _swRenderTable(r);
  _swRenderTax(r);
  // 롤링은 창 수백 개 × 4파전이라 무겁다 — 위 패널을 먼저 그린 뒤 다음 틱에 계산한다.
  clearTimeout(state.sw._rollT);
  state.sw._rollT = setTimeout(_swRenderRoll, 0);
}

function _swRatio(a, b) { return (a && b && b.final > 0) ? a.final / b.final : NaN; }
function _swRenderCards(r) {
  const m = r.metrics, L = _swLabels();
  const card = (l, v, s) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${s || ''}</div></div>`;
  const years = Math.max((Date.parse(m.all.end) - Date.parse(m.all.start)) / 31557600000, 1e-9);
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  const rAll = _swRatio(m.all, m.hold_risk), rNew = _swRatio(m.new, m.hold_risk);
  _dcaBest('sw-cards', ['hold_risk', 'all', 'new', 'hold_safe'].filter(k => m[k]).map(k => ({ name: L[k], ...m[k] })),
    { money: _swMoney, aftertax: true, scope: _L('그냥 보유 vs 이평 필터 전환', 'plain hold vs MA-filter switch') });
  document.getElementById('sw-cards').innerHTML =
    ['hold_risk', 'all', 'new', 'hold_safe'].map(k =>
      card(_esc(L[k]), _swMoney(m[k].final), `${_L('세후', 'after-tax')} XIRR ${xr(m[k].xirr)} · MDD ${fmtPct(m[k].mdd)}`)).join('') +
    card(_L('전량 전환 ÷ 그냥 보유', 'Switch all ÷ plain hold'), _vxVs(rAll), rAll > 1 ? _L('세후 기준 필터 승', 'filter wins after tax') : _L('세후 기준 그냥 보유 승', 'plain hold wins after tax')) +
    card(_L('신규분만 ÷ 그냥 보유', 'New money only ÷ plain hold'), _vxVs(rNew), _L('매도 없음 — 과세 이벤트 없음', 'no sales — no taxable events')) +
    card(_L('전환 횟수', 'Switches'), `${m.all.switches}${_L('회', '')}`,
      _L(`연 ${(m.all.switches / years).toFixed(1)}회 · ${_dcaTicker(_swAsset(state.sw.risk))} 보유 ${fmtPct(m.all.riskShare)}의 날`,
        `${(m.all.switches / years).toFixed(1)} a year · holding ${_dcaTicker(_swAsset(state.sw.risk))} on ${fmtPct(m.all.riskShare)} of days`)) +
    card(_L('세금+비용 (전량 전환)', 'Tax + costs (switch all)'), _swMoney(m.all.taxTotal + m.all.fees),
      _L(`그냥 보유는 ${_swMoney(m.hold_risk.taxTotal + m.hold_risk.fees)} · 총 납입 ${_swMoney(m.all.totalCost)}`,
        `plain hold ${_swMoney(m.hold_risk.taxTotal + m.hold_risk.fees)} · total contributed ${_swMoney(m.all.totalCost)}`));

  const vb = document.getElementById('sw-verdict');
  const pc = g => (g >= 0 ? '+' : '') + (g * 100).toFixed(1) + '%';
  const gain = rAll - 1, tie = Math.abs(gain) < 0.02;
  vb.className = 'lab-verdict ' + (tie ? 'verdict-tie' : (gain > 0 ? 'verdict-win' : 'verdict-lose'));
  const ddGap = m.all.mdd - m.hold_risk.mdd;
  if (IS_EN) {
    vb.innerHTML =
      `<b>${m.all.start}~${m.all.end}</b> · ${_swMoney(r.monthly)} every month${_swScale() ? ' (inflation-linked)' : ''} — ` +
      `the QQQ ${_swSigLabel()} filter (switch all) is <b>${pc(gain)}</b> after tax vs ${_esc(L.hold_risk)}, ` +
      `and value MDD goes <b>${fmtPct(m.hold_risk.mdd)} → ${fmtPct(m.all.mdd)}</b>` +
      `<div class="lab-verdict-sub">` +
      (tie ? 'The after-tax gap is under 2% — effectively a tie. ' : '') +
      `Switch-all changed sides ${m.all.switches} times — fees and FX cost <b>${_swMoney(m.all.fees)}</b>, capital-gains tax paid along the way ` +
      `<b>${_swMoney(m.all.taxPaid)}</b> (plain hold ${_swMoney(m.hold_risk.taxPaid)}), and the extra tax due if liquidated on the end date ` +
      `<b>${_swMoney(m.all.taxTerminal)}</b> (plain hold <b>${_swMoney(m.hold_risk.taxTerminal)}</b>). ` +
      (ddGap > 0.05 ? `The return gap above is the price of cutting the drawdown by ${(ddGap * 100).toFixed(0)}%p — what you bought is not return but <b>being able to bear it</b>. ` : '') +
      `This is the conclusion for one period, so be sure to also check <b>Rolling start dates</b> at the bottom.</div>`;
    return;
  }
  vb.innerHTML =
    `<b>${m.all.start}~${m.all.end}</b> · 매달 ${_swMoney(r.monthly)}${_swScale() ? '(물가 연동)' : ''} — ` +
    `QQQ ${_swSigLabel()} 필터(전량 전환)는 ${L.hold_risk} 대비 세후 <b>${pc(gain)}</b>, ` +
    `평가액 MDD는 <b>${fmtPct(m.hold_risk.mdd)} → ${fmtPct(m.all.mdd)}</b>` +
    `<div class="lab-verdict-sub">` +
    (tie ? '세후 차이 2% 미만 — 사실상 무승부입니다. ' : '') +
    `전량 전환은 ${m.all.switches}번 갈아탔습니다 — 수수료·환전 비용은 <b>${_swMoney(m.all.fees)}</b>, 중간에 낸 양도세는 ` +
    `<b>${_swMoney(m.all.taxPaid)}</b>(그냥 보유는 ${_swMoney(m.hold_risk.taxPaid)}), 종료일에 청산하면 더 낼 양도세는 ` +
    `<b>${_swMoney(m.all.taxTerminal)}</b>(그냥 보유는 <b>${_swMoney(m.hold_risk.taxTerminal)}</b>)입니다. ` +
    (ddGap > 0.05 ? `낙폭을 ${(ddGap * 100).toFixed(0)}%p 줄인 대가가 위 수익률 차이입니다 — 수익이 아니라 <b>견딜 수 있는가</b>를 산 셈입니다. ` : '') +
    `한 구간의 결론이니 맨 아래 <b>시작 시점 롤링</b>을 꼭 같이 보세요.</div>`;
}

function _swRenderEquity(r) {
  const d = state.sw.d, L = _swLabels(), ccy = _swCcy();
  const hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200), x = idx.map(i => d.dates[r.lo + i]);
  const traces = [{
    type: 'scatter', mode: 'lines', name: _L('납입 누계(원금)', 'Cumulative contributions (principal)'), x, y: idx.map(i => r.sims.hold_risk.cost[i]),
    line: { width: 1.4, color: DCA_COL.cost, dash: 'dot' }, hovertemplate: hov + `<extra>${_L('납입 누계', 'Contributed')}</extra>`,
  }];
  ['hold_risk', 'all', 'new', 'hold_safe'].forEach(k => traces.push({
    type: 'scatter', mode: 'lines', name: L[k], x, y: idx.map(i => r.sims[k].liq[i]),
    line: { width: k === 'all' ? 2.2 : 1.6, color: SW_COL[k], dash: k === 'hold_safe' ? 'dash' : 'solid' },
    hovertemplate: hov + '<extra>' + L[k] + '</extra>',
  }));
  const layout = baseLayout(_L('세후 청산가치 — 오늘 전부 팔아 원화로 찾으면', 'After-tax liquidation value — if you sold everything today and withdrew in KRW'),
    ccy === 'usd' ? _L('세후 청산가치 ($, 로그축)', 'After-tax liquidation value ($, log axis)') : _L('세후 청산가치 (원, 로그축)', 'After-tax liquidation value (₩, log axis)'));
  layout.yaxis.type = 'log';
  const rg = _dcaLogRange([].concat(...traces.map(t => t.y)), ccy);
  if (rg) {
    layout.yaxis.range = [Math.log10(rg.lo), Math.log10(rg.hi * 1.3)];
    const tk = _dcaMoneyTicks(rg.lo, rg.hi, ccy);
    if (tk) Object.assign(layout.yaxis, tk);
  }
  Plotly.react('sw-equity', traces, layout, PLOTCFG);
  if (IS_EN) {
    document.getElementById('sw-equity-note').innerHTML =
      `The curves are <b>after-tax liquidation value</b> — each day it subtracts the selling costs, FX costs and capital-gains tax (unpaid prior-year amount + ` +
      `this year’s realized and unrealized gains) you would owe “if you sold everything today”, so <b>even plain hold, which defers tax, is drawn with tax removed</b>. ` +
      `The small jump in the curves at the start of each year is because the allowance (${_krwCompact(state.sw.costs.exemption_krw)} a year) renews every year.`;
    return;
  }
  document.getElementById('sw-equity-note').innerHTML =
    `곡선은 <b>세후 청산가치</b>입니다 — 매일 "오늘 전부 팔면" 내야 할 매도 비용·환전 비용·양도세(미납 전년도분 + ` +
    `올해 실현·미실현 이익분)를 뺀 금액이라, <b>과세를 미루는 그냥 보유도 세금이 빠진 채</b> 그려집니다. ` +
    `연초에 곡선이 살짝 튀는 것은 공제(연 ${_krwCompact(state.sw.costs.exemption_krw)})가 해마다 새로 생기기 때문입니다.`;
}

function _swRenderSignal(r) {
  const d = state.sw.d, w = state.sw.window, q = _swQ();
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200);
  // 표시용 SMA(엔진 판정과 같은 창) — 엔진은 전일까지로 판정하므로 이 선과 하루 어긋나 보일 수 있다.
  const sma = new Float64Array(d.dates.length).fill(NaN);
  let run = 0, valid = 0;
  for (let j = 0; j < q.price.length; j++) {
    if (q.price[j] > 0) { run += q.price[j]; valid++; }
    if (j - w >= 0 && q.price[j - w] > 0) { run -= q.price[j - w]; valid--; }
    if (valid === w) sma[j] = run / w;
  }
  const base = q.price[r.lo] || 1;
  const x = idx.map(i => d.dates[r.lo + i]);
  const band = state.sw.band || 0;
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L('QQQ(구간 시작=1)', 'QQQ (period start = 1)'), x, y: idx.map(i => q.price[r.lo + i] / base),
      line: { width: 1.5, color: cssVar('--accent') || '#2563eb' }, hovertemplate: '%{y:.2f}<extra>QQQ</extra>' },
    { type: 'scatter', mode: 'lines', name: _L(`${w}일선`, `${w}-day MA`), x, y: idx.map(i => sma[r.lo + i] / base),
      line: { width: 1.3, color: '#ea580c', dash: 'dot' }, hovertemplate: `%{y:.2f}<extra>${_L('이평', 'MA')}</extra>` },
  ];
  if (band > 0) {
    // 엔벨로프 상·하한 — 이 사이(밴드 안)에서는 직전 상태를 유지한다(히스테리시스)
    traces.push({ type: 'scatter', mode: 'lines', name: `${_L('밴드', 'Band')} ±${(band * 100).toFixed(0)}%`,
      x, y: idx.map(i => sma[r.lo + i] * (1 + band) / base),
      line: { width: 0.9, color: '#ea580c', dash: 'dash' }, opacity: 0.6, hovertemplate: `%{y:.2f}<extra>${_L('상단', 'Upper')}</extra>` });
    traces.push({ type: 'scatter', mode: 'lines', name: '', showlegend: false,
      x, y: idx.map(i => sma[r.lo + i] * (1 - band) / base),
      line: { width: 0.9, color: '#ea580c', dash: 'dash' }, opacity: 0.6, hovertemplate: `%{y:.2f}<extra>${_L('하단', 'Lower')}</extra>` });
  }
  // 판정이 '안전'이었던 달(매수일 → 다음 매수일)을 음영으로. 연속된 달은 하나로 합친다.
  // 밴드 신호는 삼값(1/0/NaN=유지)이라 **엔진과 같은 히스테리시스**로 상태를 풀어 그린다.
  const shapes = [];
  let offMonths = 0, segStart = null, cur = 1;
  r.buy.forEach((b, k) => {
    const v = r.on[b];
    if (v === 0) cur = 0; else if (v === 1) cur = 1;
    const off = cur === 0, next = k + 1 < r.buy.length ? d.dates[r.buy[k + 1]] : d.dates[r.hi];
    if (off) { offMonths++; if (segStart == null) segStart = d.dates[b]; }
    if (segStart != null && (!off || k + 1 === r.buy.length)) {
      shapes.push({ type: 'rect', xref: 'x', yref: 'paper', x0: segStart, x1: off ? next : d.dates[b], y0: 0, y1: 1,
        fillcolor: 'rgba(220,38,38,0.12)', line: { width: 0 }, layer: 'below' });
      segStart = null;
    }
  });
  const layout = baseLayout(_L(`QQQ vs ${_swSigLabel()} — 붉은 음영 = 그달 판정이 '안전'`, `QQQ vs ${_swSigLabel()} — red shading = that month’s call was “safe”`), _L('QQQ (로그축)', 'QQQ (log axis)'));
  layout.yaxis.type = 'log';
  layout.shapes = shapes;
  layout.height = 300;
  Plotly.react('sw-signal', traces, layout, PLOTCFG);
  document.getElementById('sw-signal-sub').textContent =
    _L(`(${r.buy.length}개월 중 ${offMonths}개월 '안전' · 판정은 매달 첫 거래일에 전일 종가로)`,
      `(${offMonths} of ${r.buy.length} months “safe” · called on each month’s first trading day from the previous close)`);
}

function _swRenderTable(r) {
  const m = r.metrics, g = r.gross.metrics, L = _swLabels();
  const xr = x => (isFinite(x) ? (x * 100).toFixed(2) + '%' : '—');
  const head = IS_EN
    ? ['Strategy', 'With zero costs and tax', 'Fees · FX', 'Capital-gains tax (paid along the way)', 'Capital-gains tax (at liquidation)', 'After-tax liquidation value',
      'After tax ÷ zero cost', 'Pre-tax XIRR', 'After-tax XIRR', 'Value MDD', 'Longest below principal', 'Switches', 'Sales', 'Allowance used']
    : ['전략', '비용·세금 0이었다면', '수수료·환전', '양도세(중간 납부)', '양도세(청산 시)', '세후 청산가치',
      '세후 ÷ 비용0', '세전 XIRR', '세후 XIRR', '평가액 MDD', '원금 하회 최장', '전환', '매도 건수', '공제 활용'];
  const rows = ['hold_risk', 'all', 'new', 'hold_safe'].map(k => {
    const x = m[k], z = g[k];
    const cells = [
      `<span class="sw-dot" style="background:${SW_COL[k]}"></span>${_esc(L[k])}`,
      _swMoney(z.final), _swMoney(x.fees), _swMoney(x.taxPaid), _swMoney(x.taxTerminal),
      `<b>${_swMoney(x.final)}</b>`, fmtPct(x.final / z.final - 1), xr(x.xirrPre), `<b>${xr(x.xirr)}</b>`,
      fmtPct(x.mdd), `${(x.underDays / 252).toFixed(1)}${_L('년', ' yrs')}`, `${x.switches}${_L('회', '')}`, `${x.sells}${_L('건', '')}`, _krwCompact(x.exUsed),
    ];
    return '<tr>' + cells.map((c, i) => `<td data-label="${head[i]}"${i === 0 ? ' class="name"' : ''}>${c}</td>`).join('') + '</tr>';
  }).join('');
  document.getElementById('sw-table').innerHTML =
    `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;
  const yrs = Math.max(1, Math.round((Date.parse(m.all.end) - Date.parse(m.all.start)) / 31557600000));
  if (IS_EN) {
    document.getElementById('sw-table-note').innerHTML =
      `“With zero costs and tax” runs the same signal and the same trades <b>without fees, FX or tax</b>, and “After tax ÷ zero cost” is ` +
      `the share that leaked out. “Pre-tax XIRR” is based on the value before liquidation (interim tax already paid is excluded), “After-tax XIRR” ` +
      `on the amount after selling everything on the end date and paying the tax. “Allowance used” is the total of the ${_krwCompact(state.sw.costs.exemption_krw)} annual ` +
      `allowance actually used over about ${yrs} years — plain hold can only use it once, in the last year` +
      (state.sw.harvest === 'on' ? ' (allowance reset is on, so it is used every year)' : ' (turn on <b>Allowance reset</b> above to use it every year)') + '.';
    return;
  }
  document.getElementById('sw-table-note').innerHTML =
    `'비용·세금 0이었다면'은 같은 신호·같은 매매를 <b>수수료·환전·세금 없이</b> 돌린 값이고, '세후 ÷ 비용0'이 ` +
    `그중 빠져나간 몫입니다. '세전 XIRR'은 청산 전 평가액 기준(이미 낸 중간 납부 세금은 빠져 있음), '세후 XIRR'은 ` +
    `종료일에 전부 팔고 세금까지 낸 금액 기준입니다. '공제 활용'은 약 ${yrs}년 동안 연 ${_krwCompact(state.sw.costs.exemption_krw)} ` +
    `공제를 실제로 쓴 합계 — 그냥 보유는 마지막 해 한 번밖에 못 씁니다` +
    (state.sw.harvest === 'on' ? ' (공제 리셋이 켜져 있어 해마다 씁니다)' : ' (위의 <b>공제 리셋</b>을 켜면 해마다 씁니다)') + '.';
}

function _swRenderTax(r) {
  const L = _swLabels();
  const traces = ['hold_risk', 'all', 'new', 'hold_safe'].map(k => {
    const ys = r.sims[k].byYear;
    return { type: 'bar', name: L[k], x: ys.map(y => (y.terminal ? `${y.year}*` : String(y.year))),
      // 축은 억원(Plotly 기본 SI 접두사 '2.5B' 대신), 호버는 원 단위 그대로.
      y: ys.map(y => y.tax / (IS_EN ? 1e6 : 1e8)), customdata: ys.map(y => y.tax), marker: { color: SW_COL[k] },
      hovertemplate: _L('%{customdata:,.0f}원', '₩%{customdata:,.0f}') + '<extra>' + L[k] + '</extra>' };
  });
  const layout = baseLayout(_L('연도별 양도세 (원화 · *=종료일 가상 청산)', 'Capital-gains tax by year (KRW · * = hypothetical liquidation on the end date)'),
    _L('세액 (억원)', 'Tax (₩ millions)'));
  layout.xaxis = Object.assign({}, layout.xaxis, { type: 'category' });
  layout.barmode = 'group';
  layout.height = 300;
  Plotly.react('sw-tax', traces, layout, PLOTCFG);
}

function _swRenderRoll() {
  const s = state.sw; if (!s) return;
  const d = s.d, sp = _swSpan(); if (!sp) return;
  const lo = d.dates.indexOf(sp[0]), hi = d.dates.length - 1;
  const monthly = _swMonthly(), years = s.rollYears;
  const key = JSON.stringify([s.risk, s.safe, s.window, s.band, s.source, s.price, s.ccy, s.harvest, years, monthly, s.costs]);
  let rows = s._roll.get(key);
  if (!rows) {
    const rR = DCASIM.assetReturns(d, _swAsset(s.risk), lo, hi, s.source).ret;
    const rS = DCASIM.assetReturns(d, _swAsset('qqq'), lo, hi, s.source).ret;
    const o = _swOpts(lo); delete o.offset;
    rows = DCASIM.rollingSwitch(d.dates, rR, rS, d.fx, lo, hi, _swSignal(), years, monthly, o);
    s._roll.set(key, rows);
  }
  const cards = document.getElementById('sw-roll-cards'), vb = document.getElementById('sw-roll-verdict');
  if (!rows.length) {
    cards.innerHTML = ''; Plotly.purge('sw-roll');
    vb.className = 'lab-verdict verdict-tie';
    vb.textContent = _L(`가용 이력(${sp[0]}~)이 ${years}년 창을 하나도 채우지 못합니다 — 창 길이를 줄이거나 '합성 확장 포함'을 켜 보세요.`,
      `The available history (${sp[0]}~) cannot fill a single ${years}-yr window — shorten the window or turn on “Incl. synthetic extension”.`);
    return;
  }
  const sum = DCASIM.rollingSwitchSummary(rows), L = _swLabels();
  const card = (l, v, sub) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  const q = o => o ? `${_L('중앙값', 'median')} ${_vxVs(o.p50)} · p10~p90 ${_vxVs(o.p10)} ~ ${_vxVs(o.p90)}` : '';
  const VS = _L(' ÷ 그냥 보유', ' ÷ plain hold'), X = _L('배', '×');
  cards.innerHTML =
    card(_L('창 수', 'Windows'), `${sum.n}${_L('개', '')}`, _L(`${years}년 창 · 시작 ${rows[0].start} ~ ${rows[rows.length - 1].start}`, `${years}-yr windows · starts ${rows[0].start} ~ ${rows[rows.length - 1].start}`)) +
    card(_L('전량 전환 승률', 'Switch-all win rate'), fmtPct(sum.all_vs_risk.win_rate).replace(/\.\d+%/, '%'), q(sum.all_vs_risk)) +
    card(_L('신규분만 승률', 'New-money-only win rate'), fmtPct(sum.new_vs_risk.win_rate).replace(/\.\d+%/, '%'), q(sum.new_vs_risk)) +
    card(`${_esc(L.hold_safe)} ${_L('승률', 'win rate')}`, fmtPct(sum.safe_vs_risk.win_rate).replace(/\.\d+%/, '%'), q(sum.safe_vs_risk));
  const x = rows.map(r => r.start);
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L('전량 전환', 'Switch all') + VS, x, y: rows.map(r => r.all_vs_risk),
      line: { width: 2, color: SW_COL.all }, hovertemplate: `%{y:.2f}${X}<extra>${_L('전량 전환', 'Switch all')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('신규분만', 'New money only') + VS, x, y: rows.map(r => r.new_vs_risk),
      line: { width: 1.6, color: SW_COL.new }, hovertemplate: `%{y:.2f}${X}<extra>${_L('신규분만', 'New money only')}</extra>` },
    { type: 'scatter', mode: 'lines', name: `${L.hold_safe}${VS}`, x, y: rows.map(r => r.safe_vs_risk),
      line: { width: 1.3, color: SW_COL.hold_safe, dash: 'dash' }, hovertemplate: `%{y:.2f}${X}<extra>${_L('안전자산', 'Safe asset')}</extra>` },
  ];
  const layout = baseLayout(`시작 월별 세후 성과비 (${years}년 적립 · 1.0 위 = 필터 승)`, `÷ ${L.hold_risk} ${_L('(로그축)', '(log axis)')}`);
  layout.yaxis.type = 'log';
  layout.xaxis.title = { text: _L('창 시작 월', 'Window start month'), font: { color: cssVar('--chart-muted') } };
  layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 1, y1: 1, line: { color: cssVar('--chart-muted'), width: 1, dash: 'dash' } }];
  Plotly.react('sw-roll', traces, layout, PLOTCFG);
  const w = sum.all_vs_risk.win_rate;
  vb.className = 'lab-verdict ' + (Math.abs(w - 0.5) < 0.1 ? 'verdict-tie' : (w > 0.5 ? 'verdict-win' : 'verdict-lose'));
  if (IS_EN) {
    vb.innerHTML = `Of ${sum.n} ${years}-yr DCA windows, switch-all beat plain hold after tax in <b>${Math.round(w * sum.n)} (${(w * 100).toFixed(0)}%)</b>` +
      `<div class="lab-verdict-sub">If the winning and losing windows <b>cluster by era</b> (e.g. only windows containing the dot-com crash or the financial crisis win), that is not a general edge of the rule but ` +
      `a result that hangs on <b>a few events</b>. Changing the monthly amount (${_swMoney(monthly)}) changes the weight of the allowance, so this distribution moves too.</div>`;
    return;
  }
  vb.innerHTML = `${years}년 적립 창 ${sum.n}개 중 전량 전환이 그냥 보유를 세후로 이긴 창은 <b>${Math.round(w * sum.n)}개(${(w * 100).toFixed(0)}%)</b>` +
    `<div class="lab-verdict-sub">이긴 창과 진 창이 <b>시기별로 뭉쳐</b> 있다면(예: 닷컴·금융위기를 품은 창만 승) 그건 규칙의 일반적 우위가 아니라 ` +
    `<b>사건 몇 개</b>에 달린 결과입니다. 매달 적립금(${_swMoney(monthly)})을 바꾸면 공제 비중이 달라져 이 분포도 움직입니다.</div>`;
}

// ---------------------------------------------------------------------------
// 적립식 시뮬레이터 ④ 9-Sig — TQQQ/QLD 잔고를 분기마다 '시그널 라인'(분기 +g% 복리)에 맞춰
// 사고파는 Jason Kelly 식 리밸런싱. 매도·양도세가 있어 ③과 같은 **세후 청산가치**로 비교한다.
// 계산 정본 src/strategies/us/dca_sig.py ↔ web/dca.js sigSimulate/compareSig/rollingSig(패리티 강제).
// 데이터는 dca.json 공유 + 채권 레그는 payload 최상위 bond 배열(AGG ⊕ VBMFX, 1986-12~).
// 비용·세금 가정은 ③과 **한 상태를 공유**한다(_sgCosts — ③에서 고치면 여기에도 적용).
// ---------------------------------------------------------------------------
const SG_COL = { hold_risk: '#dc2626', hold_safe: '#9ca3af', fixed: '#ea580c', sig: '#2563eb' };

function enterSigDca(d) {
  setToolsMode(true, 'dca_sig');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  const prev = state.sg && state.sg.d === d ? state.sg : null;
  state.sg = prev || {
    d, ccy: _defCcy(d.defaults && d.defaults.currency), source: 'real', price: 'real',
    risk: 'tqqq', safe: _sgHasBond(d) ? 'asset' : 'cash', growth: 0.09, down30: 'on', cw: 0.5,
    period: 'max', start: null, end: null, rollYears: 10, _roll: new Map(), _bond: null,
  };
  state.tool = { kind: 'dca_sig', data: d };
  document.getElementById('meta').textContent =
    `적립식 시뮬레이터 · 9-Sig 분기 리밸런싱(세후) · 생성일 ${d.generated_at || '-'}`;
  _sgSyncToggles();
  _sgSyncAmountUnit(!prev);
  _sgSyncBondLock();
  _sgBuildPeriods();
  if (prev) _sgClampRange(); else _sgApplyPreset(state.sg.period);

  if (!state._sgWired) {
    const tg = (id, field, after) => document.getElementById(id).addEventListener('click', e => {
      const b = e.target.closest('button[data-' + field + ']'); if (!b) return;
      if (b.disabled) return;
      const v = b.dataset[field];
      state.sg[field] = (field === 'growth' || field === 'cw' || field === 'years') ? +v : v;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      after && after();
    });
    const rebuild = () => {
      _sgBuildPeriods();
      if (state.sg.period) _sgApplyPreset(state.sg.period); else _sgClampRange();
      _sgFull();
    };
    tg('sg-ccy', 'ccy', () => { _sgSyncAmountUnit(true); _sgFull(); });
    tg('sg-source', 'source', rebuild);
    tg('sg-price', 'price', _sgFull);
    tg('sg-risk', 'risk', rebuild);
    tg('sg-safe', 'safe', rebuild);
    tg('sg-growth', 'growth', _sgFull);
    tg('sg-down30', 'down30', _sgFull);
    tg('sg-cw', 'cw', _sgFull);
    document.getElementById('sg-roll-years').addEventListener('click', e => {
      const b = e.target.closest('button[data-years]'); if (!b) return;
      state.sg.rollYears = +b.dataset.years;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      _sgRenderRoll();
    });
    let t;
    _attachComma('sg-amount', () => { clearTimeout(t); t = setTimeout(_sgFull, 260); });
    document.getElementById('sg-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _sgApplyPreset(b.dataset.period); _sgFull();
    });
    ['sg-start', 'sg-end'].forEach(id => document.getElementById(id).addEventListener('change', () => {
      const sp = _sgSpan(); if (!sp) return;
      const sv = document.getElementById('sg-start').value, ev = document.getElementById('sg-end').value;
      state.sg.start = (sv && sv >= sp[0] && sv <= sp[1]) ? sv : sp[0];
      state.sg.end = (ev && ev >= sp[0] && ev <= sp[1]) ? ev : sp[1];
      if (state.sg.start >= state.sg.end) { state.sg.start = sp[0]; state.sg.end = sp[1]; }
      state.sg.period = null;
      _sgSyncPeriodUI(); _sgFull();
    }));
    state._sgWired = true;
  }
  _sgFull();
}

function _sgHasBond(d) { return !!(d.bond && d.bond.length === d.dates.length); }
function _sgBond() {
  const s = state.sg;
  if (!s._bond && _sgHasBond(s.d)) s._bond = Float64Array.from(s.d.bond);   // rollingSig 가 subarray 를 쓴다
  return s._bond;
}
/** 채권 데이터가 없으면 '종합채권' 버튼을 잠그고 이유를 밝힌다(조용한 폴백 금지). */
function _sgSyncBondLock() {
  const btn = document.querySelector('#sg-safe button[data-safe=asset]');
  if (!btn) return;
  const missing = !_sgHasBond(state.sg.d);
  btn.disabled = missing;
  btn.title = missing ? _L('이 빌드의 dca.json 에 채권(bond) 시리즈가 없습니다 — run_dca.py 를 다시 실행하세요.', 'This build’s dca.json has no bond series — rerun run_dca.py.') : '';
  if (missing && state.sg.safe === 'asset') state.sg.safe = 'cash';
}
function _sgSyncToggles() {
  const s = state.sg;
  [['sg-ccy', 'ccy'], ['sg-source', 'source'], ['sg-price', 'price'], ['sg-risk', 'risk'],
    ['sg-safe', 'safe'], ['sg-down30', 'down30'], ['sg-roll-years', 'years']].forEach(([id, f]) => {
    const v = String(f === 'years' ? s.rollYears : s[f]);
    document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset[f] === v));
  });
  // 숫자 토글은 문자열 비교가 어긋날 수 있어 수치로 판정한다('0.09' vs 0.09)
  document.querySelectorAll('#sg-growth button').forEach(b => b.classList.toggle('active', +b.dataset.growth === s.growth));
  document.querySelectorAll('#sg-cw button').forEach(b => b.classList.toggle('active', +b.dataset.cw === s.cw));
}
function _sgCcy() { return state.sg.ccy === 'usd' ? 'usd' : 'krw'; }
function _sgMoney(v) { return _moneyCompact(v, _sgCcy()); }
function _sgSyncAmountUnit(resetValue) {
  const usd = _sgCcy() === 'usd';
  document.getElementById('sg-amount-unit').textContent = usd ? _L('달러', 'USD') : _L('원', 'KRW');
  if (!resetValue) return;
  const df = state.sg.d.defaults || {};
  document.getElementById('sg-amount').value = (usd ? (df.monthly_usd || 1000) : (df.monthly_krw || 1000000)).toLocaleString('en-US');
}
function _sgMonthly() {
  const v = parseFloat(String(document.getElementById('sg-amount').value).replace(/,/g, ''));
  return (isNaN(v) || v <= 0) ? (_sgCcy() === 'usd' ? 1000 : 1000000) : v;
}
/** 비용·세금 가정 = ③과 한 상태 공유(그쪽 입력칸이 정본). ③을 아직 안 열었으면 토스 기본값. */
function _sgCosts() { return (state.sw && state.sw.costs) || Object.assign({}, DCASIM.SWITCH_COSTS); }
function _sgAsset(key) { return state.sg.d.assets.find(a => a.key === key); }
function _sgStartIdx(a) { return state.sg.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
function _sgScale() {
  if (state.sg.price === 'nominal') return null;
  const d = state.sg.d, cpi = _sgCcy() === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (cpi && cpi.length) ? cpi : null;
}
function _sgGrowthName() { return `${Math.round(state.sg.growth * 100)}Sig`; }
function _sgLabels() {
  const s = state.sg, rk = _dcaTicker(_sgAsset(s.risk)), safeTxt = s.safe === 'cash' ? _L('달러 현금', 'USD cash') : _L('채권(AGG)', 'bonds (AGG)');
  if (IS_EN) return {
    hold_risk: `${rk} plain DCA`,
    hold_safe: s.safe === 'cash' ? 'Cash-only DCA' : 'Bonds-only DCA',
    fixed: '60/40 fixed weight (quarterly rebalance)',
    sig: `${_sgGrowthName()} (${rk}/${safeTxt})`,
  };
  return {
    hold_risk: `${rk} 그냥 적립`,
    hold_safe: s.safe === 'cash' ? '현금만 적립' : '채권만 적립',
    fixed: `60/40 고정비중(분기 리밸)`,
    sig: `${_sgGrowthName()} (${rk}/${safeTxt})`,
  };
}
function _sgSpan() {
  const s = state.sg, d = s.d, n = d.dates.length;
  const r = _sgAsset(s.risk);
  if (!r) return null;
  const bondLo = s.safe === 'asset' ? ((d.bond_meta || {}).start_idx || 0) : 0;
  const lo = Math.max(_sgStartIdx(r), bondLo);
  if (lo >= n - 260) return null;
  return [d.dates[lo], d.dates[n - 1]];
}
function _sgBuildPeriods() {
  const d = state.sg.d, sp = _sgSpan(), el = document.getElementById('sg-period');
  if (!sp) { el.innerHTML = ''; return; }
  el.innerHTML = (d.presets || []).map(p => {
    const st = _vxPresetStart(p, sp);
    if (!st || st >= sp[1]) return '';
    return `<button type="button" data-period="${p.key}"${p.key === state.sg.period ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
}
function _sgApplyPreset(key) {
  const d = state.sg.d, sp = _sgSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const st = p ? _vxPresetStart(p, sp) : null;
  state.sg.period = (p && st) ? key : 'max';
  state.sg.start = st || sp[0];
  state.sg.end = sp[1];
  _sgSyncPeriodUI();
}
function _sgClampRange() {
  const sp = _sgSpan(); if (!sp) return;
  if (!state.sg.start || state.sg.start < sp[0]) state.sg.start = sp[0];
  if (!state.sg.end || state.sg.end > sp[1]) state.sg.end = sp[1];
  _sgSyncPeriodUI();
}
function _sgSyncPeriodUI() {
  document.querySelectorAll('#sg-period button').forEach(b =>
    b.classList.toggle('active', b.dataset.period === state.sg.period));
  document.getElementById('sg-start').value = state.sg.start || '';
  document.getElementById('sg-end').value = state.sg.end || '';
  const sp = _sgSpan();
  document.getElementById('sg-range').textContent = sp
    ? _L(`가용: ${sp[0]} ~ ${sp[1]} (위험자산 ${state.sg.source === 'real' ? '상장' : '합성 시작'}${state.sg.safe === 'asset' ? ' · 채권 1986-12' : ''} 이후)`,
      `Available: ${sp[0]} ~ ${sp[1]} (after the risk asset’s ${state.sg.source === 'real' ? 'listing' : 'synthetic start'}${state.sg.safe === 'asset' ? ' · bonds 1986-12' : ''})`) : '';
}
function _sgOpts(lo, costs) {
  const s = state.sg;
  return { offset: lo, growth: s.growth, contribWeight: s.cw, down30: s.down30 !== 'off',
    safe: s.safe, rf: s.d.rf, krw: _sgCcy() === 'krw', costs: costs || _sgCosts(),
    scale: _sgScale(), dpy: s.d.dpy };
}
function _sgRun() {
  const s = state.sg, d = s.d, sp = _sgSpan();
  const rng = DCASIM.sliceRange(d.dates, s.start, s.end);
  if (!rng || !sp) return null;
  const spLo = d.dates.indexOf(sp[0]);
  const lo = Math.max(rng[0], spLo), hi = rng[1];
  if (hi - lo < 40) return null;
  const monthly = _sgMonthly();
  const rR = DCASIM.assetReturns(d, _sgAsset(s.risk), lo, hi, s.source).ret;
  const bond = _sgBond();
  const rS = (s.safe === 'asset' && bond) ? bond.subarray(lo, hi + 1) : null;
  const buy = DCASIM.monthFirstIndices(d.dates, lo, hi);
  const cmp = DCASIM.compareSig(d.dates, rR, rS, d.fx, buy, monthly, _sgOpts(lo));
  const zero = { commission: 0, slippage: 0, sec_fee: 0, fx_spread: 0, cgt_rate: 0, interest_tax: 0 };
  const gross = DCASIM.compareSig(d.dates, rR, rS, d.fx, buy, monthly,
    _sgOpts(lo, Object.assign({}, _sgCosts(), zero)));
  return Object.assign({ lo, hi, buy, monthly, gross }, cmp);
}

function _sgFull() {
  if (!state.sg) return;
  _sgSyncBondLock();
  const r = _sgRun();
  if (!r) { setStatus(_L('선택한 조합·기간에 데이터가 부족합니다.', 'Not enough data for the selected combination and period.'), true); return; }
  setStatus('');
  state.sg._last = r;
  document.getElementById('sg-costs-note').innerHTML = IS_EN
    ? `Cost and tax assumptions are <b>the same as in subtab ③ MA-filter switch</b> (Toss Securities defaults — commission ` +
      `${(_sgCosts().commission * 100).toFixed(2)}% · FX ${(_sgCosts().fx_spread * 100).toFixed(2)}% · ` +
      `capital-gains tax ${(_sgCosts().cgt_rate * 100).toFixed(0)}% · allowance ${_krwCompact(_sgCosts().exemption_krw)}/yr). ` +
      `To change them, edit <b>💸 Cost & tax assumptions</b> in subtab ③ — they apply here as well.` :
    `비용·세금 가정은 <b>③ 이평 필터 전환 서브탭과 동일</b>합니다(토스증권 기본값 — 수수료 ` +
    `${(_sgCosts().commission * 100).toFixed(2)}% · 환전 ${(_sgCosts().fx_spread * 100).toFixed(2)}% · ` +
    `양도세 ${(_sgCosts().cgt_rate * 100).toFixed(0)}%·공제 ${_krwCompact(_sgCosts().exemption_krw)}/년). ` +
    `바꾸려면 ③ 서브탭의 <b>💸 비용·세금 가정</b>에서 고치세요 — 여기에도 그대로 적용됩니다.`;
  _sgRenderCards(r);
  _sgRenderEquity(r);
  _sgRenderLine(r);
  _sgRenderTable(r);
  _sgRenderTax(r);
  clearTimeout(state.sg._rollT);
  state.sg._rollT = setTimeout(_sgRenderRoll, 0);
}

function _sgRenderCards(r) {
  const m = r.metrics, L = _sgLabels();
  const card = (l, v, sub) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  const rSig = _swRatio(m.sig, m.hold_risk), rFix = _swRatio(m.sig, m.fixed);
  const skips = r.sims.sig.trades.filter(t => t[1] === 'skip').length;
  const years = Math.max((Date.parse(m.sig.end) - Date.parse(m.sig.start)) / 31557600000, 1e-9);
  _dcaBest('sg-cards', ['hold_risk', 'sig', 'fixed', 'hold_safe'].filter(k => m[k]).map(k => ({ name: L[k], ...m[k] })),
    { money: _sgMoney, aftertax: true, scope: _L('그냥 적립 vs 9-Sig vs 고정비중', 'plain DCA vs 9-Sig vs fixed weight') });
  document.getElementById('sg-cards').innerHTML =
    ['hold_risk', 'sig', 'fixed', 'hold_safe'].map(k =>
      card(_esc(L[k]), _sgMoney(m[k].final), `${_L('세후', 'after-tax')} XIRR ${xr(m[k].xirr)} · MDD ${fmtPct(m[k].mdd)}`)).join('') +
    card(`${_sgGrowthName()} ${_L('÷ 그냥 적립', '÷ plain DCA')}`, _vxVs(rSig), rSig > 1 ? _L('세후 기준 9-Sig 승', '9-Sig wins after tax') : _L('세후 기준 그냥 적립 승', 'plain DCA wins after tax')) +
    card(`${_sgGrowthName()} ${_L('÷ 고정비중', '÷ fixed weight')}`, _vxVs(rFix), _L('시그널 라인의 몫 — 1.0 이면 그냥 리밸런싱과 같다', 'the signal line’s share — 1.0 means the same as plain rebalancing')) +
    card(_L('분기 리밸 횟수', 'Quarterly rebalances'), `${m.sig.switches}${_L('회', '')}`,
      _L(`연 ${(m.sig.switches / years).toFixed(1)}회`, `${(m.sig.switches / years).toFixed(1)} a year`) + (skips ? _L(` · 30-down 스킵 ${skips}회`, ` · 30-down skips ${skips}`) : '') +
      _L(` · 위험자산 우위 ${fmtPct(m.sig.riskShare)}의 날`, ` · risk asset dominant on ${fmtPct(m.sig.riskShare)} of days`)) +
    card(_L('세금+비용 (9-Sig)', 'Tax + costs (9-Sig)'), _sgMoney(m.sig.taxTotal + m.sig.fees),
      _L(`그냥 적립은 ${_sgMoney(m.hold_risk.taxTotal + m.hold_risk.fees)} · 총 납입 ${_sgMoney(m.sig.totalCost)}`,
        `plain DCA ${_sgMoney(m.hold_risk.taxTotal + m.hold_risk.fees)} · total contributed ${_sgMoney(m.sig.totalCost)}`));

  const vb = document.getElementById('sg-verdict');
  const pc = g => (g >= 0 ? '+' : '') + (g * 100).toFixed(1) + '%';
  const gain = rSig - 1, tie = Math.abs(gain) < 0.02;
  vb.className = 'lab-verdict ' + (tie ? 'verdict-tie' : (gain > 0 ? 'verdict-win' : 'verdict-lose'));
  const shareEnd = r.sims.sig.safeShare[r.sims.sig.safeShare.length - 1];
  if (IS_EN) {
    vb.innerHTML =
      `<b>${m.sig.start}~${m.sig.end}</b> · ${_sgMoney(r.monthly)} every month${_sgScale() ? ' (inflation-linked)' : ''} — ` +
      `${_sgGrowthName()} is <b>${pc(gain)}</b> after tax vs ${_esc(L.hold_risk)}, <b>${pc(rFix - 1)}</b> vs 60/40 fixed weight, ` +
      `and value MDD goes <b>${fmtPct(m.hold_risk.mdd)} → ${fmtPct(m.sig.mdd)}</b>` +
      `<div class="lab-verdict-sub">` +
      (tie ? 'The after-tax gap vs plain DCA is under 2% — effectively a tie. ' : '') +
      `${m.sig.switches} quarterly rebalances cost <b>${_sgMoney(m.sig.fees)}</b> in fees and FX and <b>${_sgMoney(m.sig.taxPaid)}</b> in capital-gains tax paid along the way, ` +
      `and the tax on liquidation at the end date is <b>${_sgMoney(m.sig.taxTerminal)}</b> ` +
      `(plain DCA ${_sgMoney(m.hold_risk.taxTerminal)}). The safe-asset weight at the end is <b>${fmtPct(shareEnd)}</b>` +
      (shareEnd < 0.05 ? ' — the line has run away above the balance, so it is effectively fully leveraged (signal-line chart below).' : '.') +
      ` This is the conclusion for one period, so be sure to also check <b>Rolling start dates</b> at the bottom.</div>`;
    return;
  }
  vb.innerHTML =
    `<b>${m.sig.start}~${m.sig.end}</b> · 매달 ${_sgMoney(r.monthly)}${_sgScale() ? '(물가 연동)' : ''} — ` +
    `${_sgGrowthName()}는 ${L.hold_risk} 대비 세후 <b>${pc(gain)}</b>, 고정비중 60/40 대비 <b>${pc(rFix - 1)}</b>, ` +
    `평가액 MDD <b>${fmtPct(m.hold_risk.mdd)} → ${fmtPct(m.sig.mdd)}</b>` +
    `<div class="lab-verdict-sub">` +
    (tie ? '그냥 적립과의 세후 차이가 2% 미만 — 사실상 무승부입니다. ' : '') +
    `분기 리밸 ${m.sig.switches}회로 수수료·환전 <b>${_sgMoney(m.sig.fees)}</b>, 중간 납부 양도세 ` +
    `<b>${_sgMoney(m.sig.taxPaid)}</b>를 냈고, 종료일 청산 세금은 <b>${_sgMoney(m.sig.taxTerminal)}</b>` +
    `(그냥 적립 ${_sgMoney(m.hold_risk.taxTerminal)})입니다. 기말 안전자산 비중은 <b>${fmtPct(shareEnd)}</b>` +
    (shareEnd < 0.05 ? ' — 라인이 잔고 위로 달아나 사실상 전액 레버리지 상태입니다(아래 시그널 라인 차트).' : '.') +
    ` 한 구간의 결론이니 맨 아래 <b>시작 시점 롤링</b>을 꼭 같이 보세요.</div>`;
}

function _sgRenderEquity(r) {
  const d = state.sg.d, L = _sgLabels(), ccy = _sgCcy();
  const hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200), x = idx.map(i => d.dates[r.lo + i]);
  const traces = [{
    type: 'scatter', mode: 'lines', name: _L('납입 누계(원금)', 'Cumulative contributions (principal)'), x, y: idx.map(i => r.sims.hold_risk.cost[i]),
    line: { width: 1.4, color: DCA_COL.cost, dash: 'dot' }, hovertemplate: hov + `<extra>${_L('납입 누계', 'Contributed')}</extra>`,
  }];
  ['hold_risk', 'sig', 'fixed', 'hold_safe'].forEach(k => traces.push({
    type: 'scatter', mode: 'lines', name: L[k], x, y: idx.map(i => r.sims[k].liq[i]),
    line: { width: k === 'sig' ? 2.2 : 1.6, color: SG_COL[k], dash: k === 'hold_safe' ? 'dash' : 'solid' },
    hovertemplate: hov + '<extra>' + L[k] + '</extra>',
  }));
  const layout = baseLayout(_L('세후 청산가치 — 오늘 전부 팔아 원화로 찾으면', 'After-tax liquidation value — if you sold everything today and withdrew in KRW'),
    ccy === 'usd' ? _L('세후 청산가치 ($, 로그축)', 'After-tax liquidation value ($, log axis)') : _L('세후 청산가치 (원, 로그축)', 'After-tax liquidation value (₩, log axis)'));
  layout.yaxis.type = 'log';
  const rg = _dcaLogRange([].concat(...traces.map(t => t.y)), ccy);
  if (rg) {
    layout.yaxis.range = [Math.log10(rg.lo), Math.log10(rg.hi * 1.3)];
    const tk = _dcaMoneyTicks(rg.lo, rg.hi, ccy);
    if (tk) Object.assign(layout.yaxis, tk);
  }
  Plotly.react('sg-equity', traces, layout, PLOTCFG);
  document.getElementById('sg-equity-note').innerHTML = IS_EN
    ? `The curves are the same <b>after-tax liquidation value</b> as in ③ — each day it subtracts the costs and capital-gains tax (unpaid + this year’s realized and unrealized gains) ` +
      `you would owe “if you sold everything today”. <b>60/40 fixed weight</b> (orange) is a control that just restores the weights every quarter with no signal — its gap with ${_sgGrowthName()} (blue) ` +
      `is <b>the signal line’s share</b>.` :
    `곡선은 ③과 같은 <b>세후 청산가치</b>입니다 — 매일 "오늘 전부 팔면" 낼 비용·양도세(미납 + 올해 실현·미실현분)를 ` +
    `뺀 금액. <b>60/40 고정비중</b>(주황)은 시그널 없이 분기마다 비중만 복원하는 대조군 — ${_sgGrowthName()}(파랑)와의 ` +
    `차이가 <b>시그널 라인의 몫</b>입니다.`;
}

function _sgRenderLine(r) {
  const d = state.sg.d, sim = r.sims.sig;
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200), x = idx.map(i => d.dates[r.lo + i]);
  const muted = cssVar('--chart-muted');
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L('안전자산 비중(우축)', 'Safe-asset weight (right axis)'), x, y: idx.map(i => sim.safeShare[i]),
      yaxis: 'y2', fill: 'tozeroy', fillcolor: 'rgba(156,163,175,0.18)', line: { width: 0.8, color: muted },
      hovertemplate: `%{y:.0%}<extra>${_L('안전자산 비중', 'Safe-asset weight')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('위험자산 잔고 (USD)', 'Risk-asset balance (USD)'), x, y: idx.map(i => sim.riskUsd[i]),
      line: { width: 1.8, color: SG_COL.sig }, hovertemplate: `$%{y:,.0f}<extra>${_L('잔고', 'Balance')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L(`시그널 라인 (분기 +${Math.round(state.sg.growth * 100)}%)`, `Signal line (quarterly +${Math.round(state.sg.growth * 100)}%)`),
      x, y: idx.map(i => sim.target[i]), line: { width: 1.5, color: SG_COL.fixed, shape: 'hv' },
      hovertemplate: `$%{y:,.0f}<extra>${_L('라인', 'Line')}</extra>` },
  ];
  const mark = (kind, symbol, color, name) => {
    const ts = sim.trades.filter(t => t[1] === kind);
    if (!ts.length) return;
    traces.push({ type: 'scatter', mode: 'markers', name,
      x: ts.map(t => d.dates[t[0]]), y: ts.map(t => sim.target[t[0] - r.lo]),
      marker: { symbol, size: 8, color }, hovertemplate: '$%{customdata:,.0f}<extra>' + name + '</extra>',
      customdata: ts.map(t => t[2]) });
  };
  mark('sell', 'triangle-down', '#dc2626', _L('매도(초과분)', 'Sell (excess)'));
  mark('buy', 'triangle-up', '#16a34a', _L('매수(부족분)', 'Buy (shortfall)'));
  mark('skip', 'diamond', muted, _L('30-down 스킵', '30-down skip'));
  const layout = baseLayout(_L('시그널 라인 vs 위험자산 잔고 (USD · 로그축)', 'Signal line vs risk-asset balance (USD · log axis)'), _L('USD (로그축)', 'USD (log axis)'));
  layout.yaxis.type = 'log';
  layout.yaxis2 = { overlaying: 'y', side: 'right', range: [0, 1], showgrid: false,
    tickformat: '.0%', tickfont: { color: muted } };
  Plotly.react('sg-line', traces, layout, PLOTCFG);
}

function _sgRenderTable(r) {
  const m = r.metrics, g = r.gross.metrics, L = _sgLabels();
  const xr = x => (isFinite(x) ? (x * 100).toFixed(2) + '%' : '—');
  const head = IS_EN
    ? ['Strategy', 'With zero costs and tax', 'Fees · FX', 'Capital-gains tax (paid along the way)', 'Capital-gains tax (at liquidation)', 'After-tax liquidation value',
      'After tax ÷ zero cost', 'Pre-tax XIRR', 'After-tax XIRR', 'Value MDD', 'Longest below principal', 'Rebalances', 'Sales', 'Allowance used']
    : ['전략', '비용·세금 0이었다면', '수수료·환전', '양도세(중간 납부)', '양도세(청산 시)', '세후 청산가치',
      '세후 ÷ 비용0', '세전 XIRR', '세후 XIRR', '평가액 MDD', '원금 하회 최장', '리밸', '매도 건수', '공제 활용'];
  const rows = ['hold_risk', 'sig', 'fixed', 'hold_safe'].map(k => {
    const x = m[k], z = g[k];
    const cells = [
      `<span class="sw-dot" style="background:${SG_COL[k]}"></span>${_esc(L[k])}`,
      _sgMoney(z.final), _sgMoney(x.fees), _sgMoney(x.taxPaid), _sgMoney(x.taxTerminal),
      `<b>${_sgMoney(x.final)}</b>`, fmtPct(x.final / z.final - 1), xr(x.xirrPre), `<b>${xr(x.xirr)}</b>`,
      fmtPct(x.mdd), `${(x.underDays / 252).toFixed(1)}${_L('년', ' yrs')}`, `${x.switches}${_L('회', '')}`, `${x.sells}${_L('건', '')}`, _krwCompact(x.exUsed),
    ];
    return '<tr>' + cells.map((c, i) => `<td data-label="${head[i]}"${i === 0 ? ' class="name"' : ''}>${c}</td>`).join('') + '</tr>';
  }).join('');
  document.getElementById('sg-table').innerHTML =
    `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;
  document.getElementById('sg-table-note').innerHTML = IS_EN
    ? `“With zero costs and tax” runs the same rule and the same trades <b>without fees, FX or tax</b>. 9-Sig realizes gains every quarter, ` +
      `<b>giving up tax deferral but using the ${_krwCompact(_sgCosts().exemption_krw)} annual allowance every year</b> (the “Allowance used” column — ` +
      `plain DCA only once, in the last year). The fixed-weight control also sells every quarter, so it shares this property.` :
    `'비용·세금 0이었다면'은 같은 규칙·같은 매매를 <b>수수료·환전·세금 없이</b> 돌린 값. 9-Sig 는 분기마다 이익을 ` +
    `실현해 <b>과세이연을 포기하는 대신 연 ${_krwCompact(_sgCosts().exemption_krw)} 공제를 해마다</b> 씁니다('공제 활용' 열 — ` +
    `그냥 적립은 마지막 해 한 번뿐). 고정비중 대조군도 분기 매도가 있어 같은 성질을 갖습니다.`;
}

function _sgRenderTax(r) {
  const L = _sgLabels();
  const traces = ['hold_risk', 'sig', 'fixed', 'hold_safe'].map(k => {
    const ys = r.sims[k].byYear;
    return { type: 'bar', name: L[k], x: ys.map(y => (y.terminal ? `${y.year}*` : String(y.year))),
      y: ys.map(y => y.tax / (IS_EN ? 1e6 : 1e8)), customdata: ys.map(y => y.tax), marker: { color: SG_COL[k] },
      hovertemplate: _L('%{customdata:,.0f}원', '₩%{customdata:,.0f}') + '<extra>' + L[k] + '</extra>' };
  });
  const layout = baseLayout(_L('연도별 양도세 (원화 · *=종료일 가상 청산)', 'Capital-gains tax by year (KRW · * = hypothetical liquidation on the end date)'),
    _L('세액 (억원)', 'Tax (₩ millions)'));
  layout.xaxis = Object.assign({}, layout.xaxis, { type: 'category' });
  layout.barmode = 'group';
  layout.height = 300;
  Plotly.react('sg-tax', traces, layout, PLOTCFG);
}

function _sgRenderRoll() {
  const s = state.sg; if (!s) return;
  const d = s.d, sp = _sgSpan(); if (!sp) return;
  const lo = d.dates.indexOf(sp[0]), hi = d.dates.length - 1;
  const monthly = _sgMonthly(), years = s.rollYears;
  const key = JSON.stringify([s.risk, s.safe, s.growth, s.cw, s.down30, s.source, s.price, s.ccy,
    years, monthly, _sgCosts()]);
  let rows = s._roll.get(key);
  if (!rows) {
    const rR = DCASIM.assetReturns(d, _sgAsset(s.risk), lo, hi, s.source).ret;
    const bond = _sgBond();
    const rS = (s.safe === 'asset' && bond) ? bond.subarray(lo, hi + 1) : null;
    const o = _sgOpts(lo); delete o.offset;
    rows = DCASIM.rollingSig(d.dates, rR, rS, d.fx, lo, hi, years, monthly, o);
    s._roll.set(key, rows);
  }
  const cards = document.getElementById('sg-roll-cards'), vb = document.getElementById('sg-roll-verdict');
  if (!rows.length) {
    cards.innerHTML = ''; Plotly.purge('sg-roll');
    vb.className = 'lab-verdict verdict-tie';
    vb.textContent = _L(`가용 이력(${sp[0]}~)이 ${years}년 창을 하나도 채우지 못합니다 — 창 길이를 줄이거나 '합성 확장 포함'을 켜 보세요.`,
      `The available history (${sp[0]}~) cannot fill a single ${years}-yr window — shorten the window or turn on “Incl. synthetic extension”.`);
    return;
  }
  const sum = DCASIM.rollingSigSummary(rows), L = _sgLabels();
  const card = (l, v, sub) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  const q = o => o ? `${_L('중앙값', 'median')} ${_vxVs(o.p50)} · p10~p90 ${_vxVs(o.p10)} ~ ${_vxVs(o.p90)}` : '';
  const pctInt = v => (v * 100).toFixed(0) + '%';
  const VS = _L(' ÷ 그냥 적립', ' ÷ plain DCA'), X = _L('배', '×'), WR = _L(' 승률', ' win rate');
  cards.innerHTML =
    card(_L('창 수', 'Windows'), `${sum.n}${_L('개', '')}`, _L(`${years}년 창 · 시작 ${rows[0].start} ~ ${rows[rows.length - 1].start}`, `${years}-yr windows · starts ${rows[0].start} ~ ${rows[rows.length - 1].start}`)) +
    card(`${_sgGrowthName()}${WR}`, pctInt(sum.sig_vs_risk.win_rate), q(sum.sig_vs_risk)) +
    card(_L('고정비중 60/40 승률', '60/40 fixed-weight win rate'), pctInt(sum.fixed_vs_risk.win_rate), q(sum.fixed_vs_risk)) +
    card(`${_esc(L.hold_safe)}${WR}`, pctInt(sum.safe_vs_risk.win_rate), q(sum.safe_vs_risk));
  const x = rows.map(rr => rr.start);
  const traces = [
    { type: 'scatter', mode: 'lines', name: `${_sgGrowthName()}${VS}`, x, y: rows.map(rr => rr.sig_vs_risk),
      line: { width: 2, color: SG_COL.sig }, hovertemplate: `%{y:.2f}${X}<extra>9-Sig</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('고정비중', 'Fixed weight') + VS, x, y: rows.map(rr => rr.fixed_vs_risk),
      line: { width: 1.6, color: SG_COL.fixed }, hovertemplate: `%{y:.2f}${X}<extra>${_L('고정비중', 'Fixed weight')}</extra>` },
    { type: 'scatter', mode: 'lines', name: `${L.hold_safe}${VS}`, x, y: rows.map(rr => rr.safe_vs_risk),
      line: { width: 1.3, color: SG_COL.hold_safe, dash: 'dash' }, hovertemplate: `%{y:.2f}${X}<extra>${_L('안전자산', 'Safe asset')}</extra>` },
  ];
  const layout = baseLayout(`시작 월별 세후 성과비 (${years}년 적립 · 1.0 위 = 전략 승)`, `÷ ${L.hold_risk} ${_L('(로그축)', '(log axis)')}`);
  layout.yaxis.type = 'log';
  layout.xaxis.title = { text: _L('창 시작 월', 'Window start month'), font: { color: cssVar('--chart-muted') } };
  layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 1, y1: 1, line: { color: cssVar('--chart-muted'), width: 1, dash: 'dash' } }];
  Plotly.react('sg-roll', traces, layout, PLOTCFG);
  const w = sum.sig_vs_risk.win_rate, wf = sum.fixed_vs_risk.win_rate;
  vb.className = 'lab-verdict ' + (Math.abs(w - 0.5) < 0.1 ? 'verdict-tie' : (w > 0.5 ? 'verdict-win' : 'verdict-lose'));
  if (IS_EN) {
    vb.innerHTML = `Of ${sum.n} ${years}-yr DCA windows, ${_sgGrowthName()} beat plain DCA after tax in ` +
      `<b>${Math.round(w * sum.n)} (${(w * 100).toFixed(0)}%)</b> — 60/40 fixed weight in ${(wf * 100).toFixed(0)}%` +
      `<div class="lab-verdict-sub">If the ${_sgGrowthName()} win rate is close to the fixed-weight win rate, the winning share belongs not to the signal line but to ` +
      `<b>plain rebalancing (or holding leverage)</b>. If the winning windows cluster by era, it is not a general edge of the rule but ` +
      `a result that hangs on <b>a few events</b>.</div>`;
    return;
  }
  vb.innerHTML = `${years}년 적립 창 ${sum.n}개 중 ${_sgGrowthName()}가 그냥 적립을 세후로 이긴 창은 ` +
    `<b>${Math.round(w * sum.n)}개(${(w * 100).toFixed(0)}%)</b> — 고정비중 60/40은 ${(wf * 100).toFixed(0)}%` +
    `<div class="lab-verdict-sub">${_sgGrowthName()} 승률이 고정비중 승률과 비슷하다면 이긴 몫은 시그널 라인이 아니라 ` +
    `<b>그냥 리밸런싱(또는 레버리지 보유)</b>의 몫입니다. 이긴 창이 시기별로 뭉쳐 있으면 규칙의 일반적 우위가 아니라 ` +
    `<b>사건 몇 개</b>에 달린 결과입니다.</div>`;
}

// ---------------------------------------------------------------------------
// 적립식 ⑤ 신호 연동 적립 — "무서울 때 더 넣기"를 신호 4종 × 매일/매월로 나란히 비교한다.
// 계산 정본 src/strategies/us/dca_signal.py ↔ web/dca.js signalCompare/rollingSignal(패리티 강제).
// 데이터는 dca.json 공유(VIX·family·실제 ETF·환율·CPI). 매도가 없어 세후 원장이 필요 없다.
// 신호는 '정보'라 데이터 소스 토글과 무관하게 **가장 긴 이력(합성 포함)** 으로 만든다(③ 이평 신호와 같은 규약) —
// 단 낙폭의 기준 고점만은 화면 토글(상장 이후 / 전체 역사)로 고른다(결론이 정반대로 갈리는 자리라서).
// ---------------------------------------------------------------------------
const SN_COL = { strat: '#2563eb', plain: '#dc2626', same: '#ea580c', tilt: '#16a34a', cost: '#9ca3af' };
const SN_KIND = {
  drawdown: { label: _L('고점 대비 낙폭', 'Drawdown from peak'), pct: true, unit: _L('% 하락 (예: 20, 40)', '% down (e.g. 20, 40)'),
    word: v => _L(`고점 대비 −${v}%`, `−${v}% from peak`) },
  vix: { label: 'VIX', pct: false, unit: _L('VIX 수준 (예: 30, 40)', 'VIX level (e.g. 30, 40)'), word: v => `VIX ${v}` },
  ma_gap: { label: _L('200일선 아래', 'Below 200-day line'), pct: true, unit: _L('% 아래 (0 = 이평선 아래면 · 음수 = 이평 위)', '% below (0 = whenever below the MA · negative = above the MA)'),
    word: v => (v === 0 ? _L('200일선 아래', 'below the 200-day line') : (v > 0 ? _L(`200일선 −${v}%`, `200-day line −${v}%`) : _L(`200일선 +${-v}% 이내`, `within +${-v}% of the 200-day line`))) },
  crash: { label: _L('급락일', 'Crash day'), pct: true, unit: _L('% 이상 하락한 날 (예: 3)', '% or more down on the day (e.g. 3)'), word: v => _L(`전일 −${v}% 이상 급락`, `a −${v}% or worse daily drop`) },
};
const SN_ASSETS = ['qqq', 'qld', 'tqqq', 'spy', 'sso', 'upro', 'soxl'];

function enterSignalDca(d) {
  setToolsMode(true, 'dca_signal');
  state.playground = false; state.analyticsActive = false; state.data = null; state.allocCtx = null;
  const prev = state.sn && state.sn.d === d ? state.sn : null;
  state.sn = prev || {
    // 물가 기준 기본값 = 실질 고정 — ①~④ 하위 탭·라오어 월 적립과 같은 규약(2026-11-30 점검 전엔 ⑤만 명목 기본이었다)
    d, ccy: _defCcy(d.defaults && d.defaults.currency), source: 'real', price: 'real',
    asset: 'qld', freq: 'M', basis: 'extra', kind: 'drawdown', ddref: 'listing',
    tiers: JSON.parse(JSON.stringify(DCASIM.SIGNAL_DEFAULTS)),
    period: 'max', start: null, end: null, rollYears: 10,
    _depth: new Map(), _aret: new Map(), _roll: new Map(),
  };
  state.tool = { kind: 'dca_signal', data: d };
  document.getElementById('meta').textContent =
    `적립식 시뮬레이터 · 신호 연동 적립 · 생성일 ${d.generated_at || '-'}`;
  _snBuildAssets();
  _snSyncToggles();
  _snSyncAmountUnit(!prev);
  _snSyncTierInputs();
  _snBuildPeriods();
  if (prev) _snClampRange(); else _snApplyPreset(state.sn.period);

  if (!state._snWired) {
    const tg = (id, field, after) => document.getElementById(id).addEventListener('click', e => {
      const b = e.target.closest('button[data-' + field + ']'); if (!b || b.disabled) return;
      state.sn[field] = b.dataset[field];
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      after && after();
    });
    const rebuild = () => {
      _snBuildPeriods();
      if (state.sn.period) _snApplyPreset(state.sn.period); else _snClampRange();
      _snFull();
    };
    tg('sn-ccy', 'ccy', () => { _snSyncAmountUnit(true); _snFull(); });
    tg('sn-source', 'source', rebuild);
    tg('sn-price', 'price', _snFull);
    tg('sn-asset', 'asset', rebuild);
    tg('sn-freq', 'freq', _snFull);
    tg('sn-basis', 'basis', _snFull);
    tg('sn-ddref', 'ddref', _snFull);
    tg('sn-kind', 'kind', () => { _snSyncTierInputs(); _snFull(); });
    document.getElementById('sn-roll-years').addEventListener('click', e => {
      const b = e.target.closest('button[data-years]'); if (!b) return;
      state.sn.rollYears = +b.dataset.years;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      _snRenderRoll();
    });
    let tt;
    ['sn-edges', 'sn-mults'].forEach(id => document.getElementById(id).addEventListener('input', () => {
      clearTimeout(tt); tt = setTimeout(() => { if (_snReadTierInputs()) _snFull(); }, 350);
    }));
    document.getElementById('sn-reset').addEventListener('click', () => {
      const k = state.sn.kind;
      state.sn.tiers[k] = JSON.parse(JSON.stringify(DCASIM.SIGNAL_DEFAULTS[k]));
      _snSyncTierInputs(); _snFull();
    });
    document.getElementById('sn-board').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-kind]'); if (!tr || tr.dataset.kind === state.sn.kind) return;
      state.sn.kind = tr.dataset.kind;
      _snSyncToggles(); _snSyncTierInputs(); _snFull();
    });
    let t;
    _attachComma('sn-amount', () => { clearTimeout(t); t = setTimeout(_snFull, 260); });
    document.getElementById('sn-period').addEventListener('click', e => {
      const b = e.target.closest('button[data-period]'); if (!b) return;
      _snApplyPreset(b.dataset.period); _snFull();
    });
    ['sn-start', 'sn-end'].forEach(id => document.getElementById(id).addEventListener('change', () => {
      const sp = _snSpan(); if (!sp) return;
      const sv = document.getElementById('sn-start').value, ev = document.getElementById('sn-end').value;
      state.sn.start = (sv && sv >= sp[0] && sv <= sp[1]) ? sv : sp[0];
      state.sn.end = (ev && ev >= sp[0] && ev <= sp[1]) ? ev : sp[1];
      if (state.sn.start >= state.sn.end) { state.sn.start = sp[0]; state.sn.end = sp[1]; }
      state.sn.period = null;
      _snSyncPeriodUI(); _snFull();
    }));
    state._snWired = true;
  }
  _snFull();
}

function _snBuildAssets() {
  const d = state.sn.d, el = document.getElementById('sn-asset');
  const keys = SN_ASSETS.filter(k => d.assets.some(a => a.key === k));
  if (!keys.includes(state.sn.asset)) state.sn.asset = keys.includes('qld') ? 'qld' : keys[0];
  el.innerHTML = keys.map(k => `<button type="button" data-asset="${k}"${k === state.sn.asset ? ' class="active"' : ''}>` +
    `${_dcaTicker(_snAsset(k))}</button>`).join('');
}
function _snSyncToggles() {
  const s = state.sn;
  [['sn-ccy', 'ccy'], ['sn-source', 'source'], ['sn-price', 'price'], ['sn-asset', 'asset'], ['sn-freq', 'freq'],
    ['sn-basis', 'basis'], ['sn-ddref', 'ddref'], ['sn-kind', 'kind']].forEach(([id, f]) => {
    document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset[f] === String(s[f])));
  });
  document.querySelectorAll('#sn-roll-years button').forEach(b => b.classList.toggle('active', +b.dataset.years === s.rollYears));
  document.getElementById('sn-ddref-wrap').style.display = s.kind === 'drawdown' ? '' : 'none';
}
function _snCcy() { return state.sn.ccy === 'usd' ? 'usd' : 'krw'; }
function _snMoney(v) { return _moneyCompact(v, _snCcy()); }
function _snSyncAmountUnit(resetValue) {
  const usd = _snCcy() === 'usd';
  document.getElementById('sn-amount-unit').textContent = usd ? _L('달러', 'USD') : _L('원', 'KRW');
  if (resetValue) document.getElementById('sn-amount').value = (usd ? 500 : 500000).toLocaleString('en-US');
}
function _snMonthly() {
  const v = parseFloat(String(document.getElementById('sn-amount').value).replace(/,/g, ''));
  return (isNaN(v) || v <= 0) ? (_snCcy() === 'usd' ? 500 : 500000) : v;
}
function _snAsset(key) { return state.sn.d.assets.find(a => a.key === (key || state.sn.asset)); }
function _snStartIdx(a) { return state.sn.source === 'real' ? a.real_start_idx : a.hist_start_idx; }
function _snScale() {
  if (state.sn.price !== 'real') return null;
  const d = state.sn.d, cpi = _snCcy() === 'krw' ? d.cpi_krw : d.cpi_usd;
  return (cpi && cpi.length) ? cpi : null;
}
const _snFmtNum = v => String(+(+v).toFixed(4));
function _snSyncTierInputs() {
  const s = state.sn, k = s.kind, t = s.tiers[k], meta = SN_KIND[k];
  document.getElementById('sn-edges').value = t.edges.map(v => _snFmtNum(meta.pct ? v * 100 : v)).join(', ');
  document.getElementById('sn-mults').value = t.mults.map(_snFmtNum).join(', ');
  document.getElementById('sn-edges-unit').textContent = meta.unit;
  document.getElementById('sn-ddref-wrap').style.display = k === 'drawdown' ? '' : 'none';
}
/** 구간표 입력 → state. 잘못되면 이유를 밝히고 state 를 건드리지 않는다(조용한 폴백 금지). */
function _snReadTierInputs() {
  const s = state.sn, meta = SN_KIND[s.kind], note = document.getElementById('sn-tier-note');
  const nums = id => String(document.getElementById(id).value).split(/[,\s]+/).filter(x => x !== '').map(Number);
  const e = nums('sn-edges'), m = nums('sn-mults');
  let err = '';
  if (!e.length || e.some(x => !isFinite(x))) err = _L('구간 경계를 숫자로 적어 주세요(쉼표로 구분).', 'Enter the band edges as numbers (comma-separated).');
  else if (e.some((x, i) => i && x <= e[i - 1])) err = _L('구간 경계는 작은 값부터 커지게 적어 주세요.', 'Enter the band edges in increasing order.');
  else if (m.length !== e.length + 1) err = _L(`배수는 경계보다 하나 많아야 합니다(경계 ${e.length}개 → 배수 ${e.length + 1}개).`, `There must be one more multiple than edges (${e.length} edges → ${e.length + 1} multiples).`);
  else if (m.some(x => !isFinite(x) || x < 0 || x > 20)) err = _L('배수는 0~20 사이 숫자여야 합니다.', 'Multiples must be numbers between 0 and 20.');
  if (err) { note.innerHTML = `⚠️ ${err} <span class="muted">${_L('— 고칠 때까지 직전 구간표로 계산합니다.', '— computing with the previous band table until fixed.')}</span>`; return false; }
  s.tiers[s.kind] = { edges: e.map(x => (meta.pct ? x / 100 : x)), mults: m };
  return true;
}
function _snTierWords(kind) {
  const t = state.sn.tiers[kind], meta = SN_KIND[kind];
  const shown = t.edges.map(v => _snFmtNum(meta.pct ? v * 100 : v));
  const X = _L('배', '×');
  const parts = [_L(`평소 ${_snFmtNum(t.mults[0])}배`, `normally ${_snFmtNum(t.mults[0])}×`)];
  shown.forEach((v, i) => parts.push(`${meta.word(+v)} → ${_snFmtNum(t.mults[i + 1])}${X}`));
  return parts.join(' · ');
}
function _snSpan() {
  const s = state.sn, d = s.d, n = d.dates.length, a = _snAsset();
  if (!a) return null;
  const lo = _snStartIdx(a);
  if (lo >= n - 260) return null;
  return [d.dates[lo], d.dates[n - 1]];
}
function _snBuildPeriods() {
  const d = state.sn.d, sp = _snSpan(), el = document.getElementById('sn-period');
  if (!sp) { el.innerHTML = ''; return; }
  el.innerHTML = (d.presets || []).map(p => {
    const st = _vxPresetStart(p, sp);
    if (!st || st >= sp[1]) return '';
    return `<button type="button" data-period="${p.key}"${p.key === state.sn.period ? ' class="active"' : ''}>${p.label}</button>`;
  }).join('');
}
function _snApplyPreset(key) {
  const d = state.sn.d, sp = _snSpan(); if (!sp) return;
  const p = (d.presets || []).find(x => x.key === key);
  const st = p ? _vxPresetStart(p, sp) : null;
  state.sn.period = (p && st) ? key : 'max';
  state.sn.start = st || sp[0];
  state.sn.end = sp[1];
  _snSyncPeriodUI();
}
function _snClampRange() {
  const sp = _snSpan(); if (!sp) return;
  if (!state.sn.start || state.sn.start < sp[0]) state.sn.start = sp[0];
  if (!state.sn.end || state.sn.end > sp[1]) state.sn.end = sp[1];
  _snSyncPeriodUI();
}
function _snSyncPeriodUI() {
  document.querySelectorAll('#sn-period button').forEach(b => b.classList.toggle('active', b.dataset.period === state.sn.period));
  document.getElementById('sn-start').value = state.sn.start || '';
  document.getElementById('sn-end').value = state.sn.end || '';
  const sp = _snSpan();
  document.getElementById('sn-range').textContent = sp
    ? _L(`가용: ${sp[0]} ~ ${sp[1]} (${state.sn.source === 'real' ? '상장' : '합성 시작'} 이후)`,
      `Available: ${sp[0]} ~ ${sp[1]} (after the ${state.sn.source === 'real' ? 'listing' : 'synthetic start'})`) : '';
}
/** 자산 일간수익 — 마스터 축 전체(합성 포함). 신호용이라 소스 토글과 무관하다. */
function _snAssetRetFull(a) {
  const s = state.sn;
  if (!s._aret.has(a.key)) s._aret.set(a.key, DCASIM.assetReturns(s.d, a, 0, s.d.dates.length - 1, 'mixed').ret);
  return s._aret.get(a.key);
}
function _snDepth(kind) {
  const s = state.sn, d = s.d, a = _snAsset(), n = d.dates.length;
  const key = kind === 'vix' ? 'vix' : kind === 'ma_gap' ? `ma|${a.family}` : `${kind}|${a.key}|${kind === 'drawdown' ? s.ddref : ''}`;
  if (s._depth.has(key)) return s._depth.get(key);
  let dep;
  if (kind === 'vix') dep = (d.vix && d.vix.length === n) ? DCASIM.depthVix(d.vix) : new Float64Array(n).fill(NaN);
  else if (kind === 'ma_gap') {
    const fam = d.families[a.family], fr = new Float64Array(n);
    for (let i = 0; i < fam.ret.length && fam.start_idx + i < n; i++) fr[fam.start_idx + i] = fam.ret[i];
    dep = DCASIM.depthMaGap(fr, fam.start_idx);
  } else if (kind === 'drawdown') dep = DCASIM.depthDrawdown(_snAssetRetFull(a), s.ddref === 'listing' ? a.real_start_idx : a.hist_start_idx);
  else dep = DCASIM.depthCrash(_snAssetRetFull(a), a.hist_start_idx);
  s._depth.set(key, dep);
  return dep;
}
function _snMult(kind) {
  const t = state.sn.tiers[kind];
  return DCASIM.tierMultiplier(_snDepth(kind), t.edges, t.mults);
}
function _snOpts(lo) {
  const s = state.sn;
  return { offset: lo, freq: s.freq, basis: s.basis, fee: s.d.fee, scale: _snScale(), dpy: s.d.dpy, useFx: _snCcy() === 'krw' };
}
function _snRun() {
  const s = state.sn, d = s.d, sp = _snSpan();
  const rng = DCASIM.sliceRange(d.dates, s.start, s.end);
  if (!rng || !sp) return null;
  const lo = Math.max(rng[0], d.dates.indexOf(sp[0])), hi = rng[1];
  if (hi - lo < 120) return null;
  const monthly = _snMonthly(), a = _snAsset();
  const ret = DCASIM.assetReturns(d, a, lo, hi, s.source).ret;
  const buy = DCASIM.signalBuyIdx(d.dates, lo, hi, s.freq);
  const all = {};
  for (const k of DCASIM.SIGNAL_KINDS) {
    all[k] = DCASIM.signalCompare(d.dates, ret, d.fx, buy, monthly, _snMult(k), _snOpts(lo));
  }
  return { lo, hi, buy, monthly, asset: a, all, cur: all[s.kind] };
}

function _snFull() {
  if (!state.sn) return;
  const r = _snRun();
  if (!r) { setStatus(_L('선택한 조합·기간에 데이터가 부족합니다.', 'Not enough data for the selected combination and period.'), true); return; }
  setStatus('');
  state.sn._last = r;
  _snRenderTierNote(r);
  _snRenderCards(r);
  _snRenderBoard(r);
  _snRenderEquity(r);
  _snRenderSignal(r);
  clearTimeout(state.sn._rollT);
  state.sn._rollT = setTimeout(_snRenderRoll, 0);
}

/** 신호 연동 화면의 네 곡선 이름(카드 · 그림 공용). */
function _snNames(label) {
  return IS_EN
    ? { strat: `Signal: ${label}`, plain: 'Plain DCA', same: 'Same total, even', tilt: 'Time-tilt control (ignores the signal)' }
    : { strat: `${label} 연동`, plain: '단순 적립', same: '같은 총액 균등', tilt: '시간대조군(신호 안 봄)' };
}
function _snRenderTierNote(r) {
  const s = state.sn, t = s.tiers[s.kind], base = r.cur.summary.base;
  // 1회 금액은 축약하지 않는다 — 매일 적립(2.38만원)이 '2만'으로 뭉개지면 배수 차이가 안 보인다
  const exact = v => (_snCcy() === 'usd' ? '$' + (+v).toLocaleString('en-US', { maximumFractionDigits: 2 })
    : (IS_EN ? '₩' + Math.round(v).toLocaleString('en-US') : Math.round(v).toLocaleString('en-US') + '원'));
  const amts = t.mults.map(m => exact(base * m)).join(' · ');
  const vixNote = s.kind === 'vix' && (s.d.vix_meta || {}).start && r.asset && s.d.dates[r.lo] < s.d.vix_meta.start
    ? _L(` <b>VIX는 ${s.d.vix_meta.start}부터</b> 있어 그 이전 매수는 배수 1입니다.`, ` <b>VIX starts in ${s.d.vix_meta.start}</b>, so earlier buys use a multiple of 1.`) : '';
  if (IS_EN) {
    document.getElementById('sn-tier-note').innerHTML =
      `<b>${SN_KIND[s.kind].label}</b> — ${_snTierWords(s.kind)}. As amounts per buy: <b>${amts}</b>` +
      `${s.freq === 'D' ? ` (daily DCA: ${_snMoney(r.monthly)} a month × 12 ÷ 252)` : ''}` +
      `${s.basis === 'flex' ? ' — in <b>Same total</b> mode the multiple is not an amount but how fast the remaining budget is pulled forward.' : '.'}` +
      ` The call is made on the previous close.${vixNote}`;
    return;
  }
  document.getElementById('sn-tier-note').innerHTML =
    `<b>${SN_KIND[s.kind].label}</b> — ${_snTierWords(s.kind)}. 1회 금액으로는 <b>${amts}</b>` +
    `${s.freq === 'D' ? ` (매일 적립: 월 ${_snMoney(r.monthly)} × 12 ÷ 252)` : ''}` +
    `${s.basis === 'flex' ? ' — <b>같은 총액</b> 모드에서는 배수가 금액이 아니라 남은 예산을 당겨 쓰는 속도입니다.' : '.'}` +
    ` 판단은 전일 종가 기준입니다.${vixNote}`;
}

function _snRenderCards(r) {
  const s = state.sn, c = r.cur, m = c.metrics, sm = c.summary;
  const card = (l, v, sub) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  const pp = x => (isFinite(x) ? (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '%p' : '—');
  const label = SN_KIND[s.kind].label;
  const SNL = _snNames(label);
  _dcaBest('sn-cards', ['strat', 'plain', 'same', 'tilt'].filter(k => m[k] && !(k === 'same' && s.basis !== 'extra')).map(k => ({ name: SNL[k], ...m[k] })),
    { money: _snMoney, scope: _L(`${label} 연동 vs 대조군`, `${label} signal vs controls`),
      note: _L('시간대조군은 신호를 보지 않고 같은 만큼만 앞당긴 스케줄 — 이걸 이겨야 신호 덕입니다.', 'The time-tilt control is a schedule that front-loads by the same amount without looking at the signal — beat it and the credit goes to the signal.') });
  const IN = _L('납입', 'contributed'), PL = _L('단순 적립', 'plain DCA');
  document.getElementById('sn-cards').innerHTML =
    card(SNL.strat, _snMoney(m.strat.final), `${IN} ${_snMoney(m.strat.totalCost)} · XIRR ${xr(m.strat.xirr)}`) +
    card(_L('단순 적립', 'Plain DCA'), _snMoney(m.plain.final), `${IN} ${_snMoney(m.plain.totalCost)} · XIRR ${xr(m.plain.xirr)}`) +
    card(_L('÷ 시간대조군', '÷ Time-tilt control'), _vxVs(sm.vsTilt), _L('신호의 순수 기여(앞당김 효과를 뺀 값)', 'the signal’s pure contribution (front-loading effect removed)')) +
    card(_L('÷ 같은 총액 균등', '÷ Same total, even'), _vxVs(sm.vsSame), s.basis === 'extra' ? _L('같은 돈을 고르게 넣었다면', 'if the same money went in evenly') : _L('같은 총액 모드라 ÷단순과 같다', 'same as ÷ plain in Same-total mode')) +
    card(_L('XIRR 차이', 'XIRR gap'), pp(sm.dxirr), _L('전략 − 단순 적립 (금액가중 연수익률)', 'strategy − plain DCA (money-weighted annual return)')) +
    card(_L('평가액 MDD', 'Value MDD'), `${fmtPct(m.strat.mdd)}`, `${PL} ${fmtPct(m.plain.mdd)} · ${_L('차이', 'gap')} ${pp(sm.dmdd)}`) +
    card(_L('원금 대비 최대 손실', 'Max loss vs principal'), fmtPct(m.strat.minPnl), `${PL} ${fmtPct(m.plain.minPnl)}`) +
    card(_L('증액된 매수', 'Boosted buys'), fmtPct(sm.boostShare),
      _L(`${sm.nBuys.toLocaleString('en-US')}회 중 · 추가 투입 ${s.basis === 'extra' ? fmtPct(sm.extraRatio) : '0%(같은 총액)'}`,
        `of ${sm.nBuys.toLocaleString('en-US')} buys · extra money ${s.basis === 'extra' ? fmtPct(sm.extraRatio) : '0% (same total)'}`)) +
    card(_L('한 달 최대 지출', 'Max spend in a month'), _snMoney(sm.maxMonth), _L(`단순 적립은 최대 ${_snMoney(sm.plainMaxMonth)} — 필요한 지갑 여유`, `plain DCA at most ${_snMoney(sm.plainMaxMonth)} — the wallet room you need`));
  const vb = document.getElementById('sn-verdict');
  const g = sm.vsTilt - 1, tie = Math.abs(g) < 0.02;
  vb.className = 'lab-verdict ' + (tie ? 'verdict-tie' : (g > 0 ? 'verdict-win' : 'verdict-lose'));
  const pc = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  if (IS_EN) {
    vb.innerHTML =
      `<b>${_dcaTicker(r.asset)}</b> · ${m.strat.start}~${m.strat.end} · ${s.freq === 'D' ? 'daily' : 'monthly'} DCA — ` +
      `the ${label} signal is <b>${pc(sm.vsPlain - 1)}</b> vs plain DCA, <b>${pc(sm.vsSame - 1)}</b> vs same total evenly, ` +
      `and <b>${pc(g)} vs the time-tilt control</b>` +
      `<div class="lab-verdict-sub">` +
      (s.basis === 'extra'
        ? `Total contributions rose by <b>${fmtPct(sm.extraRatio)}</b>, so most of “÷ plain” is the share of the extra money. `
        : '') +
      (tie ? 'The gap vs the time-tilt control is under 2%, so the signal contributes practically nothing. '
        : g > 0 ? 'It beat the time-tilt control — it did better than simply front-loading by the same amount without looking at the signal. '
          : 'It lost to the time-tilt control — simply front-loading by the same amount without looking at the signal did as well or better. ') +
      `Value MDD stays about the same, ${fmtPct(m.plain.mdd)} → ${fmtPct(m.strat.mdd)} (100% in the same asset). ` +
      `This is the conclusion for one period, so also check <b>Rolling start dates</b> at the bottom.</div>`;
    return;
  }
  vb.innerHTML =
    `<b>${_dcaTicker(r.asset)}</b> · ${m.strat.start}~${m.strat.end} · ${s.freq === 'D' ? '매일' : '매월'} 적립 — ` +
    `${label} 연동은 단순 적립 대비 <b>${pc(sm.vsPlain - 1)}</b>, 같은 총액 균등 대비 <b>${pc(sm.vsSame - 1)}</b>, ` +
    `<b>시간대조군 대비 ${pc(g)}</b>` +
    `<div class="lab-verdict-sub">` +
    (s.basis === 'extra'
      ? `총 납입이 <b>${fmtPct(sm.extraRatio)}</b> 늘었으므로 '÷ 단순'의 대부분은 더 넣은 돈의 몫입니다. `
      : '') +
    (tie ? '시간대조군과의 차이가 2% 미만이라 신호의 기여는 사실상 없습니다. '
      : g > 0 ? '시간대조군을 이겼습니다. 신호를 보지 않고 같은 기간만큼 앞당겨 넣기만 한 것보다 나았다는 뜻입니다. '
        : '시간대조군에 졌습니다. 신호를 보지 않고 같은 기간만큼 앞당겨 넣기만 해도 같거나 더 나았다는 뜻입니다. ') +
    `평가액 MDD는 ${fmtPct(m.plain.mdd)} → ${fmtPct(m.strat.mdd)}로 거의 그대로입니다(같은 자산을 100% 보유). ` +
    `한 구간의 결론이니 맨 아래 <b>시작 시점 롤링</b>을 같이 보세요.</div>`;
}

function _snRenderBoard(r) {
  const s = state.sn;
  const xr = x => (isFinite(x) ? (x * 100).toFixed(1) + '%' : '—');
  // 핵심 열(÷ 시간대조군)을 이름 바로 옆에 둔다 — 좁은 화면에서 가로 스크롤 뒤로 숨지 않게
  const head = IS_EN
    ? ['Signal (band table)', '÷ Time-tilt control', '÷ Same total', '÷ Plain', 'Boosted buys', 'Extra money', 'Max in a month',
      'Final value', 'XIRR', 'Value MDD', 'Max loss vs principal']
    : ['신호 (구간표)', '÷ 시간대조군', '÷ 같은 총액', '÷ 단순', '증액된 매수', '추가 투입', '한 달 최대',
      '최종 평가액', 'XIRR', '평가액 MDD', '원금 대비 최대손실'];
  const cls = v => (isFinite(v) ? (v > 1.02 ? ' class="pos"' : v < 0.98 ? ' class="neg"' : '') : '');
  const p0 = r.all[DCASIM.SIGNAL_KINDS[0]].metrics.plain, p0s = r.all[DCASIM.SIGNAL_KINDS[0]].summary;
  const row = (kind, name, m, sm) => {
    const cells = [name, fmtPct(sm.boostShare), s.basis === 'extra' ? fmtPct(sm.extraRatio) : '0%',
      _snMoney(sm.maxMonth), `<b>${_snMoney(m.final)}</b>`, xr(m.xirr), fmtPct(m.mdd), fmtPct(m.minPnl)];
    const ratios = [sm.vsTilt, sm.vsSame, sm.vsPlain];
    return `<tr${kind ? ` data-kind="${kind}" style="cursor:pointer"` : ''}${kind === s.kind ? ' class="active-row"' : ''}>` +
      `<td data-label="${head[0]}" class="name">${cells[0]}</td>` +
      ratios.map((v, i) => `<td data-label="${head[1 + i]}"${cls(v)}>${kind ? (i === 0 ? `<b>${_vxVs(v)}</b>` : _vxVs(v)) : '—'}</td>`).join('') +
      cells.slice(1).map((c, i) => `<td data-label="${head[4 + i]}">${c}</td>`).join('') +
      '</tr>';
  };
  const rows = DCASIM.SIGNAL_KINDS.map(k => row(k,
    `${k === s.kind ? '▶ ' : ''}<b>${SN_KIND[k].label}</b><div class="muted" style="font-size:.75rem">${_snTierWords(k)}</div>`,
    r.all[k].metrics.strat, r.all[k].summary)).join('') +
    row(null, _L('단순 적립 <span class="muted">(배수 없음)</span>', 'Plain DCA <span class="muted">(no multiple)</span>'), p0,
      { boostShare: 0, extraRatio: 0, maxMonth: p0s.plainMaxMonth });
  document.getElementById('sn-board').innerHTML =
    `<thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody>`;
  const best = DCASIM.SIGNAL_KINDS.map(k => [k, r.all[k].summary.vsTilt]).filter(x => isFinite(x[1])).sort((a, b) => b[1] - a[1])[0];
  document.getElementById('sn-board-note').innerHTML = best
    ? _L(`이 구간에서 시간대조군 대비 가장 나은 신호는 <b>${SN_KIND[best[0]].label}</b>(${_vxVs(best[1])})입니다. ` +
      `'추가 투입' 대비 '÷ 시간대조군'이 작으면 효율이 낮은 신호입니다. 자주 켜지는 신호(예: 급락일 구간을 낮게 잡은 경우)는 돈만 더 들고 얻는 게 적습니다.`,
      `In this period the best signal against the time-tilt control is <b>${SN_KIND[best[0]].label}</b> (${_vxVs(best[1])}). ` +
      `A signal with a small “÷ Time-tilt control” relative to its “Extra money” is inefficient. Signals that fire often (e.g. a low crash-day threshold) cost more money and gain little.`)
    : '';
}

function _snRenderEquity(r) {
  const d = state.sn.d, c = r.cur, ccy = _snCcy();
  const hov = ccy === 'usd' ? '$%{y:,.0f}' : '%{y:,.0f}원';
  const n = r.hi - r.lo + 1, idx = DCASIM.downsampleIdx(n, 1200), x = idx.map(i => d.dates[r.lo + i]);
  const L = _snNames(SN_KIND[state.sn.kind].label);
  const CS = _L('납입 누계(전략)', 'Contributions (strategy)'), CP = _L('납입 누계(단순)', 'Contributions (plain)');
  const traces = [
    { type: 'scatter', mode: 'lines', name: CS, x, y: idx.map(i => c.sims.strat.cost[i]),
      line: { width: 1.2, color: SN_COL.cost, dash: 'dot' }, hovertemplate: hov + `<extra>${CS}</extra>` },
  ];
  if (state.sn.basis === 'extra') traces.push({ type: 'scatter', mode: 'lines', name: CP, x,
    y: idx.map(i => c.sims.plain.cost[i]), line: { width: 1, color: SN_COL.cost, dash: 'dash' },
    hovertemplate: hov + `<extra>${CP}</extra>` });
  ['plain', 'same', 'tilt', 'strat'].forEach(k => {
    if (k === 'same' && state.sn.basis === 'flex') return;   // flex 에선 same ≡ plain
    traces.push({ type: 'scatter', mode: 'lines', name: L[k], x, y: idx.map(i => c.sims[k].equity[i]),
      line: { width: k === 'strat' ? 2.2 : 1.5, color: SN_COL[k], dash: k === 'tilt' ? 'dot' : (k === 'same' ? 'dash' : 'solid') },
      hovertemplate: hov + '<extra>' + L[k] + '</extra>' });
  });
  const layout = baseLayout(_L('평가액 vs 납입 누계', 'Value vs cumulative contributions'),
    ccy === 'usd' ? _L('금액 ($, 로그축)', 'Amount ($, log axis)') : _L('금액 (원, 로그축)', 'Amount (₩, log axis)'));
  layout.yaxis.type = 'log';
  const rg = _dcaLogRange([].concat(...traces.map(t => t.y)), ccy);
  if (rg) {
    layout.yaxis.range = [Math.log10(rg.lo), Math.log10(rg.hi * 1.3)];
    const tk = _dcaMoneyTicks(rg.lo, rg.hi, ccy);
    if (tk) Object.assign(layout.yaxis, tk);
  }
  Plotly.react('sn-equity', traces, layout, PLOTCFG);
}

function _snRenderSignal(r) {
  const s = state.sn, d = s.d, meta = SN_KIND[s.kind], dep = _snDepth(s.kind), mult = _snMult(s.kind);
  const n = r.hi - r.lo + 1, B = Math.max(1, Math.ceil(n / 1200));
  // 구간별 최대값으로 줄인다 — 급락일처럼 하루짜리 신호가 다운샘플에 묻히지 않게
  const x = [], yd = [], ym = [];
  for (let b = 0; b < n; b += B) {
    let md = -Infinity, mm = -Infinity;
    for (let i = b; i < Math.min(n, b + B); i++) {
      const v = dep[r.lo + i]; if (isFinite(v) && v > md) md = v;
      if (mult[r.lo + i] > mm) mm = mult[r.lo + i];
    }
    x.push(d.dates[r.lo + b]); yd.push(isFinite(md) ? (meta.pct ? md * 100 : md) : null); ym.push(mm);
  }
  const muted = cssVar('--chart-muted');
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L('그날 매수 배수(우축)', 'That day’s buy multiple (right axis)'), x, y: ym, yaxis: 'y2', line: { width: 0.8, color: muted, shape: 'hv' },
      fill: 'tozeroy', fillcolor: 'rgba(37,99,235,0.12)', hovertemplate: `%{y:.2f}${_L('배', '×')}<extra>${_L('배수', 'Multiple')}</extra>` },
    { type: 'scatter', mode: 'lines', name: `${meta.label}${meta.pct ? ' (%)' : ''}`, x, y: yd,
      line: { width: 1.4, color: SN_COL.plain }, hovertemplate: (meta.pct ? '%{y:.1f}%' : '%{y:.1f}') + `<extra>${meta.label}</extra>` },
  ];
  const layout = baseLayout(_L(`${meta.label} — 공포 깊이와 매수 배수`, `${meta.label} — depth of fear and buy multiple`), meta.pct ? _L('공포 깊이 (%)', 'Depth of fear (%)') : 'VIX');
  layout.yaxis2 = { overlaying: 'y', side: 'right', showgrid: false, rangemode: 'tozero', tickformat: '.1f', ticksuffix: _L('배', '×'), tickfont: { color: muted } };
  layout.margin = Object.assign({}, layout.margin, { r: 56 });
  layout.shapes = s.tiers[s.kind].edges.map(e => ({ type: 'line', xref: 'paper', x0: 0, x1: 1,
    y0: meta.pct ? e * 100 : e, y1: meta.pct ? e * 100 : e, line: { color: muted, width: 1, dash: 'dash' } }));
  layout.height = 320;
  Plotly.react('sn-signal', traces, layout, PLOTCFG);
}

function _snRenderRoll() {
  const s = state.sn; if (!s) return;
  const d = s.d, sp = _snSpan(); if (!sp) return;
  const lo = d.dates.indexOf(sp[0]), hi = d.dates.length - 1;
  const monthly = _snMonthly(), years = s.rollYears, step = s.freq === 'D' ? 3 : 1;
  const t = s.tiers[s.kind];
  const key = JSON.stringify([s.asset, s.kind, s.ddref, t, s.source, s.price, s.ccy, s.freq, s.basis, years, monthly]);
  let rows = s._roll.get(key);
  if (!rows) {
    const ret = DCASIM.assetReturns(d, _snAsset(), lo, hi, s.source).ret;
    const o = _snOpts(lo); delete o.offset; o.step = step;
    rows = DCASIM.rollingSignal(d.dates, ret, d.fx, lo, hi, _snMult(s.kind), years, monthly, o);
    s._roll.set(key, rows);
  }
  const cards = document.getElementById('sn-roll-cards'), vb = document.getElementById('sn-roll-verdict');
  if (!rows.length) {
    cards.innerHTML = ''; Plotly.purge('sn-roll');
    vb.className = 'lab-verdict verdict-tie';
    vb.textContent = _L(`가용 이력(${sp[0]}~)이 ${years}년 창을 하나도 채우지 못합니다. 창 길이를 줄이거나 '합성 확장 포함'을 켜 보세요.`,
      `The available history (${sp[0]}~) cannot fill a single ${years}-yr window. Shorten the window or turn on “Incl. synthetic extension”.`);
    return;
  }
  const sum = DCASIM.rollingSignalSummary(rows);
  const med = arr => { const v = arr.filter(isFinite).sort((a, b) => a - b); return v.length ? v[Math.round(0.5 * (v.length - 1))] : NaN; };
  const card = (l, v, sub) => `<div class="ext-card"><div class="lab">${l}</div><div class="val">${v}</div><div class="sub">${sub || ''}</div></div>`;
  const q = o => o ? `${_L('중앙값', 'median')} ${_vxVs(o.p50)} · p10~p90 ${_vxVs(o.p10)} ~ ${_vxVs(o.p90)}` : '';
  const pctInt = v => (isFinite(v) ? (v * 100).toFixed(0) + '%' : '—');
  const dx = med(rows.map(x => x.dxirr)), dm = med(rows.map(x => x.dmdd)), ex = med(rows.map(x => x.extra_ratio));
  cards.innerHTML =
    card(_L('창 수', 'Windows'), `${sum.n}${_L('개', '')}`,
      _L(`${years}년 창 · 시작 ${rows[0].start} ~ ${rows[rows.length - 1].start}${step > 1 ? ` · ${step}개월 간격` : ''}`,
        `${years}-yr windows · starts ${rows[0].start} ~ ${rows[rows.length - 1].start}${step > 1 ? ` · every ${step} months` : ''}`)) +
    card(_L('시간대조군을 이긴 창', 'Windows that beat the time-tilt control'), pctInt(sum.vs_tilt && sum.vs_tilt.win_rate), q(sum.vs_tilt)) +
    card(_L('같은 총액 균등을 이긴 창', 'Windows that beat same total, even'), pctInt(sum.vs_same && sum.vs_same.win_rate), q(sum.vs_same)) +
    card(_L('XIRR 차이 (중앙값)', 'XIRR gap (median)'), (isFinite(dx) ? (dx >= 0 ? '+' : '') + (dx * 100).toFixed(2) + '%p' : '—'),
      _L(`MDD 차이 중앙값 ${isFinite(dm) ? (dm >= 0 ? '+' : '') + (dm * 100).toFixed(1) + '%p' : '—'} · 추가 투입 중앙값 ${fmtPct(ex)}`,
        `median MDD gap ${isFinite(dm) ? (dm >= 0 ? '+' : '') + (dm * 100).toFixed(1) + '%p' : '—'} · median extra money ${fmtPct(ex)}`));
  const x = rows.map(rr => rr.start);
  const traces = [
    { type: 'scatter', mode: 'lines', name: _L('÷ 시간대조군', '÷ Time-tilt control'), x, y: rows.map(rr => rr.vs_tilt),
      line: { width: 2, color: SN_COL.tilt }, hovertemplate: `%{y:.3f}${_L('배', '×')}<extra>${_L('÷ 시간대조군', '÷ Time-tilt control')}</extra>` },
    { type: 'scatter', mode: 'lines', name: _L('÷ 같은 총액 균등', '÷ Same total, even'), x, y: rows.map(rr => rr.vs_same),
      line: { width: 1.5, color: SN_COL.same }, hovertemplate: `%{y:.3f}${_L('배', '×')}<extra>${_L('÷ 같은 총액', '÷ Same total')}</extra>` },
  ];
  const layout = baseLayout(`시작 월별 성과비 (${years}년 적립 · 1.0 위 = 신호 승)`, _L('배 (로그축)', '× (log axis)'));
  layout.yaxis.type = 'log';
  layout.xaxis.title = { text: '창 시작 월', font: { color: cssVar('--chart-muted') } };
  layout.shapes = [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 1, y1: 1, line: { color: cssVar('--chart-muted'), width: 1, dash: 'dash' } }];
  Plotly.react('sn-roll', traces, layout, PLOTCFG);
  const w = sum.vs_tilt ? sum.vs_tilt.win_rate : NaN;
  vb.className = 'lab-verdict ' + (!isFinite(w) || Math.abs(w - 0.5) < 0.1 ? 'verdict-tie' : (w > 0.5 ? 'verdict-win' : 'verdict-lose'));
  if (IS_EN) {
    vb.innerHTML = `Of ${sum.n} ${years}-yr windows, <b>${Math.round(w * sum.n)} (${pctInt(w)})</b> beat the time-tilt control, ` +
      `median ${_vxVs(sum.vs_tilt.p50)}` +
      `<div class="lab-verdict-sub">Even with a high win rate, if the <b>margin</b> is small (median +1~3%) the real benefit is small too. ` +
      `If the winning windows bunch up in particular eras, it is not a general edge but a result that hangs on <b>a few bear markets</b> (2008 · 2020 · 2022, etc.).</div>`;
    return;
  }
  vb.innerHTML = `${years}년 창 ${sum.n}개 중 시간대조군을 이긴 창은 <b>${Math.round(w * sum.n)}개(${pctInt(w)})</b>, ` +
    `중앙값 ${_vxVs(sum.vs_tilt.p50)}` +
    `<div class="lab-verdict-sub">이기는 비율이 높아도 <b>폭</b>이 작으면(중앙값 +1~3%) 실익도 작습니다. ` +
    `이긴 창이 특정 시기에 몰려 있으면 일반적인 우위가 아니라 <b>하락장 몇 번</b>(2008·2020·2022 등)에 달린 결과입니다.</div>`;
}

// =============================================================================
// 리밸런싱 주기 보기 (2026-11-30) — 정적 배분은 데이터셋마다 분기·반기 두 벌을 싣는다(run_allocation --extra-rebalance).
// 곡선 이름의 주기 표기('… · 분기 · …' / '… · 반기 · …')로 가른다. 정적 탭 · 전략 비교 · 전체 전략 랭킹이 같은 선택을
// 공유하고(한 화면에서 반기를 고르면 다른 화면도 반기), 다음 방문에도 기억한다(브라우저 저장 — 없으면 반기).
// 기본 반기(2026-11-30 사용자 요청 — 실제 운용 주기). 반기 곡선이 없는 데이터(구버전 게시본)면 주기로 거르지 않는다.
// =============================================================================
const REBAL_Q_RE = /·\s*분기(?=\s*·|\s*$)/, REBAL_S_RE = /·\s*반기(?=\s*·|\s*$)/;
const REBAL_VIEWS = ['quarterly', 'semiannual', 'both'];
state.rebalView = (() => {
  try { const v = localStorage.getItem('ql.rebalView'); if (REBAL_VIEWS.includes(v)) return v; } catch (e) { /* 저장소 차단 */ }
  return 'semiannual';
})();
function _setRebalView(v) {
  if (!REBAL_VIEWS.includes(v)) return;
  state.rebalView = v;
  try { localStorage.setItem('ql.rebalView', v); } catch (e) { /* 저장소 차단 — 이번 방문만 */ }
}
/** 주기 표기가 없는 곡선(동적 · 모멘텀 · 벤치마크)은 언제나 보인다. */
function _rebalOk(name) {
  const v = state.rebalView;
  if (v === 'semiannual') return !REBAL_Q_RE.test(name);
  if (v === 'quarterly') return !REBAL_S_RE.test(name);
  return true;
}
function _hasBothRebal(series) {
  return series.some(x => REBAL_Q_RE.test(x.name)) && series.some(x => REBAL_S_RE.test(x.name));
}
function _rebalSyncButtons(sel) {
  document.querySelectorAll(`${sel} button[data-rv]`).forEach(b => {
    const on = b.dataset.rv === state.rebalView;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function _rebalRowShow(show) {
  const row = document.getElementById('rebal-view-row'); if (row) row.classList.toggle('hidden', !show);
  if (show) _rebalSyncButtons('#rebal-view');
  const h = document.getElementById('rebal-view-hint');
  if (h && show) h.textContent = state.compareCtx ? '동적 전략·기준선은 주기와 무관하게 늘 표시'
    : (state.rebalView === 'quarterly' ? '' : '아래 자산배분 추이 · 리밸런싱 내역 · 밴드/200일선 A/B 패널은 분기 기준');
}
/** 정적 프리셋 화면(단일 데이터셋): 분기·반기 곡선이 둘 다 있으면 주기 버튼을 보이고 고른 주기의 곡선만 체크. */
function applyRebalView(rerender) {
  const d = state.data;
  const on = !!(d && !state.compareCtx && Array.isArray(d.series) && _hasBothRebal(d.series));
  _rebalRowShow(on);
  if (!on) return;
  document.querySelectorAll('#strategy-list input').forEach(c => { c.checked = _rebalOk(c.value); });
  const sel = document.getElementById('alloc-rebal');
  if (sel && state.allocCtx) sel.value = _allocSelValue();
  if (rerender) render();
}
/** 전문가용 리밸런싱 셀렉터의 표시값 — 주기 보기가 '반기'면 반기, 아니면 데이터셋 기본(분기). */
function _allocSelValue() {
  const ctx = state.allocCtx;
  return (ctx && ctx.hasSemi && state.rebalView === 'semiannual') ? 'semiannual' : (ctx ? ctx.defaultRebal : 'quarterly');
}
function setupRebalView() {
  const box = document.getElementById('rebal-view'); if (!box) return;
  box.addEventListener('click', e => {
    const b = e.target.closest('button[data-rv]'); if (!b) return;
    _setRebalView(b.dataset.rv);
    if (state.compareCtx) applyCompareView(true); else applyRebalView(true);
  });
}

// =============================================================================
// 전략 비교 보기 (2026-11-30) — 동일 기간 · 밴드 · MA200 토글, 기본 정렬 CAGR 높은 순, 이름 → 그 전략의 탭.
// 정적 배분은 프리셋마다 4변형(밴드 20%/OFF × MA200 유무)이라 71개가 한꺼번에 나오면 읽을 수 없다 → 기본은
// '밴드 OFF · MA200 없음'만. 전략마다 검증 기간이 달라(1871~ vs 2008~) 같은 잣대가 아니므로 '동일 기간'을 켜면
// 지금 보이는 전략이 모두 존재하는 구간으로 지표를 다시 계산한다(구간 선택과 같은 경로 — 클라이언트 재계산).
// =============================================================================
// 정적 배분 변형 표시만 잡는다: '… · 밴드 20%', '… · MA200'. /MA200/ 만 쓰면 모멘텀의 'VWMA200' 이 걸린다.
const CMP_BAND_RE = /밴드\s*\d+%/, CMP_MA_RE = /·\s*MA200\b/;
Object.assign(state, { cmp: { common: false, band: false, ma: false }, compareCtx: null, compareSrc: null, _sortByCompare: false, _cmpTabCommon: false });
function _cmpVisible(name) {
  return (!CMP_BAND_RE.test(name) || state.cmp.band) && (!CMP_MA_RE.test(name) || state.cmp.ma) &&
    (!(state.compareCtx && state.compareCtx.hasRebal) || _rebalOk(name));
}
// 기본 시작일 — 정적 배분 일부는 1871년부터라 '전체'로 열면 앞 120년이 화면을 차지하고, 대부분의 전략(2000년대~)은
// 오른쪽 끝에 몰린다. 1990년부터 보여 주고, 처음부터 보려면 기간의 '전체' 버튼.
const CMP_DEFAULT_START = '1990-01-01';
function _cmpDefaultPeriod() {
  const ctx = state.compareCtx;
  if (ctx && !ctx.only && state.globalStart && state.globalStart < CMP_DEFAULT_START && CMP_DEFAULT_START < state.globalEnd) {
    document.getElementById('start').value = CMP_DEFAULT_START;
    document.getElementById('end').value = state.globalEnd;
    clearPresetActive();
  } else setActivePreset(0);
}
function _cmpReset() {
  state.compareCtx = null; state.compareSrc = null;
  const row = document.getElementById('compare-row'); if (row) row.classList.add('hidden');
  if (state._sortByCompare) { state.sort = { col: null, dir: -1 }; state._sortByCompare = false; }
}
/** 사용자가 기간(버튼·날짜)을 직접 바꾸면 '동일 기간'은 꺼진다 — 둘이 서로 덮어쓰지 않게. */
function _cmpUserPeriod() {
  if (state.compareCtx && state.compareCtx.winNote) {    // '랭킹에서 고른 기간' 안내는 기간을 바꾸면 거둔다
    state.compareCtx.winNote = false;
    const mn = document.getElementById('multi-note'); if (mn) mn.classList.add('hidden');
  }
  if (!state.compareCtx || !state.cmp.common) return;
  state.cmp.common = false; if (!state.compareCtx.only) state._cmpTabCommon = false; _cmpSyncButtons();
  const mn = document.getElementById('multi-note'); if (mn) mn.classList.add('hidden');
}
function _cmpSyncButtons() {
  document.querySelectorAll('#cmp-toggles button').forEach(b => {
    const on = !!state.cmp[b.dataset.cmp];
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
/** resetPeriod: 처음 열 때 · '동일 기간'을 끌 때만 기간을 기본값(1990~)으로 — 밴드·MA200·주기 토글은 사용자가 고른 기간을 그대로 둔다. */
function applyCompareView(rerender, resetPeriod) {
  const row = document.getElementById('compare-row'); if (!row) return;
  const ctx = state.compareCtx;
  row.classList.toggle('hidden', !ctx);
  if (!ctx) return;
  _rebalRowShow(!ctx.only && !!ctx.hasRebal);
  const back = document.getElementById('cmp-back'); if (back) back.classList.toggle('hidden', !ctx.fromRanking);
  const bandBtn = row.querySelector('[data-cmp="band"]'), maBtn = row.querySelector('[data-cmp="ma"]');
  if (bandBtn) bandBtn.hidden = ctx.only || !ctx.hasBand;
  if (maBtn) maBtn.hidden = ctx.only || !ctx.hasMa;
  const boxes = [...document.querySelectorAll('#strategy-list input')];
  if (!ctx.only) boxes.forEach(c => { c.checked = _cmpVisible(c.value); });
  const shown = new Set(boxes.filter(c => c.checked).map(c => c.value));
  // 동일 기간 = 보이는 전략의 [시작, 끝] 교집합. 겹치지 않으면 적용하지 않고 알린다(억지로 맞춘 척하지 않는다).
  let win = null;
  if (state.cmp.common) {
    let lo = null, hi = null;
    for (const ser of state.data.series) {
      if (!shown.has(ser.name)) continue;
      const ds = (ser.dates || []).filter((d, i) => ser.nav[i] != null); if (!ds.length) continue;
      if (lo === null || ds[0] > lo) lo = ds[0];
      if (hi === null || ds[ds.length - 1] < hi) hi = ds[ds.length - 1];
    }
    if (lo && hi && lo < hi) {
      document.getElementById('start').value = lo; document.getElementById('end').value = hi;
      clearPresetActive(); win = { lo, hi };
    }
  } else if (resetPeriod) _cmpDefaultPeriod();
  _cmpSyncButtons();
  const hidden = boxes.length - shown.size;
  const hint = document.getElementById('cmp-hint');
  const y0 = String(state.globalStart || '').slice(0, 4);
  if (hint) hint.textContent = `${shown.size}개 표시` + (hidden && !ctx.only ? ` · 변형 ${hidden}개 숨김` : '') +
    (!ctx.only && !state.cmp.common && y0 && y0 < CMP_DEFAULT_START.slice(0, 4) ? ` · 기본 시작 1990년(기간 '전체' = ${y0}년~)` : '') +
    ' · 표의 전략 이름을 누르면 그 탭으로';
  _multiNote({ series: state.data.series.filter(x => shown.has(x.name)) }, win, state.cmp.common);
  if (rerender) render();
}
function setupCompareView() {
  const back = document.getElementById('cmp-back'); if (back) back.addEventListener('click', backToRanking);
  const box = document.getElementById('cmp-toggles'); if (!box) return;
  box.addEventListener('click', e => {
    const b = e.target.closest('button[data-cmp]'); if (!b || !state.compareCtx) return;
    state.cmp[b.dataset.cmp] = !state.cmp[b.dataset.cmp];
    if (b.dataset.cmp === 'common' && !state.compareCtx.only) state._cmpTabCommon = state.cmp.common;
    applyCompareView(true, b.dataset.cmp === 'common' && !state.cmp.common);   // 동일 기간을 끄면 기본 기간으로
  });
  // 동일 기간이 켜진 채 곡선을 직접 켜고 끄면(전문가용 체크박스) 교집합도 따라간다
  document.getElementById('strategy-list').addEventListener('change', () => {
    if (state.compareCtx && state.cmp.common) applyCompareView(false);
  }, true);
}

// =============================================================================
// 사이드 메뉴 · 위치 경로 · 이 페이지 목차 · 첫 화면 (2026-11-30)
// quantstack.app 처럼 "무엇이 어디 있고 지금 어디인가"가 늘 보이게 한다. **이동 상태기계는 그대로** 두고
// (setSuperCategory → setCategory → setGroup → setCurrency) 그 위에 얹는 입구다 — 메뉴 클릭은 gotoDataset 과
// 같은 '무음 내비 + 마지막 1회 로드' 규약을 따르므로 화면별 로직(도구·정량분석·플레이그라운드…)은 손대지 않는다.
// =============================================================================
const SUPER_DESC = {
  reco: '분야별 대표 전략 — 어디서 시작할지 고르는 큐레이션',
  guide: '용어 · 자산배분 · 전략 · 도구 사용법 — 처음이라면 여기부터',
  rank: '영역별 전략 순위 — CAGR · MDD · Sharpe 로 정렬, 같은 기간으로 다시 비교',
  alloc: '동적·정적 자산배분, 전략 비교 · 블렌딩, 정량분석',
  strat: '추세·모멘텀(미국 지수 · 한국 대형주), 레버리지 ETF(TQQQ · HFEA · 최적 레버리지), 레버리지 + 낙폭 방어(무한매수법 포함), 적립식 시뮬레이터',
  coin: '개별 코인(BTC · ETH · XRP — 매수후보유 · 적립 · 이동평균 추세), 코인 포트폴리오(비율 탐색), 코인 + 낙폭 방어',
  re: '아파트 지수 · 실거래 기반 갭투자, 전세 vs 매매, 지역 · 단지 조회',
  tools: '낙원계산기, 시장 심리, 추세 경보, 데이터 정확도',
  lab: '방법론 실험 — 로테이션 · 리밸 주기 · 과최적화 점검',
  guru: '논문 · 책으로 정량화된 거장 전략을 미국 · 일본에 — 버핏의 알파, 그레이엄(싼 주식), 그린블라트(싸고 좋은 주식), 오닐(강한 주식), 13F 보유 목록 따라 사기, 책 규칙 그대로(S&P 500)',
};
Object.assign(state, { home: false, snOpen: new Set(), snManual: new Set(), _snAutoCat: null, _tocSig: '' });

const _snEl = () => document.getElementById('sn-tree');
const _snLabelSup = s => SUPER_LABEL[s] || s;
const _snLabelCat = c => CAT_LABEL_NAV[c] || c;
function _snFirst(sup) {                      // 영역의 첫 분류·첫 그룹
  const c = catsInSuper(sup)[0]; return c ? [c, groupsIn(c)[0]] : [null, null];
}

/** 메뉴 항목 → 그 화면으로. 보던 통화가 그 화면에도 있으면 유지한다. */
function navTo(cat, group) {
  if (!cat || !group) return;
  const prevCur = state.nav.currency;
  state._navSilent = true;
  try { setSuperCategory(SUPER_OF[cat] || 'etc'); setCategory(cat); setGroup(group); }
  finally { state._navSilent = false; }
  const avail = currenciesFor(cat, group);
  setCurrency(avail.includes(prevCur) ? prevCur : pickCurrency(cat, group));
  _snCloseDrawer();
  window.scrollTo({ top: 0 });
  setTimeout(_resizeVisiblePlots, 1500);   // 숨긴 채 다른 폭에서 그려졌던 차트를 지금 폭으로
}

function buildSideNav() {
  const tree = _snEl(); if (!tree) return;
  const E = _esc;
  const leaf = (c, g, label, cls) =>
    `<button type="button" class="${cls}" data-cat="${E(c)}" data-group="${E(g)}">${E(label)}</button>`;
  const html = supersPresent().map(sup => {
    const cats = catsInSuper(sup);
    if (cats.length === 1 && groupsIn(cats[0]).length === 1)        // 추천·가이드처럼 화면이 하나뿐인 영역
      return `<div class="sn-sec" data-super="${E(sup)}">${leaf(cats[0], groupsIn(cats[0])[0], _snLabelSup(sup), 'sn-head sn-item-head')}</div>`;
    const inner = cats.map(c => {
      const gs = groupsIn(c);
      if (gs.length === 1) return leaf(c, gs[0], _snLabelCat(c), 'sn-item sn-cat-leaf');
      return `<div class="sn-cat-wrap" data-cat="${E(c)}">` +
        `<button type="button" class="sn-cat" data-cat-toggle="${E(c)}" aria-expanded="false">${E(_snLabelCat(c))}` +
        `<span class="sn-count">${gs.length}</span><span class="chev"></span></button>` +
        `<div class="sn-children" hidden>${gs.map((g, i) => {
          const sec = groupSection(c, g), prev = i ? groupSection(c, gs[i - 1]) : '';
          return (sec && sec !== prev ? `<div class="sn-subhead">${E(_tr(sec))}</div>` : '') + leaf(c, g, g, 'sn-item');
        }).join('')}</div></div>`;
    }).join('');
    return `<div class="sn-sec" data-super="${E(sup)}">` +
      `<button type="button" class="sn-head" data-super-toggle="${E(sup)}" aria-expanded="false">${E(_snLabelSup(sup))}<span class="chev"></span></button>` +
      `<div class="sn-children" hidden>${inner}</div></div>`;
  }).join('');
  // 휴대폰 전용 언어 토글(헤더 토글은 좁은 화면에서 숨김 — style.css .sn-lang-mobile) — 누르기는 i18n.js 가 [data-lang-box] 로 받는다
  const langBox = `<div class="sn-lang-mobile level-toggle notranslate" role="group" aria-label="언어 · Language" data-lang-box>` +
    `<button type="button" data-lang="ko" lang="ko"${IS_EN ? '' : ' class="active" aria-pressed="true"'}>한국어</button>` +
    `<button type="button" data-lang="en" lang="en"${IS_EN ? ' class="active" aria-pressed="true"' : ''}>English</button></div>`;
  tree.innerHTML = langBox + `<div class="sn-search-mobile"><input type="search" class="sn-search-in" placeholder="전략·화면 찾기" aria-label="전략·화면 찾기" autocomplete="off" /></div>` +
    html + `<div class="sn-noresult" hidden>찾는 항목이 없습니다.</div>`;
  if (!tree._wired) {
    tree.addEventListener('click', e => {
      const sh = e.target.closest('[data-super-toggle]');
      if (sh) { _snToggle(sh.dataset.superToggle); return; }
      const ct = e.target.closest('[data-cat-toggle]');
      if (ct) {
        const c = ct.dataset.catToggle;
        // 다른 분류의 머리를 누르면 그 분류의 첫 화면으로 가면서 펼친다(예전 분류 탭과 같은 동작).
        if (c !== state.nav.category || state.home) navTo(c, groupsIn(c)[0]);
        else _snToggle('c:' + c);
        return;
      }
      const it = e.target.closest('[data-group]');
      if (it) navTo(it.dataset.cat, it.dataset.group);
    });
    tree.addEventListener('input', e => { if (e.target.classList.contains('sn-search-in')) _snSearch(e.target.value, e.target); });
    tree.addEventListener('keydown', e => { if (e.target.classList.contains('sn-search-in')) _snSearchKey(e); });
    tree._wired = true;
  }
  syncSideNav();
}
function _snToggle(key) {   // 사용자가 직접 연 분류는 이동해도 접지 않는다(snManual)
  if (state.snOpen.has(key)) { state.snOpen.delete(key); state.snManual.delete(key); }
  else { state.snOpen.add(key); state.snManual.add(key); }
  _snApplyOpen();
}
function _snApplyOpen() {
  const tree = _snEl(); if (!tree || tree.classList.contains('searching')) return;
  tree.querySelectorAll('[data-super-toggle]').forEach(b => {
    const open = state.snOpen.has(b.dataset.superToggle);
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    b.nextElementSibling.hidden = !open;
  });
  tree.querySelectorAll('[data-cat-toggle]').forEach(b => {
    const open = state.snOpen.has('c:' + b.dataset.catToggle);
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    b.nextElementSibling.hidden = !open;
  });
}
/** 지금 위치를 메뉴에 표시(강조 + 조상 펼치기 + 보이게 스크롤) + 위치 경로 갱신. 모든 이동이 setCurrency 를 지나므로 거기서 부른다. */
function syncSideNav() {
  const tree = _snEl(); if (!tree || !tree.firstChild) { renderCrumbs(); return; }
  const { super: sup, category: cat, group } = state.nav;
  const here = !state.home;
  if (here && sup) state.snOpen.add(sup);
  if (here && cat) {   // 지금 분류는 펼치고, 직전에 '자동으로' 펼쳤던 분류는 접는다 — 돌아다닐수록 메뉴가 길어지지 않게
    const key = 'c:' + cat;
    if (state._snAutoCat && state._snAutoCat !== key && !state.snManual.has(state._snAutoCat)) state.snOpen.delete(state._snAutoCat);
    if (!state.snOpen.has(key) || !state.snManual.has(key)) { state.snOpen.add(key); state._snAutoCat = key; }
  }
  let cur = null;
  tree.querySelectorAll('[data-group]').forEach(b => {
    const on = here && b.dataset.cat === cat && b.dataset.group === group;
    b.classList.toggle('active', on);
    if (on) { b.setAttribute('aria-current', 'page'); cur = b; } else b.removeAttribute('aria-current');
  });
  tree.querySelectorAll('[data-cat-toggle]').forEach(b => b.classList.toggle('active', here && b.dataset.catToggle === cat));
  tree.querySelectorAll('[data-super-toggle]').forEach(b => b.classList.toggle('active', here && b.dataset.superToggle === sup));
  _snApplyOpen();
  if (cur) {
    const side = document.getElementById('sidenav');
    const r = cur.getBoundingClientRect(), sr = side.getBoundingClientRect();
    if (r.top < sr.top + 40 || r.bottom > sr.bottom - 40) cur.scrollIntoView({ block: 'center' });
  }
  renderCrumbs();
}

/** 위치 경로: 홈 › 영역 › 분류 › 화면. 같은 이름이 겹치면(추천 › 추천 전략 › 추천 전략) 줄인다. */
function renderCrumbs() {
  const el = document.getElementById('crumbs'); if (!el) return;
  if (state.home || !state.nav.category) { el.innerHTML = ''; return; }
  const { super: sup, category: cat, group } = state.nav;
  const sep = '<span class="sep">›</span>';
  const parts = ['<button type="button" data-crumb="home">홈</button>'];
  const supLab = _snLabelSup(sup).replace(/^[^\p{L}\p{N}]+/u, '');
  const catLab = _snLabelCat(cat);
  const single = catsInSuper(sup).length === 1;
  if (!single) parts.push(`<button type="button" data-crumb="super">${_esc(supLab)}</button>`);
  const multiGroup = groupsIn(cat).length > 1;
  if (multiGroup) {
    parts.push(`<button type="button" data-crumb="cat">${_esc(catLab)}</button>`);
    parts.push(`<span class="cur" aria-current="page">${_esc(group)}</span>`);
  } else parts.push(`<span class="cur" aria-current="page">${_esc(single ? supLab : catLab)}</span>`);
  el.innerHTML = parts.join(sep) +
    '<button type="button" class="crumb-share" data-crumb="share" ' +
    'title="이 화면의 주소를 복사합니다 — 유튜브 설명란·메신저에 붙여 넣으면 이 화면이 바로 열립니다">🔗 주소 복사</button>';
  if (!el._wired) {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-crumb]'); if (!b) return;
      if (b.dataset.crumb === 'share') return copyScreenUrl();
      if (b.dataset.crumb === 'home') return enterHome();
      if (b.dataset.crumb === 'super') { const [c, g] = _snFirst(state.nav.super); return navTo(c, g); }
      if (b.dataset.crumb === 'cat') return navTo(state.nav.category, groupsIn(state.nav.category)[0]);
    });
    el._wired = true;
  }
}

// ---- 첫 화면 ------------------------------------------------------------------
function enterHome() {
  state.home = true;
  state._lbOn = false;                     // 랭킹을 떠남 → 다음에 들어오면 선택을 비운다
  state._navToken++;                       // 진행 중이던 비동기 로드가 첫 화면을 덮지 않게
  setAnalyticsMode(false); setToolsMode(false);
  state.playground = false;
  document.body.classList.remove('blend-mode');
  document.body.classList.add('home-mode');
  const sec = document.getElementById('home-section'); if (sec) sec.classList.remove('hidden');
  const meta = document.getElementById('meta'); if (meta) meta.textContent = _L('쇼미더퀀트 — 주식 · 자산배분 · 코인 · 부동산 백테스트', 'Show Me the Quant — stock, asset-allocation and crypto backtests');
  setStatus('');
  renderHomeCards();
  syncSideNav();
  _syncUrl(null);                          // 첫 화면 = 해시 없는 사이트 주소
  _snCloseDrawer();
  window.scrollTo({ top: 0 });
  _scheduleToc();
}
function _leaveHome() {
  if (!state.home) return;
  state.home = false;
  document.body.classList.remove('home-mode');
  const sec = document.getElementById('home-section'); if (sec) sec.classList.add('hidden');
}
function renderHomeCards() {
  const box = document.getElementById('home-cards'); if (!box) return;
  box.innerHTML = supersPresent().map(sup => {
    const cats = catsInSuper(sup);
    const n = cats.reduce((a, c) => a + groupsIn(c).length, 0);
    const sub = cats.length > 1 ? cats.map(_snLabelCat).slice(0, 4).join(' · ') + (cats.length > 4 ? ' …' : '') : '';
    return `<button type="button" class="home-card" data-home-go="${_esc(sup)}">` +
      `<span class="hc-tag">${_esc(sub || _snLabelSup(sup).replace(/^[^\p{L}\p{N}]+/u, ''))}</span>` +
      `<span class="hc-title">${_esc(_snLabelSup(sup))}</span>` +
      `<span class="hc-desc">${_esc(SUPER_DESC[sup] || '')}</span>` +
      `<span class="hc-meta">${n > 1 ? `화면 ${n}개` : '바로 열기'} →</span></button>`;
  }).join('');
}

// ---- 이 페이지 목차(넓은 화면) ----------------------------------------------------
// 지금 보이는 본문 h2 로 만든다. 화면마다 구성이 달라(백테스트·도구·정량분석) 정적 목록을 둘 수 없고,
// 비동기 로드가 끝난 뒤에야 제목이 생기므로 main 의 class 변화(섹션 hidden 토글)를 지켜보다 다시 만든다.
let _tocTimer = null;
function _scheduleToc() { clearTimeout(_tocTimer); _tocTimer = setTimeout(buildToc, 250); }
function _tocLabel(h) {
  if (h.dataset && h.dataset.toc) return h.dataset.toc;
  const c = h.cloneNode(true);
  c.querySelectorAll('.muted, .badge, button').forEach(x => x.remove());
  const t = c.textContent.replace(/\s+/g, ' ').trim();
  return t.length > 30 ? t.slice(0, 29) + '…' : t;
}
function buildToc() {
  const toc = document.getElementById('toc'), list = document.getElementById('toc-list'), shell = document.querySelector('.shell');
  if (!toc || !list) return;
  // h2 가 없는 영역(백테스트 화면의 수익곡선·낙폭 차트 묶음)은 data-toc 이름표로 넣는다
  const hs = state.home ? [] : [...document.querySelectorAll('main h2, main [data-toc]')]
    .filter(h => h.offsetParent !== null && !h.closest('#home-section') && _tocLabel(h));
  const sig = hs.map(_tocLabel).join('|');
  if (sig === state._tocSig) return;
  state._tocSig = sig;
  const show = hs.length >= 2;
  const was = !toc.hidden;
  toc.hidden = !show; if (shell) shell.classList.toggle('has-toc', show);
  // 목차 칸이 생기거나 사라지면 본문 폭이 바뀐다 — 이미 그려진 차트가 패널 밖으로 삐져나오지 않게 다시 맞춘다
  if (was !== show) setTimeout(_resizeVisiblePlots, 60);
  if (!show) { list.innerHTML = ''; return; }
  list.innerHTML = hs.map((h, i) => {
    if (!h.id) h.id = 'sec-' + i + '-' + Math.random().toString(36).slice(2, 6);
    return `<li><a href="#${h.id}" data-toc-target="${h.id}">${_esc(_tocLabel(h))}</a></li>`;
  }).join('');
  _tocSpy();
}
function _tocSpy() {
  const links = [...document.querySelectorAll('#toc-list a')];
  if (!links.length) return;
  const off = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 56) + 24;
  let active = links[0];
  for (const a of links) {
    const h = document.getElementById(a.dataset.tocTarget);
    if (h && h.getBoundingClientRect().top - off <= 0) active = a;
  }
  links.forEach(a => a.classList.toggle('active', a === active));
}

// ---- 검색 · 서랍 ----------------------------------------------------------------
function _snSearch(q, src) {
  const tree = _snEl(); if (!tree) return;
  document.querySelectorAll('#sn-search, .sn-search-in').forEach(i => { if (i !== src && i.value !== q) i.value = q; });
  q = (q || '').trim().toLowerCase();
  tree.classList.toggle('searching', !!q);
  let hits = 0;
  tree.querySelectorAll('[data-group]').forEach(b => {
    const cl = _snLabelCat(b.dataset.cat), sl = _snLabelSup(SUPER_OF[b.dataset.cat] || '');
    // 영어 모드: 메뉴 글자(textContent)는 이미 영어 — 분류·영역 이름도 영어로 더하고, 한국어 원래 이름(data-group)도 남겨 둘 다 찾힌다
    const hay = (b.textContent + ' ' + cl + ' ' + sl + (IS_EN ? ' ' + _tr(cl) + ' ' + _tr(sl) + ' ' + (b.dataset.group || '') : '')).toLowerCase();
    const miss = !!q && !hay.includes(q);
    b.classList.toggle('sn-miss', miss); if (!miss) hits++;
  });
  tree.querySelectorAll('.sn-cat-wrap').forEach(w => w.classList.toggle('sn-empty', !!q && !w.querySelector('[data-group]:not(.sn-miss)')));
  tree.querySelectorAll('.sn-sec').forEach(s => s.classList.toggle('sn-empty', !!q && !s.querySelector('[data-group]:not(.sn-miss)')));
  tree.querySelectorAll('.sn-children').forEach(c => { if (q) c.hidden = false; });
  const nr = tree.querySelector('.sn-noresult'); if (nr) nr.hidden = !(q && !hits);
  if (!q) _snApplyOpen();
  if (q && window.matchMedia('(max-width: 1023px)').matches) _snOpenDrawer();
}
function _snSearchKey(e) {
  if (e.key === 'Enter') {
    const first = _snEl().querySelector('[data-group]:not(.sn-miss)');
    if (first) { _snSearch('', null); e.target.value = ''; e.target.blur(); navTo(first.dataset.cat, first.dataset.group); }
  } else if (e.key === 'Escape') { e.target.value = ''; _snSearch('', e.target); e.target.blur(); }
}
function _snOpenDrawer() {
  document.body.classList.add('sn-drawer');
  const bd = document.getElementById('sn-backdrop'); if (bd) bd.hidden = false;
  const b = document.getElementById('sn-open'); if (b) b.setAttribute('aria-expanded', 'true');
}
function _snCloseDrawer() {
  document.body.classList.remove('sn-drawer');
  const bd = document.getElementById('sn-backdrop'); if (bd) bd.hidden = true;
  const b = document.getElementById('sn-open'); if (b) b.setAttribute('aria-expanded', 'false');
}
function setupSideNav() {
  const open = document.getElementById('sn-open');
  if (open) open.addEventListener('click', () => document.body.classList.contains('sn-drawer') ? _snCloseDrawer() : _snOpenDrawer());
  const bd = document.getElementById('sn-backdrop'); if (bd) bd.addEventListener('click', _snCloseDrawer);
  const brand = document.getElementById('brand');
  if (brand) brand.addEventListener('click', e => { e.preventDefault(); enterHome(); });
  const top = document.getElementById('sn-search');
  if (top) { top.addEventListener('input', () => _snSearch(top.value, top)); top.addEventListener('keydown', _snSearchKey); }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') _snCloseDrawer();
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
    if (e.key === '/' && !typing) {
      const inp = window.matchMedia('(max-width: 759px)').matches ? (_snOpenDrawer(), document.querySelector('.sn-search-in')) : top;
      if (inp) { e.preventDefault(); inp.focus(); }
    }
  });
  document.addEventListener('click', e => {             // 첫 화면 카드·버튼
    const b = e.target.closest('[data-home-go]'); if (!b) return;
    const [c, g] = _snFirst(b.dataset.homeGo); navTo(c, g);
  });
  document.addEventListener('click', e => {             // 정적 HTML 안의 데이터셋 딥링크(<a data-goto-id="...">)
    const a = e.target.closest('[data-goto-id]'); if (!a) return;
    e.preventDefault(); gotoDataset(a.dataset.gotoId);
  });
  document.getElementById('toc-list').addEventListener('click', e => {
    const a = e.target.closest('a[data-toc-target]'); if (!a) return;
    e.preventDefault();
    const h = document.getElementById(a.dataset.tocTarget);
    if (h) window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' });
  });
  let rsz = null;
  window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(_resizeVisiblePlots, 300); });
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => { ticking = false; _tocSpy(); });
  }, { passive: true });
  const main = document.querySelector('main');
  if (main && 'MutationObserver' in window)
    new MutationObserver(_scheduleToc).observe(main, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'], childList: true });
}

// 표 머리글 용어 툴팁(2026-12-03 사용자 요청: Sharpe·Sortino·Calmar·XIRR 등에 마우스를 올리면 뜻을 보이게).
// 풀이 문구는 gloss.js 한 곳에. 성과표·랭킹은 그리는 곳에서 직접 붙이고(_gloss), 나머지 표는 여러 모듈이
// innerHTML 로 그려서 그리는 곳마다 고치지 않고 새 <th> 가 DOM 에 붙을 때 한 번 훑는다(setupHeaderTips).
// 이미 title 이 있는 머리글(효율선·경보 등 그 표만의 설명)은 건드리지 않는다.
function _gloss(label) { return window.GLOSS ? GLOSS.glossFor(label) : null; }
function setupHeaderTips() {
  if (!window.GLOSS || typeof MutationObserver === 'undefined') return;
  const scan = () => document.querySelectorAll('th:not([data-gloss])').forEach(th => {
    th.dataset.gloss = '';                       // 한 번만 본다(머리글을 다시 그리면 새 th 라 다시 훑음)
    if (th.hasAttribute('title')) return;
    const g = _gloss(th.textContent);
    if (g) { th.title = g; th.classList.add('has-tip'); }
  });
  let queued = false;
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; scan(); }); } };
  // 차트 갱신 등 th 와 무관한 변경엔 훑지 않는다 — 붙은 노드가 th 이거나 th 를 품을 때만.
  new MutationObserver(recs => {
    for (const r of recs) for (const n of r.addedNodes) {
      if (n.nodeType === 1 && (n.tagName === 'TH' || n.querySelector('th'))) { queue(); return; }
    }
  }).observe(document.body, { childList: true, subtree: true });
  scan();
}

// =============================================================================
// 화면 주소(딥링크) — 2026-12-03 사용자 요청(사이트 공개 + 유튜브 설명란 링크).
// 화면마다 고유 주소 <사이트>/#/<manifest id> (예: …/#/us_levdef_tqqq_real_krw) — 그 주소로 들어오면 그 화면이 바로 열린다.
// 해시(#) 방식이라 서버 설정 없이 GitHub Pages · Cloudflare Pages · 자체 도메인 어디서나 같은 꼴로 산다.
// 화면 이동은 모두 setCurrency(실제로 화면을 여는 순간)·enterHome 을 지나므로 거기서 주소를 맞추고(_syncUrl),
// 뒤로·앞으로(popstate)·주소창 직접 입력(hashchange)은 _openFromUrl 이 받는다. 우리가 쌓은 기록에는
// history.state = {ql: id | URL_HOME} 을 남겨 '#' 링크·'#섹션' 같은 남의 해시 이동과 구별한다.
// manifest id 는 빌드가 정하는 이름이라 바꾸면 옛 공유 주소가 첫 화면으로 떨어진다(알림 표시) — id 는 되도록 그대로 둔다.
// =============================================================================
const URL_HOME = '__home__';
const _BASE_TITLE = document.title;
// 합쳐진 화면의 옛 주소(공유 링크가 막다른 길이 되지 않게) — 2026-12-04 한국 대형주 모멘텀 (지수추세(v2)) → (전체 전략)
const URL_ALIAS = { kr_index_trend: 'kr_all' };
function screenIdFromHash(hash) {
  const h = String(hash || '');
  if (!h.startsWith('#/')) return null;
  let id = h.slice(2).split('?')[0];
  try { id = decodeURIComponent(id); } catch (e) { return null; }
  id = id.trim();
  return URL_ALIAS[id] || id || null;
}
function screenUrl(id) {
  const base = location.origin + location.pathname;
  return id && id !== URL_HOME ? base + '#/' + encodeURIComponent(id) : base;
}
function _screenTitle(e) {
  if (!e) return _BASE_TITLE;
  const cat = (CAT_LABEL_NAV[e.category] || e.category || '').replace(/^[^\p{L}\p{N}]+/u, '');
  // 분류 · 그룹을 따로 옮긴다 — 분류 이름 안의 ' · '(예: 주식 · 레버리지)가 번역기의 조각 나눔과 겹쳐 통째로 실패하지 않게
  const name = groupsIn(e.category).length > 1 ? `${_tr(cat)} · ${_tr(e.group)}` : _tr(cat || e.group);
  return `${name}${e.currency === 'usd' ? _L(' (달러)', ' (USD)') : ''} — ${_L('쇼미더퀀트', 'Show Me the Quant')}`;
}
/** 주소창·탭 제목을 지금 화면에 맞춘다. 다른 화면으로 가면 기록을 쌓고(뒤로가기로 돌아옴),
 *  같은 화면에서 통화만 바꾼 경우·첫 진입·뒤로가기로 온 이동(state._urlReplace)은 지금 기록을 대체한다. */
function _syncUrl(entry) {
  const id = entry ? entry.id : URL_HOME;
  document.title = _screenTitle(entry);
  const st = history.state && history.state.ql;
  const atUrl = entry ? screenIdFromHash(location.hash) === id : !location.hash;
  if (st === id && atUrl) { state._urlId = id; return; }
  const prev = state._urlId && state._urlId !== URL_HOME ? state.manifest.find(m => m.id === state._urlId) : null;
  const sameScreen = !!(entry && prev && prev.category === entry.category && prev.group === entry.group);
  const replace = state._urlReplace || !state._urlId || sameScreen;
  const url = entry ? '#/' + encodeURIComponent(id) : location.pathname + location.search;
  try { history[replace ? 'replaceState' : 'pushState']({ ql: id }, '', url); } catch (e) { /* 저장 불가 환경(file:// 등) */ }
  state._urlId = id;
}
/** 주소(id)의 화면을 연다 — 기록은 쌓지 않는다. 모르는 id 면 false. */
function _openFromUrl(id) {
  if (id !== URL_HOME && !state.manifest.some(m => m.id === id)) return false;
  if (id === state._urlId && (id === URL_HOME) === !!state.home) return true;   // 이미 그 화면
  state._urlReplace = true;
  try { if (id === URL_HOME) enterHome(); else gotoDataset(id); }
  finally { state._urlReplace = false; }
  return true;
}
function _urlMissing(id) {
  setStatus(`주소의 화면(${id})을 찾지 못했습니다 — 이름이 바뀌었거나 없어진 화면입니다. 왼쪽 메뉴에서 골라 주세요.`, true);
}
function copyScreenUrl() {
  const url = screenUrl(state._urlId);
  const done = ok => setStatus(ok ? `이 화면 주소를 복사했습니다 — ${url}` : `이 주소를 복사해 쓰세요: ${url}`, !ok);
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
  else done(false);
}
function setupUrlRouting() {
  window.addEventListener('popstate', e => {             // 뒤로·앞으로 — 우리가 쌓은 기록만
    const id = e.state && e.state.ql;
    if (id && !_openFromUrl(id)) _urlMissing(id);
  });
  window.addEventListener('hashchange', () => {          // 주소창에 #/id 를 직접 넣은 경우(popstate 가 먼저 처리했으면 no-op)
    const id = screenIdFromHash(location.hash);
    if (id && id !== state._urlId && !_openFromUrl(id)) _urlMissing(id);
  });
  // 페이지 안 '#…' 링크가 주소를 바꾸지 않게 — 주소창이 늘 지금 화면의 공유 주소로 남는다.
  // '#/id' 링크는 그 화면으로(새 탭·복사는 브라우저 기본 동작 그대로), '#섹션' 은 부드럽게 스크롤, '#' 는 무시.
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href^="#"]'); if (!a) return;
    const href = a.getAttribute('href');
    e.preventDefault();
    if (href.startsWith('#/')) {                       // 링크 클릭은 보통 이동 — 기록을 쌓아 뒤로가기로 돌아온다
      const id = screenIdFromHash(href);
      if (id && state.manifest.some(m => m.id === id)) gotoDataset(id); else if (id) _urlMissing(id);
      return;
    }
    let t = null;
    try { t = href.length > 1 ? document.getElementById(decodeURIComponent(href.slice(1))) : null; } catch (er) { /* 잘못된 % */ }
    if (t) window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' });
  });
}

async function init() {
  setupHeaderTips();
  setupTheme();
  setupLevel();
  wireControls();
  setupSideNav();
  setupCompareView(); setupRebalView();
  try {
    const resp = await fetch('data/manifest.json', { cache: 'no-cache' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    state.manifest = await resp.json();
    // 영어 모드: 국내 부동산 영역은 숨긴다(지역·단지 이름이 전부 한국어 — 2026-12-03 사용자 결정). 메뉴·검색·첫 화면·주소 모두 manifest 기준.
    // 정량분석의 '부동산 포함'(국내 아파트 지수가 섞인 자산군)도 같은 이유로 숨긴다(2026-12-04).
    if (IS_EN) state.manifest = state.manifest.filter(m => (SUPER_OF[m.category] || '') !== 're' && !String(m.category || '').startsWith('re_')
      && !/^multi_analytics_re_/.test(m.id || ''));
  } catch (err) {
    setStatus('manifest.json 로딩 실패: ' + err.message + ' (http 서버로 열어야 합니다)', true);
    return;
  }
  state.home = true;   // 첫 진입은 첫 화면 — buildNav 가 무음으로 상태만 맞추고 데이터는 안 불러온다
  buildNav();
  setupUrlRouting();
  // 공유 주소(#/id)로 들어오면 그 화면부터, 아니면 첫 화면. 첫 진입은 기록을 쌓지 않는다(_openFromUrl).
  const want = screenIdFromHash(location.hash);
  if (!want || !_openFromUrl(want)) {
    _openFromUrl(URL_HOME);
    if (want) _urlMissing(want);
  }
}

document.addEventListener('DOMContentLoaded', init);
