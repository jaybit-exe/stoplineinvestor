const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Sim = require('../site/prop-challenge-simulator/engine.js');

const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '../site/prop-challenge-simulator/rules.json'), 'utf8'));
const expanded = Sim.expandRules(rules);

function planBy(firmId, planId) {
  const p = Sim.findPlan(expanded, firmId, planId);
  assert.ok(p, firmId + ' ' + planId);
  return p;
}

function baseInputs(over) {
  return Object.assign({
    winRate: 1,
    rr: 1,
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 1,
    maxDays: 10,
    dayCap: 'user',
    costCents: 0,
    useOptionalDll: false,
    autocorr: 0,
    runs: 200,
    seed: 20261202,
    outcomes: null
  }, over);
}

function run(plan, inputs) {
  return Sim.runOne(Sim.compile(plan), baseInputs(inputs), 1);
}

test('rules file expands the four v1 firms and leaves FTMO and MFF out', () => {
  const ids = expanded.firms.map(f => f.id);
  assert.deepEqual(ids, ['topstep', 'apex', 'tradeify', 'tpt']);
  assert.equal(expanded.plans.length, 3 + 4 + 8 + 3);
  const blob = JSON.stringify(rules).toLowerCase();
  ['nofee', 'coupon', 'promo code', 'ftmo', 'myfundedfutures', 'you will pass'].forEach(s => {
    assert.equal(blob.includes(s), false, s);
  });
  expanded.plans.forEach(p => {
    const urls = JSON.stringify(p);
    assert.equal(/affiliate|ref=|referral/i.test(urls), false, p.id);
  });
  expanded.plans.forEach(p => {
    Sim.checkedDates(p).forEach(d => assert.match(d, /^\d{4}-\d{2}-\d{2}$/));
    assert.ok(p.drawdown.source.startsWith('https://'));
    assert.ok(p.drawdown.checked);
    assert.equal(p.drawdown.mode, 'eod');
    assert.equal(p.drawdown.breach, 'realtime');
  });
});

test('shipped 50K plans match the Dec 2, 2026 readings', () => {
  const top = planBy('topstep', 'combine-50k');
  assert.equal(top.start, 50000);
  assert.equal(top.target, 3000);
  assert.equal(top.drawdown.amount, 2000);
  assert.equal(top.drawdown.lock, 'start');
  assert.equal(top.dailyLoss.amount, 1000);
  assert.equal(top.dailyLoss.optional, true);
  assert.equal(top.dailyLoss.effect, 'pause');
  assert.equal(top.consistency.percent, 55);
  assert.equal(top.consistency.inclusive, true);
  assert.equal(top.minTradingDays.days, 2);
  assert.equal(top.timeLimit, null);

  const apex = planBy('apex', 'eod-50k');
  assert.equal(apex.drawdown.lock, 'never');
  assert.equal(apex.drawdown.amount, 2000);
  assert.equal(apex.dailyLoss.effect, 'pause');
  assert.equal(apex.dailyLoss.optional, false);
  assert.equal(apex.consistency, null);
  assert.equal(apex.minTradingDays.days, 0);
  assert.equal(apex.timeLimit.calendarDays, 30);

  const sel = planBy('tradeify', 'select-50k-40');
  assert.equal(sel.drawdown.lock, 'never');
  assert.equal(sel.consistency.percent, 40);
  assert.equal(sel.consistency.inclusive, true);
  assert.equal(sel.minTradingDays.days, 3);
  assert.equal(sel.dailyLoss, null);
  const sel30 = planBy('tradeify', 'select-50k-30');
  assert.equal(sel30.consistency.percent, 30);
  assert.equal(sel30.minTradingDays.days, 4);

  const tpt = planBy('tpt', 'eod-50k');
  assert.equal(tpt.drawdown.lock, 'start');
  assert.equal(tpt.dailyLoss.effect, 'hard-below-start');
  assert.equal(tpt.dailyLoss.amount, 1000);
  assert.equal(tpt.consistency.percent, 50);
  assert.equal(tpt.consistency.inclusive, false);
  assert.equal(tpt.minTradingDays.days, 3);
  assert.equal(tpt.timeLimit, null);
});

