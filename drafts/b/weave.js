/* F1 Repairs, draft B "Studio weave" (R1, 9 Dec 2026).
   One pinned studio stage. The service parts stand on alternate sides of the centre line and recede in perspective;
   the camera glides forward with the scroll and the car slaloms between them, swinging wide to the far side of each part.
   - The first screen: the car already beside the first part (sharp and near), the headline above it.
   - Every frame of the scene is a pure function of the scroll position: no queued animations, so flicks and reversals
     cannot glitch. The only timed motion is the caption swap (one caption at rest, the part nearest the car).
   - The car's line is computed from the part positions and sizes; a per-frame check pushes the car clear if anything
     ever overlapped (counted in window.__weave.nudges; the tests expect 0, with 16 px+ to parts and 24 px+ to edges).
   - The pin ends a short tail after the last part, so the quote card follows straight on.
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
  var G_MAIN = 0.56, G_SHOP = 0.52;   // the car's swing either side of the centre line: a full slalom across the stage
  var INNER_E = 0.06;                 // each part reaches just past the centre line toward the side the car passes on
  var CAR_W = 0.29;                   // car width with mirrors
  var CAR_L = CAR_W * 693 / 319;      // visible sprite length / width
  var MARGIN = 0.09;                  // extra depth after a passed part's top has cleared the car's tail
  var SCREEN_M = 0.115;               // on-screen margin (units of U) between the car's tail and a passed part's top
  var TAN_MAX = Math.tan(26 * Math.PI / 180);   // the slalom's steepest heading: a clear steer, never a dart
  var Z_K = 3.7;                      // part spacing / HOUT (see below)
  var PAN = 0;                        // camera stays on the centre line, so the car's swing reads at full width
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
    // The part stands on its own side of the centre line (its inner edge just past it); the car swings wide to the
    // other side. A passed part grows as it nears the camera, so its inner edge must start near the centre line: that
    // keeps the gap from closing while the part slides past the car.
    PX[k] = SIDE[k] * (inner - INNER_E);
    GATE[k] = -SIDE[k] * GK[k];                         // left part: the car passes on its right, and so on
  });

  // floor point d units ahead of the car: screen offset (in U) and scale (px per unit / U)
  function floorY(d) { return -R * d * SN / (R + d * CS); }
  function floorS(d) { return R / (R + d * CS); }

  function hOut(k) {                      // how far past part k the car's tail is above the part's top on screen
    var yTail = floorY(-CAR_L / 2), lo = 0, hi = 0.95 * R / CS;
    for (var i = 0; i < 40; i++) {
      var mid = (lo + hi) / 2, top = floorY(-mid) - OBJH[k] * floorS(-mid);
      if (yTail < top - SCREEN_M) hi = mid; else lo = mid;
    }
    return hi + MARGIN;
  }
  // Spacing between parts: long enough that, on the slalom below, the car is still well out on its own side while a
  // passed part's top is level with the car's tail (HOUT), and never so short that the steer gets steeper than ~26 deg.
  Z[0] = 0;
  for (var k0 = 0; k0 < N; k0++) {
    HOUT[k0] = hOut(k0);
    var dG = Math.abs((k0 + 1 < N ? GATE[k0 + 1] : 0) - GATE[k0]);
    CROSS[k0] = Math.max(Z_K * HOUT[k0], Math.PI * dG / (2 * TAN_MAX));
    if (k0 + 1 < N) Z[k0 + 1] = Z[k0] + CROSS[k0];
  }

  function sm(a, b, x) { var t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function mix(a, b, t) { return a + (b - a) * t; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // the car's lateral line as a function of its distance z: a slalom. Half a cosine wave from one part's side to the
  // other's, so the car is at its widest exactly beside each part and always steering in between (no straight holds,
  // and half the peak sideways speed of a hold-then-dart line). After the last part it drifts back toward the centre.
  function carAt(z) {
    if (z <= Z[0]) return [GATE[0], 0];
    var k = N - 1;
    for (var i = 0; i < N - 1; i++) if (z < Z[i + 1]) { k = i; break; }
    var gl = k < N - 1 ? Z[k + 1] - Z[k] : CROSS[N - 2], t = clamp((z - Z[k]) / gl, 0, 1);
    var x0 = GATE[k], x1 = k < N - 1 ? GATE[k + 1] : 0;
    return [x0 + (x1 - x0) * (1 - Math.cos(Math.PI * t)) / 2, t >= 1 ? 0 : (x1 - x0) * Math.PI * Math.sin(Math.PI * t) / (2 * gl)];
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

  /* ---------- timeline (fractions of the pinned scroll) ----------
     The car starts beside the first part (p = 0), the four main services get longer gaps, the quick seven shorter ones,
     and the pin ends a short tail after the last part, so the quote card follows straight on. */
  var P_PART = [], W_MAIN = 1.55, W_SHOP = 1, W_TAIL = 0.5;
  (function () {
    var tot = 3 * W_MAIN + (N - 4) * W_SHOP + W_TAIL, p = 0;
    for (var k = 0; k < N; k++) { P_PART[k] = p; p += (k < 3 ? W_MAIN : W_SHOP) / tot; }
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
    var wide = Wv >= 900, U, cx, carY, capH = 0;
    caps.forEach(function (c) { capH = Math.max(capH, c.offsetHeight); });
    if (wide) {
      U = Math.min(0.29 * Hv, Wv * 0.4 / 1.02); cx = Wv * 0.62; carY = Hv * 0.66;
    } else {
      // phones: as big as the width allows while the car's widest swing keeps 24 px+ from the edges
      U = Math.min(Wv * 0.5, 0.24 * Hv);
      cx = Wv / 2;
      var barH = callbar ? callbar.offsetHeight : 64;
      carY = Math.min(Hv * 0.6, Hv - barH - Math.max(capH, 120) - 22 - CAR_L / 2 * U);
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

    // start: the car beside part 0 (sharp, lit, near). On short screens where the part would sit under the headline,
    // start a little past it instead, so the part sits lower; never further ahead (that would push it up under the words).
    var hr = { x0: heroEl.offsetLeft, y0: heroEl.offsetTop, x1: heroEl.offsetLeft + heroEl.offsetWidth, y1: heroEl.offsetTop + heroEl.offsetHeight };
    var d0 = 0;
    for (var d = 0; d >= -0.9; d -= 0.05) {
      var sc = U * floorS(d), X = cx + sc * (PX[0] - PAN * GATE[0]), Y = carY + U * floorY(d);
      var bx0 = X + OBJL[0] * sc, bx1 = X + OBJR[0] * sc, by0 = Y - OBJH[0] * sc;
      d0 = d;
      if (bx1 < hr.x0 - 12 || bx0 > hr.x1 + 12 || by0 > hr.y1 + 14) break;
    }
    var zS = Z[0] - d0;
    var xs = [0], ys = [zS];
    for (var k = 1; k < N; k++) { xs.push(P_PART[k]); ys.push(Z[k]); }
    xs.push(1); ys.push(Z[N - 1] + 0.2 * (Z[N - 1] - Z[N - 2]));
    mapZ = mono(xs, ys);
    L = { W: Wv, H: Hv, U: U, cx: cx, carY: carY, B: B, cw: cw, ch: ch, sw: sw, sh: sh, T: T, top: top, d0: d0, wide: wide, xs: xs, capH: capH };
    dirty = true;
  }

  /* ---------- per-frame state ---------- */
  var vis = [], near = [], hit = [], cache = new Map(), nudges = 0, frameOut = null;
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

  function render(now) {
    var y = window.pageYOffset;
    if (dirty || y !== lastY) { dirty = false; lastY = y; scene(y); }
    captions(typeof now === 'number' ? now : performance.now());
  }

  function scene(y) {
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
    var t = sm(0.025, 0.12, p), far = mix(1.6, 14.5, t), fw = mix(1.4, 7.5, t);   // the parts ahead appear once the headline has gone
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
      var f = u < k ? 1 - sm(0.3, 0.9, k - u) : 1 - sm(0.25, 0.7, u - k); // sharp from well before the car reaches it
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
    var heroT = sm(0, 0.055, p);
    set(heroEl, 'opacity', (1 - heroT).toFixed(3));
    set(heroEl, 'transform', 'translate3d(0,' + fx(-30 * heroT) + 'px,0)');
    set(heroEl, 'visibility', heroT > 0.995 ? 'hidden' : 'visible');
    curU = u;
    var litEdge = 1e9; boxes.forEach(function (b) { if (b.lit) litEdge = Math.min(litEdge, b.x0, L.W - b.x1); });
    frameOut = { p: p, u: u, z: z, car: car, boxes: boxes, worst: worst, minX: minX, maxX: maxX, W: L.W, H: L.H, cap: capT, litEdge: litEdge };
  }

  /* ---------- captions: exactly one at rest ----------
     Which caption shows is a function of the scroll position (the part nearest the car, with a small hysteresis so a
     rest exactly between two parts cannot flicker). Only the swap itself is timed: the old one fades out in ~120 ms,
     then the new one fades in (~200 ms, ease-out). The swap is interruptible and settles to one fully clear caption. */
  var curU = 0, capT = -1, capS = caps.map(function () { return 0; }), lastNow = 0;
  function captions(now) {
    var dt = lastNow ? Math.min(64, Math.max(0, now - lastNow)) : 16; lastNow = now;
    // a passed part dissolves soon after the car clears it, so the next part takes the caption a little early
    var v = curU + 0.25, tgt = clamp(Math.round(v), 0, N - 1);
    if (capT >= 0 && tgt !== capT && Math.abs(v - capT) < 0.54) tgt = capT;
    if (tgt !== capT) {
      if (capT >= 0) caps[capT].classList.remove('on');
      if (capT < 0) capS[tgt] = 1;          // first frame: shown at once, no fade on load
      capT = tgt; caps[capT].classList.add('on');
    }
    var others = 0;
    for (var k = 0; k < N; k++) if (k !== capT) others = Math.max(others, capS[k]);
    for (k = 0; k < N; k++) {
      var goal = k === capT ? 1 : 0, sv = capS[k];
      if (sv === goal) continue;
      if (goal === 1 && others > 0.3) continue;              // wait until the old caption has mostly gone
      sv += (goal - sv) * (1 - Math.exp(-dt / (goal ? 68 : 40)));
      if (Math.abs(goal - sv) < 0.004) sv = goal;
      capS[k] = sv;
      set(caps[k], 'opacity', sv.toFixed(3));
      set(caps[k], 'transform', 'translate3d(0,' + fx((1 - sv) * (goal ? 10 : -6)) + 'px,0)');
    }
    for (k = 0; k < N; k++) if (capS[k] > 0 || k === capT) { set(caps[k], 'opacity', capS[k].toFixed(3)); if (capS[k] === 1) set(caps[k], 'transform', 'translate3d(0,0,0)'); }
  }

  /* ---------- one rAF loop, only while the stage is on screen ---------- */
  var running = false, onScreen = true, raf = 0;
  function loop(now) { render(now); raf = running ? requestAnimationFrame(loop) : 0; }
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
    world: function () { return { Z: Z, HOUT: HOUT, PX: PX, GATE: GATE, CROSS: CROSS }; },
    get nudges() { return nudges; }
  };
})();
