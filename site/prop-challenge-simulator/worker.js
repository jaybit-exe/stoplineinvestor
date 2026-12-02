/* Monte Carlo worker. The page posts a compiled plan and inputs. */
importScripts('engine.js');

self.onmessage = function (e) {
  var msg = e.data || {};
  if (msg.type !== 'run') return;
  try {
    var compiled = PropSim.compile(msg.plan);
    var step = msg.progressEvery || 400;
    var summary;
    var sweep = null;
    if (msg.risks && msg.risks.length) {
      sweep = PropSim.riskSweep(compiled, msg.inputs, msg.risks, function (done, total) {
        if (done % step === 0) self.postMessage({ type: 'progress', done: done, total: total });
      });
      for (var i = 0; i < sweep.rows.length; i++) {
        if (sweep.rows[i].riskCents === msg.inputs.riskCents) summary = sweep.rows[i].summary;
      }
      if (!summary) summary = PropSim.simulate(compiled, msg.inputs);
    } else {
      summary = PropSim.simulate(compiled, msg.inputs, function (done, total) {
        if (done % step === 0) self.postMessage({ type: 'progress', done: done, total: total });
      });
    }
    self.postMessage({ type: 'done', summary: summary, sweep: sweep });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
