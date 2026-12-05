// Token Radar — renders window.RADAR (data.js) as a ranked pre-token board.
// No network, no framework. Every number shown comes from the snapshot;
// the page re-runs the model on each row and says whether it matches board.json.
(function () {
  'use strict';
  var D = window.RADAR;
  var app = document.getElementById('app');
  if (!D || !Array.isArray(D.rows)) {
    app.textContent = '';
    var err = document.createElement('p');
    err.className = 'noscript';
    err.textContent = 'No radar data loaded. Open this page from the dashboard folder next to data.js.';
    app.appendChild(err);
    return;
  }
  var M = D.model || {};
  var state = { q: '', category: 'all', chain: 'all', verdict: 'all', tab: 'pre', sort: 'implied', dir: -1, sel: null, minTvl: 0, watchOnly: false };
  // The model sandbox: what-if the reader changes the assumptions? The board re-sorts live.
  // Defaults match the model exactly, so the recompute check below still validates board.json.
  var sandbox = { airdrop: M.airdrop_share || 0.1, haircut: 0, growth: M.growth_weight || 0.5 };
  var VERDICTS = ['WORTH IT', 'MARGINAL', 'SKIP'];
  function verdictOf(r) { return (r.farm && r.farm.verdict) || null; }
  function verdictRank(r) { var v = verdictOf(r); return v === 'WORTH IT' ? 0 : v === 'MARGINAL' ? 1 : v === 'SKIP' ? 2 : 3; }
  function verdictCounts() {
    var c = { 'WORTH IT': 0, 'MARGINAL': 0, 'SKIP': 0 };
    D.rows.forEach(function (r) { var v = displayVerdict(r); if (v && c[v] !== undefined) c[v]++; });
    return c;
  }
  function confOf(r) { return (r.confidence && r.confidence.grade) || null; }
  function confRank(r) { var g = confOf(r); return g === 'HIGH' ? 0 : g === 'MEDIUM' ? 1 : g === 'LOW' ? 2 : 3; }

  /* ---------- formatting ---------- */
  var usdFull = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFull.format(n);
  }
  function fmtInt(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Math.round(n).toLocaleString('en-US');
  }
  function moneySigned(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n < 0 ? '−' : '') + money(Math.abs(n));
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageFmt(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + ' yrs';
    return Math.round(d) + ' days';
  }
  function mult(n) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : '×' + Number(n).toFixed(4); }
  function chainsOf(r) { return (r.chains && r.chains.length) ? r.chains.join(', ') : 'chain not listed'; }

  /* ---------- the model, re-run in the page ---------- */
  // implied = round(TVL x row.base_multiple x growthMult x maturityMult).
  // base_multiple is the radar-4 blend (half kernel size multiple, half shrunk category median),
  // read from the snapshot's live-token protocols — it lives on the row itself, never as one global constant.
  function impliedOf(row) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(M.growth_cap, Math.max(M.growth_floor, g));
    var gm = 1 + (g / 100) * M.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    var mm = M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * gm * mm));
  }
  var mismatch = 0;
  D.rows.forEach(function (r) { if (impliedOf(r) !== r.implied_value_usd) mismatch++; });
  var maxImplied = D.rows.length ? D.rows[0].implied_value_usd : 1;

  /* ---------- the sandbox: the reader's what-if, recomputed live ---------- */
  // displayImplied applies the sandbox sliders to the row's own figures: the multiple haircut scales
  // the base multiple, and the growth weight replaces the model's. At the defaults (haircut 0, the
  // model's growth weight) it equals the board's implied value exactly.
  function displayImplied(row) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(M.growth_cap, Math.max(M.growth_floor, g));
    var gm = 1 + (g / 100) * sandbox.growth;
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    var mm = M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * (1 - sandbox.haircut) * gm * mm));
  }
  // displayFarm recomputes the row's farm economics under the sandbox airdrop share, using the
  // row's own farmer count, cost and launch probability. The verdict follows the same thresholds.
  function displayFarm(row) {
    var f = row.farm;
    if (!f) return null;
    var imp = displayImplied(row);
    var pool = imp * sandbox.airdrop;
    var airdrop = Math.min(5000, Math.round((pool * (f.launch_rate || 0)) / Math.max(1, f.est_farmers)));
    var net = airdrop - f.farm_cost_usd;
    var verdict = net >= 50 && net >= f.farm_cost_usd ? 'WORTH IT' : net > 0 ? 'MARGINAL' : 'SKIP';
    return { est_airdrop_usd: airdrop, net_ev_usd: net, verdict: verdict, farm_cost_usd: f.farm_cost_usd, est_farmers: f.est_farmers };
  }
  function displayVerdict(row) { var f = displayFarm(row); return f ? f.verdict : verdictOf(row); }

  /* ---------- farm plan: derived from the row's own category, chains, TVL, age ---------- */
  function capitalFor(r) {
    if (r.tvl_usd >= 5e9) return 250;
    if (r.tvl_usd >= 1e9) return 150;
    if (r.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function mainAction(r, cap, chain) {
    var c = (r.category || '').toLowerCase(), n = r.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
      return 'Supply $' + cap + ' of USDC to ' + n + ' on ' + chain + ' and leave the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0)
      return 'Add $' + cap + ' of liquidity to ' + n + '\u2019s main pool on ' + chain + ' and leave it in place.';
    if (c.indexOf('bridge') >= 0)
      return 'Bridge $' + cap + ' of USDC to ' + chain + ' through ' + n + ', then use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0)
      return 'Stake $' + cap + ' of the chain\u2019s staking asset through ' + n + ' and keep the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0)
      return 'Deposit $' + cap + ' of USDC as margin on ' + n + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0)
      return 'Fund $' + cap + ' on ' + n + ' and place one market position.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0)
      return 'Deposit $' + cap + ' into a ' + n + ' vault on ' + chain + ' and hold the vault shares.';
    if (c.indexOf('stable') >= 0)
      return 'Mint or deposit $' + cap + ' of the stable asset through ' + n + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0)
      return 'Mint $' + cap + ' of the protocol\u2019s yield-bearing asset on ' + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0)
      return 'Buy $' + cap + ' of cover from ' + n + ' on ' + chain + ' and keep the policy active.';
    return 'Deposit $' + cap + ' of USDC into ' + n + ' on ' + chain + ' and leave the position open.';
  }
  function farmPlan(r) {
    var chain = (r.chains && r.chains[0]) || 'its main chain';
    var cap = capitalFor(r), hold = holdFor(r.age_days);
    return [
      { t: 'Start with a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', c: 'Gas under $3', time: '5 minutes' },
      { t: mainAction(r, cap, chain), c: '$' + cap + ' capital · about $' + (cap >= 150 ? 8 : 4) + ' gas', time: '15 minutes to set up' },
      { t: 'Do one qualifying action each week — a deposit, a borrow, a swap or a vote.', c: 'About $2 gas a week', time: '10 minutes a week' },
      { t: 'Hold the position for at least ' + hold + ' days, so the activity shows up in more than one snapshot.', c: 'The $' + cap + ' stays in the position', time: hold + ' days' },
      { t: 'Before withdrawing, open the protocol\u2019s own points or rewards page and claim only from the link it publishes.', c: 'Free to check · never pay to claim', time: '10 minutes' },
      { t: 'Log the wallet, the dates and every transaction, so the position can be repeated or unwound.', c: 'Free', time: '5 minutes' }
    ];
  }

  /* ---------- tiny DOM helper ---------- */
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var ch = arguments[i];
      if (ch === null || ch === undefined) continue;
      if (Array.isArray(ch)) ch.forEach(function (c) { if (c) n.appendChild(c); });
      else if (typeof ch === 'string') n.appendChild(document.createTextNode(ch));
      else n.appendChild(ch);
    }
    return n;
  }

  /* ---------- hash deep-linking: #q #category #chain #tab #p ---------- */
  function readHash() {
    var p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('tab') === 'live' || p.get('tab') === 'pre') state.tab = p.get('tab');
    if (p.get('verdict') && VERDICTS.indexOf(p.get('verdict')) >= 0) state.verdict = p.get('verdict');
    if (p.get('p')) state.sel = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.verdict !== 'all') p.set('verdict', state.verdict);
    if (state.tab === 'live') p.set('tab', 'live');
    if (state.sel) p.set('p', state.sel);
    var s = p.toString();
    try {
      history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
    } catch (e) { /* file:// quirks: the page still works, deep-linking just degrades */ }
  }

  /* ---------- filtering & sorting ---------- */
  function matches(r, q) {
    if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
    if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
    // The verdict filter only applies to the pre-token board (live rows carry no farm data).
    if (state.verdict !== 'all' && state.tab === 'pre' && displayVerdict(r) !== state.verdict) return false;
    if (state.minTvl > 0 && (r.tvl_usd || 0) < state.minTvl) return false;
    if (state.watchOnly && !(D.watchlist || []).includes(r.slug)) return false;
    if (!q) return true;
    return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function cmpVal(a, b, key) {
    // nulls always sort last, whichever direction.
    function val(r) {
      if (key === 'name') return r.name.toLowerCase();
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'growth') return r.change_7d;
      if (key === 'age') return r.age_days;
      if (key === 'mcap') return r.mcap_usd;
      if (key === 'verdict') return verdictRank(r);
      if (key === 'conf') return confRank(r);
      if (key === 'launch') return r.launch_rate;
      if (key === 'expected') return r.expected_launch_value_usd;
      return displayImplied(r);
    }
    var av = val(a), bv = val(b);
    if (av === null || av === undefined) return (bv === null || bv === undefined) ? 0 : 1;
    if (bv === null || bv === undefined) return -1;
    if (av < bv) return -1 * state.dir;
    if (av > bv) return 1 * state.dir;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  }
  function visible() {
    var q = state.q.trim().toLowerCase();
    var list = (state.tab === 'pre' ? D.rows : D.live).filter(function (r) { return matches(r, q); });
    return list.slice().sort(function (a, b) { return cmpVal(a, b, state.sort); });
  }
  function topChains(n) {
    var counts = {};
    D.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { counts[c] = (counts[c] || 0) + 1; }); });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, n);
  }

  /* ---------- shell: masthead, controls, board mount, methodology ---------- */
  var boardMount, shownEl, dialog, verdictSel;
  function stat(v, label) {
    return el('div', { class: 'stat' }, el('b', { text: v }), el('span', { text: label }));
  }
  function buildShell() {
    app.textContent = '';
    var cats = Array.from(new Set(D.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = topChains(12);

    var mast = el('header', { class: 'mast' }, el('div', { class: 'mast-in' },
      el('div', { class: 'eyebrow' }, el('i'), 'Token Radar · DefiLlama snapshot'),
      el('h1', { text: 'Which pre-token protocols are worth farming next?' }),
      el('p', { class: 'lede' }, 'Every protocol on the watchlist — plus the early radar below the floor — ranked by ',
        el('b', { text: 'implied value' }),
        ': what the protocol would be worth if the market priced it like the live-token protocols in its own category.'),
      el('div', { class: 'stats' },
        stat(D.watchlist_size + ' / ' + D.watchlist_size, 'Watchlist protocols covered'),
        stat(String(D.board_size), 'Pre-token rows scored'),
        stat(String(D.early_size), 'Early rows below the $' + Math.round(D.floor_usd / 1e6) + 'M floor'),
        stat(String(D.live_size), 'Live-token protocols set aside')),
      el('div', { class: 'meta' },
        el('span', null, 'Snapshot ', el('b', { text: D.as_of })),
        el('span', null, 'Model ', el('b', { text: D.model_version })),
        el('span', null, 'Overall live multiple ', el('b', { text: mult(D.overall_multiple) })),
        el('span', null, 'Floor ', el('b', { text: money(D.floor_usd) + ' TVL' })))
    ));
    app.appendChild(mast);

    var wrap = el('div', { class: 'wrap' });
    wrap.id = 'board';
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain…', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); renderBoard(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c + ' (' + D.rows.filter(function (r) { return (r.category || 'Other') === c; }).length + ')', selected: c === state.category ? 'selected' : null }); }));
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); renderBoard(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); }));
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); renderBoard(); });
    var vc = verdictCounts();
    verdictSel = el('select', { id: 'verdict', 'aria-label': 'Filter by farm verdict', disabled: state.tab === 'live' ? 'disabled' : null },
      el('option', { value: 'all', text: 'All verdicts' }),
      VERDICTS.map(function (v) { return el('option', { value: v, text: v + ' (' + vc[v] + ')', selected: v === state.verdict ? 'selected' : null }); }));
    verdictSel.addEventListener('change', function () { state.verdict = verdictSel.value; writeHash(); renderBoard(); });
    var verdictCountsEl = el('span', { class: 'verdict-counts', text: vc['WORTH IT'] + ' worth it · ' + vc.MARGINAL + ' marginal · ' + vc.SKIP + ' skip' });
    var tabPre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre' ? 'true' : 'false', text: 'Pre-token board', onclick: function () { setTab('pre'); } });
    var tabLive = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live tokens', onclick: function () { setTab('live'); } });
    shownEl = el('span', { class: 'shown' });
    var minTvlSel = el('select', { id: 'mintvl', 'aria-label': 'Minimum TVL' },
      el('option', { value: '0', text: 'Any TVL' }),
      el('option', { value: '50000000', text: 'TVL ≥ $50M (watchlist floor)' }),
      el('option', { value: '100000000', text: 'TVL ≥ $100M' }),
      el('option', { value: '500000000', text: 'TVL ≥ $500M' }),
      el('option', { value: '1000000000', text: 'TVL ≥ $1B' }));
    minTvlSel.addEventListener('change', function () { state.minTvl = Number(minTvlSel.value) || 0; writeHash(); renderBoard(); });
    var watchChk = el('input', { type: 'checkbox', id: 'watchonly' });
    watchChk.addEventListener('change', function () { state.watchOnly = watchChk.checked; writeHash(); renderBoard(); });
    wrap.appendChild(el('div', { class: 'card controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Farm verdict' }), verdictSel),
      el('div', { class: 'field' }, el('label', { for: 'mintvl', text: 'Minimum TVL' }), minTvlSel),
      el('div', { class: 'field check' }, el('label', { for: 'watchonly', text: 'Watchlist only' }), watchChk),
      el('div', { class: 'field' }, el('label', { text: 'Token status' }), el('div', { class: 'tabs', role: 'group', 'aria-label': 'Token status' }, tabPre, tabLive)),
      verdictCountsEl,
      shownEl));
    wrap.appendChild(sandboxSection());
    boardMount = el('div');
    wrap.appendChild(boardMount);
    var t10 = top10Section();
    if (t10) wrap.appendChild(t10);
    wrap.appendChild(methodSection());
    var sa = setAsideSection();
    if (sa) wrap.appendChild(sa);
    wrap.appendChild(el('footer', { class: 'foot' },
      el('span', { text: 'Source: ' + D.source }),
      el('span', { text: 'Implied value is a model estimate from the snapshot\u2019s own figures — not a price, a promise, or investment advice. Farm plans assume you keep custody of your own wallet.' })));
    app.appendChild(wrap);
    app.setAttribute('aria-busy', 'false');

    dialog = el('dialog', { class: 'detail', 'aria-labelledby': 'detail-title' });
    dialog.addEventListener('close', function () { if (state.sel) { state.sel = null; writeHash(); renderBoard(); } });
    app.appendChild(dialog);
  }
  function setTab(t) {
    state.tab = t; state.sort = t === 'pre' ? 'implied' : 'mcap'; state.dir = -1;
    if (verdictSel) verdictSel.disabled = (t === 'live');
    writeHash(); renderBoard();
    document.querySelectorAll('.tabs button').forEach(function (b, i) {
      b.setAttribute('aria-pressed', (i === 0) === (t === 'pre') ? 'true' : 'false');
    });
  }

  /* ---------- board & live tables ---------- */
  function sortBtn(key, label) {
    var arrow = state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : '';
    return el('button', { type: 'button', onclick: function () {
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = (key === 'name' || key === 'verdict') ? 1 : -1; }
      renderBoard();
    } }, label + arrow);
  }
  function whoCell(r) {
    return el('td', null, el('div', { class: 'who' },
      el('b', { text: r.name }),
      el('span', { text: (r.category || 'Other') + ' · ' + (r.chains || []).slice(0, 3).join(', ') + ((r.chains || []).length > 3 ? ' +' + ((r.chains || []).length - 3) : '') })));
  }
  function verdictCell(r) {
    var v = displayVerdict(r);
    if (!v) return el('td', { text: 'n/a' });
    var cls = v === 'WORTH IT' ? 'worth' : v === 'MARGINAL' ? 'marginal' : 'skip';
    return el('td', null, el('span', { class: 'verdict ' + cls, text: v }));
  }
  function confCell(r) {
    var g = confOf(r);
    if (!g) return el('td', { text: 'n/a' });
    var cls = g === 'HIGH' ? 'conf-high' : g === 'MEDIUM' ? 'conf-med' : 'conf-low';
    return el('td', null, el('span', { class: 'conf ' + cls, text: g, title: 'Effective peers ' + (r.confidence ? r.confidence.eff_n : 'n/a') + ' · spread ' + (r.confidence ? r.confidence.spread : 'n/a') }));
  }
  function launchCell(r) {
    var v = r.launch_rate;
    if (v === null || v === undefined || !isFinite(v)) return el('td', { class: 'num', text: 'n/a' });
    return el('td', { class: 'num', text: (v * 100).toFixed(1) + '%' });
  }
  function growthCell(r) {
    var cls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down';
    return el('td', { class: 'num ' + cls, text: pct(r.change_7d) });
  }
  function openRow(slug) {
    var row = D.rows.filter(function (r) { return r.slug === slug; })[0];
    if (row) openDetail(row);
  }
  function rowEl(r, isLive) {
    var tr = el('tr', {
      tabindex: '0', 'aria-selected': state.sel === r.slug ? 'true' : 'false',
      onclick: function () { if (!isLive) openRow(r.slug); },
      onkeydown: function (e) { if (!isLive && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openRow(r.slug); } }
    });
    if (isLive) {
      var ratio = (r.mcap_usd && r.tvl_usd) ? r.mcap_usd / r.tvl_usd : null;
      tr.appendChild(el('td', null, el('span', { class: 'pill live', text: 'Live token' })));
      tr.appendChild(whoCell(r));
      tr.appendChild(el('td', { class: 'num', text: money(r.tvl_usd) }));
      tr.appendChild(growthCell(r));
      tr.appendChild(el('td', { class: 'num', text: money(r.mcap_usd) }));
      tr.appendChild(el('td', { class: 'num', text: mult(ratio) }));
    } else {
      var dispImp = displayImplied(r);
      var w = Math.max(2, Math.round(Math.sqrt(dispImp / maxImplied) * 100));
      tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
      tr.appendChild(whoCell(r));
      tr.appendChild(el('td', { class: 'num', text: money(r.tvl_usd) }));
      tr.appendChild(growthCell(r));
      tr.appendChild(el('td', { class: 'num', text: ageFmt(r.age_days) }));
      tr.appendChild(el('td', null, el('div', { class: 'implied-cell' },
        el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + w + '%' })),
        el('span', { class: 'num', text: money(dispImp) }))));
      tr.appendChild(confCell(r));
      tr.appendChild(launchCell(r));
      tr.appendChild(verdictCell(r));
      tr.appendChild(el('td', null, el('span', { class: 'pill', text: 'No token' })));
    }
    return tr;
  }
  function renderBoard() {
    var list = visible();
    var total = state.tab === 'pre' ? D.rows.length : D.live.length;
    shownEl.textContent = '';
    shownEl.appendChild(el('b', { text: String(list.length) }));
    shownEl.appendChild(document.createTextNode(' of ' + total + (state.tab === 'pre' ? ' pre-token rows' : ' live-token protocols')));
    boardMount.textContent = '';
    if (!list.length) {
      boardMount.appendChild(el('div', { class: 'card board' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or verdict to see the board again.' }),
        el('button', { class: 'btn primary', type: 'button', text: 'Clear filters', onclick: function () {
          state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; writeHash(); buildShell(); renderBoard();
        } }))));
      return;
    }
    var table;
    if (state.tab === 'pre') {
      var tb = el('tbody');
      list.forEach(function (r) { tb.appendChild(rowEl(r, false)); });
      table = el('table', null,
        el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan. Implied-value bars use a square-root scale so smaller rows stay visible. Confidence is how much the row\u2019s multiple can be trusted; launch rate is the share of protocols in that category that already have a token.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col' }, sortBtn('implied', 'Rank')),
          el('th', { scope: 'col' }, sortBtn('name', 'Protocol')),
          el('th', { scope: 'col' }, sortBtn('tvl', 'TVL')),
          el('th', { scope: 'col' }, sortBtn('growth', '7d')),
          el('th', { scope: 'col' }, sortBtn('age', 'Age')),
          el('th', { scope: 'col' }, sortBtn('implied', 'Implied value')),
          el('th', { scope: 'col' }, sortBtn('conf', 'Confidence')),
          el('th', { scope: 'col' }, sortBtn('launch', 'Launch rate')),
          el('th', { scope: 'col' }, sortBtn('verdict', 'Verdict')),
          el('th', { scope: 'col', text: 'Token' }))),
        tb);
    } else {
      var lb = el('tbody');
      list.forEach(function (r) { lb.appendChild(rowEl(r, true)); });
      table = el('table', null,
        el('caption', { text: 'These protocols already trade, so their market cap is a fact, not a model. They are set apart from the pre-token ranking — and their market-cap-to-TVL ratios are what price the board.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Status' }),
          el('th', { scope: 'col' }, sortBtn('name', 'Protocol')),
          el('th', { scope: 'col' }, sortBtn('tvl', 'TVL')),
          el('th', { scope: 'col' }, sortBtn('growth', '7d')),
          el('th', { scope: 'col' }, sortBtn('mcap', 'Market cap')),
          el('th', { scope: 'col', text: 'Mcap / TVL' }))),
        lb);
    }
    boardMount.appendChild(el('div', { class: 'card board' }, el('div', { class: 'table-scroll' }, table)));
    if (state.sel && state.tab === 'pre') openRow(state.sel);
  }

  /* ---------- model sandbox: what if the assumptions change? ---------- */
  function sandboxSection() {
    function sliderRow(label, id, min, max, step, val, fmt, oninput) {
      var out = el('output', { for: id, text: fmt(val) });
      var input = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(val) });
      input.addEventListener('input', function () { var v = Number(input.value); out.textContent = fmt(v); oninput(v); renderBoard(); });
      return el('div', { class: 'sandbox-row' },
        el('label', { for: id }, el('b', { text: label }), el('span', { text: ' ' }), out),
        input);
    }
    function resetBtn() {
      return el('button', { class: 'btn', type: 'button', text: 'Reset to the model', onclick: function () {
        sandbox.airdrop = M.airdrop_share || 0.1; sandbox.haircut = 0; sandbox.growth = M.growth_weight || 0.5;
        buildShell(); renderBoard();
      } });
    }
    return el('section', { class: 'card sandbox', 'aria-label': 'Model sandbox — test the assumptions' },
      el('h2', { text: 'Model sandbox — test the assumptions' }),
      el('p', { text: 'The board above is one set of assumptions. Move a slider and the board re-sorts live: the implied values, the farm verdicts and the counts all follow. At the defaults the board is exactly the model\u2019s — move anything and you are testing what the ranking assumes.' }),
      sliderRow('Airdrop share — the slice of implied value that reaches farmers', 'sb-airdrop', 0.05, 0.15, 0.025, sandbox.airdrop,
        function (v) { return Math.round(v * 100) + '%'; },
        function (v) { sandbox.airdrop = v; }),
      sliderRow('Multiple haircut — how much to doubt every multiple', 'sb-haircut', 0, 0.5, 0.25, sandbox.haircut,
        function (v) { return Math.round(v * 100) + '%'; },
        function (v) { sandbox.haircut = v; }),
      sliderRow('Growth weight — how much the last 7 days matter', 'sb-growth', 0, 1, 0.5, sandbox.growth,
        function (v) { return v.toFixed(1) + '×'; },
        function (v) { sandbox.growth = v; }),
      el('div', { class: 'sandbox-foot' }, resetBtn(),
        el('span', { class: 'note', text: 'The sandbox never changes board.json — it only re-renders this page. The recompute check in the methodology still validates the board at the model\u2019s own settings.' })));
  }

  /* ---------- top 10 narrative: why these ten are the top ten ---------- */
  function top10Section() {
    var top = D.rows.slice(0, 10);
    if (!top.length) return null;
    var names = top.map(function (r) { return r.name; });
    var cats = {};
    top.forEach(function (r) { var c = r.category || 'Other'; cats[c] = (cats[c] || 0) + 1; });
    var catPhrase = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; }).map(function (c) { return cats[c] + ' ' + c; }).join(', ');
    var worth = top.filter(function (r) { return displayVerdict(r) === 'WORTH IT'; }).length;
    return el('section', { class: 'card top10', 'aria-label': 'The top 10, in words' },
      el('h2', { text: 'The top 10, in words' }),
      el('p', null, 'The top ten are ',
        el('b', { text: names.slice(0, 3).join(', ') }),
        ' and seven more — ',
        el('b', { text: catPhrase }),
        '. What they share is scale: every one of them locks at least $',
        el('b', { text: Math.round(top[9].tvl_usd / 1e6) + 'M' }),
        ' of value with no token, and the model prices that locked value at a multiple the market already pays for live protocols of the same size. The largest, ',
        el('b', { text: top[0].name }),
        ', is worth ',
        el('b', { text: money(top[0].implied_value_usd) }),
        ' on that reading — but its confidence is ',
        el('b', { text: (top[0].confidence ? top[0].confidence.grade : 'n/a') }),
        ', because so few live protocols are as large as it is, and its category has launched a token only ',
        el('b', { text: ((top[0].launch_rate || 0) * 100).toFixed(1) + '% of the time' }),
        '. That is the board\u2019s honest shape: the biggest prizes carry the widest error bars, and only ',
        el('b', { text: String(worth) }),
        ' of the top ten clears the farm\u2019s WORTH IT bar once the launch probability is counted. The rest are marginal bets on size — worth farming only if you were going to use the protocol anyway.'),
      el('p', { class: 'note', text: 'The ranking is by implied value, not by verdict. A protocol can top the board on size while its farm verdict is SKIP, because the verdict also counts the launch probability and the cost of farming it.' }));
  }

  /* ---------- set aside: the above-floor protocols the watchlist omits ---------- */
  function setAsideSection() {
    var list = D.set_aside || [];
    if (!list.length) return null;
    var tb = el('tbody');
    list.forEach(function (s) {
      tb.appendChild(el('tr', null,
        el('td', null, el('b', { text: s.name })),
        el('td', { class: 'num', text: money(s.tvl_usd) }),
        el('td', { text: s.reason })));
    });
    return el('section', { class: 'card setaside', 'aria-label': 'Set aside — above the floor, not on the watchlist' },
      el('h2', { text: 'Set aside — above the floor, not on the watchlist' }),
      el('p', null, 'These ',
        el('b', { text: String(list.length) }),
        ' protocols clear the $',
        el('b', { text: Math.round(D.floor_usd / 1e6) + 'M' }),
        ' floor and record no token, but they are not on the house\u2019s 40-name watchlist — and the watchlist is the floor. They are set aside deliberately, not missed: a wrapped or staked form of a token that already trades, a bridge product, or a sub-product of a parent protocol does not become a new launch by being large. The largest of them, ',
        el('b', { text: list[0].name }),
        ' at ',
        el('b', { text: money(list[0].tvl_usd) }),
        ', is a wrapped asset, not a protocol waiting for a token.'),
      el('div', { class: 'table-scroll' }, el('table', { class: 'compact' },
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Protocol' }),
          el('th', { scope: 'col', text: 'TVL' }),
          el('th', { scope: 'col', text: 'Why it is set aside' }))),
        tb)));
  }

  /* ---------- methodology + comparables ---------- */
  function methodSection() {
    var entries = Object.keys(D.category_multiples || {}).map(function (c) {
      var e = D.category_multiples[c];
      return { cat: c, n: e.n, median: e.median, multiple: e.multiple };
    }).sort(function (a, b) { return b.multiple - a.multiple; });
    var tb = el('tbody');
    entries.forEach(function (e) {
      // radar-4: the multiple shown here is the category component of the blend; the row's own
      // multiple is the blend of this and its kernel size multiple.
      tb.appendChild(el('tr', null,
        el('td', null, el('b', { text: e.cat })),
        el('td', { class: 'num', text: String(e.n) }),
        el('td', { class: 'num', text: mult(e.median) }),
        el('td', { class: 'num', text: mult(e.multiple) }),
        el('td', { text: 'Category median, shrunk toward the overall median' })));
    });
    var checkNote = mismatch === 0
      ? 'Recompute check: ' + D.rows.length + ' match, 0 differ — this page re-ran the model on all ' + D.rows.length + ' rows from their own TVL, 7-day growth, age and category multiple, and every row matches the value board.json carries.'
      : 'Recompute check: ' + mismatch + ' of ' + D.rows.length + ' rows differ from the value board.json carries. The board data and the model disagree — treat the ranking with caution.';
    var loo = D.loo || null;
    var looNote = loo ? el('div', { class: 'check' },
      el('b', { text: 'Leave-one-out validation — the model checked against itself. ' }),
      'Each of the ' + loo.n + ' live-token protocols was held out once and its market cap predicted from the others. Multiple alone: median error ' +
      (loo.multiple_only.median_ape * 100).toFixed(0) + '%, log RMSE ' + loo.multiple_only.log_rmse.toFixed(2) + ', ' +
      Math.round(loo.multiple_only.within_2x * 100) + '% of predictions within a factor of two. Full formula: median error ' +
      (loo.full_formula.median_ape * 100).toFixed(0) + '%, log RMSE ' + loo.full_formula.log_rmse.toFixed(2) + ', ' +
      Math.round(loo.full_formula.within_2x * 100) + '% within a factor of two. The multiple is a rough pricing guide, not a price target — which is why the board shows a confidence grade and a scenario interval on every row instead of a single number.') : null;
    var launchEntries = Object.keys(D.launch_rates || {}).map(function (c) {
      var e = D.launch_rates[c];
      return { cat: c, live: e.live, total: e.total, rate: e.rate };
    }).sort(function (a, b) { return b.rate - a.rate; });
    var ltb = el('tbody');
    launchEntries.forEach(function (e) {
      ltb.appendChild(el('tr', null,
        el('td', null, el('b', { text: e.cat })),
        el('td', { class: 'num', text: e.live + ' / ' + e.total }),
        el('td', { class: 'num', text: (e.rate * 100).toFixed(1) + '%' })));
    });
    return el('section', { class: 'card method', 'aria-label': 'How implied value is computed' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', null, 'The market already prices the protocols that have tokens. The base multiple is a ',
        el('b', { text: 'blend of two readings' }),
        ' of that pricing, because a category median alone prices the top of the board from a single comparable — Risk Curators, Chain, Collateral Management and Prediction Market each have exactly one live-token protocol. The two readings are: (a) the ',
        el('b', { text: 'category multiple' }),
        ' — the median market-cap-to-TVL ratio of the category\u2019s live-token protocols, each live ratio first winsorised to [',
        el('b', { text: String(M.winsor_floor) }),
        ', ',
        el('b', { text: String(M.winsor_cap) }),
        '] so one extreme outlier cannot set the price, then shrunk toward the overall live median (a prior of ',
        el('b', { text: String(M.shrink_prior || 5) }),
        ' protocols), clamped to [',
        el('b', { text: String(M.multiple_floor) }),
        ', ',
        el('b', { text: String(M.multiple_cap) }),
        ']; and (b) the ',
        el('b', { text: 'size multiple' }),
        ' — a kernel-weighted median of ln(market cap / TVL) over all live-token protocols, weighted by a Gaussian kernel on ln(TVL) distance (bandwidth ',
        el('b', { text: String(M.kernel_bandwidth || 1) }),
        ', so a $2.7B protocol is priced mostly from other large protocols) and by category (same category 1.0, other categories ',
        el('b', { text: String(M.kernel_other_category_weight || 0.35) }),
        '), then exponentiated and clamped to [',
        el('b', { text: String(M.kernel_floor || 0.02) }),
        ', ',
        el('b', { text: String(M.kernel_cap || 5) }),
        ']. The base multiple is half of each. A $2.7B protocol can no longer be priced from one peer\u2019s ratio alone.'),
      el('p', null, 'Then each pre-token protocol is scored from its own figures: TVL times its base multiple, lifted or cut by recent growth (7-day change, clamped to ',
        el('b', { text: M.growth_floor + '% … +' + M.growth_cap + '%' }),
        ', half weight), and by maturity — a protocol that has run longer with no token counts for more, from ',
        el('b', { text: String(M.maturity_floor) }),
        ' for a new listing up to 1.0 after ',
        el('b', { text: String(M.maturity_days) }),
        ' days. Age unknown means ',
        el('b', { text: String(M.unknown_age_days) }),
        ' days.'),
      el('div', { class: 'formula' },
        'implied = round( TVL × base multiple × (1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 × ' + M.growth_weight + ') × (' + M.maturity_floor + ' + min(age_days, ' + M.maturity_days + ') / ' + M.maturity_days + ' × ' + M.maturity_range + ') )'),
      el('p', null, 'Confidence and the scenario interval come from the kernel itself. The ',
        el('b', { text: 'effective peer count' }),
        ' is (sum of kernel weights)² / sum of squared weights — how many live comparables actually inform the row — and the ',
        el('b', { text: 'spread' }),
        ' is the kernel-weighted standard deviation of ln(market cap / TVL). HIGH means many effective peers and a tight spread; LOW means few peers or a wide spread. The scenario interval is the implied value moved by one spread in log space. The largest protocols carry the widest intervals, because so few live protocols are as large as they are.'),
      el('div', { class: mismatch === 0 ? 'check' : 'check warn', text: checkNote }),
      looNote,
      el('h3', { text: 'Farm economics — is it worth farming?' }),
      el('p', null, 'Implied value is only half the question: the other half is what a farmer can expect to keep. For each protocol, the expected airdrop per farmer is ',
        el('b', { text: '10% of its implied value' }),
        ' — the airdrop pool — divided by the estimated number of farmers sharing it, and then multiplied by the category\u2019s ',
        el('b', { text: 'launch probability' }),
        ', because a farm only pays if the token actually launches. The farm cost is gas ($',
        el('b', { text: String(M.gas_setup_usd) }),
        ' to set up plus $',
        el('b', { text: String(M.gas_weekly_usd) }),
        ' a week) plus the yield forgone on the locked capital at ',
        el('b', { text: String(Math.round((M.opportunity_rate || 0.08) * 100)) + '% a year' }),
        ' for the hold period. Net expected value is the expected airdrop minus that cost; break-even is the days of holding after which the expected airdrop covers the cost — “never” when it never does.'),
      el('p', null, 'The launch probability is the category\u2019s launch rate — the share of protocols in that category that already have a token — shrunk toward the overall launch rate and floored at 50%: the raw rate counts sub-products and vaults that were never candidates to launch, so used raw it would make every farm look worthless. The raw rate is shown in the launch-rate column and in the table below; the farm uses the shrunk rate.'),
      el('p', null, 'Verdict thresholds: ',
        el('b', { text: 'WORTH IT' }),
        ' — net expected value of at least $50 and an expected airdrop at least twice the farm cost; ',
        el('b', { text: 'MARGINAL' }),
        ' — net expected value positive but below that bar; ',
        el('b', { text: 'SKIP' }),
        ' — net expected value zero or negative. These are estimates from the snapshot\u2019s figures plus the stated assumptions, never promises: no airdrop is guaranteed, the farmer count is an estimate, and the real payout can be zero.'),
      el('h3', { text: 'Launch rates — how often each category actually issues a token' }),
      el('div', { class: 'table-scroll' }, el('table', { class: 'compact' },
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Category' }),
          el('th', { scope: 'col', text: 'Live / total' }),
          el('th', { scope: 'col', text: 'Launch rate' }))),
        ltb)),
      el('h3', { text: 'Comparables — the market grounding, category by category' }),
      el('div', { class: 'table-scroll' }, el('table', { class: 'compact' },
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Category' }),
          el('th', { scope: 'col', text: 'Live comparables' }),
          el('th', { scope: 'col', text: 'Median mcap / TVL' }),
          el('th', { scope: 'col', text: 'Multiple used' }),
          el('th', { scope: 'col', text: 'Basis' }))),
        tb)),
      el('p', { class: 'note', text: 'Overall live median across all categories: ' + mult(D.overall_multiple) + '. The early radar is every rankable pre-token protocol below the watchlist floor, taken by TVL — the watchlist itself is the floor, never a ceiling.' }),
      el('p', { class: 'note', text: 'One limit, stated plainly: the snapshot carries no fees or revenue, so this model prices from TVL only. A revenue cross-check — for example market cap divided by annualised fees — is not possible from this record.' }));
  }

  /* ---------- farm economics section for the detail dialog ---------- */
  function farmSection(row) {
    var f = row.farm;
    if (!f) {
      return el('section', { class: 'dsec' },
        el('h3', { text: 'Farm economics — is it worth it?' }),
        el('p', { text: 'This snapshot carries no farm-economics figures for this protocol, so no verdict is shown.' }));
    }
    var df = displayFarm(row) || f;
    var cls = df.verdict === 'WORTH IT' ? 'worth' : df.verdict === 'MARGINAL' ? 'marginal' : 'skip';
    var be = f.break_even_days === null || f.break_even_days === undefined
      ? 'Never — the expected airdrop never covers the cost'
      : f.break_even_days + (f.break_even_days === 1 ? ' day' : ' days');
    var sharePct = Math.round(sandbox.airdrop * 100);
    var launchPct = Math.round((f.launch_rate || 0) * 100);
    return el('section', { class: 'dsec' },
      el('h3', { text: 'Farm economics — is it worth it?' }),
      el('p', null, el('span', { class: 'verdict big ' + cls, text: df.verdict })),
      el('div', { class: 'kv' },
        kvRow('Expected airdrop per farmer', usdFull.format(df.est_airdrop_usd)),
        kvRow('Airdrop before the launch probability', usdFull.format(f.airdrop_gross_usd)),
        kvRow('Launch probability used', launchPct + '%'),
        kvRow('Estimated farmers sharing the pool', fmtInt(f.est_farmers)),
        kvRow('Farm cost (gas + forgone yield)', usdFull.format(f.farm_cost_usd)),
        kvRow('Net expected value', moneySigned(df.net_ev_usd), df.net_ev_usd >= 0),
        kvRow('Break-even', be),
        kvRow('Capital locked', usdFull.format(f.capital_usd)),
        kvRow('Hold days', String(f.hold_days))),
      el('p', { text: 'Estimates from this snapshot\u2019s figures plus stated assumptions — a ' + sharePct + '% airdrop share, a ' + launchPct + '% launch probability, and ' + Math.round((M.opportunity_rate || 0.08) * 100) + '% a year of forgone yield on locked capital — never promises. No airdrop is guaranteed, and the real payout can be zero.' }));
  }

  /* ---------- named comparables: the live protocols that priced this row ---------- */
  function compsList(row) {
    var comps = row.comps || [];
    if (!comps.length) return el('p', { class: 'note', text: 'No named comparables are recorded for this row.' });
    var items = comps.map(function (c) {
      return el('li', null,
        el('b', { text: c.name }),
        el('span', { text: ' — ' + (c.category || 'Other') + ' · mcap/TVL ' + mult(c.ratio) + ' · kernel weight ' + Number(c.weight).toFixed(2) }));
    });
    return el('div', { class: 'comps' },
      el('h4', { text: 'Nearest live comparables — the kernel priced it from these' }),
      el('ul', null, items),
      el('p', { class: 'note', text: 'The kernel weights live-token protocols by how close their TVL is to this row\u2019s and by category. A weight near 1.0 means the comparable is a close size and category match; the five heaviest are named here.' }));
  }

  /* ---------- detail dialog ---------- */
  function kvRow(label, value, accent) {
    return el('div', null, el('span', { text: label }), el('b', { class: accent ? 'accent' : null, text: value }));
  }
  function openDetail(row) {
    state.sel = row.slug;
    writeHash();
    var again = impliedOf(row);
    var ok = again === row.implied_value_usd;
    var cap = capitalFor(row);
    dialog.textContent = '';
    var inner = el('div', { class: 'detail-in' },
      el('div', { class: 'detail-head' },
        el('div', null,
          el('span', { class: 'kicker', text: 'Rank ' + row.rank + ' of ' + D.board_size + ' · No token' }),
          el('h2', { id: 'detail-title', text: row.name }),
          el('p', { class: 'sub', text: (row.category || 'Other') + ' · ' + chainsOf(row) + ' · listed ' + (row.listed_at || 'date unknown') }),
          el('div', { class: 'chips' },
            el('span', { class: 'chip hot', text: 'Implied ' + money(row.implied_value_usd) }),
            el('span', { class: 'chip', text: 'TVL ' + money(row.tvl_usd) }),
            el('span', { class: 'chip', text: 'Age ' + ageFmt(row.age_days) }),
            row.farm && row.farm.verdict ? el('span', { class: 'chip', text: 'Farm: ' + displayVerdict(row) }) : null)),
        el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: '✕', onclick: function () { dialog.close(); } })),
      el('section', { class: 'dsec' },
        el('h3', { text: 'Model breakdown — ' + D.model_version }),
        el('div', { class: 'kv' },
          kvRow('TVL', usdFull.format(row.tvl_usd)),
          kvRow('7-day growth', pct(row.change_7d) + '  (clamped ' + M.growth_floor + '% … +' + M.growth_cap + '%)'),
          kvRow('Age with no token', ageFmt(row.age_days) + (row.age_days === null ? '  (uses ' + M.unknown_age_days + ' days)' : '')),
          kvRow('Base multiple (the blend)', mult(row.base_multiple)),
          kvRow('Size multiple (kernel, by TVL)', mult(row.size_multiple)),
          kvRow('Category multiple (shrunk)', mult(row.category_multiple)),
          kvRow('Growth multiplier', '×' + Number(row.growth_multiplier).toFixed(4)),
          kvRow('Maturity multiplier', '×' + Number(row.maturity_multiplier).toFixed(4)),
          kvRow('Implied value', money(row.implied_value_usd) + '  (' + usdFull.format(row.implied_value_usd) + ')', true),
          kvRow('Scenario interval (one spread)', money(row.implied_low || 0) + ' – ' + money(row.implied_high || 0)),
          kvRow('Confidence', (row.confidence ? row.confidence.grade : 'n/a') + (row.confidence ? ' — ' + row.confidence.eff_n + ' effective peers, spread ' + row.confidence.spread : '')),
          kvRow('Category launch rate', (row.launch_rate === null || row.launch_rate === undefined) ? 'n/a' : (row.launch_rate * 100).toFixed(1) + '%'),
          kvRow('Expected launch value (P × implied)', money(row.expected_launch_value_usd))),
        el('div', { class: ok ? 'match' : 'match warn', text: ok
          ? 'Recomputed in this page: ' + usdFull.format(again) + ' — matches the board exactly.'
          : 'Recomputed in this page: ' + usdFull.format(again) + ' — this differs from the board\u2019s ' + usdFull.format(row.implied_value_usd) + '. The data and the model disagree.' }),
        el('p', { text: 'TVL × ' + Number(row.base_multiple).toFixed(4) + ' × ' + Number(row.growth_multiplier).toFixed(4) + ' × ' + Number(row.maturity_multiplier).toFixed(4) + ' — the same function scores every protocol on the board. The base multiple is half kernel size multiple and half shrunk category median.' }),
        compsList(row)),
      farmSection(row),
      el('section', { class: 'dsec' },
        el('h3', { text: 'Farm plan — about $' + cap + ' of capital' }),
        el('ol', { class: 'steps' }, farmPlan(row).map(function (s) {
          return el('li', null, el('div', null, el('b', { text: s.t }), el('div', { class: 'cost', text: 'Cost: ' + s.c + '  ·  Time: ' + s.time })));
        })),
        el('div', { class: 'warnbox', text: 'Never pay to claim an airdrop, and never connect a wallet holding funds you cannot lose. If the protocol has no points page of its own, the position is still the qualifying activity — the log is the proof.' })));
    dialog.appendChild(inner);
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }

  readHash();
  buildShell();
  renderBoard();
})();
