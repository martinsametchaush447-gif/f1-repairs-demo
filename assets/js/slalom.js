(function () {
  'use strict';
  var root = document.documentElement;
  window.F1SL = 1;
  var report = window.__slalom = { builds: 0, violations: [], minPart: Infinity, minCap: Infinity, edgeMin: Infinity, maxLag: 0, mode: 'static' };
  var bar = document.querySelector('.home .quick-bar');
  var quoteEl = document.getElementById('contact');
  var cbActs = document.querySelector('.cb-acts');
  if (bar && quoteEl && window.IntersectionObserver) {
    var over = { q: false, c: false };
    var barIO = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.target === quoteEl) over.q = e.intersectionRatio > 0.55; else over.c = e.intersectionRatio > 0.95;
      });
      bar.classList.toggle('q-hide', (over.q || over.c) && window.innerWidth < 900);
    }, { threshold: [0, 0.55, 0.95, 1] });
    barIO.observe(quoteEl);
    if (cbActs) barIO.observe(cbActs);
  }
  (function collectionTrip() {
    var map = document.querySelector('.cb-map'), carEl = map && map.querySelector('.cb-car');
    if (!map || !carEl || !carEl.animate || !window.IntersectionObserver) return;
    if (!window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
    var R = (map.getAttribute('data-road') || '').split(',').map(Number);
    if (R.length !== 8 || R.some(isNaN)) return;
    var LANE = 18, T_GO = 1500, T_WAIT = 450, T_BACK = 1500;
    function bez(t) { var u = 1 - t; return [u * u * u * R[0] + 3 * u * u * t * R[2] + 3 * u * t * t * R[4] + t * t * t * R[6],
                                             u * u * u * R[1] + 3 * u * u * t * R[3] + 3 * u * t * t * R[5] + t * t * t * R[7]]; }
    function bezD(t) { var u = 1 - t; return [3 * u * u * (R[2] - R[0]) + 6 * u * t * (R[4] - R[2]) + 3 * t * t * (R[6] - R[4]),
                                              3 * u * u * (R[3] - R[1]) + 6 * u * t * (R[5] - R[3]) + 3 * t * t * (R[7] - R[5])]; }
    function lanePt(t, back) {
      var b = bez(t), d = bezD(t), l = Math.sqrt(d[0] * d[0] + d[1] * d[1]) || 1, dx = d[0] / l, dy = d[1] / l;
      if (!back) { dx = -dx; dy = -dy; }
      return [b[0] + LANE * dy, b[1] - LANE * dx];
    }
    var pts = [], N = 90, A = 26, i, a;
    for (i = 0; i <= N; i++) pts.push(lanePt(1 - i / N, false));
    for (i = 1; i < A; i++) { a = Math.PI / 2 + Math.PI * i / A; pts.push([R[0] + LANE * Math.cos(a), R[1] + LANE * Math.sin(a)]); }
    var midI = N + Math.round(A / 2);
    for (i = 0; i <= N; i++) pts.push(lanePt(i / N, true));
    for (i = 1; i <= A; i++) { a = -Math.PI / 2 + Math.PI * i / A; pts.push([R[6] + LANE * Math.cos(a), R[7] + LANE * Math.sin(a)]); }
    var cum = [0], hd = [], prev = null;
    for (i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2)));
    for (i = 0; i < pts.length; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(pts.length - 1, i + 1)];
      var h = Math.atan2(-(p1[0] - p0[0]), p1[1] - p0[1]);
      if (prev !== null) { while (h - prev > Math.PI) h -= 2 * Math.PI; while (h - prev < -Math.PI) h += 2 * Math.PI; }
      hd.push(h); prev = h;
    }
    function at(s) {
      var lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
      var f = cum[hi] > cum[lo] ? (s - cum[lo]) / (cum[hi] - cum[lo]) : 0;
      return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f, hd[lo] + (hd[hi] - hd[lo]) * f];
    }
    function ease(u) { return -(Math.cos(Math.PI * u) - 1) / 2; }
    var played = false, io = null, margin = '', rz = 0, dwell = 0, clearTop = 0, clearBot = 0, tripAnim = null, takeBacks = 0;
    function clearMargin() {
      var mast = document.querySelector('.home-mast'), top = mast ? Math.round(mast.getBoundingClientRect().bottom) : 0, bottom = 0;
      if (bar && getComputedStyle(bar).position === 'fixed') {
        var bt = bar.getBoundingClientRect().top;
        if (bt > window.innerHeight * 0.5) bottom = Math.round(window.innerHeight - bt) + 12;
      }
      clearTop = Math.max(0, top); clearBot = Math.max(0, bottom);
      return '-' + clearTop + 'px 0px -' + clearBot + 'px 0px';
    }
    function stillClear() {
      var r = map.getBoundingClientRect(), lo = clearTop, hi = window.innerHeight - clearBot;
      return (r.top >= lo - 3 && r.bottom <= hi + 3) || (r.top <= lo + 2 && r.bottom >= hi - 2);
    }
    function watch() {
      var m = clearMargin();
      if (played || m === margin) return;
      margin = m;
      if (io) io.disconnect();
      io = new IntersectionObserver(onSeen, { rootMargin: m, threshold: [0, 0.5, 0.9, 0.99, 1] });
      io.observe(map);
    }
    function onSeen(es) {
      var e = es[es.length - 1];
      var full = e.intersectionRatio >= 0.99 || (e.rootBounds && e.isIntersecting && e.intersectionRect.height >= e.rootBounds.height - 2);
      if (played) {
        if (!e.isIntersecting && tripAnim && window.__cbTrip && performance.now() - window.__cbTrip.start < 1200) {
          tripAnim.cancel(); tripAnim = null; carEl.style.willChange = ''; played = false; takeBacks++;
          window.__cbTrip = { state: 'taken-back', takeBacks: takeBacks };
        }
        return;
      }
      if (!full) { if (dwell) { clearTimeout(dwell); dwell = 0; } return; }
      if (dwell) return;
      dwell = setTimeout(function () {
        dwell = 0;
        if (played || !stillClear()) return;
        played = true;
        play();
      }, 250);
    }
    function onResize() { if (!rz) rz = requestAnimationFrame(function () { rz = 0; watch(); }); }
    function play() {
      var W = map.clientWidth, H = map.clientHeight, k = W / 400, cw = carEl.offsetWidth, ch = carEl.offsetHeight;
      if (!W || !cw) return;
      var Sx = R[6] * k, Sy = (R[7] + LANE) * k, total = T_GO + T_WAIT + T_BACK, L = cum[cum.length - 1], sMid = cum[midI], frames = [], K = 40, j;
      var key = function (s, off) {
        var q = at(s);
        if (off >= 1) q = [q[0], q[1], Math.PI / 2 + 2 * Math.PI * Math.round((q[2] - Math.PI / 2) / (2 * Math.PI))];
        frames.push({ offset: Math.min(1, off), transform: 'translate(' + (q[0] * k - Sx - cw / 2).toFixed(2) + 'px,' + (q[1] * k - Sy - ch / 2).toFixed(2) + 'px) rotate(' + q[2].toFixed(4) + 'rad)' });
      };
      for (j = 0; j <= K; j++) key(sMid * ease(j / K), (j / K) * T_GO / total);
      key(sMid, (T_GO + T_WAIT) / total);
      for (j = 1; j <= K; j++) key(sMid + (L - sMid) * ease(j / K), (T_GO + T_WAIT + (j / K) * T_BACK) / total);
      carEl.style.willChange = 'transform';
      var anim = carEl.animate(frames, { duration: total, easing: 'linear' });
      tripAnim = anim;
      window.__cbTrip = { state: 'running', frames: frames.length, start: performance.now(), takeBacks: takeBacks };
      anim.onfinish = function () {
        anim.cancel(); tripAnim = null; carEl.style.willChange = ''; window.__cbTrip.state = 'done';
        if (io) io.disconnect(); window.removeEventListener('resize', onResize);
      };
    }
    watch();
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('load', onResize);
    window.__cbTripMargin = function () { return margin; };
  })();

  if (!root.classList.contains('sl-live')) return;

  var stage = document.querySelector('.sl');
  var plane = document.querySelector('.sl-plane');
  var floor = document.querySelector('.sl-floor');
  var head = document.querySelector('.sl-head');
  var heroIn = head && head.querySelector('.hero-in');
  var heroCta = head && head.querySelector('.hero-cta');
  var heroPlace = head && head.querySelector('.hero-place');
  var heroA = head && head.querySelector('.hero-a'), heroB = head && head.querySelector('.hero-b');
  var studio = document.querySelector('.sl-studio');
  var mast = document.querySelector('.home-mast');
  var count = document.querySelector('.sl-count'), countNum = count && count.querySelector('b'), countKey = '', curN = -1;
  if (!stage || !plane || !floor) { fail('markup'); return; }
  var gateEls = Array.prototype.slice.call(floor.querySelectorAll('.gate'));
  var car = floor.querySelector('.car');
  var shade = floor.querySelector('.car-shadow');
  var dots = Array.prototype.slice.call(floor.querySelectorAll('.trail i'));
  var lamps = floor.querySelector('.trail b');
  var glow = floor.querySelector('.sl-glow');
  var ghosts = Array.prototype.slice.call(floor.querySelectorAll('.ghost'));
  var bayEl = floor.querySelector('.sl-bay');
  var probeS = document.querySelector('.sl-probe-s');
  var probeL = document.querySelector('.sl-probe-l');
  var SMOOTH = 44;
  var TRAIL_T = 150, TRAIL_MAX = 0.46, TRAIL_Q = 0.76;
  var HERO_LAG = 0.45;
  var entryLock = null;
  var G = null;
  var shown = NaN, lastT = 0, carV = 0, prevTarget = NaN, lastKey = '', lastEntry = '', heroGone = false, atHero = null;
  var spd = 0, trA = 0, swB = 0, roll = 0;
  var drawSc = 0;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function smoother(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); }
  function fmt(v) { return Math.round(v * 100) / 100; }
  function setO(el, v) { var t = v.toFixed(3); if (el._os !== t) { el._os = t; el.style.opacity = t; } el._o = v; }
  function fail(e) {
    root.classList.remove('sl-live', 'sl-ready');
    report.error = String(e && e.stack || e); report.mode = 'static';
    try {
      [car, shade, plane, studio, heroIn, heroPlace, heroA, heroB, bayEl, count, glow, lamps].concat(dots || [], ghosts || []).forEach(function (el) { if (el) el.removeAttribute('style'); });
      (gateEls || []).forEach(function (g) { g.querySelectorAll('[style]').forEach(function (el) { el.removeAttribute('style'); }); g.classList.remove('near'); });
      if (head) head.classList.remove('gone');
    } catch (_) {}
  }
  window.F1SLFAIL = fail;
  function off(el, upTo) {
    var x = 0, y = 0, n = el;
    while (n && n !== upTo) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return { x: x, y: y, w: el.offsetWidth, h: el.offsetHeight };
  }
  function pathAt(pts, y) {
    var n = pts.length;
    if (y <= pts[0].y) return { x: pts[0].x, h: 0 };
    if (y >= pts[n - 1].y) return { x: pts[n - 1].x, h: 0 };
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (pts[mid].y <= y) lo = mid; else hi = mid; }
    var a = pts[lo], b = pts[hi], L = b.y - a.y, t = (y - a.y) / L;
    var x = a.x + (b.x - a.x) * (1 - Math.cos(Math.PI * t)) / 2;
    var dxdy = (b.x - a.x) * Math.PI * Math.sin(Math.PI * t) / (2 * L);
    return { x: x, h: -Math.atan(dxdy) };
  }
  function pathK(pts, y) {
    var n = pts.length;
    if (y <= pts[0].y || y >= pts[n - 1].y) return { x2: 0, h1: 0 };
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (pts[mid].y <= y) lo = mid; else hi = mid; }
    var a = pts[lo], b = pts[hi], L = b.y - a.y, t = (y - a.y) / L, d = b.x - a.x;
    var x1 = d * Math.PI * Math.sin(Math.PI * t) / (2 * L), x2 = d * Math.PI * Math.PI * Math.cos(Math.PI * t) / (2 * L * L);
    return { x2: x2, h1: Math.abs(x2) / (1 + x1 * x1) };
  }
  function corners(cx, cy, h, hw, hl) {
    var c = Math.cos(h), s = Math.sin(h);
    return [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].map(function (p) { return [cx + c * p[0] - s * p[1], cy + s * p[0] + c * p[1]]; });
  }
  function rectDist(cx, cy, h, hw, hl, px, py) {
    var c = Math.cos(h), s = Math.sin(h), dx = px - cx, dy = py - cy;
    var lx = c * dx + s * dy, ly = -s * dx + c * dy;
    var ex = Math.max(Math.abs(lx) - hw, 0), ey = Math.max(Math.abs(ly) - hl, 0);
    return Math.sqrt(ex * ex + ey * ey);
  }
  function rectBoxGap(cx, cy, h, hw, hl, b) {
    var cs = corners(cx, cy, h, hw, hl), c = Math.cos(h), s = Math.sin(h);
    var bc = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
    var axes = [[1, 0], [0, 1], [c, s], [-s, c]], best = -Infinity;
    for (var i = 0; i < 4; i++) {
      var ax = axes[i], a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (var k = 0; k < 4; k++) {
        var p = cs[k][0] * ax[0] + cs[k][1] * ax[1], q = bc[k][0] * ax[0] + bc[k][1] * ax[1];
        if (p < a0) a0 = p; if (p > a1) a1 = p; if (q < b0) b0 = q; if (q > b1) b1 = q;
      }
      var g = Math.max(b0 - a1, a0 - b1);
      if (g > best) best = g;
    }
    return best;
  }

  function build() {
    var W = floor.clientWidth;
    var carW = car.offsetWidth, carH = car.offsetHeight;
    if (!W || !carW) throw new Error('floor not laid out');
    var hw = carW * 0.836 / 2, hl = carH * 0.943 / 2;
    var desk = window.matchMedia('(min-width: 900px), (min-width: 600px) and (max-height: 520px) and (orientation: landscape)').matches;
    var cs = getComputedStyle(floor);
    var clear = parseFloat(cs.getPropertyValue('--clr')) || 16;
    var capGap = parseFloat(cs.getPropertyValue('--lg')) || 10;
    var fo = off(floor, null);
    var fl = fo.x;
    var vw = document.documentElement.clientWidth;
    var edge = desk ? 24 : 16;
    var minX = Math.max(edge - fl, 0), maxX = Math.min(vw - fl - edge, W);

    var gates = gateEls.map(function (g) {
      var picEl = g.querySelector('.pic'), p = off(picEl, floor), capEl = g.querySelector('.cap'), cap = off(capEl, floor);
      var r = p.w * 0.47;
      var side = g.classList.contains('L') ? 1 : -1;
      return { el: g, lift: g.querySelector('.lift'), lp: g.querySelector('.lp'), lt: g.querySelector('.lt'),
        dm: g.querySelector('.dm'), capEl: capEl, cx: p.x + p.w / 2, cy: p.y + p.h / 2, r: r, side: side, cap: cap,
        main: g.classList.contains('main') };
    });
    gates.forEach(function (g) {
      var lo, hi;
      if (g.side > 0) { lo = g.cx + g.r + clear + hw; hi = (g.cap.x > g.cx ? g.cap.x - capGap - hw : maxX - hw); }
      else { hi = g.cx - g.r - clear - hw; lo = (g.cap.x < g.cx ? g.cap.x + g.cap.w + capGap + hw : minX + hw); }
      lo = Math.max(lo, minX + hw); hi = Math.min(hi, maxX - hw);
      var capSide = g.side > 0 ? g.cap.x > g.cx : g.cap.x < g.cx;
      var hug = capSide ? Math.min((hi - lo) * 0.25, 3) : Math.min(hi - lo, W * 0.012);
      g.ax = g.side > 0 ? lo + hug : hi - hug; g.ay = g.cy; g.room = hi - lo;
    });

    var bay = off(bayEl, floor), qo = off(quoteEl, floor);
    var qBox = { x: qo.x, y: qo.y, w: qo.w, h: qo.h };
    var ex = bay.x + bay.w / 2, ey = bay.y + bay.h - 12 - hl;
    var g0 = gates[0], g1 = gates[1], gl = gates[gates.length - 1];
    var lead = Math.max(120, (g1.ay - g0.ay) * 0.7);
    var clearY = Math.max(gl.cap.y + gl.cap.h + capGap, gl.cy + gl.r * 0.55) + hl;

    var pts = [{ x: g0.ax, y: g0.ay - lead, fixed: true }];
    gates.forEach(function (g) { pts.push({ x: g.ax, y: g.ay, g: g }); });
    var side = desk;
    if (side) {
      var tailY = Math.max(gl.ay + 20, Math.min(clearY, ey - carH * 1.2));
      pts.push({ x: gl.ax, y: tailY, tail: true });
      pts.push({ x: ex, y: Math.max(ey - carH * 0.75, tailY + 24), pre: true });
      pts.push({ x: ex, y: ey, fixed: true });
    } else {
      pts.push({ x: gl.ax, y: ey, fixed: true, link: true });
    }
    report.endKind = side ? 'side' : 'straight';

    var caps = gates.map(function (g) { return g.cap; });
    function segEval(j) {
      var a = pts[j], b = pts[j + 1], res = { score: Infinity, part: Infinity, cap: Infinity, quote: Infinity, edge: Infinity, y: a.y };
      if (b.link) b = { x: a.x, y: b.y };
      if (b.y <= a.y) { res.score = -99; res.kind = 'order'; return res; }
      for (var y = a.y; y <= b.y; y += 2) {
        var t = (y - a.y) / (b.y - a.y);
        var x = a.x + (b.x - a.x) * (1 - Math.cos(Math.PI * t)) / 2;
        var h = -Math.atan((b.x - a.x) * Math.PI * Math.sin(Math.PI * t) / (2 * (b.y - a.y)));
        for (var k = 0; k < gates.length; k++) {
          var g = gates[k];
          if (Math.abs(g.cy - y) < g.r + hl + hw + 30) {
            var d = rectDist(x, y, h, hw, hl, g.cx, g.cy) - g.r;
            if (d < res.part) res.part = d;
            if (d - clear < res.score) { res.score = d - clear; res.y = y; res.kind = 'part'; res.k = k; }
          }
          var c = caps[k];
          if (y + hl + hw + 20 > c.y && y - hl - hw - 20 < c.y + c.h) {
            var dc = rectBoxGap(x, y, h, hw, hl, c);
            if (dc < res.cap) res.cap = dc;
            if (dc - capGap < res.score) { res.score = dc - capGap; res.y = y; res.kind = 'cap'; res.k = k; }
          }
        }
        if (y + hl + hw > qBox.y - 10) {
          var dq = rectBoxGap(x, y, h, hw, hl, qBox);
          if (dq < res.quote) res.quote = dq;
          if (dq - 8 < res.score) { res.score = dq - 8; res.y = y; res.kind = 'quote'; }
        }
        var cc = corners(x, y, h, hw, hl);
        for (var m = 0; m < 4; m++) res.edge = Math.min(res.edge, cc[m][0] + fl, vw - fl - cc[m][0]);
      }
      if (res.edge - edge < res.score) { res.score = res.edge - edge; res.kind = 'edge'; }
      return res;
    }
    var segs = [];
    for (var j = 0; j < pts.length - 1; j++) segs.push(segEval(j));
    function worstSeg() { var w = 0; for (var i = 1; i < segs.length; i++) if (segs[i].score < segs[w].score) w = i; return w; }
    var iter;
    for (iter = 0; iter < 200; iter++) {
      var ws = worstSeg();
      if (segs[ws].score >= 0) break;
      var best = null;
      [ws, ws + 1].forEach(function (i) {
        var p = pts[i];
        if (p.fixed) return;
        [[0, -3], [0, 3], [-2, 0], [2, 0]].forEach(function (mv) {
          var nx = p.x + mv[0], ny = p.y + mv[1];
          if (p.g) {
            var gg = p.g;
            var lo = gg.side > 0 ? gg.cx + gg.r + clear + hw : minX + hw, hi = gg.side < 0 ? gg.cx - gg.r - clear - hw : maxX - hw;
            if (nx < lo - 0.01 || nx > hi + 0.01 || Math.abs(ny - gg.cy) > gg.r * 0.6) return;
          } else if (mv[0] !== 0 && !(p.tail && nx >= Math.min(gl.ax, pts[i + 1].x) - 0.01 && nx <= Math.max(gl.ax, pts[i + 1].x) + 0.01)) return;
          if (ny <= pts[i - 1].y + 8 || ny >= pts[i + 1].y - 8) return;
          var sx = p.x, sy = p.y;
          p.x = nx; p.y = ny;
          var e1 = segEval(i - 1), e2 = segEval(i), sc = Math.min(e1.score, e2.score);
          p.x = sx; p.y = sy;
          if (!best || sc > best.sc) best = { i: i, x: nx, y: ny, sc: sc, e1: e1, e2: e2 };
        });
      });
      if (!best) break;
      if (best.sc <= Math.min(segs[best.i - 1].score, segs[best.i].score) + 0.01) break;
      pts[best.i].x = best.x; pts[best.i].y = best.y;
      segs[best.i - 1] = best.e1; segs[best.i] = best.e2;
    }
    gates.forEach(function (g, i) { g.ax = pts[i + 1].x; g.ay = pts[i + 1].y; });
    var endP = pts[pts.length - 1];
    if (endP.link) {
      endP.x = pts[pts.length - 2].x; ex = endP.x;
      bayEl.style.transform = 'translateX(' + fmt(ex - (bay.x + bay.w / 2)) + 'px)';
    } else bayEl.style.transform = '';
    var agg = { part: Infinity, cap: Infinity, quote: Infinity, edge: Infinity };
    segs.forEach(function (sg) { ['part', 'cap', 'quote', 'edge'].forEach(function (k) { agg[k] = Math.min(agg[k], sg[k]); }); });
    var ws2 = worstSeg();
    report.builds++; report.iter = iter; report.hw = hw; report.hl = hl; report.W = W; report.desk = desk;
    report.minPart = agg.part; report.minCap = agg.cap; report.edgeMin = agg.edge; report.quoteGap = agg.quote;
    report.violations = segs[ws2].score < -2 ? [{ seg: ws2, kind: segs[ws2].kind, k: segs[ws2].k, short: segs[ws2].score, y: segs[ws2].y }] : [];
    report.aim = { part: clear, cap: capGap };
    report.path = pts.map(function (p) { return [Math.round(p.x), Math.round(p.y)]; });
    gates.forEach(function (g, i) {
      var prev = gates[i - 1], next = gates[i + 1];
      g.pitch = next ? next.ay - g.ay : prev ? g.ay - prev.ay : 200;
      g._k = ''; g._near = undefined;
    });
    G = { W: W, pts: pts, gates: gates, sy: pts[0].y, ey: ey, hw: hw, hl: hl, carW: carW, carH: carH, fl: fl,
          shW: shade.offsetWidth, shH: shade.offsetHeight, desk: desk,
          mw: dots.length ? dots[0].offsetWidth : 0, mh: dots.length ? dots[0].offsetHeight : 0,
          lw: lamps ? lamps.offsetWidth : 0, lh: lamps ? lamps.offsetHeight : 0,
          glW: glow ? glow.offsetWidth : 0, glH: glow ? glow.offsetHeight : 0 };
    measureScroll();
  }
  function measureScroll() {
    if (!G) return;
    var po = off(plane, null), fo = off(floor, null), so = off(stage, null);
    G.fTop = fo.y;
    var svh = probeS && probeS.offsetHeight || window.innerHeight, lvh = probeL && probeL.offsetHeight || window.innerHeight;
    var barH = bar && getComputedStyle(bar).position === 'fixed' && getComputedStyle(bar).display !== 'none' ? bar.offsetHeight : 0;
    var headH = mast ? mast.offsetHeight : 0;
    var vis = svh - barH - headH;
    var ext = G.hl * 1.08 + 6;
    var g0 = G.gates[0];
    var visE = entrySvh(svh) - barH - headH;
    var ya0E = clamp(G.fTop + g0.ay, headH + ext, headH + visE - ext);
    var yaMidE = Math.min(ya0E, headH + visE * (G.desk ? 0.44 : 0.40));
    G.E = Math.max(2 * (ya0E - yaMidE), visE * (G.desk ? 0.32 : 0.40));
    G.ya0 = Math.min(ya0E, headH + vis - ext);
    G.yaMid = Math.min(G.ya0, yaMidE);
    G.D = G.ya0 - G.yaMid;
    G.s0 = G.ya0 - G.fTop;
    G.head = headH; G.barH = barH; G.vis = vis; G.ext = ext;
    var docH = document.documentElement.scrollHeight;
    G.maxS = Math.max(0, docH - lvh);
    G.w1 = Math.min(120, Math.max(30, G.carH));
    var needEnd = G.ey + G.w1 + G.fTop - G.maxS;
    G.yaEnd = Math.max(G.yaMid, needEnd);
    G.ramp = Math.min(700, G.maxS * 0.35);
    G.maxLag = Math.min(vis * 0.22, 200);
    G.pivX = fo.x - po.x + g0.cx; G.pivY = fo.y - po.y + g0.cy;
    var rowL = Math.min(g0.cap.x, g0.cx - g0.r, g0.ax - G.hw), rowR = Math.max(g0.cap.x + g0.cap.w, g0.cx + g0.r, g0.ax + G.hw);
    G.studioX = fo.x - so.x + (rowL + rowR) / 2; G.studioY = fo.y - so.y + g0.cy; G.studioR = Math.max((rowR - rowL) / 2 / 0.42, g0.r * 3.2);
    if (studio) {
      studio.style.setProperty('--sx', Math.round(G.studioX) + 'px');
      studio.style.setProperty('--sy', Math.round(G.studioY) + 'px');
      studio.style.setProperty('--sr', Math.round(G.studioR) + 'px');
    }
    if (heroCta) { var co = off(heroCta, null); G.ctaBottom = co.y + co.h; }
    var title = head && head.querySelector('.hero-title');
    G.heroLag = !!(heroIn && title && heroA && heroB && window.matchMedia('(min-width: 900px) and (min-height: 521px)').matches);
    if (G.heroLag) {
      var tTop = off(title, null).y, bTop = off(heroB.firstElementChild || heroB, null).y;
      G.heroEnd = clamp((tTop - headH - 4) / (1 - HERO_LAG), 120, 220);
      G.lagA = clamp(1 - (tTop - headH - 4) / G.heroEnd, 0, 0.9);
      G.lagB = clamp(1 - (bTop - headH - 4) / G.heroEnd, 0, 0.9);
      G.placeEnd = heroPlace ? clamp((off(heroPlace, null).y - headH - 2) / (1 - G.lagA), 30, G.heroEnd) : 0;
    } else { G.heroEnd = 0; G.lagA = G.lagB = 0; G.placeEnd = 0; }
    report.entry = { ya0: Math.round(G.ya0), yaMid: Math.round(G.yaMid), E: Math.round(G.E), vis: Math.round(vis), visE: Math.round(visE),
                     heroEnd: Math.round(G.heroEnd), lagA: fmt(G.lagA), lagB: fmt(G.lagB), placeEnd: Math.round(G.placeEnd) };
    lastKey = ''; lastEntry = '';
  }
  function vw() { return document.documentElement.clientWidth; }
  function entrySvh(svh) {
    var w = floor.clientWidth;
    var touch = vw() < 900 || window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (!touch || !entryLock || entryLock.w !== w || Math.abs(svh - entryLock.svh) > 200) entryLock = { w: w, svh: svh };
    report.entryLock = entryLock.svh;
    return entryLock.svh;
  }

  function hEntry(t) { return 2 * t - 2 * t * t * t + t * t * t * t; }
  function targetS() {
    var sc = window.scrollY;
    var s;
    if (sc < G.E) s = G.s0 + sc - G.D * hEntry(sc / G.E);
    else s = G.s0 + sc - G.D;
    if (G.yaEnd > G.yaMid) s += (G.yaEnd - G.yaMid) * smooth(G.maxS - G.ramp, G.maxS, sc);
    s = Math.max(G.sy, s);
    var b = G.ey, w1 = G.w1;
    if (s <= b - w1) return s;
    if (s >= b + w1) return b;
    return s - (s - b + w1) * (s - b + w1) / (4 * w1);
  }
  function entry(sc) {
    var t = clamp(sc / G.E, 0, 1);
    var key = Math.round(t * 400) + (G.heroLag ? ':' + Math.round(clamp(sc / G.heroEnd, 0, 1) * 400) : '');
    if (key === lastEntry) return;
    lastEntry = key;
    var u = smooth(0, 1, t);
    var k0 = G.desk ? 0.9 : 0.86, k = k0 + (1 - k0) * u;
    if (k < 0.9995) {
      plane.classList.add('tilt');
      plane.style.transformOrigin = fmt(G.pivX) + 'px ' + fmt(G.pivY) + 'px';
      plane.style.transform = 'scale(' + k.toFixed(4) + ')';
    } else if (plane.style.transform) {
      plane.style.transform = ''; plane.style.transformOrigin = ''; plane.classList.remove('tilt');
    }
    if (studio) studio.style.opacity = (1 - smooth(0.06, 0.92, t)).toFixed(3);
    if (heroIn) {
      var o, ty = 0, tyB = 0;
      if (G.heroLag) {
        var b = G.heroEnd, q = clamp(sc / b, 0, 1);
        o = 1 - smooth(0.04, 0.62, q);
        ty = G.lagA * b * q; tyB = G.lagB * b * q;
        heroA.style.transform = ty ? 'translate3d(0,' + fmt(ty) + 'px,0)' : '';
        heroB.style.transform = tyB ? 'translate3d(0,' + fmt(tyB) + 'px,0)' : '';
        if (heroPlace) { var po = (1 - smooth(0.1, 1, sc / G.placeEnd)).toFixed(3); if (heroPlace._os !== po) { heroPlace._os = po; heroPlace.style.opacity = po; } }
      } else {
        o = 1 - smooth(0.28, 0.96, t);
        heroIn.style.transform = o < 1 ? 'translate3d(0,' + fmt(-22 * smooth(0.2, 1, t)) + 'px,0)' : '';
      }
      heroIn.style.opacity = o.toFixed(3);
      var gone = o < 0.02;
      if (gone !== heroGone) { heroGone = gone; head.classList.toggle('gone', gone); }
      var at = o > 0.5 && (G.ctaBottom || 0) - sc + tyB > G.head;
      if (mast && at !== atHero) { atHero = at; mast.classList.toggle('at-hero', at); }
    }
    report.t = t;
  }

  function draw(s) {
    var pts = G.pts, pt = pathAt(pts, s);
    var cx = pt.x, cy = s, h = pt.h;
    report.car = [cx, cy, h];
    car.style.transform = 'translate3d(' + fmt(cx - G.carW / 2) + 'px,' + fmt(cy - G.carH / 2) + 'px,0) rotate(' + h.toFixed(4) + 'rad)';
    var ox = G.carW * 0.06 + roll * G.carW * 0.05, oy = G.carW * 0.14;
    shade.style.transform = 'translate3d(' + fmt(cx - G.shW / 2 + ox) + 'px,' + fmt(cy - G.shH / 2 + oy) + 'px,0) rotate(' + h.toFixed(4) + 'rad)';
    var rear = s - G.hl * 0.93, i, el, p2;
    if (glow) {
      var go = trA * 0.7;
      if (go < 0.005) { if (glow._o !== 0) setO(glow, 0); }
      else {
        var gy = rear - G.carH * 0.16;
        p2 = pathAt(pts, gy);
        glow.style.transform = 'translate3d(' + fmt(p2.x - G.glW / 2) + 'px,' + fmt(gy - G.glH / 2) + 'px,0) rotate(' + p2.h.toFixed(4) + 'rad)';
        setO(glow, go);
      }
    }
    var dir = spd >= 0 ? 1 : -1, Lb = Math.min(Math.abs(spd) * 24, G.carH * 0.42);
    for (i = 0; i < ghosts.length; i++) {
      el = ghosts[i];
      var o = swB * (i ? 0.2 : 0.4);
      if (o < 0.01) { if (el._o !== 0) setO(el, 0); continue; }
      var gyy = clamp(s - dir * (i ? 0.9 : 0.42) * Lb, G.sy, G.ey);
      p2 = pathAt(pts, gyy);
      el.style.transform = 'translate3d(' + fmt(p2.x - G.carW / 2) + 'px,' + fmt(gyy - G.carH / 2) + 'px,0) rotate(' + p2.h.toFixed(4) + 'rad)';
      setO(el, o);
    }
    var half = dots.length / 2, lat = G.hw * 0.56, R = G.hl * 0.93 - G.carH * 0.02, sd, kk;
    var Lt = Math.min(Math.max(0, spd) * TRAIL_T, G.carH * 1.8);
    var gap = Lt / half, segOn = trA > 0 && Lt > 3;
    var lampAt = function (sk, side) {
      var q = sk === s ? pt : pathAt(pts, sk), cq = Math.cos(q.h), sq = Math.sin(q.h);
      return [q.x + side * lat * cq + R * sq, sk + side * lat * sq - R * cq];
    };
    for (sd = 0; sd < 2; sd++) {
      var side = sd ? 1 : -1, P = segOn ? lampAt(s, side) : null;
      for (kk = 0; kk < half; kk++) {
        el = dots[kk + sd * half];
        var op = segOn ? trA * TRAIL_MAX * Math.pow(TRAIL_Q, kk) : 0;
        if (op < 0.008) { if (el._o !== 0) setO(el, 0); continue; }
        var Q = lampAt(Math.max(G.sy, s - (kk + 1) * gap), side);
        var dx = Q[0] - P[0], dy = Q[1] - P[1], len = Math.sqrt(dx * dx + dy * dy) + 0.5;
        el.style.transform = 'translate3d(' + fmt((P[0] + Q[0]) / 2 - G.mw / 2) + 'px,' + fmt((P[1] + Q[1]) / 2 - G.mh / 2) + 'px,0) rotate('
          + Math.atan2(dx, -dy).toFixed(4) + 'rad) scaleY(' + (len / G.mh).toFixed(4) + ')';
        setO(el, op);
        P = Q;
      }
    }
    if (lamps) {
      var lo2 = trA * 0.62;
      if (lo2 < 0.008) { if (lamps._o !== 0) setO(lamps, 0); }
      else {
        lamps.style.transform = 'translate3d(' + fmt(cx + R * Math.sin(h) - G.lw / 2) + 'px,' + fmt(s - R * Math.cos(h) - G.lh / 2) + 'px,0) rotate(' + h.toFixed(4) + 'rad)';
        setO(lamps, lo2);
      }
    }
    var nearest = 0, nd = Infinity;
    for (var j = 0; j < G.gates.length; j++) {
      var g = G.gates[j], d = s - g.ay, pitch = g.pitch;
      if (Math.abs(d) < nd) { nd = Math.abs(d); nearest = j; }
      var lit = Math.round(smoother(-0.95 * pitch, -0.08 * pitch, d) * 240) / 240;
      var lift = Math.round(Math.exp(-Math.pow(d / (0.45 * pitch), 2)) * 200) / 200;
      var key = lit + ':' + lift;
      if (g._k !== key) {
        g._k = key;
        var light = (0.26 + 0.66 * lit + 0.08 * lift).toFixed(3);
        g.lp.style.opacity = light; g.lt.style.opacity = light;
        g.lp.style.transform = lift > 0.004 ? 'scale(' + (1 + 0.06 * lift).toFixed(4) + ')' : '';
        g.dm.style.opacity = (0.42 * (1 - lit)).toFixed(3);
        g.capEl.style.opacity = (0.62 + 0.38 * lit).toFixed(3);
        g.lift.style.transform = lift > 0.004 ? 'translate3d(0,' + (-lift * 2).toFixed(2) + 'px,0) scale(' + (1 + 0.035 * lift).toFixed(4) + ')' : '';
      }
      var near = Math.abs(d) < Math.max(1.25 * pitch, 260) || (g._near && Math.abs(d) < 1.6 * pitch);
      if (g._near !== near) { g.el.classList.toggle('near', near); g._near = near; }
    }
    report.nearest = nearest;
    if (count) {
      var last = G.gates[G.gates.length - 1];
      var f0 = last.ay + 0.25 * (G.ey - last.ay), f1 = Math.max(f0 + 8, G.ey - 2);
      var co = smooth(0.35 * G.E, 0.85 * G.E, drawSc) * (1 - smooth(f0, f1, s));
      var ck = co.toFixed(2);
      if (ck !== countKey) { countKey = ck; count.style.opacity = ck; }
      if (nearest !== curN) { curN = nearest; countNum.textContent = String(nearest + 1); }
    }
  }
  var running = false, lastScrollT = 0;
  function frame(t) {
    if (!G) { running = false; return; }
    var target = targetS();
    var dt = lastT ? Math.min(250, t - lastT) : 16;
    lastT = t;
    var sc = window.scrollY;
    var tv = isFinite(prevTarget) ? (target - prevTarget) / Math.max(1, dt) : 0;
    prevTarget = target;
    if (!isFinite(shown)) { shown = target; carV = 0; }
    else {
      var om = 2 / SMOOTH, x = om * dt, ex = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      var ch = shown - target, tmp = (carV + om * ch) * dt;
      carV = (carV - om * tmp) * ex;
      shown = target + (ch + tmp) * ex;
      var lag = shown - target;
      if (lag > G.maxLag || lag < -G.maxLag) { shown = target + clamp(lag, -G.maxLag, G.maxLag); carV = tv; }
      var yTop = G.fTop + shown - sc;
      var lo = G.head + G.ext, hi = window.innerHeight - G.barH - G.ext;
      if (yTop < lo) { shown += lo - yTop; carV = tv; } else if (yTop > hi) { shown -= yTop - hi; carV = tv; }
      var sh2 = clamp(shown, G.sy, G.ey);
      if (sh2 !== shown) { shown = sh2; carV = 0; }
      if (Math.abs(shown - target) < 0.01 && Math.abs(carV) < 0.0005 && Math.abs(tv) < 0.0005) { shown = target; carV = 0; }
      if (Math.abs(shown - target) > report.maxLag) report.maxLag = Math.abs(shown - target);
    }
    spd += (carV - spd) * (1 - Math.exp(-dt / 45));
    if (carV === 0 && Math.abs(spd) < 0.003) spd = 0;
    var sp = Math.abs(spd), k = pathK(G.pts, shown);
    var aT = smooth(0.03, 0.55, Math.max(0, spd));
    trA += (aT - trA) * (1 - Math.exp(-dt / (aT > trA ? 50 : 110)));
    if (aT === 0 && trA < 0.012) trA = 0;
    var bT = smooth(0.35, 1.6, sp) * (0.3 + 0.7 * clamp(k.h1 / 0.009, 0, 1));
    swB += (bT - swB) * (1 - Math.exp(-dt / (bT > swB ? 40 : 90)));
    if (bT === 0 && swB < 0.01) swB = 0;
    var rT = clamp(sp * sp * k.x2 / 0.006, -1, 1);
    roll += (rT - roll) * (1 - Math.exp(-dt / 80));
    if (Math.abs(rT) < 0.003 && Math.abs(roll) < 0.003) roll = 0;
    entry(sc); drawSc = sc;
    var key = shown.toFixed(2) + '|' + trA.toFixed(3) + '|' + swB.toFixed(3) + '|' + roll.toFixed(3) + '|' + spd.toFixed(3);
    if (key !== lastKey) { lastKey = key; draw(shown); }
    report.s = shown; report.target = target; report.v = spd; report.sc = sc; report.trail = trA; report.swish = swB; report.roll = roll;
    var settled = shown === target && carV === 0 && spd === 0 && trA === 0 && swB === 0 && roll === 0 && t - lastScrollT > 400;
    if (settled) { running = false; lastT = 0; prevTarget = NaN; report.idle = true; return; }
    report.idle = false;
    requestAnimationFrame(frame);
  }
  function wake() {
    lastScrollT = performance.now();
    if (!running && G) { running = true; requestAnimationFrame(frame); }
  }
  var builds = [];
  function rebuild() {
    countKey = ''; curN = -1;
    var now = performance.now();
    builds = builds.filter(function (b) { return now - b < 1000; });
    if (builds.length >= 4) { setTimeout(rebuild, 300); return; }
    builds.push(now);
    try { build(); lastKey = ''; lastEntry = ''; shown = NaN; wake(); } catch (e) { fail(e); }
  }
  var lastW = -1, lastH = -1, pending = 0;
  function onResize() {
    if (pending) return;
    pending = requestAnimationFrame(function () {
      pending = 0;
      if (!root.classList.contains('sl-live')) return;
      var w = floor.clientWidth, h = floor.offsetHeight;
      if (w !== lastW || Math.abs(h - lastH) > 1) { lastW = w; lastH = h; rebuild(); }
      else if (G) { try { measureScroll(); wake(); } catch (e) { fail(e); } }
    });
  }

  function start() {
    try {
      ghosts.forEach(function (gh) {
        var im = gh.querySelector('img');
        if (im && !im.getAttribute('src') && im.getAttribute('data-src')) im.setAttribute('src', im.getAttribute('data-src'));
      });
      build();
      lastW = floor.clientWidth; lastH = floor.offsetHeight;
      drawSc = window.scrollY; shown = targetS(); entry(drawSc); draw(shown);
      root.classList.add('sl-ready');
      report.mode = 'live';
      wake();
      window.addEventListener('scroll', wake, { passive: true });
      window.addEventListener('resize', onResize, { passive: true });
      if (window.ResizeObserver) new ResizeObserver(onResize).observe(document.body);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { onResize(); });
      window.addEventListener('load', function () { lastW = -1; onResize(); });
      window.addEventListener('pageshow', function (e) { if (e.persisted) { lastW = -1; onResize(); } });
      var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      var onPref = function () { if (mq.matches) { G = null; fail('reduced motion switched on'); } };
      if (mq.addEventListener) mq.addEventListener('change', onPref); else if (mq.addListener) mq.addListener(onPref);
    } catch (e) { fail(e); }
  }
  var tries = 0;
  (function waitCss() {
    if (getComputedStyle(root).getPropertyValue('--sl-css').trim()) { start(); return; }
    if (++tries > 300) { fail('stylesheet missing'); return; }
    requestAnimationFrame(waitCss);
  })();
  window.__slalom.frame = function () { return { s: shown, target: G ? targetS() : null, sc: window.scrollY, nearest: report.nearest, t: report.t }; };
})();