test('stale banner threshold is more than 14 days', () => {
  assert.equal(Sim.isStale('2026-12-02', '2026-12-02', 14), false);
  assert.equal(Sim.isStale('2026-12-02', '2026-12-16', 14), false);
  assert.equal(Sim.isStale('2026-12-02', '2026-12-17', 14), true);
  assert.equal(Sim.planIsStale(planBy('topstep', 'combine-50k'), '2026-12-02', 14), false);
  assert.equal(Sim.planIsStale(planBy('topstep', 'combine-50k'), '2026-12-20', 14), true);
});

test('30 calendar days become 21 trading days', () => {
  assert.equal(Sim.weekdaysInSpan(30), 21);
  assert.equal(Sim.weekdaysInSpan(7), 5);
  const cap = Sim.defaultDayCap(planBy('apex', 'eod-50k'));
  assert.deepEqual(cap, { maxDays: 21, dayCap: 'firm' });
  assert.equal(Sim.defaultDayCap(planBy('topstep', 'combine-50k')).dayCap, 'horizon');
});

test('Topstep $1,800 best day requires $3,272.73 and exactly 55% passes', () => {
  const cons = { numer: 55, denom: 100, inclusive: true };
  assert.equal(Sim.requiredProfitCents(180000, cons, 300000), 327273);
  assert.equal(Sim.consistencyHolds(165000, 300000, cons), true);
  assert.equal(Sim.consistencyHolds(165000, 299999, cons), false);
  const strict = { numer: 55, denom: 100, inclusive: false };
  assert.equal(Sim.consistencyHolds(165000, 300000, strict), false);
  assert.equal(Sim.consistencyHolds(165000, 300001, strict), true);
  const tpt = { numer: 50, denom: 100, inclusive: false };
  assert.equal(Sim.requiredProfitCents(200000, tpt, 300000), 400001);
  assert.equal(Sim.consistencyHolds(200000, 400000, tpt), false);
  assert.equal(Sim.consistencyHolds(200000, 400001, tpt), true);
});

function hand(over) {
  return Object.assign({
    firmId: 'test',
    firmName: 'Test',
    id: 'hand',
    name: 'Hand',
    guide: '',
    start: 50000,
    target: 3000,
    drawdown: { amount: 2000, mode: 'eod', breach: 'realtime', lock: 'never', source: 'https://example.com', checked: '2026-12-02' },
    dailyLoss: null,
    consistency: null,
    minTradingDays: { days: 0 },
    timeLimit: null,
    flags: [],
    presets: {}
  }, over);
}

test('EOD floor ignores the intraday high; an intraday floor fails the same giveback', () => {
  const seq = [true, false];
  const inputs = baseInputs({
    outcomes: seq,
    riskCents: 200000,
    winCents: 250000,
    rr: 1.25,
    tradesPerDay: 2,
    maxDays: 1,
    dayCap: 'horizon'
  });
  const eod = run(hand({ target: 10000 }), inputs);
  assert.equal(eod.reason, 'horizon');
  assert.equal(eod.netCents, 50000);
  const intra = run(hand({
    target: 10000,
    drawdown: { amount: 2000, mode: 'intraday', breach: 'realtime', lock: 'never', source: 'https://example.com', checked: '2026-12-02' }
  }), inputs);
  assert.equal(intra.reason, 'drawdown');
  assert.equal(intra.days, 1);
});

test('EOD floor from a new close is enforced the next day, not during the high day', () => {
  const inputs = baseInputs({
    outcomes: [true, false],
    riskCents: 200000,
    winCents: 300000,
    tradesPerDay: 1,
    maxDays: 2
  });
  const r = run(hand({ target: 20000, drawdown: { amount: 2000, mode: 'eod', breach: 'realtime', lock: 'never', source: 'https://example.com', checked: '2026-12-02' } }), inputs);
  assert.equal(r.reason, 'drawdown');
  assert.equal(r.days, 2);
  assert.equal(r.netCents, 100000);
});

test('a same-day giveback survives an EOD floor, and the close sets the next floor', () => {
  const r = run(hand({ target: 20000 }), baseInputs({
    outcomes: [true, false],
    riskCents: 40000,
    winCents: 250000,
    tradesPerDay: 2,
    maxDays: 1,
    dayCap: 'horizon'
  }));
  assert.equal(r.reason, 'horizon');
  assert.equal(r.netCents, 210000);
  assert.equal(r.floorCents, 5010000);
});

