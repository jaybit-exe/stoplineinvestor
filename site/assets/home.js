/* Stopline home motion layer.
   Hero: a breathing particle sphere ("the market") settles into a price line with an entry and a dashed stop line as you scroll.
   Everything here is decorative; the page is complete without it, and reduced-motion users get the finished chart, static. */
(function () {
  'use strict';
  var RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var FINE = matchMedia('(pointer: fine)').matches;
  var root = document.documentElement;
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var sstep = function (a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };

  /* ---------- hero particle field ---------- */
  var hx = document.getElementById('hx');
  var cv = document.getElementById('field');
  var hud = document.getElementById('hud-p');
  var stick = hx && hx.querySelector('.hx-stick');
  var ctx = cv && cv.getContext('2d');
  // Price path in a 0..1 box (y down). Pullback entry at index 10, then a trend of higher lows.
  var PATH = [[0,.78],[.05,.62],[.09,.7],[.13,.5],[.17,.58],[.22,.42],[.26,.55],[.3,.46],[.34,.6],[.38,.52],[.43,.68],[.47,.5],[.52,.4],[.56,.47],[.6,.31],[.65,.37],[.69,.23],[.74,.31],[.78,.17],[.83,.25],[.88,.1],[.93,.18],[1,.02]];
  var ENTRY = 10;
  var W = 0, H = 0, DPR = 1, N = 0, P = [], G = {}, pTarget = 0, pNow = 0, mx = -9999, my = -9999, running = false, visible = true, t0 = performance.now();

  function rand(i) { var x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  function layout() {
    var r = stick.getBoundingClientRect();
    W = r.width; H = r.height; DPR = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var mob = W < 760;
    G = mob
      ? { cx: W * .5, cy: H * .28, R: Math.min(W * .34, H * .15), x0: W * .06, x1: W * .94, y0: H * .145, y1: H * .29, sy: H * .35 }
      : { cx: W * .74, cy: H * .47, R: Math.min(W * .2, H * .33), x0: W * .55, x1: W * .96, y0: H * .2, y1: H * .6, sy: H * .7 };
    var want = mob ? 1300 : 2600;
    if (want !== N) build(want);
    targets();
  }

  function build(n) {
    N = n; P = new Array(n);
    var ga = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < n; i++) {
      var y = 1 - (i / (n - 1)) * 2, rr = Math.sqrt(1 - y * y), th = ga * i;
      P[i] = { ux: Math.cos(th) * rr, uy: y, uz: Math.sin(th) * rr, ph: Math.acos(y), th: th, d: rand(i) * .38, j: rand(i + 7) - .5, k: rand(i + 13), stop: rand(i + 29) < .2, tx: 0, ty: 0 };
    }
  }

  function targets() {
    // cumulative length of the price path, in pixels
    var pts = PATH.map(function (q) { return [lerp(G.x0, G.x1, q[0]), lerp(G.y0, G.y1, q[1])]; });
    var seg = [], tot = 0;
    for (var i = 1; i < pts.length; i++) { var L = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(L); tot += L; }
    G.pts = pts;
    var onPath = 0, onStop = 0;
    P.forEach(function (p) { if (p.stop) onStop++; else onPath++; });
    var a = 0, b = 0, dash = 16, gap = 10;
    P.forEach(function (p, idx) {
      if (!p.stop) {
        var s = (a++ / onPath) * tot, k = 0;
        while (k < seg.length - 1 && s > seg[k]) { s -= seg[k]; k++; }
        var f = seg[k] ? s / seg[k] : 0, A = pts[k], B = pts[k + 1];
        var nx = -(B[1] - A[1]) / (seg[k] || 1), ny = (B[0] - A[0]) / (seg[k] || 1);
        p.tx = lerp(A[0], B[0], f) + nx * p.j * 3.2; p.ty = lerp(A[1], B[1], f) + ny * p.j * 3.2;
      } else {
        var span = G.x1 - G.x0, x = (b++ / onStop) * span * (dash + gap) / dash;
        var cyc = Math.floor(x / dash); x = x - cyc * dash + cyc * (dash + gap);
        p.tx = G.x0 + Math.min(x, span); p.ty = G.sy + p.j * 1.2;
      }
    });
  }

  function progress() {
    var r = hx.getBoundingClientRect(), span = r.height - innerHeight;
    pTarget = span > 0 ? clamp(-r.top / span, 0, 1) : 1;
  }

  function frame(now) {
    if (!running) return;
    var t = now - t0;
    pNow += (pTarget - pNow) * .085;
    if (Math.abs(pTarget - pNow) < .0005) pNow = pTarget;
    draw(t, pNow);
    requestAnimationFrame(frame);
  }

  function draw(t, p) {
    ctx.clearRect(0, 0, W, H);
    var ay = t * .00016 + (mx > 0 ? (mx / W - .5) * .6 : 0), ax = .38 + (my > 0 ? (my / H - .5) * .3 : 0);
    var cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
    var pp = p * 1.35, R = G.R, rep = 110;
    // risk zone + labels fade in at the end
    var lab = sstep(.72, .96, p);
    if (lab > 0) {
      var E = G.pts[ENTRY];
      ctx.fillStyle = 'rgba(255,77,46,' + (.07 * lab) + ')';
      ctx.fillRect(E[0], E[1], G.x1 - E[0], G.sy - E[1]);
    }
    for (var i = 0; i < N; i++) {
      var q = P[i];
      var w = 1 + .075 * Math.sin(3 * q.ph + t * .0011) + .05 * Math.sin(2 * q.th + t * .0008);
      var X = q.ux * w, Y = q.uy * w, Z = q.uz * w;
      var x1 = X * cy + Z * sy, z1 = -X * sy + Z * cy;
      var y2 = Y * cx - z1 * sx, z2 = Y * sx + z1 * cx;
      var s = 1.7 / (2.6 - z2);
      var px = G.cx + x1 * R * s * 1.5, py = G.cy + y2 * R * s * 1.5;
      var m = sstep(0, 1, clamp((pp - q.d) / .6, 0, 1));
      var sw = Math.sin(m * Math.PI) * 70 * q.j;
      var x = lerp(px, q.tx, m) + sw, y = lerp(py, q.ty, m) - sw * .4;
      if (mx > -999) {
        var dx = x - mx, dy = y - my, d = Math.sqrt(dx * dx + dy * dy);
        if (d < rep && d > .01) { var push = (1 - d / rep); push = push * push * 34; x += dx / d * push; y += dy / d * push; }
      }
      var depth = (z2 + 1.2) / 2.4, a = lerp(.18 + .82 * depth, q.stop ? 1 : .92, m);
      var sz = lerp(.9 + depth * 1.3, q.stop ? 2 : 1.6, m);
      if (q.stop && m > .3) ctx.fillStyle = 'rgba(255,77,46,' + a + ')';
      else if (q.k < .06 && m < .5) ctx.fillStyle = 'rgba(198,255,61,' + a + ')';
      else ctx.fillStyle = 'rgba(238,237,230,' + a + ')';
      ctx.fillRect(x, y, sz, sz);
    }
    if (lab > 0) {
      var E2 = G.pts[ENTRY], mob = W < 760;
      ctx.globalAlpha = lab;
      ctx.strokeStyle = '#c6ff3d'; ctx.lineWidth = 2; ctx.fillStyle = '#07080a';
      ctx.beginPath(); ctx.arc(E2[0], E2[1], 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = '600 ' + (mob ? 10 : 12) + 'px "JetBrains Mono", monospace';
      ctx.fillStyle = '#c6ff3d'; ctx.fillText('ENTRY $50.00', E2[0] - 34, E2[1] + 26);
      var tw = mob ? 92 : 108, th = mob ? 20 : 24;
      ctx.fillStyle = '#ff4d2e'; roundRect(G.x1 - tw, G.sy + 8, tw, th, 6); ctx.fill();
      ctx.fillStyle = '#07080a'; ctx.fillText('STOP $48.00', G.x1 - tw + 9, G.sy + 8 + th * .68);
      ctx.globalAlpha = 1;
    }
    var rd = sstep(.7, .95, p);
    stick.style.setProperty('--rd', rd.toFixed(3));
    stick.style.setProperty('--hp', Math.min(1, p * 1.6).toFixed(3));
    if (hud) hud.textContent = 'PLAN ' + String(Math.round(p * 100)).padStart(3, '0') + '%';
  }

  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  function start() { if (!running && visible && !document.hidden) { running = true; requestAnimationFrame(frame); } }
  function stop() { running = false; }

  if (cv && ctx && stick) {
    layout();
    if (RM) {
      pTarget = pNow = 1; draw(0, 1);
      addEventListener('resize', function () { layout(); draw(0, 1); });
    } else {
      progress(); pNow = pTarget;
      addEventListener('scroll', progress, { passive: true });
      addEventListener('resize', function () { layout(); progress(); });
      new IntersectionObserver(function (es) { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(hx);
      document.addEventListener('visibilitychange', function () { document.hidden ? stop() : start(); });
      stick.addEventListener('pointermove', function (e) { var r = stick.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; });
      stick.addEventListener('pointerleave', function () { mx = my = -9999; });
      start();
    }
  }

  /* ---------- crosshair cursor with a live "price" readout (hero only, mouse users) ---------- */
  var cur = document.getElementById('cur'), curp = document.getElementById('curp');
  if (cur && FINE && !RM && stick) {
    root.classList.add('has-cur');
    addEventListener('pointermove', function (e) {
      cur.style.setProperty('--cx', e.clientX + 'px'); cur.style.setProperty('--cy', e.clientY + 'px');
      var r = stick.getBoundingClientRect(), inHero = e.clientY >= r.top && e.clientY <= r.bottom && r.bottom > 0;
      cur.classList.toggle('hair', inHero && !e.target.closest('a,button'));
      if (inHero && G.sy) { var price = 48 + (G.sy - (e.clientY - r.top)) / (G.sy - G.y0) * 8; curp.textContent = '$' + price.toFixed(2); }
    }, { passive: true });
    document.addEventListener('pointerleave', function () { cur.classList.remove('hair'); });
  }

  /* ---------- magnetic buttons + spotlight rows ---------- */
  if (FINE && !RM) {
    document.querySelectorAll('.mag').forEach(function (b) {
      b.addEventListener('pointermove', function (e) { var r = b.getBoundingClientRect(); b.style.transform = 'translate(' + ((e.clientX - r.left - r.width / 2) * .22) + 'px,' + ((e.clientY - r.top - r.height / 2) * .3) + 'px)'; });
      b.addEventListener('pointerleave', function () { b.style.transform = ''; });
    });
  }
  document.querySelectorAll('.row,.gcard').forEach(function (el) {
    el.addEventListener('pointermove', function (e) { var r = el.getBoundingClientRect(); el.style.setProperty('--mx', (e.clientX - r.left) + 'px'); el.style.setProperty('--my', (e.clientY - r.top) + 'px'); });
  });

  /* ---------- marquees: duplicate once for a seamless loop (copies hidden from screen readers) ---------- */
  document.querySelectorAll('.mq-track').forEach(function (tr) {
    Array.prototype.slice.call(tr.children).forEach(function (c) { var k = c.cloneNode(true); k.setAttribute('aria-hidden', 'true'); tr.appendChild(k); });
  });

  /* ---------- drawdown slider: gain needed = 1 / (1 - loss) - 1 ---------- */
  var dr = document.getElementById('ddR');
  if (dr) {
    var L = document.getElementById('ddL'), Gn = document.getElementById('ddG'), bl = document.getElementById('ddBL'), bg = document.getElementById('ddBG');
    var upd = function () {
      var v = +dr.value, g = (1 / (1 - v / 100) - 1) * 100, sc = Math.max(100, g);
      L.textContent = v; Gn.textContent = g < 10 ? g.toFixed(1) : Math.round(g);
      bl.style.height = (v / sc * 100) + '%'; bg.style.height = (g / sc * 100) + '%';
      dr.setAttribute('aria-valuetext', 'Lose ' + v + ' percent, need ' + Gn.textContent + ' percent to recover');
    };
    dr.addEventListener('input', upd); upd();
  }

  /* ---------- reveal on scroll + floating badge ---------- */
  if (root.classList.contains('js')) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { threshold: .12, rootMargin: '0px 0px -40px 0px' });
    document.querySelectorAll('.rv').forEach(function (el, i) { el.style.transitionDelay = ((i % 3) * 80) + 'ms'; io.observe(el); });
  } else {
    document.querySelectorAll('.rv').forEach(function (el) { el.classList.add('in'); });
  }
  var orb = document.getElementById('orb');
  if (orb) {
    var ob = function () { var lim = hx ? hx.offsetHeight - innerHeight * .4 : innerHeight * .5; orb.classList.toggle('on', scrollY > lim); };
    addEventListener('scroll', ob, { passive: true }); ob();
  }
})();
