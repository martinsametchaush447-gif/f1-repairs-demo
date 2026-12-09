/* F1 Repairs, draft B "Studio weave".
   One pinned studio stage. The service parts stand in a staggered column that recedes in perspective; the camera glides
   forward with the scroll and the car threads a line between the parts.
   - Every frame is a pure function of the scroll position: no queued animations, so flicks and reversals cannot glitch.
   - The car's line is computed from the part positions and sizes (gates beside each part, crossings timed so the car is
     clear of the part behind and the part ahead on screen). A per-frame check pushes the car clear if anything ever
     overlapped (counted in window.__weave.nudges; the tests expect 0).
   - transform and opacity only; one rAF loop while the stage is on screen. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (!/(^|\s)live(\s|$)/.test(root.className)) return;

  var weave = document.getElementById('weave');
  var stage = weave.querySelector('.stage');
  var items = Array.prototype.slice.call(weave.querySelectorAll('.part'));
  var carEl = stage.querySelector('.car');
  var shadowEl = stage.querySelector('.carshadow');
  var heroEl = stage.querySelector('.hero');
  var dimEl = stage.querySelector('.dim');
  var capsEl = stage.querySelector('.caps');
  var callbar = document.querySelector('.callbar');
  var N = items.length;

  /* ---------- the world (unit: one service picture) ---------- */
  var PADW = 1.3;                     // padded picture (with its faded light pool) / the original picture
  var PHI = 55 * Math.PI / 180;       // camera pitch below the horizon
  var R = 1.9;                        // camera distance to the car (close: strong, studio-lens perspective)
  var SN = Math.sin(PHI), CS = Math.cos(PHI);
  var G_MAIN = 0.26, G_SHOP = 0.21;   // the car's swing either side of the centre line (gentler on the quick seven)
  var CAR_W = 0.29;                   // car width with mirrors
  var CAR_L = CAR_W * 693 / 319;      // visible sprite length / width
  var GAP = 0.07;                     // clearance beside a part
  var FOOT = 0.12;                    // a part's footprint in depth
  var MARGIN = 0.04;
  var TAN_MAX = Math.tan(25 * Math.PI / 180);   // smootherstep crossings: steepest heading ~25 degrees
  var PAN = 0;                        // camera stays on the centre line (a pan would push the lit part outwards)
  var SPR_VW = 319 / 384, SPR_AR = 737 / 384;

  var BOX = [], S = [], SIDE = [], PX = [], GATE = [], OBJL = [], OBJR = [], OBJH = [], HOUT = [], Z = [], CROSS = [], GK = [];
  items.forEach(function (li, k) {
    BOX[k] = li.getAttribute('data-box').split(',').map(Number);
    S[k] = k < 4 ? 1 : 0.9;          // the four main services stand a little larger
    SIDE[k] = k % 2 === 0 ? -1 : 1;   // staggered: left, right, left ...
    var size = PADW * S[k];
    OBJL[k] = BOX[k][0] * size; OBJR[k] = BOX[k][1] * size; OBJH[k] = (BOX[k][3] - BOX[k][2]) * size;
    var inner = SIDE[k] < 0 ? OBJR[k] : -OBJL[k];
    GK[k] = k < 4 ? G_MAIN : G_SHOP;
    PX[k] = SIDE[k] * (inner + GAP + CAR_W / 2 - GK[k]); // place the part so its inner edge is GAP from the car's gate
    GATE[k] = -SIDE[k] * GK[k];                         // the car passes on the inner side of each part
  });

  // floor point d units ahead of the car: screen offset (in U) and scale (px per unit / U)
  function floorY(d) { return -R * d * SN / (R + d * CS); }
  function floorS(d) { return R / (R + d * CS); }

  var H_IN = FOOT + CAR_L / 2 + MARGIN;  // the car's nose must stay short of the next part's footprint
  function hOut(k) {                      // how far past part k the car's tail is above the part's top on screen
    var yTail = floorY(-CAR_L / 2), lo = 0, hi = 0.95 * R / CS;
    for (var i = 0; i < 40; i++) {
      var mid = (lo + hi) / 2, top = floorY(-mid) - OBJH[k] * floorS(-mid);
      if (yTail < top - 0.016) hi = mid; else lo = mid;
    }
    return hi + MARGIN;
  }
  Z[0] = 0;
  for (var k0 = 0; k0 < N; k0++) {
    HOUT[k0] = hOut(k0);
    CROSS[k0] = 1.875 * Math.abs((k0 + 1 < N ? GATE[k0 + 1] : 0) - GATE[k0]) / TAN_MAX;
    if (k0 + 1 < N) Z[k0 + 1] = Z[k0] + HOUT[k0] + CROSS[k0] + H_IN;
  }

  function s5(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * t * (t * (6 * t - 15) + 10); }
  function ds5(t) { return t <= 0 || t >= 1 ? 0 : 30 * t * t * (t - 1) * (t - 1); }
  function sm(a, b, x) { var t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function mix(a, b, t) { return a + (b - a) * t; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // the car's lateral line as a function of its distance z: hold the gate beside a part, cross once clear of it
  function carAt(z) {
    if (z < Z[0]) return [GATE[0], 0];
    var k = N - 1;
    for (var i = 0; i < N - 1; i++) if (z < Z[i + 1]) { k = i; break; }
    var x0 = GATE[k], x1 = k < N - 1 ? GATE[k + 1] : 0, t = (z - Z[k] - HOUT[k]) / CROSS[k];
    return [x0 + (x1 - x0) * s5(t), (x1 - x0) * ds5(t) / CROSS[k]];
  }
  function uOf(z) {                       // continuous part index: u = k when the car is alongside part k
    if (z <= Z[0]) return (z - Z[0]) / (Z[1] - Z[0]);
    for (var i = 0; i < N - 1; i++) if (z < Z[i + 1]) return i + (z - Z[i]) / (Z[i + 1] - Z[i]);
    return N - 1 + (z - Z[N - 1]) / (Z[N - 1] - Z[N - 2]);
  }

  // monotone cubic (Fritsch-Carlson): scroll progress -> distance, C1 so the car never jerks between beats
  function mono(xs, ys) {
    var n = xs.length, dx = [], m = [], c = [];
    for (var i = 0; i < n - 1; i++) { dx[i] = xs[i + 1] - xs[i]; m[i] = (ys[i + 1] - ys[i]) / dx[i]; }
    c[0] = m[0]; c[n - 1] = m[n - 2];
    for (i = 1; i < n - 1; i++) {
      if (m[i - 1] * m[i] <= 0) c[i] = 0;
      else { var w = dx[i - 1] + dx[i]; c[i] = 3 * w / ((w + dx[i]) / m[i - 1] + (w + dx[i - 1]) / m[i]); }
    }
    return function (x) {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      var j = 0; while (x > xs[j + 1]) j++;
      var h = dx[j], t = (x - xs[j]) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[j] + (t3 - 2 * t2 + t) * h * c[j] + (-2 * t3 + 3 * t2) * ys[j + 1] + (t3 - t2) * h * c[j + 1];
    };
  }

  /* ---------- timeline (fractions of the pinned scroll) ---------- */
  var P_PART = [];
  (function () {
    var p = 0.16;
    for (var k = 0; k < N; k++) { P_PART[k] = p; p += k < 3 ? 0.105 : 0.054; } // main 4 slow, the other 7 quicker
  })();

  /* ---------- captions (built from the list so the words live in one place) ---------- */
  var chevron = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';
  var caps = items.map(function (li) {
    var a = document.createElement('a');
    a.className = 'cap';
    a.href = li.querySelector('a').href;
    a.tabIndex = -1;
    a.innerHTML = '<span class="cap-txt"><span class="cap-grp"></span><span class="cap-nm"></span><span class="cap-ln"></span></span><span class="cap-go">' + chevron + '</span>';
    a.querySelector('.cap-grp').textContent = li.querySelector('.grp').textContent;
    a.querySelector('.cap-nm').textContent = li.querySelector('.nm').textContent;
    a.querySelector('.cap-ln').textContent = li.querySelector('.ln').textContent;
    capsEl.appendChild(a);
    return a;
  });
  var softs = items.map(function (li) { return li.querySelector('.soft'); });
  var sharps = items.map(function (li) { return li.querySelector('.sharp'); });
  softs.forEach(function (img) { img.src = img.getAttribute('data-src'); });
  items.forEach(function (li, k) { li.style.zIndex = String(40 - k); });  // farther parts are always behind nearer ones

  /* ---------- layout (on resize only) ---------- */
  var L = {}, mapZ = null, lastY = -1, dirty = true;
  function layout() {
    var Wv = stage.clientWidth, Hv = stage.clientHeight;
    var wide = Wv >= 900, U, cx, carY;
    if (wide) {
      U = Math.min(0.29 * Hv, Wv * 0.4 / 1.02); cx = Wv * 0.6; carY = Hv * 0.7;
    } else {
      U = Math.min((Wv / 2 - 10) / 1.02, 0.235 * Hv); cx = Wv / 2;
      var barH = callbar ? callbar.offsetHeight : 64;
      carY = Math.min(Hv * 0.6, Hv - barH - 150 - 12 - CAR_L / 2 * U);
    }
    var B = PADW * U;
    stage.style.setProperty('--B', B.toFixed(2) + 'px');
    stage.style.setProperty('--cx', (cx / Wv * 100).toFixed(2) + '%');
    stage.style.setProperty('--cy', (carY / Hv * 100).toFixed(2) + '%');
    var cw = CAR_W * U / SPR_VW, ch = cw * SPR_AR;
    carEl.style.width = cw.toFixed(2) + 'px'; carEl.style.height = ch.toFixed(2) + 'px';
    var sw = cw * 4 / 0.82, sh = ch * 1.8 / 0.82;   // the live site's shadow box, relative to the sprite
    shadowEl.style.width = sw.toFixed(2) + 'px'; shadowEl.style.height = sh.toFixed(2) + 'px';
    var T = Math.max(1, weave.offsetHeight - Hv);
    var top = weave.getBoundingClientRect().top + window.pageYOffset;

    // start: part 0 as far ahead as possible without sitting under the headline
    var hr = { x0: heroEl.offsetLeft, y0: heroEl.offsetTop, x1: heroEl.offsetLeft + heroEl.offsetWidth, y1: heroEl.offsetTop + heroEl.offsetHeight };
    var d0 = -1;
    for (var d = 2.7; d >= 1.0; d -= 0.05) {
      var sc = U * floorS(d), X = cx + sc * (PX[0] - PAN * GATE[0]), Y = carY + U * floorY(d);
      var bx0 = X + OBJL[0] * sc, bx1 = X + OBJR[0] * sc, by0 = Y - OBJH[0] * sc;
      if (bx1 < hr.x0 - 12 || bx0 > hr.x1 + 12 || by0 > hr.y1 + 14 || Y < hr.y0 - 12) { d0 = d; break; }
    }
    var clear = d0 > 0;          // short screens: part 0 waits in the dark until the headline has gone
    if (!clear) d0 = 1.6;
    var zS = Z[0] - d0;
    var xs = [0, 0.08], ys = [zS, mix(zS, Z[0], 0.42)];
    for (var k = 0; k < N; k++) { xs.push(P_PART[k]); ys.push(Z[k]); }
    xs.push(1); ys.push(Z[N - 1] + 1.4 * (Z[N - 1] - Z[N - 2]));
    mapZ = mono(xs, ys);
    L = { W: Wv, H: Hv, U: U, cx: cx, carY: carY, B: B, cw: cw, ch: ch, sw: sw, sh: sh, T: T, top: top, d0: d0, clear: clear, wide: wide, xs: xs };
    dirty = true;
  }

  /* ---------- per-frame state ---------- */
  var vis = [], near = [], hit = [], capOn = -1, cache = new Map(), nudges = 0, frameOut = null;
  function set(el, prop, val) {
    var key = el; var c = cache.get(key); if (!c) { c = {}; cache.set(key, c); }
    if (c[prop] !== val) { c[prop] = val; el.style[prop] = val; }
  }
  function fx(v) { return Math.round(v * 100) / 100; }

  function obb(c) {
    var ux = Math.sin(c.a), uy = -Math.cos(c.a), vx = Math.cos(c.a), vy = Math.sin(c.a), out = [];
    [[1, 1], [1, -1], [-1, -1], [-1, 1]].forEach(function (q) {
      out.push([c.x + ux * c.l / 2 * q[0] + vx * c.w / 2 * q[1], c.y + uy * c.l / 2 * q[0] + vy * c.w / 2 * q[1]]);
    });
    return out;
  }
  function sep(c, b) {    // separating-axis gap (px) between the car box and a part's object box; > 0 means clear
    var pts = obb(c), bp = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
    var axes = [[1, 0], [0, 1], [Math.sin(c.a), -Math.cos(c.a)], [Math.cos(c.a), Math.sin(c.a)]], best = -1e9;
    axes.forEach(function (ax) {
      var a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      pts.forEach(function (p) { var v = p[0] * ax[0] + p[1] * ax[1]; a0 = Math.min(a0, v); a1 = Math.max(a1, v); });
      bp.forEach(function (p) { var v = p[0] * ax[0] + p[1] * ax[1]; b0 = Math.min(b0, v); b1 = Math.max(b1, v); });
      best = Math.max(best, Math.max(b0 - a1, a0 - b1));
    });
    return best;
  }

  function render() {
    var y = window.pageYOffset;
    if (!dirty && y === lastY) return;
    dirty = false; lastY = y;
    var p = clamp((y - L.top) / L.T, 0, 1);
    var z = mapZ(p), u = uOf(z);
    var ca = carAt(z), x = ca[0], th = Math.atan(ca[1]);
    var camX = PAN * x, U = L.U, cx = L.cx, carY = L.carY;
    function sx(xw, d) { return cx + U * R * (xw - camX) / (R + d * CS); }

    // car: project nose and tail, so heading and foreshortening come from the real line
    var hx = Math.sin(th) * CAR_L / 2, hz = Math.cos(th) * CAR_L / 2;
    var nX = sx(x + hx, hz), nY = carY + U * floorY(hz), tX = sx(x - hx, -hz), tY = carY + U * floorY(-hz);
    var car = { x: (nX + tX) / 2, y: (nY + tY) / 2, l: Math.hypot(nX - tX, nY - tY), w: CAR_W * U, a: Math.atan2(nX - tX, -(nY - tY)) };

    // parts
    var t = L.clear ? sm(0.02, 0.15, p) : sm(0.05, 0.15, p), far = mix(L.clear ? L.d0 + 1.15 : 0, 14.5, t), fw = mix(1.4, 7.5, t);
    var fadeY0 = carY + 0.42 * (L.H - carY), fadeY1 = L.H * 1.08;   // passing parts dissolve before the bottom edge
    var boxes = [];
    for (var k = 0; k < N; k++) {
      var li = items[k], d = Z[k] - z;
      var op = (d > -1.7 && d < 16) ? (1 - sm(far - fw, far, d)) * sm(-1.6, -0.8, d) : 0;
      if (op < 0.004) {
        if (vis[k] !== false) { set(li, 'opacity', '0'); vis[k] = false; }
        if (hit[k]) { li.classList.remove('hit'); hit[k] = false; }
        var nr0 = Math.abs(u - k) < 2.6;
        if (near[k] !== nr0) { li.classList.toggle('near', nr0); near[k] = nr0; }
        continue;
      }
      vis[k] = true;
      var sc = U * R / (R + d * CS), X = cx + sc * (PX[k] - camX), Y = carY + U * floorY(d);
      var size = PADW * S[k] * sc;
      if (d < 0) op *= 1 - sm(fadeY0, fadeY1, Y);
      set(li, 'transform', 'translate3d(' + fx(X - size / 2) + 'px,' + fx(Y - BOX[k][3] * size) + 'px,0) scale(' + (size / L.B).toFixed(4) + ')');
      set(li, 'opacity', op.toFixed(3));
      var f = u < k ? 1 - sm(0.12, 0.85, k - u) : 1 - sm(0.15, 0.6, u - k); // sharpens as the car closes in
      set(sharps[k], 'opacity', f.toFixed(3));
      var nr = Math.abs(u - k) < 2.6;
      if (near[k] !== nr) { li.classList.toggle('near', nr); near[k] = nr; }
      var h = op > 0.5 && sc >= 0.35 * U;   // far, small parts are not tap targets
      if (hit[k] !== h) { li.classList.toggle('hit', h); hit[k] = h; }
      if (op > 0.02) boxes.push({ k: k, x0: X + OBJL[k] * sc, x1: X + OBJR[k] * sc, y0: Y - OBJH[k] * sc, y1: Y, op: op, lit: Math.abs(u - k) < 0.35 });
    }

    // safety net: never let the car overlap a part or leave the frame (expected to stay idle)
    var worst = 1e9;
    for (var i = 0; i < boxes.length; i++) {
      var g = sep(car, boxes[i]);
      if (g < 2) { var cxp = (boxes[i].x0 + boxes[i].x1) / 2; car.x += (car.x >= cxp ? 1 : -1) * (2 - g); nudges++; g = sep(car, boxes[i]); }
      worst = Math.min(worst, g);
    }
    var pts = obb(car), minX = 1e9, maxX = -1e9;
    pts.forEach(function (q) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); });
    if (minX < 6) { car.x += 6 - minX; nudges++; }
    if (maxX > L.W - 6) { car.x -= maxX - (L.W - 6); nudges++; }

    var fs = car.l / (CAR_L * U);
    set(carEl, 'transform', 'translate3d(' + fx(car.x - L.cw / 2) + 'px,' + fx(car.y - L.ch / 2) + 'px,0) rotate(' + (car.a + Math.PI).toFixed(4) + 'rad) scale(1,' + fs.toFixed(4) + ')');
    set(shadowEl, 'transform', 'translate3d(' + fx(car.x - L.sw / 2) + 'px,' + fx(car.y - L.sh / 2) + 'px,0) rotate(' + car.a.toFixed(4) + 'rad) scale(1,' + fs.toFixed(4) + ')');

    // headline leaves first; captions follow the part the car is weaving round
    var heroT = sm(0, 0.08, p);
    set(heroEl, 'opacity', (1 - heroT).toFixed(3));
    set(heroEl, 'transform', 'translate3d(0,' + fx(-30 * heroT) + 'px,0)');
    set(heroEl, 'visibility', heroT > 0.995 ? 'hidden' : 'visible');
    var gateIn = sm(0.03, 0.1, p), on = -1, best = 0;
    for (k = 0; k < N; k++) {
      var du = u - k, a = Math.abs(du), o = a < 0.5 ? (1 - sm(0.34, 0.5, a)) * gateIn : 0;
      set(caps[k], 'opacity', o.toFixed(3));
      if (o > 0) set(caps[k], 'transform', 'translate3d(0,' + fx(-26 * du) + 'px,0)');
      if (o > 0.5 && o > best) { best = o; on = k; }
    }
    if (on !== capOn) {
      if (capOn >= 0) caps[capOn].classList.remove('on');
      if (on >= 0) caps[on].classList.add('on');
      capOn = on;
    }
    set(dimEl, 'opacity', (0.5 * sm(0.9, 1, p)).toFixed(3));
    var litEdge = 1e9; boxes.forEach(function (b) { if (b.lit) litEdge = Math.min(litEdge, b.x0, L.W - b.x1); });
    frameOut = { p: p, u: u, z: z, car: car, boxes: boxes, worst: worst, minX: minX, maxX: maxX, W: L.W, H: L.H, cap: on, litEdge: litEdge };
  }

  /* ---------- one rAF loop, only while the stage is on screen ---------- */
  var running = false, onScreen = true, raf = 0;
  function loop() { render(); raf = running ? requestAnimationFrame(loop) : 0; }
  function start() { if (!running) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  new IntersectionObserver(function (es) {
    onScreen = es[es.length - 1].isIntersecting;
    if (onScreen) start(); else { dirty = true; render(); stop(); }
  }, { rootMargin: '100px 0px' }).observe(weave);

  function relayout() { layout(); render(); }
  new ResizeObserver(relayout).observe(stage);
  window.addEventListener('resize', relayout);
  window.addEventListener('load', relayout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout);

  // keyboard: focusing a part moves the camera to it
  weave.addEventListener('focusin', function (e) {
    var li = e.target.closest ? e.target.closest('.part') : null;
    if (!li) return;
    var k = items.indexOf(li);
    var target = Math.round(L.top + P_PART[k] * L.T);
    requestAnimationFrame(function () { window.scrollTo(0, target); });
  });

  // motion preference switched on while the page is open: drop to the static layout
  var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  function onPref() {
    if (!mq.matches) return;
    stop();
    root.className = root.className.replace(/(^|\s)live(?=\s|$)/g, ' ');
    [heroEl, carEl, shadowEl, dimEl].concat(items, sharps, caps).forEach(function (el) { el.removeAttribute('style'); });
    stage.removeAttribute('style');
  }
  if (mq.addEventListener) mq.addEventListener('change', onPref); else if (mq.addListener) mq.addListener(onPref);

  layout(); render(); start();

  // test hooks (read-only)
  window.__weave = {
    frame: function () { dirty = true; render(); return frameOut; },
    layout: function () { return L; },
    stations: function () { return P_PART.map(function (pp) { return Math.round(L.top + pp * L.T); }); },
    world: function () { return { Z: Z, HOUT: HOUT, PX: PX, GATE: GATE, CROSS: CROSS, H_IN: H_IN }; },
    get nudges() { return nudges; }
  };
})();