test('lock at the starting balance keeps a giveback that a never-lock trail fails', () => {
  const inputs = baseInputs({
    outcomes: [true, false],
    riskCents: 250000,
    winCents: 400000,
    tradesPerDay: 1,
    maxDays: 2
  });
  const locked = run(hand({
    target: 20000,
    drawdown: { amount: 2000, mode: 'eod', breach: 'realtime', lock: 'start', source: 'https://example.com', checked: '2026-12-02' }
  }), inputs);
  assert.equal(locked.reason, 'time');
  const open = run(hand({ target: 20000 }), inputs);
  assert.equal(open.reason, 'drawdown');
  assert.equal(open.days, 2);
});

test('lock at start plus $100 sits $100 above a lock at the start', () => {
  const compiled = Sim.compile(hand({
    drawdown: { amount: 2000, mode: 'eod', breach: 'realtime', lock: 'start-plus', lockPlus: 100, source: 'https://example.com', checked: '2026-12-02' }
  }));
  assert.equal(compiled.lockCap, 5010000);
  const atStart = Sim.compile(hand({
    drawdown: { amount: 2000, mode: 'eod', breach: 'realtime', lock: 'start', source: 'https://example.com', checked: '2026-12-02' }
  }));
  assert.equal(atStart.lockCap, 5000000);
});

test('Topstep passes on two steady days, not on one, and exactly 55% passes', () => {
  const plan = planBy('topstep', 'combine-50k');
  const oneDay = run(plan, {
    outcomes: [true],
    riskCents: 300000,
    winCents: 300000,
    tradesPerDay: 1,
    maxDays: 1,
    dayCap: 'horizon'
  });
  assert.equal(oneDay.reason, 'consistency');
  const two = run(plan, {
    outcomes: [true, true],
    riskCents: 150000,
    winCents: 150000,
    tradesPerDay: 1,
    maxDays: 5
  });
  assert.equal(two.reason, 'pass');
  assert.equal(two.days, 2);
  const exact = run(plan, {
    pnls: [165000, 135000],
    tradesPerDay: 1,
    maxDays: 5
  });
  assert.equal(exact.reason, 'pass');
  assert.equal(exact.netCents, 300000);
  const over = run(plan, {
    pnls: [180000, 120000],
    tradesPerDay: 1,
    maxDays: 2,
    dayCap: 'user'
  });
  assert.equal(over.reason, 'consistency');
  assert.equal(over.netCents, 300000);
  assert.equal(over.bestDayCents, 180000);
});

test('Topstep optional daily loss limit pauses and does not fail', () => {
  const plan = planBy('topstep', 'combine-50k');
  const off = run(plan, {
    outcomes: [false, false, false],
    riskCents: 60000,
    winCents: 60000,
    tradesPerDay: 3,
    maxDays: 1,
    useOptionalDll: false,
    dayCap: 'horizon'
  });
  assert.equal(off.trades, 3);
  assert.notEqual(off.reason, 'daily-loss');
  const on = run(plan, {
    outcomes: [false, false, true],
    riskCents: 60000,
    winCents: 60000,
    tradesPerDay: 3,
    maxDays: 1,
    useOptionalDll: true,
    dayCap: 'horizon'
  });
  assert.equal(on.trades, 2);
  assert.notEqual(on.reason, 'daily-loss');
  assert.equal(on.netCents, -120000);
});

test('touching the Topstep floor fails, and the floor locks at the start', () => {
  const plan = planBy('topstep', 'combine-50k');
  const bust = run(plan, {
    outcomes: [false],
    riskCents: 200000,
    winCents: 200000,
    tradesPerDay: 1,
    maxDays: 3
  });
  assert.equal(bust.reason, 'drawdown');
  assert.equal(bust.days, 1);
  const giveback = run(plan, {
    outcomes: [true, false],
    riskCents: 250000,
    winCents: 400000,
    tradesPerDay: 1,
    maxDays: 2,
    dayCap: 'horizon'
  });
  assert.equal(giveback.reason, 'horizon');
  assert.equal(giveback.netCents, 150000);
});

