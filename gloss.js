/* web/gloss.js — 표 머리글 용어 풀이(마우스를 올리면 뜨는 툴팁 문구)를 고르는 순수 함수(브라우저·node 공용).
 *
 * 2026-12-03 사용자 요청: "Sharpe·Sortino·Calmar·XIRR 등에 마우스를 올렸을 때 뜻을 간략히 보여 달라
 *   — CAGR·MDD 등 몇 개는 되는데 안 되는 것들도 있다." 그때까지 머리글 툴팁은 데이터셋별 주의(월봉·세전·적립식)
 *   뿐이라 일봉 표의 Sharpe 등에는 아무것도 뜨지 않았다. 정의는 여기 한 곳에만 두고 app.js 가 모든 표에 붙인다.
 *
 * 문구는 계산과 맞춘다(src/common/metrics.py · app.js 머리 주석): Sharpe·Sortino 는 무위험수익률 0,
 * Sortino 분모는 음수 수익률만의 표준편차, Calmar = CAGR ÷ |MDD|, 연회전율 = 월 회전율 평균 × 12.
 * 문구는 title 속성에 들어가므로 따옴표·꺾쇠·& 를 쓰지 않는다(테스트가 막는다).
 * 테스트: node web/gloss.test.mjs
 */
(function (root) {
  'use strict';

  // 순서 = 한 머리글에 용어가 여럿일 때(예: '연수익 / Sharpe') 툴팁에 쌓이는 순서.
  // text 가 함수면 정규식 일치 결과와 머리글을 받아 문구를 만든다(월/일 승률·세후 XIRR 처럼 머리글 따라 달라질 때).
  const TERMS = [
    { id: 'xirr', re: /XIRR/i, text: (m, label) =>
      'XIRR · 금액가중 연수익률 — 언제 얼마를 넣었는지까지 반영한 연수익률. 한 번에 넣었으면 CAGR과 같고, 적립식은 이 값이 실제 수익률 (↑ 높을수록 좋음)' +
      (/세후/.test(label) ? '\n세후 = 세금(양도세 등)을 낸 뒤 기준' : '') },
    { id: 'cagr', re: /CAGR|연복리|연수익/i,
      text: 'CAGR · 연복리수익률 — 매년 평균 몇 %씩 복리로 불었나 (↑ 높을수록 좋음)' },
    { id: 'mdd', re: /MDD|최대\s*낙폭/i,
      text: 'MDD · 최대낙폭 — 고점 대비 가장 크게 떨어진 폭. −50%면 반토막 (0에 가까울수록 좋음)' },
    { id: 'vol', re: /변동성/,
      text: '변동성 — 수익률이 출렁이는 정도(수익률 표준편차를 1년 기준으로 환산) (↓ 작을수록 안정적)' },
    { id: 'sharpe', re: /Sharpe|샤프/i,
      text: 'Sharpe · 샤프 지수 — 출렁임 1단위당 수익 = 평균 수익률 ÷ 변동성(1년 기준 환산, 무위험수익률 0으로 계산) (↑ 높을수록 효율적)' },
    { id: 'sortino', re: /Sortino|소르티노/i,
      text: 'Sortino · 소르티노 지수 — Sharpe와 같되 떨어진 날(달)의 출렁임만 위험으로 친다. 오를 때의 출렁임은 벌하지 않음 (↑ 높을수록 좋음)' },
    { id: 'calmar', re: /Calmar|칼마/i,
      text: 'Calmar · 칼마 비율 — CAGR ÷ |MDD|. 최대낙폭 1%당 연수익이 몇 %인가 (↑ 높을수록 좋음)' },
    { id: 'total', re: /^총수익/,
      text: '총수익 — 전체 기간 누적 수익률(최종 ÷ 처음 − 1). +100%면 2배 (↑ 높을수록 좋음)' },
    { id: 'win', re: /([월일])?승률/, text: m =>
      `${m[1] || ''}승률 — 수익이 플러스였던 ${m[1] === '일' ? '날' : '달'}의 비율 (참고용)` },
    { id: 'turnover', re: /회전율/,
      text: '연회전율 — 1년에 포트폴리오를 얼마나 갈아탔나(월 회전율 평균 × 12). 100%면 1년에 한 번 전부 교체 — 높을수록 거래비용↑' },
  ];

  /** 머리글 글자 → 정렬 화살표·공백 정리. th.textContent 를 그대로 넘겨도 된다. */
  function normalize(label) {
    return String(label == null ? '' : label).replace(/[▾▴▲▼↕]/g, '').replace(/\s+/g, ' ').trim();
  }

  /** 머리글에 든 용어들의 풀이(줄바꿈으로 이음). 아는 용어가 없으면 null. */
  function glossFor(label) {
    const s = normalize(label);
    if (!s) return null;
    const out = [];
    for (const t of TERMS) {
      const m = s.match(t.re);
      if (m) out.push(typeof t.text === 'function' ? t.text(m, s) : t.text);
    }
    return out.length ? out.join('\n') : null;
  }

  const API = { TERMS, normalize, glossFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.GLOSS = API;
})(typeof window !== 'undefined' ? window : globalThis);
