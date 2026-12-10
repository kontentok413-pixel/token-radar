(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var app = document.getElementById('board');
  var DEFAULT_GW = DATA.model.growth_weight;
  var DEFAULT_MS = DATA.model.maturity_strength;

  var state = {
    q: '',
    category: 'all',
    chain: 'all',
    status: 'all',
    watchlistOnly: false,
    sort: 'implied',
    dir: -1,
    selected: null,
    growthWeight: DEFAULT_GW,
    maturityStrength: DEFAULT_MS,
    launchedReason: 'all',
    showAllLaunched: false
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtExactUsd(n) {
    return n === null || n === undefined || !isFinite(n) ? 'n/a' : usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, String(attrs[k]));
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function scoreRow(row, gw, ms) {
    var m = DATA.model;
    var rawG = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var gPct = Math.min(m.growth_cap, Math.max(m.growth_floor, rawG));
    var gMult = 1 + (gPct / 100) * gw;
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var mFloor = 1 - ms;
    var mMult = mFloor + (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * ms;
    var base = row.tvl_usd * row.category_multiple;
    var implied = Math.max(1, Math.round(base * gMult * mMult));
    return {
      base: base,
      growthPct: gPct,
      growthMult: gMult,
      maturityMult: mMult,
      implied: implied
    };
  }

  function computedRows() {
    var gw = state.growthWeight;
    var ms = state.maturityStrength;
    var list = DATA.rows.map(function (r) {
      var s = scoreRow(r, gw, ms);
      return {
        baseRow: r,
        slug: r.slug,
        name: r.name,
        category: r.category,
        chains: r.chains,
        tvl_usd: r.tvl_usd,
        change_7d: r.change_7d,
        listed_at: r.listed_at,
        age_days: r.age_days,
        is_watchlist: r.is_watchlist,
        category_multiple: r.category_multiple,
        multiple_source: r.multiple_source,
        category_samples: r.category_samples,
        base_rank: r.rank,
        base_implied: r.implied_value_usd,
        base_val: s.base,
        growth_pct: s.growthPct,
        growth_multiplier: s.growthMult,
        maturity_multiplier: s.maturityMult,
        implied_value_usd: s.implied,
        rank: r.rank
      };
    });
    list.sort(function (a, b) {
      return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
    });
    for (var i = 0; i < list.length; i++) list[i].rank = i + 1;
    return list;
  }

  // Mirror of lib/model.ts farm plan generation
  function gasProfile(chain) {
    if (chain === 'Ethereum') return { tx: '$6-$14 mainnet gas', bridge: '$9-$16 bridge gas', weekly: '$4-$10/week gas' };
    if (chain === 'Bitcoin' || chain === 'Tron' || chain === 'Ripple' || chain === 'Cardano' || chain === 'Stacks') {
      return { tx: '$1.50-$4.00 network fee', bridge: '$3-$7 transfer fee', weekly: '$1.50-$3.00/week fee' };
    }
    return { tx: '$0.10-$0.80 L2/alt-L1 gas', bridge: '$1-$3 bridge fee', weekly: '$0.25-$1.00/week gas' };
  }
  function capitalFor(tvl) {
    if (tvl >= 2e9) return 500;
    if (tvl >= 5e8) return 250;
    if (tvl >= 1e8) return 150;
    return 75;
  }
  function holdWindow(age) {
    if (age === null || age === undefined || age < 180) return { days: 60, weeks: '8 weeks' };
    if (age < 365) return { days: 45, weeks: '6 weeks' };
    return { days: 30, weeks: '4 weeks' };
  }
  function farmTemplateFor(category) {
    var c = (category || '').toLowerCase();
    if (c === 'dexs' || c.indexOf('dex') >= 0 || c.indexOf('amm') >= 0) return 'Dexs';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('stablecoin') >= 0) return 'Lending';
    if (c.indexOf('yield') >= 0 || c.indexOf('stak') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('basis') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('liquidity manager') >= 0 || c.indexOf('options') >= 0 || c.indexOf('index') >= 0 || c.indexOf('governance') >= 0) return 'Yield';
    if (c.indexOf('rwa') >= 0 || c.indexOf('payment') >= 0 || c.indexOf('card') >= 0 || c.indexOf('insurance') >= 0 || c.indexOf('privacy') >= 0 || c.indexOf('btc') >= 0 || c.indexOf('cedefi') >= 0) return 'RWA';
    if (c.indexOf('bridge') >= 0 || c === 'chain') return 'Bridge';
    return 'Other';
  }
  function farmSteps(p) {
    var chain1 = (p.chains && p.chains[0]) || 'Ethereum';
    var chain2 = p.chains && p.chains.length > 1 ? p.chains[1] : null;
    var gas = gasProfile(chain1);
    var capital = capitalFor(p.tvl_usd);
    var hold = holdWindow(p.age_days);
    var tpl = farmTemplateFor(p.category);
    var name = p.name;
    var momentumNote = p.change_7d !== null && p.change_7d >= 10
      ? 'favoring pools capturing current inflows'
      : 'sticking to deep blue-chip or stable pools to minimize volatility';

    var setup = {
      text: 'Provision an isolated farming wallet on ' + chain1 + ' and fund it with $' + capital + ' USDC plus a gas buffer before interacting with ' + name + '.',
      cost: '$' + capital + ' principal + ' + gas.tx,
      time: '10 minutes'
    };
    var claim = {
      text: 'After ' + hold.days + ' days, verify accumulated points on ' + name + "'s official portal, record every TX hash in a log, and claim only via verified links.",
      cost: 'no claim fee beyond ' + gas.tx,
      time: '10 minutes'
    };

    var steps;
    if (tpl === 'Dexs') {
      var swapAmt = Math.round(capital * 0.4);
      var lpAmt = capital - swapAmt;
      steps = [
        setup,
        { text: 'Execute 3-4 spot swaps totaling $' + swapAmt + ' across ' + name + "'s highest-volume pairs on " + chain1 + ' to establish onchain trader volume.', cost: '~$' + Math.max(1, Math.round(swapAmt * 0.003)) + ' swap fees + ' + gas.tx, time: '15 minutes' },
        { text: 'Deposit $' + lpAmt + ' into a core liquidity pool on ' + name + ' (' + chain1 + '), ' + momentumNote + '.', cost: '$' + lpAmt + ' locked LP capital + ' + gas.tx, time: '10 minutes' },
        chain2
          ? { text: 'Bridge $' + Math.round(capital * 0.25) + ' to ' + chain2 + ' and execute a cross-chain swap or micro-LP deposit on ' + name + ' to qualify on two chains.', cost: gas.bridge + ' + ' + gas.tx, time: '15 minutes' }
          : { text: 'Rebalance LP range or execute one qualifying swap per week on ' + name + ' (' + chain1 + ') to stay active across epochs.', cost: gas.weekly, time: '10 minutes/week' },
        { text: 'Hold active liquidity on ' + name + ' for ' + hold.days + ' days (' + hold.weeks + ') so points snapshots capture sustained TVL duration.', cost: '$' + lpAmt + ' remains deployed', time: hold.days + ' days (' + hold.weeks + ')' },
        claim
      ];
    } else if (tpl === 'Lending') {
      var borrowAmt = Math.round(capital * 0.35);
      steps = [
        setup,
        { text: 'Supply $' + capital + ' in USDC or blue-chip collateral to ' + name + "'s main lending market on " + chain1 + ' and enable collateral mode.', cost: '$' + capital + ' supplied collateral + ' + gas.tx, time: '10 minutes' },
        { text: 'Borrow $' + borrowAmt + ' against your ' + name + ' collateral (under 40% LTV) and re-supply or hold stablecoins to earn dual supply-and-borrow weight.', cost: '~$' + Math.max(1, Math.round(borrowAmt * 0.01)) + ' net borrow interest + ' + gas.tx, time: '10 minutes' },
        chain2
          ? { text: 'Open a secondary $' + Math.round(capital * 0.25) + ' supply position on ' + name + "'s " + chain2 + ' deployment while keeping primary LTV conservative.', cost: gas.bridge + ' + ' + gas.tx, time: '15 minutes' }
          : { text: 'Run a weekly health-factor check on ' + name + ' (' + chain1 + ') and cycle a $20 partial repay/borrow to refresh active-borrower timestamps.', cost: gas.weekly, time: '10 minutes/week' },
        { text: 'Keep the lending and borrow position open for at least ' + hold.days + ' days (' + hold.weeks + '), then repay debt cleanly before withdrawing.', cost: '$' + capital + ' collateral held for duration', time: hold.days + ' days (' + hold.weeks + ')' },
        claim
      ];
    } else if (tpl === 'Yield') {
      var topUp = Math.max(15, Math.round(capital * 0.1));
      steps = [
        setup,
        { text: 'Deposit $' + capital + ' into ' + name + "'s flagship vault or staking pool on " + chain1 + ' and confirm receipt shares in your wallet.', cost: '$' + capital + ' vault principal + ' + gas.tx, time: '10 minutes' },
        { text: 'Check whether ' + name + "'s receipt token on " + chain1 + ' can be staked into a points multiplier module or gauge without extra leverage.', cost: gas.tx, time: '10 minutes' },
        chain2
          ? { text: 'Bridge $' + Math.round(capital * 0.3) + ' to ' + chain2 + ' and allocate into a secondary ' + name + ' vault so multiple chain snapshots record activity.', cost: '$' + Math.round(capital * 0.3) + ' + ' + gas.bridge, time: '15 minutes' }
          : { text: 'Add a $' + topUp + ' top-up or harvest-and-restake transaction every 2 weeks on ' + name + ' to refresh epoch eligibility.', cost: '$' + topUp + ' top-up + ' + gas.weekly, time: '10 minutes every 2 weeks' },
        { text: 'Maintain vault share custody on ' + name + ' for ' + hold.days + ' days (' + hold.weeks + ') across consecutive reward epochs.', cost: '$' + capital + ' remains staked', time: hold.days + ' days (' + hold.weeks + ')' },
        claim
      ];
    } else if (tpl === 'RWA') {
      steps = [
        setup,
        { text: 'Verify ' + name + "'s eligibility or allowlist status on " + chain1 + ' (if permissioned RWA/BTC, complete verification before minting).', cost: 'zero protocol fee for eligibility check', time: '15 minutes' },
        { text: 'Mint or acquire $' + capital + ' of ' + name + "'s primary yield, BTC-backed, or RWA token on " + chain1 + ' via its native mint or deepest pool.', cost: '$' + capital + ' principal + ' + gas.tx, time: '15 minutes' },
        chain2
          ? { text: 'Transfer a $' + Math.round(capital * 0.25) + ' tranche of ' + name + "'s asset to " + chain2 + ' to qualify for multi-chain settlement snapshots.', cost: gas.bridge, time: '10 minutes' }
          : { text: 'Hold the minted ' + name + ' asset in self-custody or a whitelisted collateral pool and verify yield accrual bi-weekly on ' + chain1 + '.', cost: gas.weekly, time: '10 minutes every 2 weeks' },
        { text: 'Keep the RWA/yield balance unbroken for ' + hold.days + ' days (' + hold.weeks + ') to clear minimum holding-period thresholds.', cost: '$' + capital + ' stays settled', time: hold.days + ' days (' + hold.weeks + ')' },
        claim
      ];
    } else if (tpl === 'Bridge') {
      var dest = chain2 || (chain1 === 'Ethereum' ? 'Arbitrum' : 'Ethereum');
      var roundTrip = Math.max(25, Math.round(capital * 0.25));
      steps = [
        { text: 'Pre-fund a dedicated wallet with gas tokens on both ' + chain1 + ' and ' + dest + ' plus $' + capital + ' USDC for bridging through ' + name + '.', cost: '$' + capital + ' USDC + ' + gas.bridge, time: '10 minutes' },
        { text: 'Bridge $' + capital + ' from ' + chain1 + ' to ' + dest + ' using ' + name + ' and confirm finality on the destination explorer.', cost: '~$' + Math.max(1, Math.round(capital * 0.002)) + ' bridge fee + ' + gas.bridge, time: '15 minutes' },
        { text: 'Hold $' + Math.round(capital * 0.5) + ' in an active ' + dest + ' ecosystem app for at least 7 days instead of immediately bridging 100% back.', cost: '$' + Math.round(capital * 0.5) + ' parked on ' + dest, time: '7 days minimum dwell' },
        { text: 'Execute one $' + roundTrip + ' return or cross-route bridge transfer per week via ' + name + ' to build distinct active-week streaks.', cost: gas.bridge + ' per transfer', time: '10 minutes/week' },
        { text: 'Sustain bridge cadence across ' + hold.days + ' days (' + hold.weeks + ') and archive source/destination TX hashes before claiming.', cost: 'no ongoing capital lock beyond transfers', time: hold.days + ' days (' + hold.weeks + ')' }
      ];
    } else {
      steps = [
        setup,
        { text: 'Deposit $' + capital + ' USDC as margin or trading balance into ' + name + (p.category === 'CEX' ? ' (sub-account or onchain vault)' : ' on ' + chain1) + '.', cost: '$' + capital + ' margin + ' + gas.tx, time: '10 minutes' },
        { text: 'Execute 2-3 conservative maker/limit or delta-neutral positions sized at $' + capital + ' notional (1x-2x leverage) on ' + name + '.', cost: '~$' + Math.max(1, Math.round(capital * 0.002)) + ' trading fees + ' + gas.tx, time: '15 minutes' },
        chain2
          ? { text: 'Route a secondary $' + Math.round(capital * 0.3) + ' deposit from ' + chain2 + ' into ' + name + ' and maintain weekly open-interest or market activity.', cost: gas.bridge + ' + ' + gas.weekly, time: '10 minutes/week' }
          : { text: 'Place one qualifying trade or position adjustment each week on ' + name + ' to accumulate consecutive volume epochs.', cost: gas.weekly, time: '10 minutes/week' },
        { text: 'Keep active margin/trading cadence on ' + name + ' for ' + hold.days + ' days (' + hold.weeks + '), then close hedges cleanly before claiming.', cost: '$' + capital + ' active margin', time: hold.days + ' days (' + hold.weeks + ')' },
        claim
      ];
    }
    return { tpl: tpl, capital: capital, hold: hold, steps: steps };
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var p = new URLSearchParams(hash);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('cat')) state.category = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('status')) state.status = p.get('status');
    if (p.get('wl') === '1') state.watchlistOnly = true;
    if (p.get('reason')) state.launchedReason = p.get('reason');
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('gw') && isFinite(Number(p.get('gw')))) state.growthWeight = Math.min(1, Math.max(0, Number(p.get('gw'))));
    if (p.get('ms') && isFinite(Number(p.get('ms')))) state.maturityStrength = Math.min(0.8, Math.max(0, Number(p.get('ms'))));
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('cat', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.status !== 'all') p.set('status', state.status);
    if (state.watchlistOnly) p.set('wl', '1');
    if (state.launchedReason !== 'all') p.set('reason', state.launchedReason);
    if (state.selected) p.set('p', state.selected);
    if (Math.abs(state.growthWeight - DEFAULT_GW) > 0.001) p.set('gw', state.growthWeight.toFixed(2));
    if (Math.abs(state.maturityStrength - DEFAULT_MS) > 0.001) p.set('ms', state.maturityStrength.toFixed(2));
    var next = p.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filterList(list, isPre) {
    var q = state.q.trim().toLowerCase();
    return list.filter(function (r) {
      if (isPre && state.watchlistOnly && !r.is_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (!r.chains || r.chains.indexOf(state.chain) < 0)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortPre(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'rank') { av = a.rank; bv = b.rank; return (av - bv) * (state.dir < 0 ? 1 : -1); }
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'category') { av = (a.category || 'Other').toLowerCase(); bv = (b.category || 'Other').toLowerCase(); }
      else if (key === 'chains') { av = (a.chains[0] || 'zzz').toLowerCase(); bv = (b.chains[0] || 'zzz').toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); renderTablesOnly(); });

  function openDetail(slug) {
    var rows = computedRows();
    var row = rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';

    var plan = farmSteps(row);
    var isModified = Math.abs(state.growthWeight - DEFAULT_GW) > 0.001 || Math.abs(state.maturityStrength - DEFAULT_MS) > 0.001;
    var growthImpact = row.base_val * (row.growth_multiplier - 1);
    var maturityImpact = row.base_val * row.growth_multiplier * (row.maturity_multiplier - 1);

    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('div', { class: 'detail-tags' },
          el('span', { class: 'pill accent', text: 'Rank #' + row.rank + ' of ' + DATA.board_size }),
          row.is_watchlist ? el('span', { class: 'pill wl', text: 'Watchlist' }) : el('span', { class: 'pill', text: 'Early Radar' }),
          el('span', { class: 'pill', text: row.category || 'Other' })
        ),
        el('h2', { id: 'detail-title', text: row.name, style: 'margin-top:8px' }),
        el('div', { class: 'detail-tags' },
          (row.chains.length ? row.chains : ['Unknown']).map(function (c) { return el('span', { class: 'pill', text: c }); })
        )
      ),
      el('button', { class: 'btn-sm', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })
    ));

    dialog.appendChild(el('div', { class: 'detail-metrics' },
      el('div', { class: 'metric-box' }, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
      el('div', { class: 'metric-box' }, el('span', { text: '7d Change' }), el('b', { class: row.change_7d !== null && row.change_7d >= 0 ? 'pos' : 'neg', text: fmtPct(row.change_7d) })),
      el('div', { class: 'metric-box' }, el('span', { text: 'Age' }), el('b', { text: fmtAge(row.age_days) })),
      el('div', { class: 'metric-box' }, el('span', { text: 'Cat Multiple' }), el('b', { text: row.category_multiple.toFixed(4) + 'x' }))
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', null,
        el('span', { text: 'Model Breakdown' }),
        el('span', { class: 'pill', text: row.multiple_source === 'category' ? 'Category median (n=' + row.category_samples + ')' : 'Global fallback (' + DATA.model.global_multiple.toFixed(4) + 'x)' })
      ),
      el('div', { class: 'breakdown' },
        el('div', { class: 'bd-row' }, el('span', { text: '1. Base TVL valuation (TVL x ' + row.category_multiple.toFixed(4) + ')' }), el('b', { text: fmtExactUsd(Math.round(row.base_val)) })),
        el('div', { class: 'bd-row' }, el('span', { text: '2. Growth factor (' + fmtPct(row.growth_pct) + ', weight ' + state.growthWeight.toFixed(2) + ')' }), el('b', { class: growthImpact >= 0 ? 'pos' : 'neg', text: 'x' + row.growth_multiplier.toFixed(4) + ' (' + (growthImpact >= 0 ? '+' : '') + fmtExactUsd(Math.round(growthImpact)) + ')' })),
        el('div', { class: 'bd-row' }, el('span', { text: '3. Maturity factor (' + (row.age_days === null ? 'unknown->365d' : row.age_days + 'd') + ', strength ' + state.maturityStrength.toFixed(2) + ')' }), el('b', { class: maturityImpact >= 0 ? 'pos' : 'neg', text: 'x' + row.maturity_multiplier.toFixed(4) + ' (' + (maturityImpact >= 0 ? '+' : '') + fmtExactUsd(Math.round(maturityImpact)) + ')' })),
        el('div', { class: 'bd-row bd-total' }, el('span', { text: isModified ? 'Sandbox Implied Value (baseline ' + fmtUsd(row.base_implied) + ')' : 'Implied Value' }), el('b', { text: fmtExactUsd(row.implied_value_usd) }))
      ),
      el('p', {
        style: 'margin-top:8px;font-size:12px;color:var(--muted)',
        text: isModified
          ? 'Live sandbox delta: ' + (row.implied_value_usd >= row.base_implied ? '+' : '') + fmtExactUsd(row.implied_value_usd - row.base_implied) + ' vs baseline rank #' + row.base_rank + '.'
          : (row.implied_value_usd === row.base_implied ? 'Verified: live browser calculation matches board.json ($' + row.base_implied.toLocaleString('en-US') + ').' : 'Mismatch vs board.json baseline.')
      })
    ));

    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', null,
        el('span', { text: 'Farm Plan (' + plan.steps.length + ' steps)' }),
        el('span', { class: 'pill accent', text: plan.tpl + ' playbook · $' + plan.capital + ' · ' + plan.hold.days + 'd' })
      ),
      el('ol', { class: 'steps' }, plan.steps.map(function (s) {
        return el('li', null,
          el('b', { text: s.text }),
          el('span', { class: 'step-meta', text: 'Cost: ' + s.cost + ' · Time: ' + s.time })
        );
      }))
    ));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function renderCategoryBreakdown(allComputed) {
    var byCat = {};
    allComputed.forEach(function (r) {
      var c = r.category || 'Other';
      if (!byCat[c]) byCat[c] = { cat: c, sum: 0, count: 0 };
      byCat[c].sum += r.implied_value_usd;
      byCat[c].count += 1;
    });
    var top = Object.keys(byCat).map(function (k) { return byCat[k]; }).sort(function (a, b) { return b.sum - a.sum; }).slice(0, 6);
    var maxSum = top.length ? top[0].sum : 1;

    return el('div', { class: 'insights' },
      el('div', { class: 'card' },
        el('div', { class: 'sandbox-head' },
          el('h3', { text: 'Top Pre-Token Categories by Implied Value' }),
          el('span', { class: 'pill', text: allComputed.length + ' scored' })
        ),
        el('div', { class: 'cat-bars' }, top.map(function (item) {
          return el('div', { class: 'cat-bar-row' },
            el('span', { text: item.cat + ' (' + item.count + ')' }),
            el('div', { class: 'track' }, el('div', { class: 'fill', style: 'width:' + Math.max(4, Math.round((item.sum / maxSum) * 100)) + '%' })),
            el('b', { text: fmtUsd(item.sum) })
          );
        }))
      ),
      el('div', { class: 'card' },
        el('div', { class: 'sandbox-head' },
          el('h3', { text: 'Calibrated Category Multiples (Mcap / TVL)' }),
          el('span', { class: 'pill', text: 'Global fallback ' + DATA.model.global_multiple.toFixed(4) + 'x' })
        ),
        el('details', { class: 'cal-details', open: 'open' },
          el('summary', { text: 'Categories with >=' + DATA.model.min_category_samples + ' live examples use category median' }),
          el('div', { class: 'cal-grid' }, DATA.category_multiples.slice(0, 14).map(function (cm) {
            return el('div', { class: 'cal-item' },
              el('span', { text: cm.category + ' (n=' + cm.sample_count + ')' }),
              el('b', { class: cm.source === 'category' ? 'pos' : '', text: cm.multiple.toFixed(3) + 'x' })
            );
          }))
        )
      )
    );
  }

  function sortHeader(key, label, alignRight) {
    var active = state.sort === key;
    var arrow = active ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
    return el('th', { scope: 'col', style: alignRight ? 'text-align:right' : null },
      el('button', {
        type: 'button',
        'data-active': active ? 'true' : 'false',
        onclick: function () {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = key === 'rank' || key === 'name' || key === 'category' || key === 'chains' ? 1 : -1; }
          renderTablesOnly();
        }
      }, label + arrow)
    );
  }

  function renderPreSection(allComputed) {
    if (state.status === 'launched') return null;
    var filtered = sortPre(filterList(allComputed, true));
    var maxImp = filtered.length ? Math.max.apply(null, filtered.map(function (r) { return r.implied_value_usd; })) : 1;
    var isSandbox = Math.abs(state.growthWeight - DEFAULT_GW) > 0.001 || Math.abs(state.maturityStrength - DEFAULT_MS) > 0.001;

    var head = el('div', { class: 'section-head' },
      el('h2', { text: 'Pre-Token Ranked Board (' + filtered.length + ' of ' + DATA.board_size + ')' }),
      el('p', { text: 'Every pre-token protocol scored by calibrated multiple x growth x maturity. Click any row for model math & farm plan.' })
    );

    if (filtered.length === 0) {
      return el('section', { id: 'pretoken-section' }, head,
        el('div', { class: 'panel' }, el('div', { class: 'empty' },
          el('p', { text: 'No pre-token protocols match the current filters.' }),
          el('button', { class: 'btn-sm', type: 'button', text: 'Reset filters', onclick: resetFilters })
        ))
      );
    }

    var tbody = el('tbody');
    filtered.forEach(function (r) {
      var rankDelta = r.base_rank - r.rank;
      var deltaNode = isSandbox && rankDelta !== 0
        ? el('span', { class: rankDelta > 0 ? 'delta-up' : 'delta-dn', text: (rankDelta > 0 ? '+' : '') + rankDelta })
        : null;
      var chainsText = r.chains.length === 0 ? 'Unknown' : r.chains.length === 1 ? r.chains[0] : r.chains[0] + ' +' + (r.chains.length - 1);
      var gClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';

      tbody.appendChild(el('tr', {
        class: 'clickable',
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num' }, String(r.rank), deltaNode),
        el('td', null, el('div', { class: 'proto-cell' },
          el('b', { text: r.name }),
          r.is_watchlist ? el('span', { class: 'pill wl', text: 'WL' }) : null
        )),
        el('td', null, el('span', { class: 'cat-chip' },
          r.category || 'Other',
          el('i', { text: r.category_multiple.toFixed(2) + 'x' })
        )),
        el('td', { class: 'chains-cell', text: chainsText }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied-cell' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / maxImp) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        ))
      ));
    });

    return el('section', { id: 'pretoken-section' }, head,
      el('div', { class: 'panel' },
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              sortHeader('rank', 'Rank', false),
              sortHeader('name', 'Name', false),
              sortHeader('category', 'Category', false),
              sortHeader('chains', 'Chains', false),
              sortHeader('tvl', 'TVL', false),
              sortHeader('growth', '7d Change', false),
              sortHeader('age', 'Age', false),
              sortHeader('implied', 'Implied Value', true)
            )),
            tbody
          )
        )
      )
    );
  }

  function reasonClass(reason) {
    if (reason === 'bridge') return 'reason-pill rp-bridge';
    if (reason === 'exchange') return 'reason-pill rp-exchange';
    if (reason === 'staked product') return 'reason-pill rp-staked';
    if (reason === 'wrapped product') return 'reason-pill rp-wrapped';
    if (reason === 'versioned product') return 'reason-pill rp-versioned';
    return 'reason-pill';
  }

  function renderPreTokenRuleSection() {
    return el('section', { class: 'card rule-box', 'aria-labelledby': 'pretoken-rule-title' },
      el('div', { class: 'sandbox-head' },
        el('h3', { id: 'pretoken-rule-title', text: 'What counts as pre-token' }),
        el('span', { class: 'pill accent', text: 'Uniform exclusion rule' })
      ),
      el('p', {
        text: 'A protocol enters the ranked board only when mcap_usd, gecko_id, and symbol are all null AND it clears the exclusion rule: its category is not Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, or CEX; its name does not end with a version marker (such as V2, v2, or 2.0); its name contains no whole word wrapped, staked, or staking; and its name does not begin with an exchange name (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex, or Gemini). Protocols failing any check are set aside below with their reason.'
      })
    );
  }

  function renderLaunchedSection() {
    if (state.status === 'pre-token') return null;
    var baseFiltered = filterList(DATA.live, false);
    var reasonCounts = {};
    baseFiltered.forEach(function (r) {
      var k = r.exclusion_reason || 'already-traded token';
      reasonCounts[k] = (reasonCounts[k] || 0) + 1;
    });
    var reasonOrder = ['already-traded token', 'staked product', 'bridge', 'exchange', 'wrapped product', 'versioned product'];
    var filtered = state.launchedReason === 'all'
      ? baseFiltered
      : baseFiltered.filter(function (r) { return r.exclusion_reason === state.launchedReason; });
    var limit = state.showAllLaunched ? filtered.length : Math.min(30, filtered.length);
    var shown = filtered.slice(0, limit);

    var head = el('div', { class: 'section-head' },
      el('div', null,
        el('h2', null, 'Launched & Excluded Reference ', el('span', { class: 'launched-badge', text: filtered.length + ' set aside' })),
        el('p', { text: 'Protocols with an already-traded token plus wrapped, staked, bridged, exchange, or versioned products excluded from pre-token ranking.' })
      )
    );

    var reasonTabs = el('div', { class: 'reason-tabs', role: 'group', 'aria-label': 'Filter set-aside protocols by reason' },
      el('button', {
        type: 'button',
        'aria-pressed': state.launchedReason === 'all' ? 'true' : 'false',
        text: 'All (' + baseFiltered.length + ')',
        onclick: function () { state.launchedReason = 'all'; writeHash(); renderTablesOnly(); }
      }),
      reasonOrder.filter(function (k) { return reasonCounts[k]; }).map(function (k) {
        return el('button', {
          type: 'button',
          'aria-pressed': state.launchedReason === k ? 'true' : 'false',
          text: k + ' (' + reasonCounts[k] + ')',
          onclick: function () { state.launchedReason = k; writeHash(); renderTablesOnly(); }
        });
      })
    );

    if (filtered.length === 0) {
      return el('section', { id: 'launched-section', class: 'launched-divider' }, head, reasonTabs,
        el('div', { class: 'panel' }, el('div', { class: 'empty' }, el('p', { text: 'No set-aside protocols match the current filters.' })))
      );
    }

    var tbody = el('tbody');
    shown.forEach(function (r) {
      var ratio = r.mcap_usd !== null && r.tvl_usd > 0 ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a';
      var chainsText = r.chains.length === 0 ? 'Unknown' : r.chains.length === 1 ? r.chains[0] : r.chains[0] + ' +' + (r.chains.length - 1);
      var gClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var reason = r.exclusion_reason || 'already-traded token';
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: reasonClass(reason), text: reason })),
        el('td', null, el('span', { class: 'launched-badge', text: r.symbol || '—' })),
        el('td', null, el('b', { text: r.name })),
        el('td', null, el('span', { class: 'cat-chip', text: r.category || 'Other' })),
        el('td', { class: 'chains-cell', text: chainsText }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: ratio })
      ));
    });

    return el('section', { id: 'launched-section', class: 'launched-divider' }, head, reasonTabs,
      el('div', { class: 'panel' },
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Set Aside' }),
              el('th', { scope: 'col', text: 'Symbol' }),
              el('th', { scope: 'col', text: 'Name' }),
              el('th', { scope: 'col', text: 'Category' }),
              el('th', { scope: 'col', text: 'Chains' }),
              el('th', { scope: 'col', text: 'TVL' }),
              el('th', { scope: 'col', text: '7d Change' }),
              el('th', { scope: 'col', text: 'Market Cap' }),
              el('th', { scope: 'col', text: 'Mcap / TVL' })
            )),
            tbody
          )
        ),
        filtered.length > 30 ? el('div', { class: 'show-more-bar' },
          el('span', { text: 'Showing ' + shown.length + ' of ' + filtered.length + ' set-aside protocols' }),
          el('button', {
            class: 'btn-sm',
            type: 'button',
            text: state.showAllLaunched ? 'Show top 30' : 'Show all ' + filtered.length,
            onclick: function () { state.showAllLaunched = !state.showAllLaunched; renderTablesOnly(); }
          })
        ) : null
      )
    );
  }

  function resetFilters() {
    state.q = '';
    state.category = 'all';
    state.chain = 'all';
    state.status = 'all';
    state.watchlistOnly = false;
    state.launchedReason = 'all';
    writeHash();
    render();
  }

  var dynamicRoot = el('div', { id: 'dynamic-tables' });
  var sandboxStatusNode = el('span', { id: 'sandbox-status' });
  var countSummaryNode = el('span', { class: 'count-summary', id: 'count-summary' });

  function renderTablesOnly() {
    var allComputed = computedRows();
    var rankChanges = allComputed.filter(function (r) { return r.rank !== r.base_rank; }).length;
    var isSandbox = Math.abs(state.growthWeight - DEFAULT_GW) > 0.001 || Math.abs(state.maturityStrength - DEFAULT_MS) > 0.001;
    sandboxStatusNode.textContent = isSandbox
      ? 'Sandbox active: ' + rankChanges + ' rows changed rank'
      : 'Baseline constants active (' + DATA.model_version + ')';

    var preCount = filterList(allComputed, true).length;
    var liveCount = filterList(DATA.live, false).length;
    countSummaryNode.textContent = preCount + ' pre-token · ' + liveCount + ' set aside';

    dynamicRoot.textContent = '';
    var preSec = renderPreSection(allComputed);
    var liveSec = renderLaunchedSection();
    if (preSec) dynamicRoot.appendChild(preSec);
    if (liveSec) dynamicRoot.appendChild(liveSec);
  }

  function render() {
    app.textContent = '';
    var allComputed = computedRows();

    var catSet = {};
    DATA.rows.concat(DATA.live).forEach(function (r) { catSet[r.category || 'Other'] = true; });
    var categories = Object.keys(catSet).sort();

    var chainFreq = {};
    DATA.rows.concat(DATA.live).forEach(function (r) {
      (r.chains || []).forEach(function (c) { chainFreq[c] = (chainFreq[c] || 0) + 1; });
    });
    var chains = Object.keys(chainFreq).sort(function (a, b) {
      return chainFreq[b] - chainFreq[a] || a.localeCompare(b);
    });

    var gwVal = el('b', { text: state.growthWeight.toFixed(2) });
    var msVal = el('b', { text: state.maturityStrength.toFixed(2) });
    var gwSlider = el('input', {
      type: 'range', min: '0', max: '1', step: '0.05', value: String(state.growthWeight),
      'aria-label': 'Growth weight',
      oninput: function (e) {
        state.growthWeight = Number(e.target.value);
        gwVal.textContent = state.growthWeight.toFixed(2);
        writeHash();
        renderTablesOnly();
        if (state.selected) openDetail(state.selected);
      }
    });
    var msSlider = el('input', {
      type: 'range', min: '0', max: '0.8', step: '0.05', value: String(state.maturityStrength),
      'aria-label': 'Maturity strength',
      oninput: function (e) {
        state.maturityStrength = Number(e.target.value);
        msVal.textContent = state.maturityStrength.toFixed(2);
        writeHash();
        renderTablesOnly();
        if (state.selected) openDetail(state.selected);
      }
    });

    var shell = el('div', { class: 'shell' },
      el('header', { class: 'topbar' },
        el('div', { class: 'brand' }, el('span', { class: 'pulse' }), el('span', { class: 'brand-title', text: 'Token Radar' })),
        el('div', { class: 'meta-pills' },
          el('span', { class: 'pill', text: 'Snapshot ' + DATA.as_of }),
          el('span', { class: 'pill', text: DATA.model_version }),
          el('span', { class: 'pill wl', text: 'Watchlist ' + DATA.watchlist_size + '/' + DATA.watchlist_size }),
          el('span', { class: 'pill accent', text: DATA.board_size + ' Pre-token Ranked' })
        )
      ),
      el('section', { class: 'hero' },
        el('div', { class: 'hero-copy' },
          el('h1', { text: 'Pre-Token Protocol Implied Valuation Radar' }),
          el('p', { text: 'All ' + DATA.board_size + ' rankable pre-token protocols scored uniformly by calibrated category Mcap/TVL multiples, clamped 7-day momentum, and age since listing. Live-token and excluded protocols (' + DATA.live_size + ') are set aside below.' }),
          el('div', { class: 'kpi-grid' },
            el('div', { class: 'kpi' }, el('span', { text: 'Pre-token Ranked' }), el('b', { text: String(DATA.board_size) })),
            el('div', { class: 'kpi' }, el('span', { text: 'Watchlist Covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
            el('div', { class: 'kpi' }, el('span', { text: 'Global Fallback' }), el('b', { text: DATA.model.global_multiple.toFixed(4) + 'x' })),
            el('div', { class: 'kpi' }, el('span', { text: 'Set Aside Ref' }), el('b', { text: String(DATA.live_size) }))
          )
        ),
        el('div', { class: 'card' },
          el('div', { class: 'sandbox-head' },
            el('h2', { text: 'Valuation Formula & Live Sandbox' }),
            el('button', {
              class: 'btn-sm', type: 'button', text: 'Reset defaults',
              onclick: function () {
                state.growthWeight = DEFAULT_GW;
                state.maturityStrength = DEFAULT_MS;
                gwSlider.value = String(DEFAULT_GW);
                msSlider.value = String(DEFAULT_MS);
                gwVal.textContent = DEFAULT_GW.toFixed(2);
                msVal.textContent = DEFAULT_MS.toFixed(2);
                writeHash();
                renderTablesOnly();
              }
            })
          ),
          el('div', { class: 'formula-box', text: 'implied = max(1, round( tvl_usd x cat_multiple x (1 + clamp(change_7d, ' + DATA.model.growth_floor + ', ' + DATA.model.growth_cap + ')/100 x growth_weight) x ((1 - maturity_strength) + min(age_days ?? 365, ' + DATA.model.maturity_days + ')/' + DATA.model.maturity_days + ' x maturity_strength) ))' }),
          el('div', { class: 'sliders' },
            el('div', { class: 'slider-row' },
              el('div', { class: 'slider-top' }, el('span', { text: 'Growth weight' }), gwVal),
              gwSlider
            ),
            el('div', { class: 'slider-row' },
              el('div', { class: 'slider-top' }, el('span', { text: 'Maturity strength' }), msVal),
              msSlider
            )
          ),
          el('div', { class: 'sandbox-foot' }, sandboxStatusNode, el('span', { text: 'Clamp [-60%, +120%] · Unknown age = 365d' }))
        )
      ),
      renderCategoryBreakdown(allComputed),
      renderPreTokenRuleSection(),
      el('div', { class: 'controls' },
        el('div', { class: 'field' },
          el('label', { for: 'q', text: 'Search' }),
          el('input', {
            type: 'search', id: 'q', value: state.q, placeholder: 'Name, slug, category or chain...',
            oninput: function (e) { state.q = e.target.value; writeHash(); renderTablesOnly(); }
          })
        ),
        el('div', { class: 'field' },
          el('label', { for: 'category', text: 'Category' }),
          el('select', {
            id: 'category',
            onchange: function (e) { state.category = e.target.value; writeHash(); renderTablesOnly(); }
          },
            el('option', { value: 'all', text: 'All categories' }),
            categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
          )
        ),
        el('div', { class: 'field' },
          el('label', { for: 'chain', text: 'Chain' }),
          el('select', {
            id: 'chain',
            onchange: function (e) { state.chain = e.target.value; writeHash(); renderTablesOnly(); }
          },
            el('option', { value: 'all', text: 'All chains (' + chains.length + ')' }),
            chains.map(function (c) { return el('option', { value: c, text: c + ' (' + chainFreq[c] + ')', selected: c === state.chain ? 'selected' : null }); })
          )
        ),
        el('div', { class: 'field' },
          el('span', { class: 'field-lbl', text: 'Token Status' }),
          el('div', { class: 'tabs' },
            ['all', 'pre-token', 'launched'].map(function (st) {
              var lbl = st === 'all' ? 'All (Split)' : st === 'pre-token' ? 'Pre-token' : 'Launched';
              return el('button', {
                type: 'button',
                'aria-pressed': state.status === st ? 'true' : 'false',
                text: lbl,
                onclick: function () { state.status = st; writeHash(); render(); }
              });
            })
          )
        ),
        el('label', { class: 'wl-toggle' },
          el('input', {
            type: 'checkbox',
            checked: state.watchlistOnly ? 'checked' : null,
            onchange: function (e) { state.watchlistOnly = e.target.checked; writeHash(); renderTablesOnly(); }
          }),
          'Watchlist only'
        ),
        countSummaryNode
      ),
      dynamicRoot
    );

    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    renderTablesOnly();
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
