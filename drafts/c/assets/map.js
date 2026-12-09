/* F1 Repairs, draft C: service map.
   One rAF loop. Every frame is a pure function of the scroll position: progress -> "time" along the aisle -> distance
   along the aisle centreline -> car pose, camera, active bay. A tapped bay starts one drive that moves the scroll position
   itself (so scroll and picture always agree); any touch, wheel or key cancels it. Nothing is ever queued.
   R1 (9 Dec 2026): no drawn route (the aisle is open workshop floor; the painted bay outlines are the only markings), a
   bigger car with a soft light pool, and aisle sizes worked out from the car so its body keeps 24 px+ from the screen
   edges and clear of every bay outline, turns included (window.F1MAP.check() measures both). */
(function () {
  "use strict";
  var d = document, html = d.documentElement, win = window;
  if (!html.classList.contains("map-on")) return;

  var PI = Math.PI;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function easeInOut(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function el(tag, cls, parent) { var e = d.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }

  /* ---------- data from the static list (single source of truth) ---------- */
  var section = d.getElementById("services");
  var list = section.querySelector(".bays");
  var heading = d.getElementById("svc-h");
  var DATA = [].slice.call(list.querySelectorAll(".bay:not(.bay-phone)")).map(function (li) {
    return {
      key: li.getAttribute("data-key"),
      href: li.querySelector("a").href,
      name: li.querySelector(".bay-name").textContent,
      line: li.querySelector(".bay-line").textContent,
      img: li.querySelector("img").getAttribute("src")
    };
  });
  var N = DATA.length;

  /* ---------- build the stage ---------- */
  var track = el("div", "track");
  var stage = el("div", "stage", track);
  var head = el("div", "stage-head", stage);
  // the stage shows a visual copy of the section heading; the real h2 stays in the document for screen readers
  var title = el("p", "stage-title", head);
  title.setAttribute("aria-hidden", "true");
  title.textContent = heading.textContent;
  var hint = el("p", "svc-hint stage-hint", head);
  hint.textContent = section.querySelector(".svc-hint").textContent;
  var prog = el("div", "prog", head);
  var progN = el("span", "prog-n", prog);
  progN.setAttribute("aria-hidden", "true");
  var progBar = el("span", "prog-bar", prog);
  progBar.setAttribute("aria-hidden", "true");
  var ticks = DATA.map(function () { return el("i", "", progBar); });

  var mapview = el("div", "mapview", stage);
  var map = el("div", "map", mapview);

  var bays = DATA.map(function (it, k) {
    var b = el("button", "mbay plan-bay", map);
    b.type = "button";
    b.setAttribute("aria-label", it.name + ", bay " + (k + 1) + " of " + N + ". Show it on the map");
    b.setAttribute("aria-controls", "svc-card");
    var tile = el("span", "tile", b);
    var img = el("img", "", tile);
    img.src = it.img; img.width = 480; img.height = 480; img.alt = ""; img.decoding = "async"; img.loading = "lazy";
    var num = el("span", "num", b); num.textContent = String(k + 1); num.setAttribute("aria-hidden", "true");
    var nm = el("span", "bay-name", b); nm.textContent = it.name;
    b.addEventListener("click", function (e) { e.preventDefault(); goTo(k); });
    // keyboard focus on a bay that is off camera: drive there so the camera brings it into view
    b.addEventListener("focus", function () { try { if (b.matches(":focus-visible")) goTo(k); } catch (e) {} });
    return b;
  });

  var slot = el("a", "mslot plan-bay", map);
  slot.href = "tel:+441905905830";
  slot.setAttribute("aria-label", "Not sure which service? Call 01905 905830");
  var slotIc = el("span", "phone-ic", slot);
  slotIc.innerHTML = list.querySelector(".bay-phone .phone-ic").innerHTML;
  var slotText = el("span", "slot-text", slot);
  slotText.innerHTML = '<span class="bay-name">Not sure which service?</span><span class="bay-line">Describe the problem on the phone.</span><span class="bay-more">01905 905830</span>';

  var glow = el("div", "car-glow", map);
  glow.setAttribute("aria-hidden", "true");
  var shadow = el("div", "car-shadow", map);
  var shImg = el("img", "", shadow); shImg.src = "assets/car-shadow-soft.webp"; shImg.alt = "";
  var car = el("div", "car", map);
  car.setAttribute("aria-hidden", "true");
  var carImg = el("img", "", car); carImg.src = "assets/car-sprite.webp"; carImg.alt = ""; carImg.width = 384; carImg.height = 737;

  var card = el("div", "card", stage);
  card.id = "svc-card";
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Selected service");
  var cardBody = el("div", "card-body", card);
  var cardImgWrap = el("span", "card-img tile", cardBody);
  var cardImg = el("img", "", cardImgWrap); cardImg.alt = ""; cardImg.width = 480; cardImg.height = 480;
  var cardName = el("h3", "card-name", cardBody);
  var cardLine = el("p", "card-line", cardBody);
  var cardMore = el("a", "btn btn-cream card-more", card);
  cardMore.appendChild(d.createTextNode("Read more"));
  var cardMoreVh = el("span", "vh", cardMore);

  section.appendChild(track);
  // the window onto the floor never scrolls by itself (focus or find-in-page could otherwise shift it)
  mapview.addEventListener("scroll", function () { if (mapview.scrollTop || mapview.scrollLeft) { mapview.scrollTop = 0; mapview.scrollLeft = 0; } });

  /* ---------- aisle path: straight runs and quarter arcs (C1 continuous) ---------- */
  function Path() { this.segs = []; this.len = 0; }
  Path.prototype.line = function (x0, y0, x1, y1, kind) {
    var L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 1e-6) return null;
    var s = { arc: false, x0: x0, y0: y0, x1: x1, y1: y1, s0: this.len, L: L, kind: kind };
    this.segs.push(s); this.len += L; return s;
  };
  Path.prototype.arcTo = function (cx, cy, r, a0, a1) {
    var s = { arc: true, cx: cx, cy: cy, r: r, a0: a0, a1: a1, s0: this.len, L: Math.abs(a1 - a0) * r, kind: "arc" };
    this.segs.push(s); this.len += s.L; return s;
  };
  Path.prototype.seg = function (s) {
    var g = this.segs, i = g.length - 1;
    while (i > 0 && g[i].s0 > s) i--;
    return g[i];
  };
  Path.prototype.at = function (s) {
    s = clamp(s, 0, this.len);
    var g = this.seg(s), u = (s - g.s0) / g.L;
    if (!g.arc) return { x: g.x0 + (g.x1 - g.x0) * u, y: g.y0 + (g.y1 - g.y0) * u };
    var a = g.a0 + (g.a1 - g.a0) * u;
    return { x: g.cx + g.r * Math.cos(a), y: g.cy + g.r * Math.sin(a) };
  };
  function boxSmooth(arr, rad, passes) {
    var n = arr.length, tmp = new Float64Array(n), p, i, acc, lo, hi;
    for (p = 0; p < passes; p++) {
      // prefix sums for an O(n) box filter with clamped ends
      var pre = new Float64Array(n + 1);
      for (i = 0; i < n; i++) pre[i + 1] = pre[i] + arr[i];
      for (i = 0; i < n; i++) { lo = Math.max(0, i - rad); hi = Math.min(n - 1, i + rad); acc = pre[hi + 1] - pre[lo]; tmp[i] = acc / (hi - lo + 1); }
      for (i = 0; i < n; i++) arr[i] = tmp[i];
    }
  }

  /* ---------- the card keeps one height (the tallest service), so the map window never resizes ---------- */
  function fillCard(it) {
    cardName.textContent = it.name;
    cardLine.textContent = it.line;
    cardMore.href = it.href;
    cardMoreVh.textContent = " about " + it.name;
    if (cardImg.getAttribute("src") !== it.img) cardImg.src = it.img;
  }
  var cardFixedFor = "";
  function fixCardHeight() {
    var key = stage.clientWidth + "x" + stage.clientHeight;
    if (key === cardFixedFor) return;
    cardFixedFor = key;
    card.style.height = "";
    var mx = 0;
    DATA.forEach(function (it) { fillCard(it); mx = Math.max(mx, card.offsetHeight); });
    card.style.height = Math.ceil(mx) + "px";
    fillCard(DATA[Math.max(0, cur.active)]);
  }

  /* ---------- layout: everything geometric is computed here, once per size ---------- */
  var L = null;
  function layout() {
    fixCardHeight();
    var W = mapview.clientWidth, H = mapview.clientHeight;
    if (W < 200 || H < 120) { L = null; return false; }   // hidden (short landscape shows the plain list instead)
    var cols = W < 560 ? 2 : (W < 880 ? 3 : 4);
    var rows = Math.ceil((N + 1) / cols);
    // The car: about a fifth of the phone width (it was a seventh and read as an icon).
    var carL = cols === 2 ? clamp(W * 0.19, 66, 86) : clamp(W * .095, 70, 92);
    var carW = carL * 384 / 737;
    var hw = carW * .844 / 2, hl = carL * .947 / 2;      // the car body inside the sprite box (as check() measures it)
    var clr = cols === 2 ? 12 : 14;                       // body to bay outline
    var OUT = 7;                                          // the bay outline reaches 7 px into the aisle above the bay
    // Aisle geometry, all from the car's size:
    //  a   = gutter centreline to the bays beside it (body half width + clearance)
    //  rad = the turn radius; the inner bay corner then sits at the turn's centre, so the turn keeps the same clearance
    //  e   = gutter centreline to the screen edge: the car's outer corner swings furthest out mid-turn, by
    //        sqrt((rad + hw)^2 + hl^2) - rad past the centreline; keep 24 px+ beyond that (26 for rounding)
    //  b   = aisle centreline to the bay rows above and below: in a turn the car's outer corners swing the same
    //        `ext` past the turn line, toward the next row's corner bay, so the aisle is that much taller
    var aG = Math.ceil(hw + clr), rad = aG;
    var ext = Math.sqrt((rad + hw) * (rad + hw) + hl * hl) - rad;
    var e = Math.ceil(ext + 26);
    var g = e + aG;                                       // the bays start this far from the floor's edge
    var h = Math.ceil(2 * (ext + clr) + 2 * OUT);         // aisle height between bay rows (centreline to each outline: ext + clr)
    var gap = cols === 2 ? 10 : 18;
    var bw = Math.floor((W - 2 * g - (cols - 1) * gap) / cols);
    var sideFree = W - 2 * g - (cols - 1) * gap - cols * bw;   // leftover pixels, split into the gutters
    g += sideFree / 2; e += sideFree / 2;
    var oy = 14;                                          // floor margin above the first aisle

    // size bays at their width, then measure the tallest name block
    var i, k, nameH = 0;
    bays.forEach(function (b) { b.style.width = bw + "px"; });
    slot.style.width = bw + "px";
    for (k = 0; k < N; k++) nameH = Math.max(nameH, bays[k].querySelector(".bay-name").offsetHeight);
    var slotTextH = slotText.offsetHeight;
    var th;
    if (cols === 2) th = Math.round(bw * 0.8);
    else {
      var bhFit = (H - 18 - oy) / rows - h;            // try to show the whole floor at once on wide screens
      th = Math.round(clamp(bhFit - (7 + 8 + nameH + 8), bw * .5, bw * .74));
    }
    var bh = Math.ceil(OUT + th + 8 + nameH + 8);
    bays.forEach(function (b) { b.style.height = bh + "px"; b.querySelector(".tile").style.height = th + "px"; });
    slot.style.height = bh + "px";
    slotIc.style.height = Math.max(30, bh - 7 - 6 - slotTextH - 8) + "px";

    var pitch = h + bh;
    var mapH = Math.ceil(oy + rows * pitch + 18);

    // slots in serpentine order: even rows left to right, odd rows right to left
    var rects = [];
    for (i = 0; i < rows * cols; i++) {
      var r = Math.floor(i / cols), j = i % cols;
      var c = r % 2 === 0 ? j : cols - 1 - j;
      rects.push({ x: g + c * (bw + gap), y: oy + h + r * pitch, w: bw, h: bh, row: r, cx: g + c * (bw + gap) + bw / 2 });
    }
    for (k = 0; k < N; k++) { bays[k].style.left = rects[k].x + "px"; bays[k].style.top = rects[k].y + "px"; }
    slot.style.left = rects[N].x + "px"; slot.style.top = rects[N].y + "px";
    slot.style.display = rects[N] ? "" : "none";

    // the aisle centreline: along each aisle, a quarter turn into the side gutter, down past the row, a quarter turn back
    var P = new Path(), x = e, laneSeg = [];
    for (r = 0; r < rows; r++) {
      var dir = r % 2 === 0 ? 1 : -1, yl = oy + r * pitch + h / 2;
      if (r === rows - 1) {
        var endX = rects[N - 1].cx + dir * Math.min(26, bw * .2);
        laneSeg[r] = P.line(x, yl, endX, yl, "lane");
        break;
      }
      var xg = dir > 0 ? W - e : e, yl2 = oy + (r + 1) * pitch + h / 2;
      laneSeg[r] = P.line(x, yl, xg - dir * rad, yl, "lane");
      P.arcTo(xg - dir * rad, yl + rad, rad, -PI / 2, dir > 0 ? 0 : -PI);
      P.line(xg, yl + rad, xg, yl2 - rad, "gutter");
      P.arcTo(xg - dir * rad, yl2 - rad, rad, dir > 0 ? 0 : PI, PI / 2);
      x = xg - dir * rad;
    }
    var S = [];
    for (k = 0; k < N; k++) { var ls = laneSeg[rects[k].row]; S.push(ls.s0 + Math.abs(rects[k].cx - ls.x0)); }

    // "time" along the aisle: quick along empty gutters, steady past bays, slower in turns, slowest at each bay
    var len = P.len, n = Math.ceil(len) + 1, base = new Float64Array(n), v = new Float64Array(n), tau = new Float64Array(n);
    for (i = 0; i < n; i++) { var sg = P.seg(Math.min(i, len)); base[i] = sg.arc ? .9 : (sg.kind === "gutter" ? 1.2 : 1); }
    boxSmooth(base, 24, 2);
    var dipR = Math.min(76, (bw + gap) * .55);
    for (i = 0; i < n; i++) {
      var vv = base[i];
      for (k = 0; k < N; k++) { var dd = Math.abs(i - S[k]) / dipR; if (dd < 1) vv *= 1 - .48 * (1 - smoothstep(dd)); }
      v[i] = vv;
    }
    for (i = 1; i < n; i++) tau[i] = tau[i - 1] + 2 / (v[i - 1] + v[i]);
    function tauAt(s) { s = clamp(s, 0, n - 1); var i0 = Math.floor(s), f = s - i0; return i0 >= n - 1 ? tau[n - 1] : tau[i0] + (tau[i0 + 1] - tau[i0]) * f; }
    var tauS = S.map(tauAt);

    // camera: the floor is taller than the window on phones; follow the car, smoothed along the aisle
    var maxCam = Math.max(0, mapH - H), fits = maxCam < 1, offY = fits ? Math.round((H - mapH) / 2) : 0;
    var cam = new Float64Array(n), anchor = H * (H < 420 ? .4 : .34);
    if (!fits) {
      for (i = 0; i < n; i++) cam[i] = clamp(P.at(i).y - anchor, 0, maxCam);
      boxSmooth(cam, 70, 3);
    }

    // the floor: one soft overhead light pool per bay row, repeated down the floor (no drawn route: the aisle is open floor)
    map.style.backgroundSize = "100% " + pitch + "px";
    map.style.backgroundPosition = "0 " + (oy + h - 10) + "px";

    map.style.width = W + "px"; map.style.height = mapH + "px";
    mapview.classList.toggle("fits", fits);
    var shW = carW * 264 / 192, shH = carL * 440 / 368.5;
    car.style.width = carW + "px"; car.style.height = carL + "px";
    var glowD = carL * 2.1;
    glow.style.width = glowD + "px"; glow.style.height = glowD + "px";
    shadow.style.width = shW + "px"; shadow.style.height = shH + "px";

    L = { W: W, H: H, cols: cols, rows: rows, g: g, e: e, h: h, bw: bw, bh: bh, gap: gap, rad: rad, pitch: pitch, mapH: mapH,
      rects: rects, P: P, S: S, n: n, tau: tau, tauAt: tauAt, tauS: tauS, tau0: tauS[0], tau1: tauS[N - 1],
      cam: cam, fits: fits, offY: offY, maxCam: maxCam, carL: carL, carW: carW, shW: shW, shH: shH, glowD: glowD };
    measure();
    cur.cam = NaN;
    return true;
  }

  function measure() {
    if (!L) return;
    var r = track.getBoundingClientRect(), stickTop = parseFloat(getComputedStyle(stage).top) || 0;
    L.top = r.top + win.scrollY - stickTop;      // the scroll position at which the stage pins under the header
    L.travel = Math.max(1, track.offsetHeight - stage.offsetHeight);
  }

  /* ---------- scroll <-> aisle ---------- */
  function sOfTau(t) {
    var tau = L.tau, lo = 0, hi = L.n - 1;
    if (t <= tau[0]) return 0;
    if (t >= tau[hi]) return hi;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (tau[mid] <= t) lo = mid; else hi = mid; }
    return lo + (t - tau[lo]) / (tau[hi] - tau[lo]);
  }
  function sFromScroll(y) {
    var p = clamp((y - L.top) / L.travel, 0, 1);
    return sOfTau(L.tau0 + p * (L.tau1 - L.tau0));
  }
  function scrollFromS(s) { return L.top + (L.tauAt(s) - L.tau0) / (L.tau1 - L.tau0) * L.travel; }
  function nearest(s) {
    var t = L.tauAt(s), best = 0, bd = Infinity;
    for (var k = 0; k < N; k++) { var dd = Math.abs(t - L.tauS[k]); if (dd < bd) { bd = dd; best = k; } }
    return best;
  }
  function camAt(s) {
    if (L.fits) return 0;
    var c = L.cam, i0 = Math.floor(clamp(s, 0, L.n - 1)), f = s - i0;
    return i0 >= L.n - 1 ? c[L.n - 1] : c[i0] + (c[i0 + 1] - c[i0]) * f;
  }
  function pose(s) {
    var P = L.P, p = P.at(s), a = P.at(s - 9), b = P.at(s + 9);
    return { x: p.x, y: p.y, th: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  /* ---------- the one loop ---------- */
  var raf = 0, drive = null, lock = -1, fadeT0 = -1, lastScrollT = 0;
  var cur = { s: NaN, active: -1, cam: NaN, x: 0, y: 0, th: 0 };
  function schedule() { if (!raf) raf = requestAnimationFrame(frame); }

  function frame(now) {
    raf = 0;
    if (!L) return;
    var more = false, s;
    if (drive) {
      var t = clamp((now - drive.t0) / drive.dur, 0, 1), e = easeInOut(t);
      if (drive.mode === "s") { s = drive.s0 + (drive.s1 - drive.s0) * e; win.scrollTo(0, scrollFromS(s)); }
      else { var y = drive.y0 + (drive.y1 - drive.y0) * e; win.scrollTo(0, y); s = sFromScroll(y); }
      if (t >= 1) { drive = null; lock = -1; } else more = true;
    } else {
      s = sFromScroll(win.scrollY);
    }
    draw(s, now);
    if (fadeT0 >= 0) more = true;
    if (now - lastScrollT < 160) more = true;      // keep sampling briefly after the last scroll event
    if (more) schedule();
  }

  function draw(s, now) {
    var ps = pose(s), deg = ps.th * 180 / PI - 90;   // sprite nose points down the image (+y)
    var camY = camAt(s);
    if (camY !== cur.cam) {
      map.style.transform = "translate3d(0," + (L.offY - camY).toFixed(2) + "px,0)";
      cur.cam = camY;
    }
    if (s !== cur.s) {
      car.style.transform = "translate3d(" + (ps.x - L.carW / 2).toFixed(2) + "px," + (ps.y - L.carL / 2).toFixed(2) + "px,0) rotate(" + deg.toFixed(2) + "deg)";
      shadow.style.transform = "translate3d(" + (ps.x - L.shW / 2 + 2).toFixed(2) + "px," + (ps.y - L.shH / 2 + 5).toFixed(2) + "px,0) rotate(" + deg.toFixed(2) + "deg)";
      glow.style.transform = "translate3d(" + (ps.x - L.glowD / 2).toFixed(2) + "px," + (ps.y - L.glowD / 2).toFixed(2) + "px,0)";
      cur.s = s; cur.x = ps.x; cur.y = ps.y; cur.th = ps.th;
    }
    var k = lock >= 0 ? lock : nearest(s);
    if (k !== cur.active) setActive(k, now);
    if (fadeT0 >= 0) {
      var a = clamp((now - fadeT0) / 240, 0, 1), e = 1 - Math.pow(1 - a, 3);
      cardBody.style.opacity = (.3 + .7 * e).toFixed(3);
      cardBody.style.transform = "translate3d(0," + ((1 - e) * 6).toFixed(2) + "px,0)";
      if (a >= 1) fadeT0 = -1;
    }
  }

  function setActive(k, now) {
    if (cur.active >= 0) bays[cur.active].classList.remove("on");
    bays[k].classList.add("on");
    for (var i = 0; i < N; i++) ticks[i].className = i < k ? "done" : (i === k ? "now" : "");
    progN.textContent = (k + 1) + " of " + N;
    fillCard(DATA[k]);
    cur.active = k;
    fadeT0 = now;
  }

  /* ---------- tap a bay: drive there along the aisle ---------- */
  function goTo(k) {
    if (!L) return;
    var now = performance.now(), y = win.scrollY;
    var inside = y >= L.top - 2 && y <= L.top + L.travel + 2;
    var s0 = isNaN(cur.s) ? sFromScroll(y) : cur.s, s1 = L.S[k];
    var steps = Math.abs(k - nearest(s0));
    var dur = clamp(620 + 32 * steps, 620, 900);
    if (Math.abs(s1 - s0) < .5 && inside) { lock = -1; fadeT0 = now; win.scrollTo(0, scrollFromS(s1)); schedule(); return; }
    drive = inside ? { mode: "s", s0: s0, s1: s1, t0: now, dur: dur }
                   : { mode: "y", y0: y, y1: scrollFromS(s1), t0: now, dur: dur };
    lock = k;
    card.setAttribute("aria-live", "polite");
    schedule();
  }
  function cancel() { if (drive) { drive = null; lock = -1; schedule(); } }
  win.addEventListener("wheel", cancel, { passive: true });
  win.addEventListener("touchstart", cancel, { passive: true });
  win.addEventListener("keydown", function (e) { if (/^(Arrow|Page|Home|End| $|Spacebar)/.test(e.key) && !(e.target && e.target.closest && e.target.closest(".mbay"))) cancel(); });

  /* ---------- events ---------- */
  var settleTimer = 0;
  win.addEventListener("scroll", function () {
    lastScrollT = performance.now();
    schedule();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(schedule, 120);   // one more draw after the scroll has stopped
  }, { passive: true });
  win.addEventListener("scrollend", schedule, { passive: true });

  var relayoutPending = false;
  function relayout() {
    if (relayoutPending) return;
    relayoutPending = true;
    requestAnimationFrame(function () {
      relayoutPending = false;
      drive = null; lock = -1;
      cardFixedFor = "";
      if (layout()) { cur.s = NaN; cur.active = -1; schedule(); }
    });
  }
  var lastW = 0, lastH = 0;
  if (win.ResizeObserver) {
    new ResizeObserver(function () {
      var w = mapview.clientWidth, hh = mapview.clientHeight;
      if (w !== lastW || hh !== lastH) { lastW = w; lastH = hh; relayout(); }
    }).observe(mapview);
  }
  win.addEventListener("resize", function () { measure(); schedule(); });
  win.addEventListener("load", function () { measure(); schedule(); });
  if (d.fonts && d.fonts.ready) d.fonts.ready.then(relayout);

  if (!layout()) relayout();
  lastW = mapview.clientWidth; lastH = mapview.clientHeight;
  schedule();

  /* ---------- test hooks (read only) ---------- */
  function segDist(ax, ay, bx, by, cx, cy, dx, dy) {
    function pd(px, py, x0, y0, x1, y1) { var vx = x1 - x0, vy = y1 - y0, t = clamp(((px - x0) * vx + (py - y0) * vy) / (vx * vx + vy * vy), 0, 1); return Math.hypot(px - x0 - t * vx, py - y0 - t * vy); }
    return Math.min(pd(ax, ay, cx, cy, dx, dy), pd(bx, by, cx, cy, dx, dy), pd(cx, cy, ax, ay, bx, by), pd(dx, dy, ax, ay, bx, by));
  }
  function carPoly(ps) {
    // the car body inside the sprite box: 84% of its width, 95% of its length
    var hw = L.carW * .844 / 2, hl = L.carL * .947 / 2, c = Math.cos(ps.th), s = Math.sin(ps.th);
    return [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]].map(function (q) { return [ps.x + q[0] * c - q[1] * s, ps.y + q[0] * s + q[1] * c]; });
  }
  function inPoly(px, py, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function polyRectGap(poly, R) {
    var rp = [[R.x, R.y], [R.x + R.w, R.y], [R.x + R.w, R.y + R.h], [R.x, R.y + R.h]], i, j, m = Infinity;
    for (i = 0; i < 4; i++) if (inPoly(rp[i][0], rp[i][1], poly)) return -1;
    for (i = 0; i < 4; i++) if (poly[i][0] > R.x && poly[i][0] < R.x + R.w && poly[i][1] > R.y && poly[i][1] < R.y + R.h) return -1;
    for (i = 0; i < 4; i++) for (j = 0; j < 4; j++) {
      var a = poly[i], b = poly[(i + 1) % 4], c = rp[j], e = rp[(j + 1) % 4];
      m = Math.min(m, segDist(a[0], a[1], b[0], b[1], c[0], c[1], e[0], e[1]));
    }
    return m;
  }
  win.F1MAP = {
    ready: true,
    state: function () {
      var y = win.scrollY, sx = sFromScroll(y), ex = pose(sx);
      return { scrollY: y, s: cur.s, expectS: sx, x: cur.x, y: cur.y, th: cur.th, ex: ex.x, ey: ex.y, eth: ex.th,
        active: cur.active, expectActive: nearest(sx), cam: cur.cam, driving: !!drive, top: L.top, travel: L.travel,
        cols: L.cols, mapH: L.mapH, viewH: L.H, viewW: L.W, card: cardName.textContent, prog: progN.textContent };
    },
    stopScroll: function (k) { return scrollFromS(L.S[k]); },
    check: function () {
      // sample the whole aisle: car body vs every bay (the outline box, incl. its lines into the aisle), vs the floor
      // edges, and vs the visible window once the camera is applied
      var minBay = Infinity, minEdge = Infinity, minView = Infinity, minScreenX = Infinity, minViewY = Infinity, worst = null, s, k;
      var mr = mapview.getBoundingClientRect(), vw = d.documentElement.clientWidth;
      var boxes = L.rects.slice(0, N + 1).map(function (R) { return { x: R.x, y: R.y - 7, w: R.w, h: R.h + 7 }; });
      for (s = L.S[0]; s <= L.S[N - 1]; s += 1) {
        var ps = pose(s), poly = carPoly(ps);
        for (k = 0; k < boxes.length; k++) { var gp = polyRectGap(poly, boxes[k]); if (gp < minBay) { minBay = gp; worst = { s: s, bay: k }; } }
        var cam = camAt(s);
        for (var q = 0; q < 4; q++) {
          var px = poly[q][0], py = poly[q][1];
          minEdge = Math.min(minEdge, px, L.W - px, py, L.mapH - py);
          var vy = py + L.offY - cam;
          minView = Math.min(minView, vy, L.H - vy, px, L.W - px);
          minViewY = Math.min(minViewY, vy, L.H - vy);
          minScreenX = Math.min(minScreenX, mr.left + px, vw - (mr.left + px));
        }
      }
      return { minBayGap: minBay, worst: worst, minFloorEdge: minEdge, minViewEdge: minView, minScreenEdgeX: minScreenX, minViewEdgeY: minViewY,
        cols: L.cols, W: L.W, H: L.H, mapH: L.mapH, carL: L.carL, carW: L.carW, bayW: L.bw, pathLen: L.P.len };
    }
  };
})();
