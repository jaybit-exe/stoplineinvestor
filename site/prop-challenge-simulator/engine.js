/* Prop challenge rule engine. No DOM, no network.
   Works as a classic script (PropSim), a worker importScripts, and a Node module.
   Money is integer cents. A drawdown touch is balance <= floor. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PropSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var REASONS = ['pass', 'drawdown', 'daily-loss', 'consistency', 'min-days', 'time', 'horizon'];

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mixSeed(seed, index) {
    var x = (seed + Math.imul(index + 1, 0x9E3779B9)) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16;
    return x >>> 0;
  }

  function isoToUtcDay(iso) {
    var p = String(iso).split('-');
    return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
  }

  function daysSince(checked, today) {
    return isoToUtcDay(today) - isoToUtcDay(checked);
  }

  function isStale(checked, today, limit) {
    return daysSince(checked, today) > limit;
  }

  function weekdaysInSpan(calendarDays) {
    return Math.round(calendarDays * 5 / 7);
  }

  function dollarsToCents(n) {
    return Math.round(n * 100);
  }

  function expandRules(data) {
    var firms = [];
    var plans = [];
    (data.firms || []).forEach(function (firm) {
      var firmOut = { id: firm.id, name: firm.name, guide: firm.guide || '', plans: [] };
      var variants = firm.variants && firm.variants.length ? firm.variants : [null];
      (firm.sizes || []).forEach(function (size) {
        variants.forEach(function (variant) {
          var id = variant ? variant.id.replace('{size}', size.size) : size.id;
          var name = variant ? variant.name.replace('{label}', size.label) : size.name;
          var consistency = null;
          if (variant && variant.consistency) consistency = Object.assign({}, firm.consistency || {}, variant.consistency);
          else if (firm.consistency) consistency = Object.assign({}, firm.consistency);
          var minTradingDays = Object.assign({}, firm.minTradingDays || { days: 0 });
          if (variant && variant.minTradingDays != null) minTradingDays.days = variant.minTradingDays;
          var dailyLoss = null;
          if (firm.dailyLoss) {
            dailyLoss = Object.assign({}, firm.dailyLoss);
            if (size.dailyLoss != null) dailyLoss.amount = size.dailyLoss;
          }
          var plan = {
            id: id,
            name: name,
            firmId: firm.id,
            firmName: firm.name,
            guide: firm.guide || '',
            start: size.start,
            target: size.target,
            drawdown: Object.assign({}, firm.drawdown, { amount: size.drawdown }),
            dailyLoss: dailyLoss,
            consistency: consistency,
            minTradingDays: minTradingDays,
            timeLimit: firm.timeLimit ? Object.assign({}, firm.timeLimit) : null,
            flags: (firm.flags || []).concat(variant && variant.flags ? variant.flags : []),
            targetRule: firm.target ? Object.assign({}, firm.target) : null,
            presets: Object.assign({}, firm.presets || {}, size.presets || {}, variant && variant.presets ? variant.presets : {})
          };
          firmOut.plans.push({ id: id, name: name });
          plans.push(plan);
        });
      });
      firms.push(firmOut);
    });
    return {
      staleAfterDays: data.staleAfterDays || 14,
      firms: firms,
      plans: plans,
      modeling: data.modeling || []
    };
  }

  function findPlan(expanded, firmId, planId) {
    for (var i = 0; i < expanded.plans.length; i++) {
      var p = expanded.plans[i];
      if (p.firmId === firmId && p.id === planId) return p;
    }
    return null;
  }

  function compile(plan) {
    var cons = null;
    if (plan.consistency) {
      cons = {
        numer: plan.consistency.percent,
        denom: 100,
        inclusive: !!plan.consistency.inclusive,
        effect: plan.consistency.effect || 'block'
      };
    }
    var lock = plan.drawdown.lock;
    var startCents = dollarsToCents(plan.start);
    var lockCap = null;
    if (lock === 'start') lockCap = startCents;
    else if (lock === 'start-plus') lockCap = startCents + dollarsToCents(plan.drawdown.lockPlus || 0);
    var minDays = plan.minTradingDays ? plan.minTradingDays.days : 0;
    return {
      plan: plan,
      startCents: startCents,
      targetCents: dollarsToCents(plan.target),
      ddCents: dollarsToCents(plan.drawdown.amount),
      lockCap: lockCap,
      mode: plan.drawdown.mode,
      breach: plan.drawdown.breach,
      minDays: minDays,
      cons: cons,
      passImmediate: !cons && minDays === 0
    };
  }

  function requiredProfitCents(bestCents, cons, targetCents) {
    if (!cons || bestCents <= 0) return targetCents;
    var num = bestCents * cons.denom;
    var den = cons.numer;
    var exact = num % den === 0;
    var base = Math.floor(num / den);
    var need = cons.inclusive ? (exact ? base : base + 1) : (base + 1);
    return need > targetCents ? need : targetCents;
  }

  function consistencyHolds(bestCents, netCents, cons) {
    if (!cons) return true;
    if (netCents <= 0) return bestCents <= 0;
    if (cons.inclusive) return bestCents * cons.denom <= netCents * cons.numer;
    return bestCents * cons.denom < netCents * cons.numer;
  }

  function defaultDayCap(plan) {
    if (plan.timeLimit && plan.timeLimit.calendarDays) {
      return { maxDays: weekdaysInSpan(plan.timeLimit.calendarDays), dayCap: 'firm' };
    }
    return { maxDays: 120, dayCap: 'horizon' };
  }

  function resolveDll(plan, inputs) {
    var d = plan.dailyLoss;
    if (!d || !d.amount) return { cents: 0, mode: '' };
    if (d.optional && !inputs.useOptionalDll) return { cents: 0, mode: '' };
    return { cents: dollarsToCents(d.amount), mode: d.effect };
  }

  function suggestRisks(ddCents, userRiskCents) {
    var fracs = [0.05, 0.1, 0.15, 0.2, 0.25, 0.35, 0.5, 0.75, 1];
    var levels = fracs.map(function (f) {
      return Math.max(100, Math.round((ddCents * f) / 100) * 100);
    });
    levels.push(userRiskCents);
    var seen = {};
    var out = [];
    levels.forEach(function (c) {
      if (!(c > 0) || seen[c]) return;
      seen[c] = 1;
      out.push(c);
    });
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function makeStep(inputs, seed) {
    if (inputs.pnls) {
      var j = 0;
      return function () {
        if (j >= inputs.pnls.length) throw new Error('pnl tape ended');
        var delta = inputs.pnls[j++];
        return { delta: delta, win: delta >= 0 };
      };
    }
    var rnd = null;
    var oi = 0;
    if (!inputs.outcomes) rnd = mulberry32(seed);
    var wr = inputs.winRate;
    var ac = inputs.autocorr || 0;
    var last = null;
    var cost = inputs.costCents || 0;
    return function () {
      var win;
      if (inputs.outcomes) {
        if (oi >= inputs.outcomes.length) throw new Error('outcome tape ended');
        win = !!inputs.outcomes[oi++];
      } else {
        var q = wr;
        if (ac && last !== null) {
          q = wr + (last ? ac : -ac);
          if (q < 0.01) q = 0.01;
          if (q > 0.99) q = 0.99;
        }
        win = rnd() < q;
      }
      last = win;
      return { delta: (win ? inputs.winCents : -inputs.riskCents) - cost, win: win };
    };
  }

  function runOne(compiled, inputs, seed) {
    var start = compiled.startCents;
    var balance = start;
    var hwm = start;
    var floor = hwm - compiled.ddCents;
    if (compiled.lockCap != null && floor > compiled.lockCap) floor = compiled.lockCap;
    var best = 0;
    var trades = 0;
    var streak = 0;
    var longest = 0;
    var step = makeStep(inputs, seed);
    var dll = resolveDll(compiled.plan, inputs);
    var tpd = inputs.tradesPerDay;
    var maxDays = inputs.maxDays;
    var target = compiled.targetCents;
    var day = 0;

    function done(reason, dayCount) {
      return {
        reason: reason,
        days: dayCount,
        trades: trades,
        longestLoss: longest,
        netCents: balance - start,
        bestDayCents: best,
        floorCents: floor
      };
    }

    for (day = 1; day <= maxDays; day++) {
      var dayPnl = 0;
      var stopDay = false;
      for (var t = 0; t < tpd; t++) {
        var trade = step();
        var win = trade.win;
        var delta = trade.delta;
        balance += delta;
        dayPnl += delta;
        trades++;
        if (win) streak = 0;
        else {
          streak++;
          if (streak > longest) longest = streak;
        }
        if (compiled.mode === 'intraday' && balance > hwm) {
          hwm = balance;
          floor = hwm - compiled.ddCents;
          if (compiled.lockCap != null && floor > compiled.lockCap) floor = compiled.lockCap;
        }
        if (compiled.breach !== 'eod' && balance <= floor) return done('drawdown', day);
        if (dll.cents && dayPnl <= -dll.cents) {
          if (dll.mode === 'hard-below-start' && balance < start) return done('daily-loss', day);
          stopDay = true;
          break;
        }
        if (compiled.passImmediate && (balance - start) >= target) return done('pass', day);
        if (stopDay) break;
      }
      if (balance <= floor) return done('drawdown', day);
      if (dayPnl > best) best = dayPnl;
      if (compiled.mode !== 'intraday' && balance > hwm) {
        hwm = balance;
        floor = hwm - compiled.ddCents;
        if (compiled.lockCap != null && floor > compiled.lockCap) floor = compiled.lockCap;
      }
      var net = balance - start;
      var need = requiredProfitCents(best, compiled.cons, target);
      if (day >= compiled.minDays && net >= need && consistencyHolds(best, net, compiled.cons)) return done('pass', day);
    }

    var endNet = balance - start;
    var endNeed = requiredProfitCents(best, compiled.cons, target);
    if (compiled.cons && endNet >= target && endNet < endNeed) return done('consistency', maxDays);
    if (compiled.minDays > 0 && endNet >= target && day - 1 < compiled.minDays) return done('min-days', maxDays);
    if (inputs.dayCap === 'horizon') return done('horizon', maxDays);
    return done('time', maxDays);
  }

  function percentile(sorted, p) {
    if (!sorted.length) return null;
    var idx = Math.ceil((p / 100) * sorted.length) - 1;
    if (idx < 0) idx = 0;
    if (idx >= sorted.length) idx = sorted.length - 1;
    return sorted[idx];
  }

  function emptyReasons() {
    var o = {};
    REASONS.forEach(function (k) { o[k] = 0; });
    return o;
  }

  function simulate(compiled, inputs, onProgress) {
    var runs = inputs.runs;
    var reasons = emptyReasons();
    var passDays = [];
    var streaks = [];
    var tradesSum = 0;
    var step = inputs.progressEvery || 500;
    for (var i = 0; i < runs; i++) {
      var seed = inputs.outcomes ? 0 : mixSeed(inputs.seed >>> 0, i);
      var r = runOne(compiled, inputs, seed);
      reasons[r.reason]++;
      tradesSum += r.trades;
      streaks.push(r.longestLoss);
      if (r.reason === 'pass') passDays.push(r.days);
      if (onProgress && i > 0 && i % step === 0) onProgress(i, runs);
    }
    passDays.sort(function (a, b) { return a - b; });
    streaks.sort(function (a, b) { return a - b; });
    var passRate = runs ? reasons.pass / runs : 0;
    var moe = runs ? 1.96 * Math.sqrt(passRate * (1 - passRate) / runs) : 0;
    function atLeast(n) {
      var c = 0;
      for (var k = 0; k < streaks.length; k++) if (streaks[k] >= n) c++;
      return c;
    }
    return {
      runs: runs,
      passes: reasons.pass,
      passRate: passRate,
      moe: moe,
      reasons: reasons,
      medianDays: percentile(passDays, 50),
      p10Days: percentile(passDays, 10),
      p90Days: percentile(passDays, 90),
      medianStreak: percentile(streaks, 50),
      p90Streak: percentile(streaks, 90),
      streakAtLeast: { 3: atLeast(3), 5: atLeast(5), 7: atLeast(7), 10: atLeast(10) },
      meanTrades: runs ? tradesSum / runs : 0,
      maxDays: inputs.maxDays,
      dayCap: inputs.dayCap
    };
  }

  function withRisk(inputs, riskCents) {
    var next = {};
    for (var k in inputs) if (Object.prototype.hasOwnProperty.call(inputs, k)) next[k] = inputs[k];
    next.riskCents = riskCents;
    next.winCents = Math.round(riskCents * inputs.rr);
    return next;
  }

  function riskSweep(compiled, inputs, risks, onProgress) {
    var rows = [];
    var total = risks.length * inputs.runs;
    for (var r = 0; r < risks.length; r++) {
      var offset = r * inputs.runs;
      var summary = simulate(compiled, withRisk(inputs, risks[r]), function (done) {
        if (onProgress) onProgress(offset + done, total);
      });
      rows.push({ riskCents: risks[r], summary: summary });
    }
    var peak = null;
    rows.forEach(function (row) {
      if (!peak || row.summary.passRate > peak.summary.passRate + 1e-12 ||
        (Math.abs(row.summary.passRate - peak.summary.passRate) <= 1e-12 && row.riskCents < peak.riskCents)) {
        peak = row;
      }
    });
    return { rows: rows, peakRiskCents: peak ? peak.riskCents : null };
  }

  function checkedDates(plan) {
    var out = [];
    ['targetRule', 'drawdown', 'dailyLoss', 'consistency', 'minTradingDays', 'timeLimit'].forEach(function (key) {
      if (plan[key] && plan[key].checked) out.push(plan[key].checked);
    });
    return out;
  }

  function planIsStale(plan, today, limit) {
    return checkedDates(plan).some(function (d) { return isStale(d, today, limit); });
  }

  return {
    REASONS: REASONS,
    mulberry32: mulberry32,
    mixSeed: mixSeed,
    daysSince: daysSince,
    isStale: isStale,
    weekdaysInSpan: weekdaysInSpan,
    dollarsToCents: dollarsToCents,
    expandRules: expandRules,
    findPlan: findPlan,
    compile: compile,
    requiredProfitCents: requiredProfitCents,
    consistencyHolds: consistencyHolds,
    defaultDayCap: defaultDayCap,
    suggestRisks: suggestRisks,
    resolveDll: resolveDll,
    runOne: runOne,
    simulate: simulate,
    riskSweep: riskSweep,
    checkedDates: checkedDates,
    planIsStale: planIsStale,
    percentile: percentile
  };
});
