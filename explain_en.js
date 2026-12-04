// web/explain_en.js — explain.js 의 영어판(같은 키). app.js renderStrategyExplainer 가 영어 모드에서 항목별로 갈아끼운다.
// 부동산(re_*·realestate)은 영어 모드에서 숨기므로 없다. 원본: 작업 도구 gen_explain.py(번역 파일 explain_en*.py) — 손으로 고쳐도 된다.
const EXPLAIN_EN = {
 "type": {
  "static": {
   "title": "This is “static (fixed-weight) asset allocation”",
   "body": "<p>It keeps <b>fixed weights</b> decided in advance (e.g. 60 stocks · 40 bonds). It does not switch on market forecasts; it just keeps <b>selling a little of what got expensive and buying a little of what got cheap</b> to return to the original weights (rebalancing).</p><p><b>Why?</b> Mixing assets that move differently (diversification) cuts <b>swings and drawdowns</b> without giving up much return. The biggest advantage is that the rules are simple, so they are easy to stick with for a long time without being swayed by emotion.</p><p class=\"muted\">Note: because of proxies (substitute data) and missing dividends, absolute returns can come out lower than reality — reading them as <b>relative comparisons between strategies</b> is more reliable than the values themselves.</p>"
  },
  "dynamic": {
   "title": "This is “dynamic asset allocation”",
   "body": "<p>It changes weights every month by looking at <b>signals (momentum · trend)</b>. A rule-based strategy: “ride the assets that are rising lately, and when a signal says everything is falling, retreat to safe assets (bonds · cash)”.</p><p><b>Why?</b> The goal is to dodge big bear markets entirely. It decides only by <b>fixed rules</b>, not gut feeling, to reduce human error (e.g. 12-month return, above/below the moving average).</p><p><b>Caution</b> — in <b>sideways markets</b> where direction keeps changing, false signals (whipsaws: “it falls after you buy and rises after you sell”) can hurt results, and switching every month means frequent trading. Working well in the past is no guarantee it will in the future.</p>"
  },
  "momentum": {
   "title": "This is a “momentum · trend” strategy",
   "body": "<p>It uses the inertia (momentum) that “what has been rising rises a bit more”. It rides the markets with the highest recent returns (relative momentum), or holds only <b>while price is above its moving average</b> and moves to cash below it (trend following).</p><p><b>Why?</b> By joining uptrends and avoiding downtrends, it tries to <b>cut drawdowns</b> compared with buying and leaving it.</p><p><b>Caution</b> — in trendless sideways markets, frequent trading can cause losses and costs. <b>Select just one</b> curve below and that strategy's explanation appears here.</p>"
  },
  "crypto": {
   "title": "This is a “crypto strategy”",
   "body": "<p>It applies <b>buy &amp; hold</b>, <b>fixed monthly contributions (DCA)</b> and <b>moving-average trend</b> rules (20 · 60 · 120 · 200 days × USD/KRW signals) to coins such as Bitcoin and Ethereum and compares them.</p><p><b>Caution (important)</b> — coins are <b>far more volatile</b> than stocks and bonds. −80% crashes are not rare. The chance of big gains comes with a very large risk of loss, so consider them only with money you can spare. Select just one curve below and that method's explanation appears.</p>"
  },
  "leverage": {
   "title": "This is a “leverage (multiple) strategy”",
   "body": "<p>It uses products that multiply <b>both gains and losses</b> by 2× or 3× (e.g. TQQQ = Nasdaq-100 3×, UPRO = S&amp;P 500 3×).</p><p><b>⚠️ A risk you must know — volatility drag (compounding decay)</b>: multiple products reset their multiple <b>every day</b>, so in choppy stretches <b>a loss remains</b> even when the underlying index comes back to where it started. It is not “3× so 3× the return”; in big bear and sideways markets losses grow much larger — a <b>double-edged sword</b>.</p><p>That is why drawdowns are usually managed with <b>trend following (hold only above the 200-day line)</b> or by combining with other assets. Early stretches had no real product and are computed with <b>synthetic (replicated) data</b>, which can differ from reality, and taxes are usually not included (pre-tax).</p>"
  },
  "laoer": {
   "title": "This is a “Laoer strategy (Infinite Buying · VR)”",
   "body": "<p><b>Infinite Buying</b> is cycle trading that splits the principal into 20–40 parts, buys <b>a little every day</b>, and <b>sells once it is +10–20% above the average purchase price</b> (avg cost), then starts over. It is mainly used on TQQQ (Nasdaq-100 3×) and SOXL (semiconductors 3×). <b>VR (Value Rebalancing)</b> raises a target value (V) a little every 2 weeks and trades only when the value moves outside ±15% of V.</p><p><b>Why?</b> It tries to tame 3× leverage's big drawdowns with <b>split-buying and take-profit rules</b>. Instead of emotion, only fixed orders (LOC · limit) are placed.</p><p><b>Caution</b> — ① a large part of the principal <b>waits in cash</b>, so in bull markets it easily earns less than buy &amp; hold, and ② if prices keep falling after the principal is used up, it has to hold on by locking in losses in <b>exhaustion mode (quarter stop-loss · reverse)</b>. ③ Frequent profit-taking means <b>capital-gains tax (22%)</b> goes out every year (the table's after-tax XIRR (KRW)). ④ The synthetic (1999~) tab is a <b>harsh test</b> that includes the dot-com crash — real data since 2010 is the best bull market in history, so it looks optimistic.</p>"
  }
 },
 "feature": {
  "ma200": {
   "title": "🛡️ “{{MA_WINDOW}}-day moving-average (MA200) filter” — a trend filter that avoids big declines",
   "body": "<p><b>In one line</b> — an automatic rule that <b>keeps holding while price is above its recent {{MA_WINDOW}}-day average, and moves just that asset to cash (no interest) when it falls below</b>, to avoid big crashes. (It is an <b>option you can turn on and off</b> in this strategy; compare it yourself with the “200-day filter” checkbox in the controls above.)</p><p><b>What is a moving average?</b> — a line averaging the past {{MA_WINDOW}} days of prices. Think of it as a gauge that smoothly shows <b>“whether the recent flow is up or down”</b> instead of jumpy day-to-day prices. Above = uptrend, below = downtrend.</p><p><b>Why do this?</b> — big declines like 2008 and 2020 mostly continued after price fell below the average. Just “stepping aside while below the line” can <b>skip much of the most painful stretch</b>, and smaller drawdowns make recovering the principal easier, so compounding breaks less.</p><p><b>How does it work?</b></p><ul><li><b>Checked at every month-end</b> — checked monthly regardless of the rebalancing frequency: below the line, cash that month; back above, buy back that month (no waiting for the next quarter).</li><li><b>Asset by asset</b> — only <b>the asset that fell</b> moves to cash, not the whole portfolio.</li><li><b>No peeking at the future</b> — decided only with prices that existed up to that day (no overfitting or look-ahead).</li></ul><p><b>Worth knowing (it is not free)</b> — when price hovers around the line, <b>false signals that sell right after buying and buy again (whipsaws)</b> can cause small losses and trading costs, and being monthly it can take the first day of a crash. It cuts big declines but sits in cash briefly in rallies — a trade-off that <b>gives up a little return</b>.</p><p class=\"muted\">Early stretches and some assets use a “10-month average on monthly bars” instead of daily bars. For a more technical explanation of how it works, see the “200-day filter A/B” panel below.</p>"
  },
  "band": {
   "title": "📏 “Rebalancing band (±{{BAND_PCT}}%)” — when it drifts too far, it corrects right away",
   "body": "<p><b>In one line</b> — normally weights are reset only on a fixed schedule (quarterly · semiannual · yearly), but if an asset drifts <b>more than ±{{BAND_PCT}}%</b> from its target in between, it is a safety line that <b>rebalances immediately</b> without waiting for the next date.</p><p><b>Why is it needed?</b> — when an asset rises a lot its weight grows by itself, so <b>your risk becomes bigger than the target without you noticing</b> (drift). The band is a <b>guardrail</b> that catches it automatically before it gets bad. Conversely it leaves small swings alone, <b>saving trading costs</b>.</p><p><b>What does “±{{BAND_PCT}}%” mean? (a common misunderstanding)</b> — it does <u>not</u> mean the price moved {{BAND_PCT}}%. It is {{BAND_PCT}}% <b>relative to the target weight</b>. E.g. with a 40% target and a ±20% band, it fires when the actual weight leaves <b>32–48%</b> (40% × 20% = 8 percentage points).</p><p><b>How does it work?</b></p><ul><li>It checks additionally only in months <b>without</b> scheduled rebalancing (in scheduled months it resets anyway).</li><li>If even one asset leaves the band, <b>the whole portfolio is reset to target weights</b>, not just that asset (shown as “Band” in the performance table).</li></ul><p><b>Worth knowing</b> — a <b>narrow</b> band stays closer to target but trades more often (higher cost); a <b>wide</b> band trades less but carries the drift longer. It is a trade-off of taste and cost with no right answer. This band is used <b>only in static asset allocation</b>, which fixes weights (dynamic strategies that switch monthly on signals do not have it).</p>"
  }
 },
 "specific": {
  "multi_allocation_rebal": {
   "title": "Global diversified (precious-metals tilt)",
   "body": "<p><b>In one line</b> — a diversified portfolio holding global stocks, gold &amp; silver (precious metals) and bonds evenly, but with <b>a large gold &amp; silver weight</b>.</p><p><b>Mix</b> — global stocks 50% (US · Korea · China · India) · precious metals 30% (gold 20 · silver 10) · bonds 20% (US · Korea).</p><p><b>Why</b> — gold and silver often move differently when stocks wobble, so they are expected to cushion a crisis. It came out especially defensive in KRW.</p><p><b>Caution</b> — with a large gold &amp; silver weight, results can be held back <b>when precious metals lag</b>.</p>"
  },
  "multi_allocation_balanced": {
   "title": "Balanced",
   "body": "<p><b>In one line</b> — a middle-of-the-road diversified mix splitting 8 global assets (stocks · metals · bonds) <b>evenly</b>.</p><p><b>Why</b> — designed not to lean one way so it never collapses badly in any regime. A good baseline for beginners.</p><p><b>Caution</b> — steady on average, but in years when one asset soars it rises relatively less.</p>"
  },
  "multi_allocation_equity": {
   "title": "Equity-heavy",
   "body": "<p><b>In one line</b> — an aggressive diversified mix aiming at growth, with <b>a large stock weight and a small bond weight</b>.</p><p><b>Why</b> — leans on stocks, which have higher long-run expected returns, to grow returns.</p><p><b>Caution</b> — little bond cushion means <b>big drawdowns in bear markets</b>. Suits people who can hold on for a long time.</p>"
  },
  "multi_allocation_defensive": {
   "title": "Defensive",
   "body": "<p><b>In one line</b> — a conservative mix that puts stability first with <b>large bond and gold weights</b>.</p><p><b>Why</b> — the goal is to cut swings and drawdowns as much as possible. For when protecting the principal matters most.</p><p><b>Caution</b> — in rallies <b>returns are relatively small</b> (a trade-off between stability and return).</p>"
  },
  "multi_allocation_allweather": {
   "title": "All-weather style (approx.)",
   "body": "<p><b>In one line</b> — a simplified Ray Dalio “All Weather” — US stocks · long-term Treasuries · gold.</p><p><b>Why</b> — an all-weather allocation designed so that one asset holds up <b>in any regime</b>: boom, bust, inflation or deflation.</p><p><b>Caution</b> — an approximate version without Korean assets (to get long US history). The large long-bond weight makes it weak <b>when rates spike</b>.</p>"
  },
  "multi_allocation_us6040": {
   "title": "US 60/40",
   "body": "<p><b>In one line</b> — the most classic asset allocation. <b>US stocks 60% + US long-term Treasuries 40%</b>, just two pieces.</p><p><b>How</b> — stocks for growth, Treasuries to cushion declines. When stocks rise, it sells a little of the now-expensive stocks to get back to 60:40.</p><p><b>Why</b> — stocks and Treasuries often move differently in a crisis, so mixing them cuts drawdowns and swings. Its strength is being simple enough to stick with for a long time.</p><p><b>Caution</b> — when stocks and Treasuries fall together, as in <b>2022</b>, the cushion weakens. With no gold or commodities it can be vulnerable to inflation.</p>"
  },
  "multi_allocation_permanent": {
   "title": "Permanent portfolio (Harry Browne)",
   "body": "<p><b>In one line</b> — US stocks · US long-term Treasuries · gold · cash, <b>25% each</b>.</p><p><b>Why</b> — an all-weather design placed so that <b>one asset is strong in each of four regimes</b>: boom (stocks), recession (cash), inflation (gold), deflation (long Treasuries).</p><p><b>Caution</b> — with 25% always in cash and gold, <b>bull-market returns are limited</b>. In exchange drawdowns are small — a comfortable allocation.</p>"
  },
  "multi_allocation_allweather_full": {
   "title": "All Weather (Dalio, faithful version)",
   "body": "<p><b>In one line</b> — close to Dalio's original All Weather — stocks 30 · long bonds 40 · intermediate bonds 15 · gold 7.5 · commodities 7.5.</p><p><b>Why</b> — the classic all-weather allocation that <b>lowers volatility</b> with a large bond weight and prepares for inflation with gold and commodities.</p><p><b>Caution</b> — commodity data starts in 2006, so use <b>“All-weather style” for long-run comparisons</b>. The large bond weight makes it weak when rates spike.</p>"
  },
  "multi_allocation_us_etf_schdqqq55": {
   "title": "US ETF SCHD + QQQ 5:5",
   "body": "<p><b>In one line</b> — <b>half and half</b> of dividend/defensive <b>SCHD</b> and growth <b>QQQ (Nasdaq-100)</b>. A combination famous on YouTube.</p><p><b>Why</b> — mixing two ETFs of different character aims at growth and stability at the same time.</p><p><b>Caution</b> — SCHD's real data starts in 2011; before that it is <b>extended (proxy)</b> with a similar dividend ETF. Note the short test period.</p>"
  },
  "multi_allocation_us_etf_3way": {
   "title": "US ETF SCHD · SPY · QQQ three-way split",
   "body": "<p><b>In one line</b> — the simplest mix, splitting US large caps (SPY), Nasdaq (QQQ) and dividends (SCHD) <b>equally in thirds</b>.</p><p><b>Why</b> — a steady US-stock allocation that reduces style concentration by splitting three ways.</p><p><b>Caution</b> — all three are US stocks, so they fall together <b>when the whole stock market falls</b> (no bonds or gold).</p>"
  },
  "multi_allocation_us_etf_schdqqqgld": {
   "title": "US ETF SCHD · QQQ · gold 4:4:2",
   "body": "<p><b>In one line</b> — SCHD and QQQ plus <b>20% gold (GLD)</b> for crisis defense.</p><p><b>Why</b> — an attempt to cut drawdowns by mixing in gold, which moves differently when stocks wobble.</p><p><b>Caution</b> — the gold ETF (GLD) listed in 2004, so <b>the common test range starts in 2004</b>.</p>"
  },
  "multi_allocation_us_etf_schdqqq73": {
   "title": "US ETF SCHD + QQQ 7:3",
   "body": "<p><b>In one line</b> — a more defensive, dividend-centered mix with SCHD raised to <b>70%</b>.</p><p><b>Why</b> — leans on <b>dividends and stability (SCHD)</b> rather than growth (QQQ) to lower swings.</p><p><b>Caution</b> — the small growth weight can mean lower bull-market returns than 5:5. SCHD is proxy-extended before 2011.</p>"
  },
  "multi_dynamic_baa_g": {
   "title": "BAA aggressive",
   "body": "<p><b>In one line</b> — an <b>aggressive dual momentum</b> that senses risk with “canary” signals.</p><p><b>How</b> — every month, if the 4 alarm assets (SPY · EEM · EFA · AGG) are <b>all in uptrends</b>, risk ON → 100% in the top offensive asset. If even one is in a downtrend, risk OFF → retreat to the top defensive assets (cash etc.).</p><p><b>Why</b> — a sensitive method that switches to defense quickly at the slightest risk signal to <b>avoid big declines</b>.</p><p><b>Caution</b> — its fast reaction can mean <b>frequent switching and whipsaws</b>. It switches monthly.</p>"
  },
  "multi_dynamic_baa_b": {
   "title": "BAA balanced",
   "body": "<p><b>In one line</b> — the same risk test as BAA aggressive, but when risk is ON it <b>spreads across the top 6 of 12</b> (more conservative).</p><p><b>Why</b> — instead of going all in on the top asset, it splits across several to <b>lower volatility</b>.</p><p><b>Caution</b> — being diversified, it can earn less than the aggressive version in big up years.</p>"
  },
  "multi_dynamic_gem": {
   "title": "GEM (dual momentum)",
   "body": "<p><b>In one line</b> — the classic <b>dual momentum</b>: ride only what is rising, and retreat to bonds when everything falls.</p><p><b>How</b> — every month ① if US stocks' (SPY) last-12-month return beats cash → <b>100% in the stronger</b> of the US vs international (VEU). ② if it does not even beat cash → <b>retreat to aggregate bonds (AGG)</b>.</p><p><b>Why</b> — a <b>two-stage safety device</b> combining relative momentum (the stronger side) and absolute momentum (stepping aside when the whole market falls).</p><p><b>Caution</b> — switching monthly makes it weak to <b>whipsaws in sideways markets</b>. Past results do not guarantee the future.</p>"
  },
  "multi_dynamic_trend": {
   "title": "Trend following (S&amp;P 500 + cash)",
   "body": "<p><b>In one line</b> — <b>100% stocks while the S&amp;P 500 is above its 10-month moving average</b>, cash below it (Faber GTAA).</p><p><b>Why</b> — the simplest trend following — ride only uptrends and avoid downtrends to skip big declines.</p><p><b>Caution</b> — hovering around the line gives <b>false signals</b> and small losses. It can take the first leg of a crash.</p>"
  },
  "multi_dynamic_absmom": {
   "title": "Absolute dual momentum (US)",
   "body": "<p><b>In one line</b> — <b>100% stocks if the S&amp;P 500's last-12-month return beats cash</b>, otherwise retreat to US intermediate Treasuries.</p><p><b>Why</b> — a plain absolute momentum that decides to join or step aside only by “has the market been earning?”.</p><p><b>Caution</b> — judging on 12 months makes it slow, so it can miss the start of a turn.</p>"
  },
  "multi_dynamic_kr_us_mom6": {
   "title": "Korea-US 6-month momentum (Kang Hwan-guk)",
   "body": "<p><b>In one line</b> — 100% in whichever of KOSPI and the S&amp;P 500 has the stronger <b>6-month return (KRW)</b>. If both are negative, US long-term Treasuries; if those are negative too, cash.</p><p><b>Why</b> — a dual-momentum variant that rides the stronger of the main Korean and US markets and steps aside into safe assets when both are weak.</p><p><b>Caution</b> — judging quickly on 6 months means frequent switching. Checked monthly.</p>"
  },
  "multi_dynamic_kr_us_gold_mom6": {
   "title": "Korea-US-gold 6-month momentum",
   "body": "<p><b>In one line</b> — 100% in the top of KOSPI, the S&amp;P 500 and <b>gold</b> by 6-month return (KRW). If all three are negative, long-term Treasuries; if those are negative too, cash.</p><p><b>Why</b> — a broader version that adds gold to the candidates so <b>gold becomes the alternative</b> when stocks lag.</p><p><b>Caution</b> — it goes 100% into one asset, so drawdowns are big when that asset turns.</p>"
  },
  "multi_dynamic_kr_us_gold_gtaa6": {
   "title": "Diversified trend following (Korea-US-gold-bond GTAA)",
   "body": "<p><b>In one line</b> — KOSPI · S&amp;P 500 · gold · US long-term Treasuries <b>25% each</b>, holding only assets with a positive 6-month return (cash in their place if negative).</p><p><b>Why</b> — instead of going all in, it splits across 4 assets that each follow their own trend, with gold acting as a diversifier, so <b>volatility and drawdowns shrink</b>.</p><p><b>Caution</b> — being diversified, it can earn less than all-in versions in big up years.</p>"
  },
  "multi_dynamic_kr_us_golddef6": {
   "title": "Korea-US 6-month momentum + gold defense",
   "body": "<p><b>In one line</b> — normally Korea-US 6-month momentum. When KOSPI and the S&amp;P are <b>both negative, it defends with gold + long-term Treasuries, 50% each</b>.</p><p><b>Why</b> — Treasuries alone may not be enough in a crisis, so gold is added to <b>cut the defensive drawdown further</b>.</p><p><b>Caution</b> — if the defensive assets also lag, the cushion can weaken.</p>"
  },
  "multi_dynamic_kr_us_gold_core6": {
   "title": "Korea-US 6-month momentum + gold core-satellite",
   "body": "<p><b>In one line</b> — core 80% = Korea-US 6-month momentum, satellite 20% = <b>gold held at all times</b>.</p><p><b>Why</b> — keeping 20% in gold as a diversifier gives <b>lower drawdowns · higher Sharpe</b> (giving up a little return).</p><p><b>Caution</b> — when gold lags, the 20% satellite can hold it back.</p>"
  },
  "multi_dynamic_faber_gtaa5": {
   "title": "Faber GTAA5 / Ivy",
   "body": "<p><b>In one line</b> — US stocks · international stocks · US intermediate Treasuries · US REITs · commodities, <b>5 assets at 20% each</b>, each held above its 10-month line and cash below it.</p><p><b>Why</b> — classic global trend following that diversifies widely across 5 asset classes of different character and avoids declines with each one's trend.</p><p><b>Caution</b> — handling several assets at once means frequent trading, and in bull markets it rises less than pure stocks.</p>"
  },
  "multi_dynamic_adm": {
   "title": "Accelerating Dual Momentum",
   "body": "<p><b>In one line</b> — 100% in whichever of the US (SPY) and international (VEU) has the stronger <b>accelerating momentum</b> (average of 1 · 3 · 6 months); if even the stronger one is negative, defend with long-term Treasuries.</p><p><b>Why</b> — an improved version that reacts more sensitively to the recent trend and turns <b>faster than GEM</b>.</p><p><b>Caution</b> — being sensitive, it switches often and can whipsaw in sideways markets.</p>"
  },
  "multi_dynamic_vaa_g4": {
   "title": "VAA-G4 aggressive (Vigilant AA)",
   "body": "<p><b>In one line</b> — if all 4 alarm assets are in uptrends, 100% in the top of those 4; if even one is negative, retreat to <b>the top of 3 defensive assets</b>.</p><p><b>Why</b> — a nimble strategy that switches to defense the moment it senses risk. The predecessor of BAA.</p><p><b>Caution</b> — all in on the top asset + fast switching can mean volatility and whipsaws.</p>"
  },
  "multi_dynamic_daa_g12": {
   "title": "DAA-G12 (Defensive AA)",
   "body": "<p><b>In one line</b> — sets <b>the cash weight at 0 · 50 · 100%</b> in steps by how many of the 2 alarm assets are falling, spreading the rest across the top of 12 risk assets.</p><p><b>Why</b> — instead of switching risk on and off all at once, it defends <b>in steps</b>, softening abrupt switches.</p><p><b>Caution</b> — the gentler defense can mean taking part of the early loss in a crash.</p>"
  },
  "multi_dynamic_cdm": {
   "title": "Composite Dual Momentum",
   "body": "<p><b>In one line</b> — stocks · credit · real estate · economic stress, <b>4 modules at 25% each</b>, each picking a winner by dual momentum and going to safe assets when weak.</p><p><b>Why</b> — Antonacci's composite version, spreading across 4 different areas so that <b>the whole does not shake badly</b> even if one area goes wrong.</p><p><b>Caution</b> — some assets are replicated with substitutes (proxies). Several modules mean frequent trading.</p>"
  },
  "multi_dynamic_paa1": {
   "title": "Protective Asset Allocation (PAA1)",
   "body": "<p><b>In one line</b> — <b>sets the bond weight</b> by how many of 12 risk assets are above their moving averages, spreading the rest across the top 6 by momentum.</p><p><b>Why</b> — a <b>protective-family</b> strategy (Keller) that sets the risk/safe ratio by “how many assets are healthy”.</p><p><b>Caution</b> — the more elaborate rules take some understanding, and it readjusts every month.</p>"
  },
  "multi_dynamic_nrp": {
   "title": "Naive Risk Parity (inverse volatility)",
   "body": "<p><b>In one line</b> — holds 4 balanced assets (US stocks · intermediate Treasuries · gold · commodities) <b>with less of the more volatile ones</b>, equalizing risk contributions.</p><p><b>Why</b> — simple risk parity that “splits risk evenly” without forecasting returns. It keeps volatile assets from rocking the portfolio.</p><p><b>Caution</b> — low-volatility assets (bonds) tend to get large weights, so bull-market returns can be limited.</p>"
  },
  "multi_dynamic_gold_real_rate": {
   "title": "Real-rate gold timing (Quantpedia)",
   "body": "<p><b>In one line</b> — 100% gold only when US intermediate Treasuries and gold are <b>both positive over the last 12 months</b>, otherwise cash.</p><p><b>Why</b> — the idea is that when both conditions overlap it is usually <b>a phase of falling real rates</b>, when gold tends to be strong.</p><p><b>Caution</b> — a single bet on gold, so drawdowns are big when the signal is wrong. The benchmark is gold buy &amp; hold.</p>"
  },
  "multi_dynamic_gold_real_rate_etf": {
   "title": "Real-rate gold timing (real ETF data)",
   "body": "<p><b>In one line</b> — the same rule as above, tested only on <b>real ETF data (2007~)</b> rather than synthetic data.</p><p><b>Why</b> — to check with real total returns, including 2008 · 2020 · 2022, whether the rule works in practice too.</p><p><b>Caution</b> — the test period is short, from 2007. Same single-bet-on-gold risk.</p>"
  },
  "us_hfea": {
   "title": "HFEA (UPRO/TMF 3×)",
   "body": "<p><b>In one line</b> — a <b>high-risk leverage</b> strategy that rebalances US stocks 3× (UPRO) 55% + US long-term Treasuries 3× (TMF) 45% every quarter.</p><p><b>How</b> — it puts 3× on both stocks and long-term Treasuries, which usually tend to move opposite each other, hoping one holds up when the other falls.</p><p><b>Why</b> — the idea is that adding leverage to a negative correlation can greatly raise expected return while partly offsetting the risk.</p><p><b>⚠️ Risks you must know</b> — ① 3× has large <b>compounding decay (double-edged)</b>, so losses balloon in sideways and crashing markets ② when rates spike as in <b>2022</b>, stocks and long Treasuries crash <u>together</u> and TMF collapses (the weakest point, where the key premise of negative correlation breaks) ③ early stretches are <b>synthetic data</b> ④ Korean <b>capital-gains tax not included</b> (pre-tax · USD). Consider it only within what you can bear.</p>"
  },
  "kr_all": {
   "title": "Korean large-cap momentum (3 strategies compared)",
   "body": "<p>Compares 3 KOSPI large-cap momentum strategies — <b>v1 stock picking</b> (hold the recently strongest stocks), <b>v2 index trend</b> (hold while KOSPI 200 is trending, otherwise cash), <b>v3 dual momentum</b> (the stronger of KOSPI vs the US).</p><p class=\"muted\">v1 can be overstated by <b>survivorship bias</b> (using only stocks that survive today). Select just one curve and that method's explanation appears.</p>"
  },
  "kr_index_trend": {
   "title": "Korean index trend (v2)",
   "body": "<p><b>In one line</b> — trend following that <b>holds KOSPI 200 while it is trending (above its 200-day line or positive over 12 months), otherwise cash</b>.</p><p><b>Why</b> — a simple, robust way to avoid big declines by looking only at the index's own trend. It uses the index, not individual stocks, so <b>there is no survivorship bias</b>.</p><p><b>Caution</b> — can whipsaw in sideways markets. Compare it with the VWMA (volume-weighted 200-day line) variant shown alongside.</p>"
  },
  "us_real": {
   "title": "US TQQQ strategy comparison (real data)",
   "body": "<p>Compares Nasdaq-100 <b>3× leverage (TQQQ)</b> in several ways — buy &amp; hold, monthly DCA, trend following (LRS · 200-day line), value rebalancing, Laoer Infinite Buying V1/V2.</p><p class=\"muted\">3× has <b>very large drawdowns</b> from volatility drag (compounding decay). Select just one curve and that method's explanation appears.</p>"
  },
  "us_synth": {
   "title": "US TQQQ strategy comparison (synthetic, 1999~)",
   "body": "<p>Compares the same strategies over a longer period by <b>synthesizing (replicating) TQQQ back to 1999</b>, before the real one existed.</p><p class=\"muted\">Synthetic stretches are <b>replicated values</b>, not a real product, so there can be errors. The same 3× drawdown risk applies.</p>"
  },
  "us_idxmom": {
   "title": "US index momentum (QQQ · S&amp;P 500)",
   "body": "<p>Applies <b>the same momentum techniques</b> to QQQ · the S&amp;P 500 and their 3× versions (synthetic TQQQ · UPRO) — trend following (hold above the 200-day line), absolute momentum (hold if the 12-month return is positive), dual momentum (the stronger of the two).</p><p class=\"muted\">The 3× variants have big drawdowns. Select just one curve and that method's explanation appears.</p>"
  },
  "multi_momentum_globaleq": {
   "title": "Global equity momentum (country rotation)",
   "body": "<p><b>In one line</b> — a pure equity strategy rotating into <b>the strongest of 5 stock markets</b>: the US, Europe, Japan, emerging markets and Korea.</p><p><b>How</b> — Top1 (100% in the top one) · Top3 (top 3 equally) · equal weight (5 regions at 20% each). When all are weak, it steps aside into cash only.</p><p><b>Caution</b> — with no bonds or gold, it relies on stepping into cash <b>when the whole stock market falls</b>.</p>"
  },
  "crypto_btc": {
   "title": "Bitcoin (BTC) strategies compared",
   "body": "<p>Compares buy &amp; hold, monthly DCA and moving-average trend (20 · 60 · 120 · 200 days × USD/KRW signals) applied to Bitcoin.</p><p class=\"muted\">Coins are extremely volatile (−80% crashes are possible). Select just one curve and that method's explanation appears.</p>"
  },
  "crypto_eth": {
   "title": "Ethereum (ETH) strategies compared",
   "body": "<p>Compares buy &amp; hold, monthly DCA and moving-average trend applied to Ethereum.</p><p class=\"muted\">It tends to be even more volatile than Bitcoin. Select just one curve and that method's explanation appears.</p>"
  },
  "crypto_xrp": {
   "title": "XRP strategies compared",
   "body": "<p>Compares buy &amp; hold, monthly DCA and moving-average trend applied to XRP.</p><p class=\"muted\">Sensitive to coin-specific issues (regulation etc.) and extremely volatile. Select just one curve and that method's explanation appears.</p>"
  },
  "TQQQ 매수후보유": {
   "title": "TQQQ buy &amp; hold",
   "body": "<p><b>In one line</b> — buy Nasdaq-100 3× (TQQQ) and <b>just hold it</b>. Explosive in rallies, brutal in bear markets.</p><p><b>Caution</b> — 3× compounding decay can produce drawdowns of −80% or worse. The simplest but riskiest method.</p>"
  },
  "LRS(QQQ200일,TQQQ)": {
   "title": "LRS — 200-day trend + TQQQ",
   "body": "<p><b>In one line</b> — <b>TQQQ 100% while QQQ is above its 200-day line, cash below it</b>. Uses leverage only in trends.</p><p><b>Why</b> — the classic strategy for managing drawdowns by <b>avoiding, through trend following,</b> the big crashes that are 3×'s greatest weakness.</p><p><b>Caution</b> — hovering around the line can cause whipsaws, frequent trades and small losses.</p>"
  },
  "라오어 무한매수법 V1": {
   "title": "Laoer Infinite Buying V1",
   "body": "<p><b>In one line</b> — cycle trading that <b>splits TQQQ buying into 40 parts, buying a fixed amount daily</b>, and takes all profit at +10%.</p><p><b>Why</b> — a popular Korean technique that buys in pieces rather than all at once to <b>spread entry-timing risk</b>.</p><p><b>Caution</b> — in long bear markets it keeps averaging down and losses can grow, and Korean <b>capital-gains tax and cash waiting</b> eat into results.</p>"
  },
  "라오어 무한매수법 V2": {
   "title": "Laoer Infinite Buying V2",
   "body": "<p><b>In one line</b> — an improved Infinite Buying — adds upper limit-price buys and split profit-taking in the second half.</p><p><b>Caution</b> — as with V1, watch the long-bear-market risk + tax and cash-waiting costs.</p>"
  }
 }
};

if (typeof window !== 'undefined') window.EXPLAIN_EN = EXPLAIN_EN;