test('Apex can pass on one day, and the daily loss limit only pauses', () => {
  const plan = planBy('apex', 'eod-50k');
  const passed = run(plan, {
    outcomes: [true, true, true],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 3,
    maxDays: 21,
    dayCap: 'firm'
  });
  assert.equal(passed.reason, 'pass');
  assert.equal(passed.days, 1);
  assert.equal(passed.trades, 3);
  const paused = run(plan, {
    outcomes: [false, true, true, true, true],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 3,
    maxDays: 21,
    dayCap: 'firm'
  });
  assert.equal(paused.reason, 'pass');
  assert.equal(paused.days, 3);
  assert.equal(paused.trades, 5);
});

test('Apex trail does not lock before the target', () => {
  const plan = planBy('apex', 'eod-50k');
  const r = run(plan, {
    outcomes: [true, false],
    riskCents: 200000,
    winCents: 290000,
    tradesPerDay: 1,
    maxDays: 2
  });
  assert.equal(r.reason, 'drawdown');
  assert.equal(r.days, 2);
});

test('Tradeify passes at exactly 40% on day 3 and not at 30% until day 4', () => {
  const p40 = planBy('tradeify', 'select-50k-40');
  const even = run(p40, {
    outcomes: [true, true, true],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 1,
    maxDays: 5
  });
  assert.equal(even.reason, 'pass');
  assert.equal(even.days, 3);
  const early = run(p40, {
    outcomes: [true, true],
    riskCents: 150000,
    winCents: 150000,
    tradesPerDay: 1,
    maxDays: 2,
    dayCap: 'user'
  });
  assert.equal(early.reason, 'consistency');
  const line = run(p40, {
    pnls: [120000, 90000, 90000],
    tradesPerDay: 1,
    maxDays: 3
  });
  assert.equal(line.reason, 'pass');
  assert.equal(line.netCents, 300000);
  const overLine = run(p40, {
    pnls: [120100, 90000, 89900],
    tradesPerDay: 1,
    maxDays: 3,
    dayCap: 'user'
  });
  assert.equal(overLine.reason, 'consistency');
  const p30 = planBy('tradeify', 'select-50k-30');
  const three = run(p30, {
    outcomes: [true, true, true, true],
    riskCents: 75000,
    winCents: 75000,
    tradesPerDay: 1,
    maxDays: 4
  });
  assert.equal(three.reason, 'pass');
  assert.equal(three.days, 4);
  const only3 = run(p30, {
    outcomes: [true, true, true],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 1,
    maxDays: 3,
    dayCap: 'user'
  });
  assert.notEqual(only3.reason, 'pass');
});

test('Tradeify evaluation drawdown does not lock at start plus $100', () => {
  const plan = planBy('tradeify', 'select-50k-40');
  const r = run(plan, {
    outcomes: [true, false],
    riskCents: 250000,
    winCents: 400000,
    tradesPerDay: 1,
    maxDays: 2
  });
  assert.equal(r.reason, 'drawdown');
  assert.equal(r.days, 2);
});

test('TPT exact 50% does not pass, and the daily loss limit is hard only below the start', () => {
  const plan = planBy('tpt', 'eod-50k');
  const exact = run(plan, {
    pnls: [200000, 60000, 50000],
    tradesPerDay: 1,
    maxDays: 3,
    dayCap: 'horizon'
  });
  assert.equal(exact.reason, 'consistency');
  assert.equal(exact.netCents, 310000);
  const fixed = run(plan, {
    pnls: [200000, 60000, 50000, 90001],
    tradesPerDay: 1,
    maxDays: 4
  });
  assert.equal(fixed.reason, 'pass');
  assert.equal(fixed.netCents, 400001);
  const under = run(plan, {
    outcomes: [true, true, true],
    riskCents: 140000,
    winCents: 140000,
    tradesPerDay: 1,
    maxDays: 4
  });
  assert.equal(under.reason, 'pass');
  assert.equal(under.days, 3);
  const hard = run(plan, {
    outcomes: [false],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 1,
    maxDays: 3
  });
  assert.equal(hard.reason, 'daily-loss');
  const soft = run(plan, {
    outcomes: [true, false, true, true, true],
    riskCents: 100000,
    winCents: 200000,
    tradesPerDay: 1,
    maxDays: 6
  });
  assert.equal(soft.reason, 'pass');
  const crossed = run(plan, {
    outcomes: [true, false],
    riskCents: 100000,
    winCents: 50000,
    tradesPerDay: 1,
    maxDays: 2
  });
  assert.equal(crossed.reason, 'daily-loss');
  assert.equal(crossed.days, 2);
  assert.equal(crossed.netCents, -50000);
});

