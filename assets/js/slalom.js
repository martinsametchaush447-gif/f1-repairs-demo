(function () {
  'use strict';
  var root = document.documentElement;
  window.F1SL = 1;
  var report = window.__slalom = { builds: 0, violations: [], minPart: Infinity, minCap: Infinity, edgeMin: Infinity, maxLag: 0, mode: 'static' };
  var bar = document.querySelector('.home .quick-bar');
  var quoteEl = document.getElementById('contact');
  if (bar && quoteEl && window.IntersectionObserver) {
    new IntersectionObserver(function (es) {
      es.forEach(function (e) { bar.classList.toggle('q-hide', e.intersectionRatio > 0.55 && window.innerWidth < 900); });
    }, { threshold: [0, 0.55, 1] }).observe(quoteEl);
  }

  if (!root.classList.contains('sl-live')) return;

  var stage = document.querySelector('.sl');
  var plane = document.querySelector('.sl-plane');
  var floor = document.querySelector('.sl-floor');
  var head = document.querySelector('.sl-head');
  var heroIn = head && head.querySelector('.hero-in');
  var heroCta = head && head.querySelector('.hero-cta');
  var studio = document.querySelector('.sl-studio');
  var mast = document.querySelector('.home-mast');
  var count = document.querySelector('.sl-count'), countNum = count && count.querySelector('b'), countKey = '', curN = -1;
  if (!stage || !plane || !floor) { fail('markup'); return; }
  var gateEls = Array.prototype.slice.call(floor.querySelectorAll('.gate'));
  var car = floor.querySelector('.car');
  var shade = floor.querySelector('.car-shadow');
  var dots = Array.prototype.slice.call(floor.querySelectorAll('.trail i'));
  var bayEl = floor.querySelector('.sl-bay');
  var probeS = document.querySelector('.sl-probe-s');
  var probeL = document.querySelector('.sl-probe-l');

  var TAU = 50, FLOOR_RATE = 0.4;
  var G = null;
  var shown = NaN, lastT = 0, velS = 0, prevShown = NaN, lastKey = '', lastEntry = '', heroGone = false, atHero = null;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function fmt(v) { return Math.round(v * 100) / 100; }
  function fail(e) {
    root.classList.remove('sl-live', 'sl-ready');
    report.error = String(e && e.stack || e); report.mode = 'static';
    try {
      [car, shade, plane, studio, heroIn, bayEl, count].concat(dots || []).forEach(function (el) { if (el) el.removeAttribute('style'); });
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
          shW: shade.offsetWidth, shH: shade.offsetHeight, desk: desk };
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
    G.ya0 = clamp(G.fTop + g0.ay, headH + ext, headH + vis - ext);
    G.yaMid = Math.min(G.ya0, headH + vis * (G.desk ? 0.44 : 0.40));
    G.D = G.ya0 - G.yaMid;
    G.E = Math.max(2 * G.D, vis * (G.desk ? 0.32 : 0.40));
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
    report.entry = { ya0: Math.round(G.ya0), yaMid: Math.round(G.yaMid), E: Math.round(G.E), vis: Math.round(vis) };
    lastKey = ''; lastEntry = '';
  }
  function vw() { return document.documentElement.clientWidth; }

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
    var key = Math.round(t * 400);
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
      var o = 1 - smooth(0.28, 0.96, t);
      heroIn.style.opacity = o.toFixed(3);
      heroIn.style.transform = o < 1 ? 'translate3d(0,' + fmt(-22 * smooth(0.2, 1, t)) + 'px,0)' : '';
      var gone = o < 0.02;
      if (gone !== heroGone) { heroGone = gone; head.classList.toggle('gone', gone); }
      var at = o > 0.5 && (G.ctaBottom || 0) - sc > G.head;
      if (mast && at !== atHero) { atHero = at; mast.classList.toggle('at-hero', at); }
    }
    report.t = t;
  }

  function draw(s) {
    var pts = G.pts, pt = pathAt(pts, s);
    var cx = pt.x, cy = s, h = pt.h;
    report.car = [cx, cy, h];
    car.style.transform = 'translate3d(' + fmt(cx - G.carW / 2) + 'px,' + fmt(cy - G.carH / 2) + 'px,0) rotate(' + h.toFixed(4) + 'rad)';
    var ox = G.carW * 0.06, oy = G.carW * 0.14;
    shade.style.transform = 'translate3d(' + fmt(cx - G.shW / 2 + ox) + 'px,' + fmt(cy - G.shH / 2 + oy) + 'px,0) rotate(' + h.toFixed(4) + 'rad)';
    var strength = clamp((velS - 0.15) / 1.6, 0, 1);
    var half = dots.length / 2, lat = G.hw * 0.56, step = G.carH * 0.055;
    for (var i = 0; i < dots.length; i++) {
      var kk = i % half, sideSign = i < half ? -1 : 1;
      var op = strength * Math.pow(1 - kk / half, 2) * 0.4;
      var el = dots[i];
      if (op < 0.01) { if (el._o !== 0) { el.style.opacity = '0'; el._o = 0; } continue; }
      var yy = s - G.hl * 0.93 - kk * step;
      var p2 = pathAt(pts, yy), c = Math.cos(p2.h), sn = Math.sin(p2.h);
      el.style.transform = 'translate3d(' + fmt(p2.x + sideSign * lat * c - 3) + 'px,' + fmt(yy + sideSign * lat * sn - 8) + 'px,0) rotate(' + p2.h.toFixed(3) + 'rad) scaleY(' + (1 + 0.5 * strength).toFixed(2) + ')';
      el.style.opacity = op.toFixed(3); el._o = op;
    }
    var nearest = 0, nd = Infinity;
    for (var j = 0; j < G.gates.length; j++) {
      var g = G.gates[j], d = s - g.ay, pitch = g.pitch;
      if (Math.abs(d) < nd) { nd = Math.abs(d); nearest = j; }
      var lit = Math.round(smooth(-0.95 * pitch, -0.08 * pitch, d) * 240) / 240;
      var lift = Math.round(Math.exp(-Math.pow(d / (0.45 * pitch), 2)) * 200) / 200;
      var key = lit + ':' + lift;
      if (g._k !== key) {
        g._k = key;
        var light = (0.26 + 0.74 * lit).toFixed(3);
        g.lp.style.opacity = light; g.lt.style.opacity = light;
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
      var co = smooth(0.35 * G.E, 0.85 * G.E, window.scrollY) * (1 - smooth(f0, f1, s));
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
    if (!isFinite(shown)) shown = target;
    else {
      var lag = shown - target;
      lag *= Math.exp(-dt / TAU);
      var stepMin = FLOOR_RATE * dt;
      lag = Math.abs(lag) <= stepMin ? 0 : lag - (lag > 0 ? stepMin : -stepMin);
      lag = clamp(lag, -G.maxLag, G.maxLag);
      shown = target + lag;
      var yTop = G.fTop + shown - sc;
      var lo = G.head + G.ext, hi = window.innerHeight - G.barH - G.ext;
      if (yTop < lo) shown += lo - yTop; else if (yTop > hi) shown -= yTop - hi;
      shown = clamp(shown, G.sy, G.ey);
      if (Math.abs(shown - target) > report.maxLag) report.maxLag = Math.abs(shown - target);
    }
    var v = isFinite(prevShown) ? (shown - prevShown) / Math.max(1, dt) : 0;
    prevShown = shown;
    velS += (v - velS) * (1 - Math.exp(-dt / 90));
    if (Math.abs(velS) < 0.002) velS = 0;
    entry(sc);
    var key = shown.toFixed(2) + '|' + velS.toFixed(3);
    if (key !== lastKey) { lastKey = key; draw(shown); }
    report.s = shown; report.target = target; report.v = velS; report.sc = sc;
    var settled = Math.abs(shown - target) < 0.01 && velS === 0 && t - lastScrollT > 400;
    if (settled) { running = false; lastT = 0; report.idle = true; return; }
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
      build();
      lastW = floor.clientWidth; lastH = floor.offsetHeight;
      shown = targetS(); entry(window.scrollY); draw(shown);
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
