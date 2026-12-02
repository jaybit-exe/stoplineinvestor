/* Page controller. Rules are fetched from rules.json on this origin. The Monte Carlo runs in a worker. */
(function () {
  var AUTOCORR = 0.15;
  var expanded = null;
  var firmId = 'topstep';
  var planId = 'combine-50k';
  var running = false;
  var worker = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function money(cents) {
    var sign = cents < 0 ? '-' : '';
    var a = Math.abs(Math.round(cents));
    var d = Math.floor(a / 100);
    var c = a % 100;
    return sign + '$' + d.toLocaleString('en-US') + (c ? '.' + String(c).padStart(2, '0') : '');
  }
  function pct(x, digits) {
    return (x * 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + '%';
  }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function formatChecked(iso) {
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var p = iso.split('-');
    return months[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0];
  }
  function plan() {
    return PropSim.findPlan(expanded, firmId, planId);
  }
  function num(id) {
    var el = $(id);
    if (!el || el.value.trim() === '') return null;
    var n = +el.value;
    return Number.isFinite(n) ? n : NaN;
  }

  function readHash() {
    var q = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (!q.get('firm') && !q.get('plan')) return;
    var f = q.get('firm');
    var p = q.get('plan');
    if (f && expanded.firms.some(function (x) { return x.id === f; })) firmId = f;
    if (p && PropSim.findPlan(expanded, firmId, p)) planId = p;
    else if (p) {
      expanded.firms.forEach(function (firm) {
        if (firm.plans.some(function (x) { return x.id === p; })) { firmId = firm.id; planId = p; }
      });
    }
    setVal('wr', q.get('wr'));
    setVal('rr', q.get('rr'));
    setVal('risk', q.get('risk'));
    setVal('tpd', q.get('tpd'));
    setVal('days', q.get('days'));
    setVal('fee', q.get('fee'));
    setVal('cost', q.get('cost'));
    setVal('seed', q.get('seed'));
    if (q.get('runs')) $('runs').value = q.get('runs');
    var unit = q.get('unit');
    if (unit === 'pct' || unit === 'usd') setUnit(unit);
    $('dll').checked = q.get('dll') === '1';
    $('streak').checked = q.get('streak') === '1';
    $('do-sweep').checked = q.get('sweep') !== '0';
  }
  function setVal(id, v) { if (v != null && v !== '' && $(id)) $(id).value = v; }

  function setUnit(unit) {
    $('unit-usd').setAttribute('aria-pressed', unit === 'usd' ? 'true' : 'false');
    $('unit-pct').setAttribute('aria-pressed', unit === 'pct' ? 'true' : 'false');
    $('risk-label').textContent = unit === 'pct' ? 'Risk per trade (% of starting balance)' : 'Risk per trade ($)';
  }
  function unit() {
    return $('unit-pct').getAttribute('aria-pressed') === 'true' ? 'pct' : 'usd';
  }

  function renderFirms() {
    $('firms').innerHTML = expanded.firms.map(function (f) {
      return '<button type="button" data-firm="' + esc(f.id) + '" aria-pressed="' + (f.id === firmId ? 'true' : 'false') + '">' + esc(f.name) + '</button>';
    }).join('');
    $('firms').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        firmId = b.getAttribute('data-firm');
        var firm = expanded.firms.filter(function (f) { return f.id === firmId; })[0];
        if (!firm.plans.some(function (p) { return p.id === planId; })) {
          var prefer = firm.plans.filter(function (p) { return /50k/.test(p.id); })[0];
          planId = (prefer || firm.plans[0]).id;
        }
        renderFirms();
        renderPlans();
        renderRules();
        run();
      });
    });
  }
  function renderPlans() {
    var firm = expanded.firms.filter(function (f) { return f.id === firmId; })[0];
    $('plan').innerHTML = firm.plans.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>';
    }).join('');
    $('plan').value = planId;
  }

  function sourceCell(rule) {
    if (!rule) return '<td class="src">Not used on this evaluation.</td><td class="src">—</td>';
    var host = '';
    try { host = new URL(rule.source).hostname.replace(/^www\./, ''); } catch (e) { host = 'source'; }
    return '<td class="src"><a href="' + esc(rule.source) + '" rel="noopener" target="_blank">' + esc(rule.sourceLabel || host) + '</a></td><td class="src">Rules checked ' + esc(formatChecked(rule.checked)) + '</td>';
  }

  function renderRules() {
    var p = plan();
    var rows = [];
    rows.push(['Profit target', money(p.target * 100), p.targetRule]);
    var lock = p.drawdown.lock === 'never' ? 'Does not lock on this evaluation.'
      : p.drawdown.lock === 'start' ? 'Locks at the starting balance.'
      : 'Locks at the starting balance plus ' + money((p.drawdown.lockPlus || 0) * 100) + '.';
    rows.push(['End-of-day drawdown', money(p.drawdown.amount * 100) + '. ' + lock + ' ' + p.drawdown.note, p.drawdown]);
    var dllText = 'None on this evaluation.';
    if (p.dailyLoss) {
      dllText = money(p.dailyLoss.amount * 100) + (p.dailyLoss.optional ? ' (optional, off unless you turn it on). ' : '. ') + p.dailyLoss.note;
    }
    rows.push(['Daily loss limit', dllText, p.dailyLoss]);
    var consText = 'None on this evaluation.';
    if (p.consistency) consText = p.consistency.percent + '% ' + (p.consistency.inclusive ? '(exactly at the line passes). ' : '(must be below the line). ') + p.consistency.note;
    rows.push(['Consistency', consText, p.consistency]);
    var minText = p.minTradingDays.days ? p.minTradingDays.days + ' trading days. ' + (p.minTradingDays.note || '') : 'None. ' + (p.minTradingDays.note || '');
    rows.push(['Minimum trading days', minText, p.minTradingDays.days ? p.minTradingDays : p.minTradingDays]);
    var timeText = 'No published time limit. If you leave the day field blank, the simulator stops at 120 trading days and labels that stop as its own horizon.';
    if (p.timeLimit) timeText = p.timeLimit.calendarDays + ' calendar days. ' + p.timeLimit.note;
    rows.push(['Time limit', timeText, p.timeLimit]);

    $('rules').innerHTML = '<table><thead><tr><th>Rule</th><th>This plan</th><th>Official source</th><th>Checked</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td>' + sourceCell(r[2] && r[2].source ? r[2] : null) + '</tr>';
      }).join('') + '</tbody></table>' +
      (p.flags || []).map(function (f) { return '<p class="flag">' + esc(f) + '</p>'; }).join('');

    var stale = PropSim.planIsStale(p, todayISO(), expanded.staleAfterDays);
    $('stale').classList.toggle('show', stale);
    $('stale').innerHTML = stale
      ? '<b>These rules were last checked more than 14 days ago.</b> Firms change rules. Confirm each figure on the firm\'s own page before you rely on this.'
      : '';

    $('dll-wrap').classList.toggle('hidden', !(p.dailyLoss && p.dailyLoss.optional));
    var cap = PropSim.defaultDayCap(p);
    $('days').placeholder = String(cap.maxDays);
    $('days-help').textContent = p.timeLimit
      ? 'Blank uses ' + cap.maxDays + ' trading days, the weekday estimate of the ' + p.timeLimit.calendarDays + '-calendar-day window. A number you type replaces that estimate.'
      : 'Blank uses ' + cap.maxDays + ' trading days. This plan has no published time limit, so that stop is the simulator\'s horizon, not a firm rule.';
    renderRiskHelp();
    renderLinks();
  }

  function renderLinks() {
    var p = plan();
    var links = [{ href: '/learn/prop-firm-pass-probability-explained/', label: 'How this number works' }];
    if (p.guide) links.push({ href: p.guide, label: p.firmName + ' rules guide' });
    if (p.presets.drawdown) links.push({ href: '/prop-drawdown/?p=' + encodeURIComponent(p.presets.drawdown), label: 'Drawdown calculator' });
    if (p.presets.consistency) links.push({ href: '/prop-consistency/?p=' + encodeURIComponent(p.presets.consistency), label: 'Consistency calculator' });
    if (p.presets.target) links.push({ href: '/prop-target/?p=' + encodeURIComponent(p.presets.target), label: 'Profit target pace' });
    links.push({ href: '/news/calendar/', label: 'Economic calendar' });
    links.push({ href: '/news/rule-changes/', label: 'Rule-change log' });
    $('related').innerHTML = links.map(function (l) { return '<a href="' + esc(l.href) + '">' + esc(l.label) + '</a>'; }).join('');
  }

  function riskCentsOf(p) {
    var raw = num('risk');
    if (raw == null || !(raw > 0)) return null;
    if (unit() === 'pct') return Math.round(PropSim.dollarsToCents(p.start) * raw / 100);
    return PropSim.dollarsToCents(raw);
  }

  function renderRiskHelp() {
    var p = plan();
    var cents = riskCentsOf(p);
    var el = $('risk-help');
    if (cents == null) { el.textContent = 'Enter a risk above zero.'; el.className = 'hint warn'; return; }
    var start = PropSim.dollarsToCents(p.start);
    var asPct = (cents / start) * 100;
    var fixed = money(cents) + ' on every trade, which is ' + asPct.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '% of the ' + money(start) + ' start. The dollar amount stays fixed. It is not resized when the account is up or down.';
    if (cents > PropSim.dollarsToCents(p.drawdown.amount)) {
      el.textContent = fixed + ' One full loss is larger than the drawdown, so the first losing trade fails this plan.';
      el.className = 'hint warn';
    } else {
      el.textContent = fixed;
      el.className = 'hint';
    }
  }

  function buildInputs() {
    var p = plan();
    var err = [];
    var wr = num('wr');
    var rr = num('rr');
    var tpd = num('tpd');
    var daysRaw = $('days').value.trim();
    var days = daysRaw === '' ? null : +daysRaw;
    var risk = riskCentsOf(p);
    var runs = +$('runs').value;
    var seed = num('seed');
    var fee = $('fee').value.trim() === '' ? 0 : +$('fee').value;
    var cost = $('cost').value.trim() === '' ? 0 : +$('cost').value;
    if (!(wr >= 0 && wr <= 100)) err.push('Win rate has to be from 0 to 100.');
    if (!(rr > 0)) err.push('Reward-to-risk has to be above zero.');
    if (!(risk > 0)) err.push('Risk per trade has to be above zero.');
    if (!Number.isInteger(tpd) || tpd < 1 || tpd > 20) err.push('Trades per day has to be a whole number from 1 to 20.');
    if (days != null && (!Number.isInteger(days) || days < 1 || days > 252)) err.push('Trading days, if you set them, have to be a whole number from 1 to 252.');
    if (![5000, 10000, 20000].includes(runs)) err.push('Choose 5,000, 10,000, or 20,000 runs.');
    if (seed == null || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) err.push('Seed has to be a whole number from 0 to 4,294,967,295.');
    if (!(fee >= 0) || !(cost >= 0)) err.push('Fee and cost per trade, if you set them, can\'t be negative.');
    var box = $('form-err');
    box.textContent = err.join(' ');
    if (err.length) return null;
    var cap = PropSim.defaultDayCap(p);
    var maxDays = days == null ? cap.maxDays : days;
    var dayCap = days == null ? cap.dayCap : 'user';
    return {
      plan: p,
      fee: fee,
      inputs: {
        winRate: wr / 100,
        rr: rr,
        riskCents: risk,
        winCents: Math.round(risk * rr),
        tradesPerDay: tpd,
        maxDays: maxDays,
        dayCap: dayCap,
        costCents: PropSim.dollarsToCents(cost),
        useOptionalDll: $('dll').checked,
        autocorr: $('streak').checked ? AUTOCORR : 0,
        runs: runs,
        seed: seed >>> 0,
        progressEvery: 400
      }
    };
  }

  function writeHash(built) {
    var q = new URLSearchParams();
    q.set('firm', firmId);
    q.set('plan', planId);
    q.set('wr', $('wr').value.trim());
    q.set('rr', $('rr').value.trim());
    q.set('risk', $('risk').value.trim());
    q.set('unit', unit());
    q.set('tpd', $('tpd').value.trim());
    if ($('days').value.trim() !== '') q.set('days', $('days').value.trim());
    q.set('dll', $('dll').checked ? '1' : '0');
    q.set('streak', $('streak').checked ? '1' : '0');
    q.set('sweep', $('do-sweep').checked ? '1' : '0');
    if ($('fee').value.trim() !== '') q.set('fee', $('fee').value.trim());
    if ($('cost').value.trim() !== '') q.set('cost', $('cost').value.trim());
    q.set('runs', String(built.inputs.runs));
    q.set('seed', String(built.inputs.seed));
    history.replaceState(null, '', '#' + q.toString());
  }

  function reasonMeta(key, dayCap, maxDays) {
    var map = {
      pass: 'Passed the published rules in the sim',
      drawdown: 'Drawdown floor touched',
      'daily-loss': 'Daily loss limit failed the account',
      consistency: 'Target reached, consistency still short',
      'min-days': 'Target reached, minimum trading days not met',
      time: dayCap === 'firm' ? 'Firm time limit reached before the target' : 'Trading-day cap reached before the target',
      horizon: 'Still short of the target at the ' + maxDays + '-day simulator stop'
    };
    return map[key] || key;
  }

  function renderSummary(summary, sweep, built) {
    var p = built.plan;
    var pass = summary.passRate;
    var moe = summary.moe;
    $('out').hidden = false;
    var daysTxt = summary.medianDays == null ? '—' : String(summary.medianDays);
    var spread = summary.medianDays == null ? 'No passes in this sample.' : '10th–90th percentile: ' + summary.p10Days + '–' + summary.p90Days + ' trading days, among the runs that passed.';
    $('headline').innerHTML =
      '<div class="stat"><span>Pass rate in this sample</span><b class="' + (pass > 0 ? 'good' : 'bad') + '">' + esc(pct(pass, 1)) + '</b></div>' +
      '<div class="stat"><span>Simulation margin</span><b>±' + esc((moe * 100).toFixed(1)) + ' pp</b></div>' +
      '<div class="stat"><span>Median trading days to pass</span><b>' + esc(daysTxt) + '</b></div>';
    $('spread').textContent = spread + ' The ± figure is the 95% sampling error of these ' + summary.runs.toLocaleString('en-US') + ' runs (seed ' + built.inputs.seed + '). It is not a forecast interval for live trading. Each run was allowed ' + summary.maxDays + ' trading days.';

    var order = ['pass', 'drawdown', 'daily-loss', 'consistency', 'min-days', 'time', 'horizon'];
    $('causes').innerHTML = order.filter(function (k) { return summary.reasons[k] > 0; }).map(function (k) {
      var share = summary.reasons[k] / summary.runs;
      return '<div class="bar' + (k === 'pass' ? ' pass' : '') + '"><span>' + esc(reasonMeta(k, summary.dayCap, summary.maxDays)) + '</span><span class="track"><i style="width:' + (share * 100).toFixed(1) + '%"></i></span><span class="num">' + esc(pct(share, 1)) + '</span></div>';
    }).join('');

    var lossDollars = (summary.p90Streak || 0) * built.inputs.riskCents;
    var dd = PropSim.dollarsToCents(p.drawdown.amount);
    $('streaks').innerHTML =
      '<div class="stats"><div class="stat"><span>Median longest losing streak</span><b>' + esc(String(summary.medianStreak)) + '</b></div>' +
      '<div class="stat"><span>90th percentile streak</span><b class="bad">' + esc(String(summary.p90Streak)) + '</b></div>' +
      '<div class="stat"><span>That 90th-percentile streak costs</span><b>' + esc(money(lossDollars)) + '</b></div></div>' +
      '<p class="hint">A streak this long is ' + esc(money(lossDollars)) + ' at ' + esc(money(built.inputs.riskCents)) + ' risk, against a ' + esc(money(dd)) + ' drawdown. ' +
      esc(pct(summary.streakAtLeast[5] / summary.runs, 0)) + ' of runs had at least 5 losses in a row, and ' +
      esc(pct(summary.streakAtLeast[10] / summary.runs, 0)) + ' had at least 10. ' +
      (built.inputs.autocorr ? 'Streakier results is on, so wins and losses cluster.' : 'Streakier results is off, so each trade is independent. Live results clump more than that.') + '</p>';

    if (sweep && sweep.rows) {
      var peak = sweep.peakRiskCents;
      $('sweep-wrap').hidden = false;
      $('sweep-body').innerHTML = '<table><thead><tr><th>Risk per trade</th><th class="num">Pass rate</th><th class="num">Median days</th><th class="num">Drawdown fails</th></tr></thead><tbody>' +
        sweep.rows.map(function (row) {
          var s = row.summary;
          var cls = (row.riskCents === built.inputs.riskCents ? 'mine' : '') + (row.riskCents === peak ? ' peak' : '');
          var tag = row.riskCents === peak ? ' Highest pass rate in this sweep.' : '';
          var yours = row.riskCents === built.inputs.riskCents ? ' Your risk.' : '';
          return '<tr class="' + cls + '"><td>' + esc(money(row.riskCents)) + esc(yours + tag) + '</td><td class="num">' + esc(pct(s.passRate, 1)) + '</td><td class="num">' + esc(s.medianDays == null ? '—' : String(s.medianDays)) + '</td><td class="num">' + esc(pct(s.reasons.drawdown / s.runs, 1)) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="hint">Every row uses the same random draws, so the curve is the risk size and not a new coin flip. A lower risk usually means fewer floor hits and more runs that run out of days. The highlighted pass rate is the highest in this grid, not a recommendation.</p>';
    } else $('sweep-wrap').hidden = true;

    var costBox = $('cost-box');
    if ((built.fee > 0 || built.inputs.costCents > 0) && pass > 0) {
      var perAttempt = built.fee + (summary.meanTrades * built.inputs.costCents) / 100;
      var perPass = perAttempt / pass;
      costBox.hidden = false;
      costBox.textContent = 'At this pass rate, the attempts that produce one pass cost about ' + money(perPass * 100) + ' in the fee and trade costs you entered (' + money(perAttempt * 100) + ' per attempt, divided by the pass rate). That assumes you pay the fee on every attempt, attempts are independent, and you stop after one pass. It ignores resets, discounts, activation fees, and anything after the evaluation.';
    } else if (built.fee > 0 && pass === 0) {
      costBox.hidden = false;
      costBox.textContent = 'No run passed, so a cost per pass is not defined for this sample.';
    } else costBox.hidden = true;
  }

  function setProgress(done, total) {
    var bar = $('bar');
    var pctDone = total ? Math.min(100, done / total * 100) : 0;
    bar.style.width = pctDone.toFixed(1) + '%';
    $('prog-label').textContent = 'Running… ' + Math.round(pctDone) + '%';
  }

  function finish(summary, sweep, built) {
    running = false;
    $('go').disabled = false;
    $('go').textContent = 'Run again';
    $('prog').hidden = true;
    $('prog-label').textContent = '';
    renderSummary(summary, sweep, built);
  }

  function fail(message) {
    running = false;
    $('go').disabled = false;
    $('prog').hidden = true;
    $('form-err').textContent = message || 'The simulation could not finish.';
  }

  function run() {
    if (!window.PropSim) return;
    var built = buildInputs();
    if (!built) return;
    if (worker) { worker.terminate(); worker = null; }
    writeHash(built);
    running = true;
    $('go').disabled = true;
    $('prog').hidden = false;
    setProgress(0, 1);
    var risks = $('do-sweep').checked ? PropSim.suggestRisks(PropSim.dollarsToCents(built.plan.drawdown.amount), built.inputs.riskCents) : null;
    var payload = { type: 'run', plan: built.plan, inputs: built.inputs, risks: risks, progressEvery: 400 };
    try { worker = new Worker('/prop-challenge-simulator/worker.js'); }
    catch (e) { worker = null; }
    if (!worker) {
      setTimeout(function () {
        try {
          var compiled = PropSim.compile(built.plan);
          var sweep = risks ? PropSim.riskSweep(compiled, built.inputs, risks) : null;
          var summary = sweep ? sweep.rows.filter(function (r) { return r.riskCents === built.inputs.riskCents; })[0].summary : PropSim.simulate(compiled, built.inputs);
          finish(summary, sweep, built);
        } catch (err) { fail(err.message); }
      }, 30);
      return;
    }
    worker.onmessage = function (e) {
      var msg = e.data || {};
      if (msg.type === 'progress') setProgress(msg.done, msg.total);
      else if (msg.type === 'done') { worker.terminate(); finish(msg.summary, msg.sweep, built); }
      else if (msg.type === 'error') { worker.terminate(); fail(msg.message); }
    };
    worker.onerror = function () { worker.terminate(); fail('The simulation worker failed to start.'); };
    worker.postMessage(payload);
  }

  function boot(data) {
    expanded = PropSim.expandRules(data);
    readHash();
    if (!PropSim.findPlan(expanded, firmId, planId)) {
      firmId = expanded.firms[0].id;
      planId = expanded.firms[0].plans[0].id;
    }
    renderFirms();
    renderPlans();
    renderRules();
    $('plan').addEventListener('change', function () { planId = $('plan').value; renderRules(); run(); });
    ['wr', 'rr', 'risk', 'tpd', 'days', 'fee', 'cost', 'seed'].forEach(function (id) {
      $(id).addEventListener('input', renderRiskHelp);
    });
    $('unit-usd').addEventListener('click', function () { setUnit('usd'); renderRiskHelp(); });
    $('unit-pct').addEventListener('click', function () { setUnit('pct'); renderRiskHelp(); });
    $('go').addEventListener('click', run);
    $('copy').addEventListener('click', function () {
      var url = location.href;
      var done = function () { $('copy').textContent = 'Link copied'; setTimeout(function () { $('copy').textContent = 'Copy link'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done);
      else done();
    });
    $('reseed').addEventListener('click', function () {
      var a = new Uint32Array(1);
      crypto.getRandomValues(a);
      $('seed').value = String(a[0]);
    });
    run();
  }

  fetch('/prop-challenge-simulator/rules.json')
    .then(function (r) { if (!r.ok) throw new Error('rules'); return r.json(); })
    .then(boot)
    .catch(function () { $('form-err').textContent = 'The rule file did not load. Reload the page.'; });
})();