test('a drawdown touch is counted ahead of a daily loss limit on the same trade', () => {
  const plan = planBy('tpt', 'eod-50k');
  const r = run(plan, {
    outcomes: [false],
    riskCents: 300000,
    winCents: 300000,
    tradesPerDay: 1,
    maxDays: 1
  });
  assert.equal(r.reason, 'drawdown');
});

test('minimum trading days, with the target already met, is its own failure', () => {
  const plan = hand({ target: 1000, minTradingDays: { days: 5 } });
  const r = run(plan, {
    outcomes: [true, true, true],
    riskCents: 100000,
    winCents: 100000,
    tradesPerDay: 1,
    maxDays: 3,
    dayCap: 'user'
  });
  assert.equal(r.reason, 'min-days');
});

test('the same seed replays, and a risk sweep reuses those draws', () => {
  const plan = planBy('apex', 'eod-50k');
  const compiled = Sim.compile(plan);
  const inputs = baseInputs({
    winRate: 0.5,
    rr: 1.5,
    riskCents: 20000,
    winCents: 30000,
    tradesPerDay: 3,
    maxDays: 21,
    dayCap: 'firm',
    runs: 400,
    seed: 20261202,
    outcomes: null
  });
  const a = Sim.simulate(compiled, inputs);
  const b = Sim.simulate(compiled, inputs);
  assert.equal(a.passes, b.passes);
  assert.equal(a.reasons.drawdown, b.reasons.drawdown);
  assert.equal(a.medianDays, b.medianDays);
  const other = Sim.simulate(compiled, Object.assign({}, inputs, { seed: 7 }));
  assert.notEqual(other.passes, a.passes);
  const risks = Sim.suggestRisks(compiled.ddCents, inputs.riskCents);
  assert.ok(risks.includes(inputs.riskCents));
  const sweep = Sim.riskSweep(compiled, inputs, risks);
  const row = sweep.rows.find(r => r.riskCents === inputs.riskCents);
  assert.equal(row.summary.passes, a.passes);
  assert.equal(row.summary.reasons.drawdown, a.reasons.drawdown);
  assert.ok(sweep.peakRiskCents > 0);
});

test('percent-of-start risk is a fixed dollar amount', () => {
  const start = 5000000;
  const risk = Math.round(start * 0.4 / 100);
  assert.equal(risk, 20000);
  const plan = planBy('topstep', 'combine-50k');
  const compiled = Sim.compile(plan);
  const inputs = baseInputs({
    winRate: 0.55,
    rr: 1.2,
    riskCents: risk,
    winCents: Math.round(risk * 1.2),
    tradesPerDay: 2,
    maxDays: 30,
    runs: 100,
    seed: 99
  });
  const once = Sim.simulate(compiled, inputs);
  const twice = Sim.simulate(compiled, inputs);
  assert.equal(once.passes, twice.passes);
  assert.ok(once.passes > 0);
});

test('streak mode changes the path and still replays from the seed', () => {
  const plan = planBy('apex', 'eod-50k');
  const compiled = Sim.compile(plan);
  const inputs = baseInputs({
    winRate: 0.5,
    rr: 1,
    riskCents: 50000,
    winCents: 50000,
    tradesPerDay: 4,
    maxDays: 21,
    dayCap: 'firm',
    runs: 300,
    seed: 11,
    autocorr: 0
  });
  const flat = Sim.simulate(compiled, inputs);
  const streaky = Sim.simulate(compiled, Object.assign({}, inputs, { autocorr: 0.15 }));
  const again = Sim.simulate(compiled, Object.assign({}, inputs, { autocorr: 0.15 }));
  assert.equal(streaky.passes, again.passes);
  assert.notEqual(streaky.passes, flat.passes);
});
