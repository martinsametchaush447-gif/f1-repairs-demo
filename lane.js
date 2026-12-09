(() => {
  if (window.F1LANE === -1) return;
  let broken = false, failHook = null;
  const fail = () => {
    if (broken) return;
    broken = true;
    try { failHook?.(); } catch (error) {}
    document.documentElement.classList.remove('moving');
    window.F1LANE = 0;
    window.F1OFF?.();
  };
  addEventListener('error', event => { if (/\/lane\.js/.test(event.filename || '')) fail(); });
  const sheetsOk = () => { const cs = getComputedStyle(document.documentElement);
    return cs.getPropertyValue('--e8-home').trim() === '1' && cs.getPropertyValue('--lane-css').trim() === '1'; };
  const start = () => { try { if (!sheetsOk()) throw new Error('home CSS missing'); boot(); window.F1LANE = 1; } catch (error) { fail(); } };
  if (sheetsOk()) start();
  else {
    const waiting = [...document.querySelectorAll('link[rel=stylesheet]')].filter(l => !l.sheet);
    if (!waiting.length) fail();
    else {
      window.F1LANE = 2;
      let left = waiting.length;
      waiting.forEach(l => {
        l.addEventListener('load', () => { if (--left === 0) start(); }, {once:true});
        l.addEventListener('error', fail, {once:true});
      });
    }
  }
  function boot() {
  failHook = () => { motion(); try { debugPaint(); } catch (error) {} };
  const journey = document.querySelector('#journey');
  const view = journey.querySelector('.drive-view');
  const camera = view.querySelector('.road-camera');
  const road = camera.appendChild(document.createElement('div'));
  road.className = 'road-strip';
  const dim = view.querySelector('.road-dim');
  const car = journey.querySelector('#lane-car');
  const tiles = [...journey.querySelectorAll('.tile')];
  const plates = tiles.map(tile => tile.querySelector('.road-plate'));
  const plateState = plates.map(() => null);
  const stops = [...journey.querySelectorAll('.stop')].map(el => ({
    el, screen: el.querySelector('.stop-screen'), menu: el.querySelector('.jcard:not(.studio-copy), .menu'),
    meter: el.querySelector('.meter i'), studio: makeStudio(el.querySelector('.studio'))
  }));
  const paths = JSON.parse(document.querySelector('#drive-paths').textContent);
  const carBoxes = JSON.parse(document.querySelector('#car-boxes').textContent);
  const laneParam = new URLSearchParams(location.search).get('lane');
  let nativePlate = laneParam === 'js' ? false : CSS.supports('animation-timeline: scroll(root block)') && CSS.supports('animation-range: 0px 100px');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width:900px), (min-width:600px) and (max-height:520px) and (orientation:landscape)');
  const clamp = (value, max = 1) => Math.max(0, Math.min(value, max));
  const ease = n => n * n * (3 - 2 * n);
  const ramp = (n, from, to) => clamp((n - from) / (to - from));
  let scrollTrack = nativePlate && window.ScrollTimeline
    ? new ScrollTimeline({source:document.scrollingElement}) : null;
  const tracks = [];
  let frame = 0, dirty = true, moving = false, lastY = NaN, shown = NaN;
  let followUntil = 0, paintedY = NaN, lastTarget = NaN;
  let h, viewHeight, w, verge, limit, unit, offsets, route, park, parkingEnd, active, fallbackObserver;
  let mast, floor, lastScroll, carTrack;
  const XF = .025, DIP = .1, XEASE = 'cubic-bezier(.45,0,.25,1)';
  const legend = matchMedia('(max-width:899.98px), (max-height:520px) and (orientation:landscape)');
  const short = matchMedia('(min-width:600px) and (max-height:520px) and (orientation:landscape)');
  let scrolledAt = 0;
  const SQ = .84, CARD_IN = .13;
  const at = (stop, q) => q*stop.base + (q >= SQ ? stop.studio.span : 0);
  function qOf(stop, px) {
    const mid = SQ*stop.base;
    if (px <= mid) return px/stop.base;
    if (px < mid + stop.studio.span) return SQ;
    return (px - stop.studio.span)/stop.base;
  }
  function afterFirstPaint(fn) {
    const go = () => requestAnimationFrame(() => requestAnimationFrame(() => (window.requestIdleCallback
      ? requestIdleCallback(fn, {timeout:600}) : setTimeout(fn, 60))));
    if (document.readyState === 'complete') go(); else addEventListener('load', go, {once:true});
  }
  function makeStudio(el) {
    if (!el) return {span:0};
    const data = JSON.parse(el.querySelector('.studio-data').textContent);
    return {el, data, span:0, canvas:el.querySelector('.studio-film'), copy:el.querySelector('.studio-copy'), labels:[...el.querySelectorAll('.studio-labels li')],
      key:el.dataset.chapter, frames:[], cur:NaN, drawn:-1, variant:null, loading:false, labelled:false, actionable:false};
  }
  function studioWindow(stop) {
    const s0 = SQ*stop.base, s1 = s0 + stop.studio.span;
    const half = Math.min(.05*h, 40);
    const win = {s0, s1, inA:s0 - half, inB:s0 + half, outA:s1 - half, outB:s1 + half};
    win.cardIn = win.inA + .47*(win.inB - win.inA); win.cardOut = win.outA + .45*(win.outB - win.outA);
    win.laneOff = win.inA + .15*(win.inB - win.inA); win.laneOn = win.outA + .76*(win.outB - win.outA);
    return win;
  }
  const tracksReady = stop => !!stop.cameraTracks?.length && !stop.trackQueue?.length && !stop.alignWanted;
  const studioUrl = (st, v, i) => '/film/studio/' + st.key + '/' + v + '-' + String(i).padStart(2, '0') + '.webp';
  function fetchStudio(stop) {
    const st = stop.studio, v = desktop.matches ? 'd' : 'p';
    if (!st.el || st.blobVariant === v) return;
    const gen = st.blobGen = (st.blobGen || 0) + 1;
    st.blobVariant = v; st.blobs = [];
    const n = st.data[v].frames, order = [0, n-1];
    for (let i = 1; i < n-1; i++) order.push(i);
    const get = async i => {
      try {
        const blob = await (await fetch(studioUrl(st, v, i))).blob();
        if (st.blobGen !== gen) return;
        st.blobs[i] = blob; st.onBlob?.(i);
      } catch (error) { st.failed = true; }
    };
    (async () => { for (let k = 0; k < order.length && st.blobGen === gen; k += 2) { await Promise.all(order.slice(k, k+2).map(get)); await new Promise(r => setTimeout(r, 30)); } })();
  }
  function forgetStudio(stop) {
    const st = stop.studio;
    if (!st.el || !st.blobVariant) return;
    st.blobGen = (st.blobGen || 0) + 1; st.blobs = []; st.blobVariant = null;
  }
  function loadStudio(stop) {
    const st = stop.studio, v = desktop.matches ? 'd' : 'p';
    if (!st.el || (st.loading && st.variant === v)) return;
    st.frames.forEach(f => f?.close?.());
    st.frames = []; st.variant = v; st.loading = true; st.drawn = -1;
    if (!st.ctx) sizeStudio(stop);
    fetchStudio(stop);
    const decode = async i => {
      const blob = st.blobs[i];
      if (!blob || st.frames[i] || st.variant !== v || !st.loading) return;
      try {
        const bitmap = await createImageBitmap(blob);
        if (st.variant !== v || !st.loading || st.frames[i]) { bitmap.close(); return; }
        st.frames[i] = bitmap;
        if (i === 0 && st.drawn < 0 && st.ctx) paintStudio(st, v, 0);
        if (active === stop) invalidate();
      } catch (error) { st.failed = true; }
    };
    st.onBlob = decode;
    st.blobs.forEach((blob, i) => decode(i));
  }
  function dropStudio(stop) {
    const st = stop.studio;
    if (!st.el || !st.loading) return;
    st.frames.forEach(f => f?.close?.());
    st.frames = []; st.loading = false; st.variant = null; st.drawn = -1; st.cur = NaN; st.p = NaN; st.goal = undefined; st.clock = NaN;
    st.onBlob = null;
    if (st.ctx) { st.canvas.width = st.canvas.height = 1; st.ctx = null; }
  }
  function studioAhead(y) {
    if (y <= 0) return {};
    for (const stop of stops) {
      if (!stop.studio.el) continue;
      const win = studioWindow(stop), to = stop.start + win.s0 - y;
      if (y < stop.start + win.s1 + .15*h) return {fetch: to < 1.8*h ? stop : null, live: to < .9*h ? stop : null};
    }
    return {};
  }
  function sizeStudio(stop) {
    const st = stop.studio;
    if (!st.el) return;
    const W = w, H = floor - mast, r = Math.min(desktop.matches ? 2 : 1.5, devicePixelRatio || 1);
    st.W = W; st.H = H;
    st.ratio = r; st.drawn = -1;
    if (st.loading) {
      st.canvas.width = Math.round(W*r); st.canvas.height = Math.round(H*r);
      st.ctx = st.canvas.getContext('2d', {alpha:false});
      st.ctx.fillStyle = '#000'; st.ctx.fillRect(0, 0, st.canvas.width, st.canvas.height);
    } else if (st.ctx || st.canvas.width > 1) { st.canvas.width = st.canvas.height = 1; st.ctx = null; }
    const copy = st.el.querySelector('.studio-copy');
    st.textTop = copy.offsetTop + parseFloat(getComputedStyle(copy).paddingTop);
    st.limit = desktop.matches ? H - 12 : Math.max(H*.42, st.textTop - 16);
  }
  function paintStudio(st, v, i, band, clip) {
    const [iw, ih] = st.data[v].size, rect = !desktop.matches && st.data[v].rect;
    let fit = short.matches ? Math.min(Math.max(st.W/iw, st.H/ih), st.H/(.86*ih)) : Math.max(st.W/iw, st.H/ih);
    const srect = short.matches && st.data[v].rect;
    if (rect) fit = Math.min(fit, (st.limit - 22)/((rect[3] - rect[1])*ih), .98*st.W/((rect[2] - rect[0])*iw));
    if (srect) fit = Math.min(fit, (st.H - 28)/((srect[3] - srect[1])*ih));
    const dw = iw*fit, dh = ih*fit;
    const ox = rect ? st.W/2 - (rect[0] + rect[2])/2*dw : dw < st.W ? st.W - dw : (st.W - dw)/2;
    const oy = rect ? 6 + (st.limit - 22 - (rect[3] - rect[1])*dh)/2 - rect[1]*dh
      : srect ? 20 + (st.H - 28 - (srect[3] - srect[1])*dh)/2 - srect[1]*dh : (st.H - dh)/2;
    st.ctx.setTransform(st.ratio, 0, 0, st.ratio, 0, 0);
    st.ctx.globalCompositeOperation = 'source-over';
    if (clip) { const r = st.ratio || 1, c0 = Math.floor(clip[0]*r)/r, c1 = Math.ceil(clip[1]*r)/r; st.ctx.save(); st.ctx.beginPath(); st.ctx.rect(c0, 0, c1 - c0, st.H); st.ctx.clip(); }
    if (rect || srect || dw < st.W || dh < st.H) { st.ctx.fillStyle = '#000'; st.ctx.fillRect(0, 0, st.W, st.H); }
    st.ctx.drawImage(st.frames[i], ox, oy, dw, dh);
    if (band !== undefined) {
      const bw = .32*st.W, x = -bw + band*(st.W + bw), g = st.ctx.createLinearGradient(x, 0, x + bw, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(255,238,215,.4)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      st.ctx.globalCompositeOperation = 'overlay';
      st.ctx.fillStyle = g; st.ctx.fillRect(Math.max(0, x), 0, bw, st.H);
      st.ctx.globalCompositeOperation = 'source-over';
    }
    if (clip) st.ctx.restore();
    if (st.drawn !== i) {
      const spots = st.data[v].labels[i];
      const pts = st.labels.map(li => { const [fx, fy] = spots[li.dataset.k];
        return [Math.min(st.W - 12, Math.max(12, ox + fx*dw)), Math.min(st.limit || st.H - 12, Math.max(12, oy + fy*dh))]; });
      if (legend.matches) for (let pass = 0; pass < 8; pass++) for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
        const dx = pts[b][0] - pts[a][0], dy = pts[b][1] - pts[a][1], d = Math.hypot(dx, dy) || 1, gap = 28 - d;
        if (gap <= 0) continue;
        const ux = dx/d, uy = dy/d;
        pts[a][0] -= ux*gap/2; pts[a][1] -= uy*gap/2; pts[b][0] += ux*gap/2; pts[b][1] += uy*gap/2;
      }
      for (const p of pts) { p[0] = Math.min(st.W - 12, Math.max(12, p[0])); p[1] = Math.min(st.limit || st.H - 12, Math.max(12, p[1])); }
      for (const [n, li] of st.labels.entries()) {
        const [lx, ly] = pts[n];
        li.style.transform = 'translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px)';
        if (legend.matches) continue;
        const room = (li.firstChild.offsetWidth || 120) + 24, forced = st.data[v].side?.[li.dataset.k];
        const side = forced || (lx < room ? 'r' : lx > st.W - room ? 'l' : (lx < st.W*.5 ? 'l' : 'r'));
        if (li.dataset.side !== side) { li.dataset.side = side; li.dataset.dside = side; }
        const lead = st.data[v].lead?.[li.dataset.k], px = lead ? Math.round(lead*dw) + 'px' : '';
        if (li.style.getPropertyValue('--lead') !== px) li.style.setProperty('--lead', px);
        const rise = st.data[v].rise?.[li.dataset.k], rpx = rise ? Math.round(rise*dh) + 'px' : '';
        if (li.style.getPropertyValue('--rise') !== rpx) { if (rpx) li.style.setProperty('--rise', rpx); else li.style.removeProperty('--rise'); }
      }
    }
    st.drawn = i;
  }
  function sweep(stop) {
    const st = stop.studio, start = performance.now() + 450;
    st.sweeping = true;
    function tick(now) {
      if (!moving || !st.actionable || active !== stop || st.drawn < 0 || !st.frames[st.drawn] || document.hidden) {
        if (st.drawn >= 0 && st.frames[st.drawn]) paintStudio(st, st.variant, st.drawn);
        st.sweeping = false; return;
      }
      const resting = now - scrolledAt > 260;
      if (now > start + 1320 + 120 && st.lastX === null) {
        paintStudio(st, st.variant, st.drawn); st.sweeping = false; st.swept = true; return;
      }
      const phase = ((now - start) % 2200) / 2200, on = resting && now > start && phase < .6;
      const bw = .32*st.W, x = on ? -bw + phase/.6*(st.W + bw) : null;
      const span = [x, st.lastX].filter(v => v !== null && v !== undefined);
      if (span.length) {
        const clip = [Math.max(0, Math.min(...span) - 2), Math.min(st.W, Math.max(...span) + bw + 2)];
        paintStudio(st, st.variant, st.drawn, on ? phase/.6 : undefined, clip);
      }
      st.lastX = x;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  function drawStudio(stop, px) {
    const st = stop.studio;
    if (!st.el || !st.ctx) return false;
    const win = studioWindow(stop), v = st.variant || (desktop.matches ? 'd' : 'p');
    const n = st.data[v].frames;
    if (px >= win.s0 + 2) st.goal = 1;
    else if (px < win.s0 - 2) st.goal = 0;
    else if (st.goal === undefined) st.goal = 0;
    const now = performance.now(), dt = Number.isFinite(st.clock) ? Math.min(64, now - st.clock) : 0;
    st.clock = now;
    if (!Number.isFinite(st.p)) st.p = st.goal;
    st.p = st.goal ? Math.min(1, st.p + dt/800) : Math.max(0, st.p - dt/560);
    const t = ease(st.p);
    st.cur = t*(n-1);
    let i = Math.round(st.cur);
    if (!st.frames[i]) {
      let best = -1;
      for (let k = 0; k < n; k++) if (st.frames[k] && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k;
      i = best;
    }
    if (i >= 0 && i !== st.drawn) paintStudio(st, v, i);
    const labelled = st.p >= 1;
    if (labelled !== st.labelled) {
      st.el.classList.toggle('labelled', labelled); st.labelled = labelled;
    }
    const actionable = px >= win.s0 && px < win.s1;
    if (actionable !== st.actionable) {
      st.coveredAt = actionable ? performance.now() : 0;
      st.el.classList.toggle('up', actionable);
      st.el.classList.toggle('actionable', actionable); st.actionable = actionable;
      stop.menu.inert = actionable;
      if (st.copy) st.copy.inert = !actionable;
      window.F1J?.studio(journey, actionable);
      if (actionable && !st.sweeping && !st.swept) sweep(stop);
      if (!actionable) st.swept = false;
    }
    if (st.p === st.goal) { st.clock = NaN; return false; }
    return true;
  }

  function materialize(host, selector = 'template:not(.approach-art):not(.move-art)', priority) {
    const template = host.querySelector(selector);
    if (!template) return;
    for (const img of template.content.querySelectorAll('img')) {
      img.loading = 'eager';
      if (priority) img.fetchPriority = priority;
    }
    template.replaceWith(template.content);
  }

  function onDecode(img, show) {
    const loaded = () => img.decode().catch(() => {}).then(() => { if (img.naturalWidth) show?.(); else invalidate(); });
    img.addEventListener('load', loaded);
    if (img.complete && img.naturalWidth) loaded();
  }
  const ART = {plate:undefined, approach:'.approach-art', move:'.move-art'};
  function prepare(stop, step) {
    stop.steps ||= {};
    if (stop.steps[step]) return;
    stop.steps[step] = true;
    const known = new Set(stop.screen.querySelectorAll('img'));
    materialize(stop.screen, ART[step], step === 'move' ? 'low' : undefined);
    stop.landed = stop.screen.querySelector('.landed');
    stop.approach = stop.screen.querySelector('.approach');
    stop.descent = stop.screen.querySelector('.descent');
    stop.leave = stop.screen.querySelector('.leave');
    for (const img of stop.screen.querySelectorAll('img')) {
      if (known.has(img)) continue;
      onDecode(img, () => {
        if ([stop.landed, stop.approach, stop.descent, stop.leave].includes(img)) {
          stop.el.classList.add('has-' + ['descent', 'approach', 'landed', 'leave'].find(c => img.classList.contains(c)));
          stop.el.classList.add('prepared');
          img.parentElement.classList.add('decoded');
          img.dataset.ready = 1;
          requestAlign(stop);
        }
        if (!nativePlate && active === stop) invalidate();
      });
    }
    if (!nativePlate) invalidate();
  }

  function preparePlate(i) {
    if (plateState[i] !== null) return;
    const plate = plates[i];
    materialize(plate);
    plateState[i] = true;
    if (LEAF.has(plate.dataset.plate)) {
      const addLeaf = () => {
        const leaf = plate.appendChild(document.createElement('canvas'));
        leaf.className = 'leaf-drift'; leaf.dataset.tile = plate.dataset.plate.toLowerCase();
        leaf.setAttribute('aria-hidden', 'true');
        paintLeaf(leaf);
        viewWatch?.observe(plate);
        requestAnimationFrame(() => requestAnimationFrame(() => leaf.classList.add('lit')));
      };
      requestAnimationFrame(() => requestAnimationFrame(addLeaf));
    }
    for (const img of plate.querySelectorAll('img')) { onDecode(img); retryOnce(img); }
  }
  function paintLeaf(leaf) {
    const t = leaf.dataset.tile, name = (t === 'top' ? 'leaf' : 'leaf-' + t) + (desktop.matches ? '-d' : '-p');
    if (leaf.dataset.src === name) return;
    leaf.dataset.src = name;
    const img = new Image();
    img.onload = () => {
      if (leaf.dataset.src !== name) return;
      leaf.width = img.naturalWidth; leaf.height = img.naturalHeight;
      leaf.getContext('2d').drawImage(img, 0, 0);
    };
    img.src = '/assets/' + name + '.webp';
  }
  function retryOnce(img) {
    img.addEventListener('error', () => setTimeout(() => {
      const pic = img.closest('picture');
      if (!pic || pic.dataset.retried) return;
      const copy = pic.cloneNode(true);
      copy.dataset.retried = 1;
      pic.replaceWith(copy);
      for (const im of copy.querySelectorAll('img')) onDecode(im);
    }, 900), {once:true});
  }
  function projectedCar(img, box, shape) {
    const style = getComputedStyle(img);
    const width = parseFloat(style.width), height = parseFloat(style.height);
    const ratio = shape === 'l' ? 16/9 : 9/16;
    const fit = Math.max(width / 400, height * ratio / 400);
    const [px, py] = style.objectPosition.split(' ').map(v => parseFloat(v) / 100);
    const left = img.offsetLeft + (width - 400*fit)*px;
    const top = img.offsetTop + (height - 400*fit/ratio)*py;
    const cx = (box[0]+box[2])*fit/2, cy = (box[1]+box[3])*fit/2;
    return {cx, cy, w:(box[2]-box[0])*fit, h:(box[3]-box[1])*fit, fit,
      left, top, width:400*fit, height:400*fit/ratio};
  }
  function clearMast(r) {
    const pad = 6 + .04*r.h, carTop = () => r.top + r.cy - r.h/2, cropped = r.cy - r.h/2 < .02*r.height;
    let need = mast + pad - carTop();
    if (need <= 0) return r;
    const move = Math.min(need, Math.max(0, mast - r.top));
    r.top += move; need -= move;
    if (need > .5 && !cropped) {
      const base = r.top + r.cy + r.h/2, room = Math.max(1, base - mast - pad), z = Math.min(1, room / r.h);
      const ox = r.left + r.cx;
      for (const k of ['cx','cy','w','h','width','height','fit']) r[k] *= z;
      r.left = ox - r.cx; r.top = base - r.cy - r.h/2;
    }
    return r;
  }
  const SWAP = {descend:.046, approach:.10, land:.16, leave:.84, lane:.954};
  const SETTLE = .03;
  const LANE_CUT_ZOOM = 1.35;
  const FAR = 2;
  const LEAF = new Set(['TOP', 'T1', 'T2', 'T3']);
  const LANE_DRIFT = .06;
  const PARK_CAP = 1.3, LEAVE_LARGER = [1.1, 1.25, 1.6, 2];
  const gm = box => Math.sqrt((box[2]-box[0])*(box[3]-box[1]));
  function model(IW, IH, box, unit = 1, left = 0, top = 0) {
    return {IW, IH, bx:(box[0]+box[2])/2, by:(box[1]+box[3])/2, gm:gm(box), w:box[2]-box[0], h:box[3]-box[1], unit, left, top};
  }
  function rectModel(r) {
    return {IW:r.width, IH:r.height, bx:r.cx, by:r.cy, gm:Math.sqrt(r.w*r.h), w:r.w, h:r.h, unit:1, left:r.left, top:r.top};
  }
  const coverScale = m => Math.max(w/m.IW, (floor-mast)/m.IH);
  const xRange = (m, u) => [w-u*(m.IW-m.bx), u*m.bx];
  const yRange = (m, u) => [floor-u*(m.IH-m.by), mast+u*m.by];
  function place(m, x, y, size) {
    const u = Math.max(size/m.gm, coverScale(m));
    const [x0,x1] = xRange(m,u), [y0,y1] = yRange(m,u);
    const cx = Math.min(x1, Math.max(x0, x)), cy = Math.min(y1, Math.max(y0, y));
    return {X:cx-u*m.bx, Y:cy-u*m.by, u, cx, cy, size:u*m.gm};
  }
  function meet(m1, m2, prefer) {
    const ranges = size => {
      const u1 = size/m1.gm, u2 = size/m2.gm, a = xRange(m1,u1), b = xRange(m2,u2), c = yRange(m1,u1), d = yRange(m2,u2);
      return [[Math.max(a[0],b[0]),Math.min(a[1],b[1])],[Math.max(c[0],d[0]),Math.min(c[1],d[1])]];
    };
    const fits = size => ranges(size).every(([lo,hi]) => lo <= hi);
    let lo = Math.max(coverScale(m1)*m1.gm, coverScale(m2)*m2.gm), hi = lo;
    if (!fits(lo)) {
      while (!fits(hi) && hi < lo*16) hi *= 1.25;
      for (let i = 0; i < 24; i++) { const mid = (lo+hi)/2; if (fits(mid)) hi = mid; else lo = mid; }
      lo = hi;
    }
    const [[x0,x1],[y0,y1]] = ranges(lo);
    const x = Math.min(x1, Math.max(x0, prefer[0])), y = Math.min(y1, Math.max(y0, prefer[1]));
    return [place(m1,x,y,lo), place(m2,x,y,lo)];
  }
  const CUT_MARGIN = 6, PARK_MID = 1.6, PARK_MAX = 2, REAR_STEPS = 120;
  const cutMemo = new Map();
  const cutKey = (m1, m2, prefer, rest1) => JSON.stringify([m1, m2, prefer, rest1, w, mast, floor]);
  function meetCut(m1, m2, prefer, rest1) {
    const key = cutKey(m1, m2, prefer, rest1);
    if (!cutMemo.has(key)) cutMemo.set(key, searchCut(m1, m2, prefer, rest1));
    return cutMemo.get(key);
  }
  function searchCut(m1, m2, prefer, rest1) {
    const ranges = (m, s) => { const u = Math.max(s/m.gm, coverScale(m)); return [xRange(m,u), yRange(m,u)]; };
    const shown = (m, s, margin) => { const c = coverScale(m), u = Math.max(s/m.gm, c), [x,y] = ranges(m,s);
      let hw = u*m.w/2 + margin, hh = u*m.h/2 + margin;
      if (hw > w/2 || hh > (floor-mast)/2) {
        if (u > c*1.001) return [[1,0],[1,0]];
        hw = Math.min(hw, w/2); hh = Math.min(hh, (floor-mast)/2);
      }
      return [[Math.max(x[0], hw), Math.min(x[1], w-hw)], [Math.max(y[0], mast+hh), Math.min(y[1], floor-hh)]]; };
    const park = (s, whole) => whole > 1 ? shown(m1,s,0) : ranges(m1,s);
    const rear = (s, whole) => whole ? shown(m2,s,CUT_MARGIN) : ranges(m2,s);
    const okA = a => a[0][0] <= a[0][1] && a[1][0] <= a[1][1];
    const fitsA = (a, s2, tol, whole) => { const b = rear(s2, whole);
      return b[0][0] <= b[0][1] && b[1][0] <= b[1][1] &&
        Math.max(a[0][0],b[0][0]) - Math.min(a[0][1],b[0][1]) <= tol[0] &&
        Math.max(a[1][0],b[1][0]) - Math.min(a[1][1],b[1][1]) <= tol[1]; };
    const low1 = coverScale(m1)*m1.gm, low2 = coverScale(m2)*m2.gm, cap = PARK_CAP*rest1*m1.gm,
      mid = PARK_MID*rest1*m1.gm, max = PARK_MAX*rest1*m1.gm;
    const steps = (lo, hi, n) => Array.from({length:n+1}, (_, i) => lo + (hi-lo)*i/n);
    const tight = [.03*w, .03*(floor-mast)], loose = [.04*w, .04*(floor-mast)], wide = [.049*w, .049*(floor-mast)];
    const last = [LEAVE_LARGER.at(-1)];
    const passes = [[tight, 2, cap, LEAVE_LARGER], [loose, 2, cap, LEAVE_LARGER], [loose, 2, mid, last],
      [tight, 1, cap, LEAVE_LARGER], [loose, 1, cap, LEAVE_LARGER], [loose, 2, max, last], [loose, 1, max, last],
      [wide, 1, max, last],
      [tight, 0, cap, LEAVE_LARGER], [tight, 0, low1*16, last]];
    let best = null, tol = tight, whole = 0;
    search: for (const [t, wh, top, limits] of passes) for (const limit of limits) {
      if (top < low1) continue;
      const rearSizes = s1 => steps(Math.max(low2, .85*s1), Math.max(low2, s1*limit), REAR_STEPS);
      const sizes = s1 => { const a = park(s1, wh); return okA(a) ? rearSizes(s1).filter(s2 => fitsA(a, s2, t, wh)) : []; };
      const any = s1 => { const a = park(s1, wh); return okA(a) && rearSizes(s1).some(s2 => fitsA(a, s2, t, wh)); };
      const grid = steps(low1, top, 12);
      const i = grid.findIndex(any);
      if (i < 0) continue;
      let lo = grid[Math.max(0, i-1)], hi = grid[i];
      for (let k = 0; i > 0 && k < 12; k++) { const mid = (lo+hi)/2; if (any(mid)) hi = mid; else lo = mid; }
      const found = sizes(hi);
      best = [hi, found.find(s2 => s2 >= hi) ?? found.at(-1)];
      tol = t; whole = wh;
      break search;
    }
    if (!best) return meet(m1, m2, prefer);
    const [s1, s2] = best, a = park(s1, whole), b = rear(s2, whole);
    const near = (v, [lo,hi]) => Math.min(hi, Math.max(lo, v));
    const p1 = [0,1].map(i => near(near(prefer[i], [b[i][0]-tol[i], b[i][1]+tol[i]]), a[i]));
    const p2 = [0,1].map(i => near(p1[i], b[i]));
    return [place(m1, p1[0], p1[1], s1), place(m2, p2[0], p2[1], s2)];
  }
  const shift = (m, pl) => 'translate(' + (pl.X-m.left) + 'px,' + (pl.Y-m.top) + 'px) scale(' + pl.u/m.unit + ')';
  const variantOf = img => img?.currentSrc.match(/-(compact|p|l)\.webp$/)?.[1] || (desktop.matches ? 'l' : 'p');
  function moveGeometry(stop, held) {
    const boxes = carBoxes[stop.el.dataset.key], shape = desktop.matches ? 'l' : 'p';
    const tall = shape === 'l' ? 225 : 400*1920/1080;
    const s = carBoxes.sprite, k = car.offsetWidth*.82/s[4];
    const distance = roadAt(stop.start - held), point = position(distance + .4*h);
    const cw = (s[2]-s[0])*k, ch = (s[3]-s[1])*k, ox = ((s[0]+s[2])/2-s[4]/2)*k, oy = ((s[1]+s[3])/2-s[5]/2)*k;
    const cos = Math.cos(point.angle), sin = Math.sin(point.angle);
    const sprite = {x:point.x + ox*cos - oy*sin, y:.4*h + ox*sin + oy*cos,
      w:Math.abs(cw*cos)+Math.abs(ch*sin), h:Math.abs(cw*sin)+Math.abs(ch*cos)};
    sprite.size = Math.sqrt(sprite.w*sprite.h);
    const make = box => { const m = model(400, tall, box); m.unit = coverScale(m); return m; };
    const H = make(boxes[shape].descent), R = make(boxes[shape].leave);
    const enter = place(H, sprite.x, sprite.y, 0), exit = place(R, sprite.x, sprite.y, 0);
    const keys = [];
    const panX = (Z, x) => Math.min(0, Math.max(w - Z*w, x - Z*sprite.x));
    const panY = (Z, y) => Math.min(mast, Math.max(floor - Z*viewHeight, y - Z*sprite.y));
    const lens = (p, Z, e, target) => {
      const qx = sprite.x + (target.cx - sprite.x)*e, qy = sprite.y + (target.cy - sprite.y)*e;
      keys.push([p, Z, panX(Z, qx), panY(Z, qy), e]);
    };
    const at = t => SETTLE + (SWAP.descend - SETTLE)*t;
    const push = (t, target) => { const e = t*t; return [(1+LANE_DRIFT) + (target.size/sprite.size - 1 - LANE_DRIFT)*e, e]; };
    lens(0, 1, 0, enter);
    lens(SETTLE, 1+LANE_DRIFT, 0, enter);
    for (const t of [.35,.6,.8,.92,1]) lens(at(t), ...push(t, enter), enter);
    const landX = Z => panX(Z, exit.cx) + Z*sprite.x, landY = Z => panY(Z, exit.cy) + Z*sprite.y;
    const off = Z => Math.abs(landX(Z) - exit.cx) > .03*w || Math.abs(landY(Z) - exit.cy) > .03*(floor-mast);
    let cutZoom = Math.min(LANE_CUT_ZOOM, exit.size/sprite.size);
    while (cutZoom*1.01 < exit.size/sprite.size && off(cutZoom)) cutZoom *= 1.01;
    const cut = {size:cutZoom*sprite.size, cx:exit.cx, cy:exit.cy};
    for (const t of [1,.92,.8,.6,.35]) lens(1-at(t), ...push(t, cut), cut);
    lens(1-SETTLE, 1+LANE_DRIFT, 0, cut);
    lens(1, 1, 0, cut);
    stop.move = {H, R, enter, exit, cut, sprite, keys, shape};
  }

  function laneAt(stop, p) {
    const keys = stop.move.keys;
    let i = 1;
    while (i < keys.length-1 && keys[i][0] < p) i++;
    const [p0,...a] = keys[i-1], [p1,...b] = keys[i];
    const t = clamp((p-p0)/((p1-p0) || 1));
    return a.map((v,j) => v + (b[j]-v)*t);
  }
  const nearStop = stop => scrollY > stop.start - 1.3*h && scrollY < stop.start + stop.range + h;
  function requestAlign(stop) {
    if (!moving || !stop.range) return;
    if (nearStop(stop)) { stop.alignWanted = false; alignCameras(stop); return; }
    const layers = [stop.landed, stop.approach, stop.descent, stop.leave].filter(Boolean);
    if (!stop.steps?.move || !layers.every(img => img.dataset.ready)) { stop.alignWanted = true; return; }
    stop.alignWanted = true;
    idle(() => { if (stop.alignWanted && !nearStop(stop)) { stop.alignWanted = false; alignCameras(stop, true); } });
  }
  function settleAlign(stop) {
    if (stop.alignWanted) { stop.alignWanted = false; alignCameras(stop); }
    else if (stop.trackQueue?.length) { while (stop.trackQueue.length) stop.trackQueue.shift()(); buildCarTrack(); }
  }
  function drainTracks(stop) {
    idle(deadline => {
      if (!stop.trackQueue.length) return;
      let n = 0;
      while (stop.trackQueue.length && (n < 2 || (deadline?.timeRemaining?.() ?? 0) > 8)) { stop.trackQueue.shift()(); n++; }
      if (stop.trackQueue.length) drainTracks(stop); else buildCarTrack();
    });
  }
  function alignCameras(stop, lazy = false) {
    const asleep = [...stop.screen.querySelectorAll('img.pd')];
    asleep.forEach(el => el.classList.remove('pd'));
    try { return alignCamerasNow(stop, lazy); } finally { asleep.forEach(el => el.classList.add('pd')); }
  }
  function alignCamerasNow(stop, lazy = false) {
    if (!stop.approach || !stop.move) return;
    for (const animation of stop.cameraTracks || []) animation.cancel();
    stop.cameraTracks = [];
    stop.trackQueue = [];
    const A = stop.approach, K = stop.landed, D = stop.descent, R = stop.leave;
    const boxes = carBoxes[stop.el.dataset.key], shape = variantOf(A), kShape = variantOf(K);
    for (const img of [A,K]) for (const prop of ['width','height','left','top']) img.style.removeProperty(prop);
    const a = clearMast(projectedCar(A, boxes[shape].approach, shape)), k = clearMast(projectedCar(K, boxes[kShape].landed, kShape));
    for (const [img,rect] of [[A,a],[K,k]]) Object.assign(img.style,{
      width:rect.width+'px',height:rect.height+'px',left:rect.left+'px',top:rect.top+'px'
    });
    if (stop.el.dataset.key === 'dpf') sizeSmoke(stop, K, k, kShape);
    const {H:hm, R:rm, enter, exit} = stop.move;
    for (const [img,m] of [[D,hm],[R,rm]]) if (img) Object.assign(img.style,{
      width:m.unit*m.IW+'px',height:m.unit*m.IH+'px',left:'0px',top:'0px'
    });
    const cap = 1.3 * (shape === 'l' ? 1920 : 1080) / (400*a.fit*devicePixelRatio);
    const centreZoom = (rect, z) => 'translate(' + (1-z)*rect.width/2 + 'px,' +
      (1-z)*rect.height/2 + 'px) scale(' + z + ')';
    const overlap = (ac, kc, ratio, aSize, kSize) => [
      Math.max(0, ac-kc*ratio), Math.min(aSize, ac+(kSize-kc)*ratio)
    ];
    const widthRatio = a.w / k.w;
    const [left,right] = overlap(a.cx,k.cx,widthRatio,a.width,k.width);
    const [top,bottom] = overlap(a.cy,k.cy,widthRatio,a.height,k.height);
    const cutZoom = Math.min(cap,Math.max(1.065,(w+1)/(right-left),(floor-mast+1)/(bottom-top)));
    const originX = Math.min(-left*cutZoom, Math.max(w-right*cutZoom,a.left+(1-cutZoom)*a.width/2));
    const originY = Math.min(mast-top*cutZoom, Math.max(floor-bottom*cutZoom,a.top+(1-cutZoom)*a.height/2));
    const targetX = originX+a.cx*cutZoom, targetY = originY+a.cy*cutZoom;
    const landedZoom = cutZoom * widthRatio;
    const landCut = 'translate(' + (targetX-k.left-k.cx*landedZoom) + 'px,' +
      (targetY-k.top-k.cy*landedZoom) + 'px) scale(' + landedZoom + ')';
    const aCut = 'translate('+(originX-a.left)+'px,'+(originY-a.top)+'px) scale('+cutZoom+')';
    const am = rectModel(a), km = rectModel(k);
    const [hMid, aMid] = meet(hm, am, [targetX, targetY]);
    const rest = w < 900 ? 1.016 : 1;
    const kRest = {X:k.left+(1-rest)*k.width/2, Y:k.top+(1-rest)*k.height/2, u:rest};
    const prefer = [kRest.X+rest*k.cx, kRest.Y+rest*k.cy];
    if (lazy && !cutMemo.has(cutKey(km, rm, prefer, rest))) {
      stop.alignWanted = true;
      idle(() => {
        if (!stop.alignWanted) return;
        meetCut(km, rm, prefer, rest);
        idle(() => { if (stop.alignWanted) { stop.alignWanted = false; alignCameras(stop, true); } });
      });
      return;
    }
    const [, rOut] = meetCut(km, rm, prefer, rest);
    stop.models = {km, rm, rest, prefer:[kRest.X+rest*k.cx, kRest.Y+rest*k.cy], w, mast, floor};
    stop.swaps = {enter, hMid, aMid, aCut:{X:originX,Y:originY,u:cutZoom}, rOut, exit};
    const track = (el, frames) => lazy ? stop.trackQueue.push(() => make(el, frames)) : make(el, frames);
    function make(el, frames) {
      const keys = frames.map(([px, props]) => ({...props, offset:clamp(px/stop.range)}));
      const anim = el.animate(keys,scrollTrack ? {timeline:scrollTrack,fill:'both',rangeStart:stop.start+'px',rangeEnd:(stop.start+stop.range)+'px'}
        : {duration:1000,fill:'both'});
      if (!scrollTrack) {
        anim.pause();
        anim.currentTime = 1000*clamp((scrollY-stop.start)/stop.range);
      }
      stop.cameraTracks.push(anim);
    }
    const present = {H:stop.el.classList.contains('has-descent'), A:stop.el.classList.contains('has-approach'),
      K:stop.el.classList.contains('has-landed'), R:stop.el.classList.contains('has-leave')};
    const layers = {H:D, A, K, R};
    const order = ['H','A','K','R'].filter(n => present[n] && layers[n]);
    stop.order = order;
    stop.cleanAfter = !!stop.studio.el && order.includes('K') && order.includes('R');
    const aMidT = shift(am, aMid);
    track(A,[[0,{transform:aMidT}],[at(stop,SWAP.approach),{transform:aMidT}],[at(stop,SWAP.land),{transform:aCut}],
      [at(stop,SWAP.leave),{transform:aCut}],[at(stop,1-SWAP.approach),{transform:aMidT}],[stop.range,{transform:aMidT}]]);
    const kMoves = [[0,{transform:landCut}],[at(stop,.16),{transform:landCut}],[at(stop,.193),{transform:centreZoom(k,rest)}],
      [at(stop,SQ - .01),{transform:centreZoom(k,rest+.02)}],[stop.range,{transform:centreZoom(k,rest+.02)}]];
    track(K, kMoves);
    if (stop.smoke) track(stop.smoke, kMoves);
    if (D) {
      const start = shift(hm, enter), end = shift(hm, hMid);
      track(D,[[0,{transform:start}],[at(stop,SWAP.descend),{transform:start}],[at(stop,SWAP.approach),{transform:end}],[stop.range,{transform:end}]]);
    }
    if (R) {
      const start = shift(rm, rOut), end = shift(rm, exit);
      track(R,[[0,{transform:start}],[at(stop,SWAP.leave),{transform:start}],[at(stop,SWAP.lane),{transform:end}],[stop.range,{transform:end}]]);
    }
    track(stop.meter, [[0,{transform:'scaleX(0)'}],[at(stop,.22),{transform:'scaleX(0)'}],[at(stop,.8),{transform:'scaleX(1)'}],[stop.range,{transform:'scaleX(1)'}]]);
    if (lazy) drainTracks(stop); else buildCarTrack();
  }
  function buildCarTrack() { invalidate(); }
  const RANK = {H:0, A:1, K:2, R:3};
  const plateEl = (stop, n) => n === 'H' ? stop.descent : n === 'A' ? stop.approach : n === 'K' ? stop.landed : n === 'R' ? stop.leave : null;
  function instant(el, on) {
    el.style.transition = 'none';
    el.classList.toggle('lit', on);
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; }));
  }
  function showPlate(stop, n) {
    if (stop.plateNow === n) return;
    const now = performance.now();
    if (n !== null && now < (stop.plateBusy || 0)) {
      if (!stop.plateTimer) stop.plateTimer = setTimeout(() => { stop.plateTimer = 0; invalidate(); }, stop.plateBusy - now + 4);
      return;
    }
    stop.plateBusy = n === null ? 0 : now + 180;
    stop.plateNow = n;
    const to = n ? plateEl(stop, n) : null;
    const lit = ['H','A','K','R'].filter(m => m !== n && plateEl(stop, m)?.classList.contains('lit'));
    const covered = n && lit.some(m => RANK[m] > RANK[n]);
    if (to) { if (covered) instant(to, true); else to.classList.add('lit'); }
    for (const m of lit) {
      const el = plateEl(stop, m);
      if (!n || RANK[m] > RANK[n]) el.classList.remove('lit');
      else setTimeout(() => { if (stop.plateNow !== m && el.classList.contains('lit')) instant(el, false); }, 280);
    }
    if (stop.smoke) stop.smoke.classList.toggle('lit', n === 'K');
    if (stop === active || !n) car.classList.toggle('hid', !!n);
  }
  function wakePics(host) { for (const img of host.querySelectorAll('img')) if (img.naturalWidth) img.decode().catch(() => {}); }
  function pictureSpan(stop, n) {
    const win = stop.studio.el ? studioWindow(stop) : null;
    const end = {H:at(stop, SWAP.approach), A:at(stop, SWAP.land), K:win ? win.s0 : at(stop, SWAP.leave), R:at(stop, SWAP.lane)};
    const from = {H:at(stop, SWAP.descend), A:at(stop, SWAP.approach), K:at(stop, SWAP.land), R:win ? win.s0 : at(stop, SWAP.leave)};
    return [from[n], end[n]];
  }
  function restPictures(stop, px) {
    for (const n of stop.order) {
      const el = plateEl(stop, n);
      if (!el) continue;
      const [a, b] = pictureSpan(stop, n), dorm = px < a - .7*h || px > b + .3*h;
      if (dorm !== !!el.dorm) { el.dorm = dorm; el.classList.toggle('pd', dorm); if (!dorm && el.naturalWidth) el.decode().catch(() => {}); }
    }
  }
  function stageState(stop, px, win) {
    let plate = null;
    if (tracksReady(stop) && stop.order?.length && px < at(stop, SWAP.lane)) {
      const marks = {H:at(stop, SWAP.descend), A:at(stop, SWAP.approach), K:at(stop, SWAP.land), R:at(stop, SWAP.leave)};
      for (const n of stop.order) if (px >= marks[n]) plate = n;
      if (win && plate === 'K' && stop.cleanAfter && px >= win.s0) {
        const t = stop.studio.coveredAt ? performance.now() - stop.studio.coveredAt : -1;
        if (t > 320) plate = 'R';
        else if (!stop.coverTimer) stop.coverTimer = setTimeout(() => { stop.coverTimer = 0; invalidate(); }, t < 0 ? 340 : 330 - t);
      }
    }
    showPlate(stop, plate);
    const card = px >= at(stop, CARD_IN) && px < (win ? win.s0 : at(stop, SWAP.leave));
    if (card !== stop.actionable) { stop.el.classList.toggle('actionable', card); stop.actionable = card; }
  }
  let nextEl = null, nextKey = null, heroOut = 0, quoteTop = Infinity, quoteGate = Infinity;
  const mastEl = document.querySelector('.home-mast');
  let atHero = null, heroGone = null, heroGoneY = Infinity;
  const heroEl = journey.querySelector('.e8-hero');
  function updateNext(y, current) {
    const hero = moving && y < heroOut;
    if (hero !== atHero) { atHero = hero; mastEl?.classList.toggle('at-hero', hero); }
    const gone = moving && y >= heroGoneY;
    if (gone !== heroGone) { heroGone = gone; heroEl?.classList.toggle('gone', gone); }
    if (!nextEl) return;
    let target = null;
    const cardUp = current && (current.actionable || current.studio.actionable);
    if (moving && !cardUp && y > heroOut && y < quoteGate && !quoteCard?.classList.contains('q-shown')) {
      target = 'quote';
      for (const stop of stops) {
        const done = stop.start + (stop.studio.el ? studioWindow(stop).s1 : at(stop, SWAP.leave));
        if (y < done) { target = stop; break; }
      }
    }
    const key = target ? (target === 'quote' ? 'quote' : target.el.dataset.key) : '';
    if (key === nextKey) return;
    nextKey = key;
    if (target) {
      const i = stops.indexOf(target);
      const name = target === 'quote' ? 'Get a quote' : (target.menu.querySelector('.jtitle')?.textContent || '').trim();
      nextEl.firstChild.textContent = target === 'quote' ? 'Next' : 'Next stop · ' + (i + 1) + ' of ' + stops.length;
      nextEl.lastChild.textContent = name;
    }
    nextEl.classList.toggle('on', !!target);
  }

  function measure(y) {
    for (const item of pending) item.atY = undefined;
    viewHeight = view.offsetHeight;
    const css = getComputedStyle(document.body), base = parseFloat(css.getPropertyValue('--base')) || 2,
      span = parseFloat(css.getPropertyValue('--studio')) || 0;
    h = stops[0].el.getBoundingClientRect().height / (1 + base + span);
    w = journey.clientWidth;
    mast = document.querySelector('.home-mast').offsetHeight;
    const barTop = document.querySelector('.quick-bar').getBoundingClientRect().top;
    floor = barTop > h/2 ? Math.min(h,barTop) : h;
    lastScroll = document.documentElement.scrollHeight - innerHeight;
    route = paths[desktop.matches ? 'desktop' : 'phone'];
    unit = w / route[0].width;
    verge = w >= 900 ? Math.min(28, Math.max(20, 28 * unit)) : 0;
    let offset = 0;
    offsets = route.map(path => {
      const top = offset;
      offset += path.height * unit;
      return top;
    });
    park = offsets.at(-1) + route.at(-1).points.at(-1)[1] * unit;
    limit = journey.offsetHeight;
    stops.forEach(stop => {
      stop.start = stop.el.getBoundingClientRect().top + y;
      stop.range = stop.el.offsetHeight - h;
      stop.base = Math.min(stop.range, base*h);
      stop.studio.span = stop.range - stop.base;
    });
    let laid = 0;
    tileMap = tiles.map((tile, i) => {
      const m = {d:laid, len:tile.offsetHeight, road:offsets[i], roadLen:route[i].height*unit};
      laid += m.len;
      return m;
    });
    let before = 0;
    for (const stop of stops) {
      moveGeometry(stop, before);
      before += stop.range;
    }
    stops.forEach(sizeStudio);
    stops.forEach(alignCameras);
    const totalPins = stops.reduce((sum, stop) => sum + stop.range, 0);
    parkingEnd = Math.min(park, roadAt(lastScroll - totalPins) + .4 * h - 2);
    window.F1J?.progress(journey, scrollTrack, stops.at(-1).start + stops.at(-1).range, h);
    const heroText = [...tiles[0].querySelectorAll('h1, p, li, a')].filter(el => el.offsetParent);
    const heroBottom = heroText.length ? Math.max(...heroText.map(el => el.getBoundingClientRect().bottom + y)) : 0;
    heroOut = heroBottom - mast - 20;
    heroOut = Math.min(heroOut, stops[0].start);
    heroGoneY = Math.min(heroBottom - mast + 2, stops[0].start - 2);
    if (quoteCard) {
      const shift = new DOMMatrixReadOnly(getComputedStyle(quoteCard).transform).m42 || 0;
      quoteTop = quoteCard.getBoundingClientRect().top - shift + y;
    } else quoteTop = Infinity;
    const capBottom = nextEl ? innerHeight - (parseFloat(getComputedStyle(nextEl).bottom) || 0) : floor;
    quoteGate = quoteTop - capBottom - 24;
    window.F1J?.rail(journey, stops, active, y);
    document.documentElement.classList.toggle('native-pin', nativePlate);
    plates.forEach((plate, i) => {
      plate.style.top = offsets[i] + 'px';
      plate.style.height = (route[i].height * unit + 2) + 'px';
    });
    if (scrollTrack) {
      for (const animation of tracks.splice(0)) animation.cancel();
      const lanes = [], zooms = [], shades = [];
      let held = 0;
      const lane = (y, distance) => lanes.push({offset:y/lastScroll, transform:'translateY(' + (-distance) + 'px)'});
      camera.style.transformOrigin='0 0';
      const lens = (y, [Z,tx,ty,shade]) => {
        zooms.push({offset:y/lastScroll,transform:'translate3d('+tx+'px,'+ty+'px,0) scale('+Z+')'});
        shades.push({offset:y/lastScroll,opacity:.085*shade});
      };
      lane(0,0);
      const hero = heroFrame();
      if (hero) {
        zooms.push({offset:0, transform:'translate3d('+hero.tx+'px,'+hero.ty+'px,0) scale('+hero.Z+')', easing:'cubic-bezier(.45,0,.55,1)'}, {offset:hero.end/lastScroll, transform:'translate3d(0px,0px,0) scale(1)'});
        shades.push({offset:0, opacity:0});
      } else lens(0,[1,0,0,0]);
      const marks = new Set([0, lastScroll, Math.min(limit, lastScroll)]);
      for (const stop of stops) {
        marks.add(stop.start); marks.add(stop.start+stop.range);
        for (const [p,...key] of stop.move.keys) lens(stop.start+at(stop,p),key);
        held += stop.range;
      }
      for (const t of tileMap) for (const d of [t.d, t.d + t.len]) { const yy = scrollOfDist(d - .4*h); if (yy > 0 && yy < lastScroll) marks.add(yy); }
      lanes.length = 0;
      for (const yy of [...marks].sort((a, b) => a - b)) lane(yy, roadAt(distOfScroll(yy)));
      lens(lastScroll,[1,0,0,0]);
      for (const [layer,keys] of [[road,lanes],[camera,zooms],[dim,shades]]) {
        for (let i = 1; i < keys.length; i++) if (keys[i].offset < keys[i-1].offset) keys[i].offset = keys[i-1].offset;
        tracks.push(layer.animate(keys,{timeline:scrollTrack,fill:'both'}));
      }
    }
    dirty = false;
  }
  const HERO_ZOOM = 1.62, HERO_OUT = .62, HERO_AT = [.735, .55];
  const wide = matchMedia('(min-width:900px)');
  function heroFrame() {
    if (!wide.matches || !offsets) return null;
    const point = position(.4*h), Z = HERO_ZOOM;
    const tx = Math.min(0, Math.max(w - Z*w, HERO_AT[0]*w - Z*point.x));
    const ty = Math.min(0, Math.max(viewHeight - Z*viewHeight, HERO_AT[1]*viewHeight - Z*.4*h));
    return {Z, tx, ty, end:Math.min(HERO_OUT*h, stops[0].start - .5*h)};
  }
  function heroLens(y, hero) {
    const t = ease(clamp(y/hero.end)), Z = hero.Z + (1 - hero.Z)*t;
    return [Z, hero.tx*(1 - t), hero.ty*(1 - t)];
  }
  function readY() {
    if (scrollTrack && !dirty && lastScroll > 0) {
      const t = scrollTrack.currentTime;
      if (t && t.unit === 'percent') return t.value * lastScroll / 100;
    }
    return window.scrollY;
  }
  let tileMap = [];
  function roadOf(d) {
    let t = null;
    for (const m of tileMap) if (m.d <= d) t = m;
    if (!t) return d;
    const k = d - t.d;
    return k <= t.len ? t.road + k*t.roadLen/t.len : t.road + t.roadLen + (k - t.len);
  }
  const roadAt = d => roadOf(d + .4*h) - .4*h;
  function distOfScroll(y) {
    const s = Math.min(y, limit);
    return s - stops.reduce((sum, stop) => sum + clamp(s - stop.start, stop.range), 0);
  }
  function scrollOfDist(d) {
    let y = d;
    for (const stop of stops) if (stop.start < y) y += stop.range;
    return y;
  }
  function laneX(distance) {
    let index = offsets.length - 1;
    while (index > 0 && offsets[index] > distance) index--;
    const points = route[index].points;
    const localY = (distance - offsets[index]) / unit;
    let hi = points.length - 1, lo = 0;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (points[mid][1] < localY) lo = mid;
      else hi = mid;
    }
    const [x0, y0] = points[lo], [x1, y1] = points[hi];
    const t = clamp((localY - y0) / (y1 - y0));
    return verge + unit * (x0 + (x1 - x0) * t);
  }

  function position(distance) {
    const before = Math.max(0, distance - 60 * unit);
    const after = Math.min(park, distance + 60 * unit);
    return {x:laneX(distance), angle:-Math.atan2(laneX(after) - laneX(before), after - before)};
  }
  const DPF_PIPES = {l:[[.638,.605],[.838,.605]], p:[[.163,.495],[.566,.495]], compact:[[.286,.325],[.613,.325]]};
  let puffSprites = null;
  function smokeSprites() {
    return [0, 1, 2].map(k => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      for (let i = 0; i < 14; i++) {
        const a = (i + k*.7)*2.4, r = 5 + ((i*37 + k*11) % 8);
        const x = 32 + Math.cos(a)*(5 + (i % 4)*4), y = 32 + Math.sin(a)*(4 + (i % 3)*4);
        const gr = g.createRadialGradient(x, y, 0, x, y, r + 8);
        gr.addColorStop(0, 'rgba(196,176,160,.34)'); gr.addColorStop(.6, 'rgba(176,160,148,.12)'); gr.addColorStop(1, 'rgba(170,156,146,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      }
      return c;
    });
  }
  function sizeSmoke(stop, K, rect, shape) {
    if (!stop.smoke) {
      const c = document.createElement('canvas');
      c.className = 'dpf-smoke'; c.setAttribute('aria-hidden', 'true');
      K.closest('picture').after(c);
      stop.smoke = c; stop.puffs = []; stop.smokeLoop = 0;
    }
    const c = stop.smoke;
    Object.assign(c.style, {width:rect.width + 'px', height:rect.height + 'px', left:rect.left + 'px', top:rect.top + 'px'});
    c.width = Math.max(2, Math.round(rect.width/2)); c.height = Math.max(2, Math.round(rect.height/2));
    const pipes = DPF_PIPES[shape] || DPF_PIPES.p;
    stop.pipes = pipes.map(([fx, fy]) => [fx*c.width, fy*c.height]);
    stop.puffUnit = Math.max(8, Math.abs(stop.pipes[1][0] - stop.pipes[0][0]));
    stop.puffs = [];
  }
  function smokeBeat(stop, px, win) {
    const on = moving && px > at(stop, SWAP.land) && (!win || px < win.inA);
    if (on && !stop.smokeOn) { stop.smokeOn = true; stop.smokeFrom = performance.now(); }
    if (!on) stop.smokeOn = false;
    if (!on && stop.puffs.length && (!win || px < 0 || px >= win.inB || px <= at(stop, SWAP.land - XF))) {
      stop.puffs = []; stop.smoke?.getContext('2d').clearRect(0, 0, stop.smoke.width, stop.smoke.height);
    }
    if ((stop.smokeOn || stop.puffs.length) && !stop.smokeLoop) stop.smokeLoop = requestAnimationFrame(t => smokeTick(stop, t, t));
  }
  function smokeTick(stop, now, last) {
    const c = stop.smoke, g = c.getContext('2d'), u = stop.puffUnit, dt = Math.min(.05, (now - last)/1000);
    puffSprites ||= smokeSprites();
    const rest = now - Math.max(scrolledAt, stop.smokeFrom || 0);
    const rate = !stop.smokeOn || document.hidden ? 0 : Math.min(1, (now - stop.smokeFrom)/400) * (rest < 3500 ? 1 : Math.max(0, 1 - (rest - 3500)/1500));
    if (rate > 0) for (const [x, y] of stop.pipes) {
      stop.carry = (stop.carry || 0) + rate*11*dt;
      while (stop.carry >= 1 && stop.puffs.length < 90) {
        stop.carry -= 1;
        stop.puffs.push({x:x + (Math.random() - .5)*.04*u, y, vx:(Math.random() - .5)*.3*u, vy:(.12 + Math.random()*.16)*u,
          life:2.6 + Math.random()*.9, t:0, s0:(.08 + Math.random()*.05)*u, grow:(.9 + Math.random()*.5)*u,
          a:.15 + Math.random()*.1, k:Math.floor(Math.random()*3), rot:Math.random()*6.28, spin:(Math.random() - .5)*.5});
      }
    }
    g.clearRect(0, 0, c.width, c.height);
    stop.puffs = stop.puffs.filter(q => (q.t += dt) < q.life);
    for (const q of stop.puffs) {
      const f = q.t/q.life;
      q.vy = q.vy*Math.pow(.4, dt) - .5*u*dt; q.vx = q.vx*Math.pow(.6, dt) - .14*u*dt;
      q.x += q.vx*dt; q.y += q.vy*dt; q.rot += q.spin*dt;
      const size = q.s0 + q.grow*Math.pow(f, .7), alpha = q.a*Math.min(1, f/.08)*Math.pow(1 - f, 1.1);
      g.globalAlpha = alpha;
      g.setTransform(Math.cos(q.rot), Math.sin(q.rot), -Math.sin(q.rot), Math.cos(q.rot), q.x, q.y);
      g.drawImage(puffSprites[q.k], -size/2, -size/2, size, size);
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
    if (moving && (stop.puffs.length || rate > 0)) stop.smokeLoop = requestAnimationFrame(t => smokeTick(stop, t, now));
    else { stop.smokeLoop = 0; g.clearRect(0, 0, c.width, c.height); }
  }

  function titleFrame(stop, q, px) {
    const win = stop.studio.el ? studioWindow(stop) : null;
    stageState(stop, px, win);
    if (!scrollTrack) for (const animation of stop.cameraTracks || []) animation.currentTime = 1000*px/stop.range;
    if (stop.smoke) smokeBeat(stop, px, win);
    if (win && px > win.inA - h && px < win.outB + h) {
      if (drawStudio(stop, px)) { again = true; wake(); }
    }
  }

  function draw(time) {
    frame = 0;
    if (!moving) return;
    if (time < followUntil) wake();
    const y = readY();
    if (y !== dirY) { scrollDir = Math.sign(y - dirY); dirY = y; }
    if (manual && y !== inputY) direction = Math.sign(y - inputY);
    inputY = y;
    stagePending(y);
    const busy = again;
    again = false;
    if (!dirty && y === paintedY && shown === lastTarget && !busy) return;
    const resized = dirty;
    if (dirty) measure(y);
    const scroll = clamp(y, limit);
    let distance = scroll, current = null, progress = 0, px = 0;
    for (const stop of stops) {
      const elapsed = clamp(scroll - stop.start, stop.range);
      distance -= elapsed;
      if (elapsed > 0 && elapsed < stop.range) {
        current = stop;
        px = elapsed;
        progress = qOf(stop, elapsed);
      }
    }
    const {fetch: near, live} = studioAhead(y), ni = stops.indexOf(near);
    for (const [k, stop] of stops.entries()) {
      if (!stop.studio.el) continue;
      if (stop === live) loadStudio(stop);
      else {
        dropStudio(stop);
        if (stop === near) fetchStudio(stop);
        else if (ni >= 0 && ni - k !== 1) forgetStudio(stop);
      }
    }
    distance = roadAt(distance);
    if (offsets) for (let i = 0; i < plates.length; i++) if (plateState[i] === null && offsets[i] < distance + 1.6*viewHeight) preparePlate(i);
    if (offsets) for (let i = 0; i < plates.length; i++) if (plateState[i]) {
      const top = offsets[i], bottom = top + route[i].height*unit;
      const dorm = bottom < distance - .6*viewHeight || top > distance + 1.5*viewHeight;
      if (dorm !== plates[i].dorm) { plates[i].dorm = dorm; plates[i].classList.toggle('pdorm', dorm); if (!dorm) wakePics(plates[i]); }
    }
    for (const stop of stops) {
      if ((stop.alignWanted || stop.trackQueue?.length) && nearStop(stop)) settleAlign(stop);
      const far = stop !== stops.at(-1) && y > stop.start + stop.range + FAR*h;
      if (far !== stop.far) { stop.el.classList.toggle('far', far); stop.far = far; }
      if (stop.order?.length) restPictures(stop, y - stop.start);
    }
    const changedStop = current !== active;
    if (changedStop) {
      if (active) {
        if (!scrollTrack) for (const animation of active.cameraTracks || []) animation.currentTime = 0;
        active.el.classList.remove('active', 'actionable');
        active.actionable = false;
        active.menu.inert = false;
        showPlate(active, null);
        if (active.smoke) smokeBeat(active, -1, null);
        if (active.studio.el) { active.studio.actionable = false; active.studio.el.classList.remove('actionable', 'up'); if (active.studio.copy) active.studio.copy.inert = true; window.F1J?.studio(journey, false); }
      }
      active = current;
      journey.classList.toggle('in-stop', !!current);
      window.F1J?.rail(journey, stops, current, y);
    }
    if (scrollTrack) {
      const centre = distance+y-scroll+.4*h, gate = offsets.at(-1);
      const at = Math.min(park,centre+(park-parkingEnd)*ramp(centre,gate,parkingEnd));
      if (resized || at !== shown || distance !== lastY) {
        const point = position(at);
        car.style.transform = 'translate3d(' + point.x.toFixed(2) + 'px,' + (at-distance).toFixed(2) +
          'px,0) translate(-50%,-50%) rotate(' + point.angle.toFixed(5) + 'rad)';
      }
      if (current) {
        if (changedStop) current.el.classList.add('active');
        titleFrame(current, progress, px);
      }
      updateNext(y, current);
      debugPaint(y);
      paintedY = y;
      lastY = distance;
      lastTarget = shown = at;
      return;
    }
    const worldScroll = distance + y - scroll;
    const parking = ramp(worldScroll + .4 * h, offsets.at(-1), parkingEnd);
    const target = Math.min(park, worldScroll + .4 * h + (park - parkingEnd) * parking);
    const previousDistance = shown, gap = target - shown;
    shown = resized || !Number.isFinite(shown) || current ? target
      : target - Math.sign(gap) * Math.min(8, Math.abs(gap) * Math.exp(-Math.min(90, time - lastTime) / 32));
    if (Math.abs(target - shown) < .08) shown = target;
    if (resized || distance !== lastY) road.style.transform = 'translate3d(0,' + (-distance).toFixed(3) + 'px,0)';
    if (resized || changedStop || previousDistance !== shown || distance !== lastY) {
      const carPoint = position(shown), carY = shown - distance;
      car.style.transform = 'translate3d(' + carPoint.x.toFixed(2) + 'px,' + carY.toFixed(2) + 'px,0) translate(-50%,-50%) rotate(' + carPoint.angle.toFixed(4) + 'rad)';
    }
    if (current && current.move) {
      const [Z, tx, ty, shade] = laneAt(current, progress);
      camera.style.transformOrigin = '0 0';
      camera.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + Z + ')';
      dim.style.opacity = .085 * shade;
    } else if (heroNow(y)) {
      const [Z, tx, ty] = heroLens(y, heroNow(y));
      camera.style.transformOrigin = '0 0';
      camera.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + Z + ')';
    } else if (camera.style.transform) {
      camera.style.transform = '';
      car.style.opacity = '';
      dim.style.opacity = '';
    }
    if (current) {
      if (!current.el.classList.contains('active')) current.el.classList.add('active');
      titleFrame(current, progress, px);
    }
    updateNext(y, current);
    debugPaint(y);
    paintedY = y;
    lastTarget = target;
    lastY = distance;
    lastTime = time;
    if (shown !== target) wake();
  }

  let heroMemo = null, heroKey = '';
  function heroNow(y) {
    const key = w + ',' + h + ',' + viewHeight;
    if (key !== heroKey) { heroKey = key; heroMemo = heroFrame(); }
    return heroMemo && y < heroMemo.end ? heroMemo : null;
  }
  let lastTime = performance.now(), again = false;
  function wake() { if (moving && !frame) frame = requestAnimationFrame(draw); }
  function invalidate() { paintedY = NaN; wake(); }
  function restDapple() {
    if (!dappleOff) { dappleOff = true; dapple.style.transition = 'none'; dapple.style.opacity = '0'; }
    clearTimeout(dappleTimer);
    dappleTimer = setTimeout(() => { dappleOff = false; dapple.style.transition = 'opacity 400ms ease-out'; dapple.style.opacity = ''; }, 350);
  }
  function followScroll() {
    restDapple();
    followUntil = performance.now() + 80;
    scheduleRest();
    wake();
  }
  function resize() { dirty = true; wake(); }
  function goToStop(stop) {
    if (!moving || !stop) return;
    if (dirty) measure(window.scrollY);
    window.scrollTo(0, stop.start + at(stop, .3));
    wake();
  }

  function hashTarget() {
    if (!moving || !location.hash) return;
    const id = location.hash.slice(1);
    goToStop(id === 'services' ? stops[0] : stops.find(stop => stop.el.id === id));
  }

  const idle = window.requestIdleCallback
    ? fn => requestIdleCallback(fn, {timeout:80}) : fn => setTimeout(fn, 0);

  async function warmJourney() {
    if (!moving) return;
    await Promise.allSettled([...plates[0].querySelectorAll('img'), ...car.querySelectorAll('img')]
      .map(img => img.decode()));
    requestAnimationFrame(() => requestAnimationFrame(() => idle(() => {
      if (!moving) return;
      const top = el => el.getBoundingClientRect().top + scrollY;
      pending = [];
      stops.forEach((stop, k) => {
        const at = () => top(stop.el) - 3*innerHeight;
        pending.push({at, run:() => { prepare(stop, 'plate'); return stop.screen; }},
          {at, run:() => { preparePlate(k+1); return plates[k+1]; }},
          {at, run:() => { preparePlate(k+2); return plates[k+2]; }},
          {at, run:() => { prepare(stop, 'approach'); return stop.screen; }},
          {at, run:() => { prepare(stop, 'move'); stop.el.classList.add('staged'); return stop.screen; }});
      });
      plates.slice(stops.length+1).forEach((plate, j) => pending.push({at:() => top(tiles[j+stops.length+1]) - 3*innerHeight, run:() => {
        preparePlate(j+stops.length+1);
        tiles[j+stops.length+1].querySelector('.extras,.quote')?.classList.add('staged');
        return plate;
      }}));
      setTimeout(() => { pending.forEach((item, n) => { item.early = n < 5; }); stagePending(); }, 1200);
      const blocks = [...document.querySelectorAll('.menu-copy,.extras,.quote')];
      const layOne = () => { const el = blocks.shift(); if (!el || !moving) return; el.classList.add('laid'); el.offsetHeight; idle(layOne); };
      setTimeout(() => idle(layOne), 1500);
      setTimeout(warmFirstStop, 1300);
    })));
  }
  function warmFirstStop(tries = 0) {
    const stop = stops[0];
    if (!moving || stop.warmed || tries > 120) return;
    const ready = [stop.landed, stop.approach, stop.descent, stop.leave].every(img => img?.dataset.ready)
      && stop.cameraTracks?.length && !stop.alignWanted && !stop.trackQueue?.length;
    if (stop.el.getBoundingClientRect().top < innerHeight) { stop.warmed = true; return; }
    if (!ready || performance.now() - scrolledAt < 250 || touching) { setTimeout(() => warmFirstStop(tries + 1), 150); return; }
    stop.warmed = true;
    const dy = stop.screen.getBoundingClientRect().top;
    stop.screen.style.transform = 'translate3d(0,' + (-dy).toFixed(1) + 'px,0)';
    stop.screen.style.clipPath = 'inset(0 calc(100% - 2px) calc(100% - 2px) 0)';
    stop.el.classList.add('warm');
    setTimeout(() => requestAnimationFrame(() => {
      stop.el.classList.remove('warm');
      stop.screen.style.removeProperty('transform');
      stop.screen.style.removeProperty('clip-path');
    }), 500);
  }
  let pending = [], staging = false;
  function stagePending(y = scrollY) {
    if (!moving || staging || !pending.length) return;
    const i = pending.findIndex(item => (y > 0 || item.early) && y >= (item.atY ??= item.at()));
    if (i < 0) return;
    const [item] = pending.splice(i, 1);
    staging = true;
    const host = item.run();
    const imgs = host ? [...host.querySelectorAll('img')].filter(img => !img.dataset.staged) : [];
    imgs.forEach(img => { img.dataset.staged = 1; });
    Promise.allSettled(imgs.map(img => img.decode())).then(() => setTimeout(() => { staging = false; stagePending(); }, 90));
  }
  addEventListener('load', warmJourney, {once:true});
  const quoteCard = journey.querySelector('#contact'), quickBar = document.querySelector('.home .quick-bar');
  if (quoteCard && window.IntersectionObserver) new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio >= .15) quoteCard.classList.add('q-shown');
    else if (!entry.isIntersecting) quoteCard.classList.remove('q-shown');
    invalidate();
    quickBar?.classList.toggle('q-hide', entry.intersectionRatio >= .35);
  }, {threshold:[0, .15, .35]}).observe(quoteCard);
  else quoteCard?.classList.add('q-shown');
  const barRecheck = () => setTimeout(() => {
    if (!quoteCard || !quickBar) return;
    const r = quoteCard.getBoundingClientRect(), seen = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    quickBar.classList.toggle('q-hide', r.height > 0 && seen / r.height >= .35);
    if (seen / (r.height || 1) >= .15) quoteCard.classList.add('q-shown');
  }, 300);
  addEventListener('load', barRecheck, {once:true});
  addEventListener('hashchange', barRecheck);
  if (location.hash) barRecheck();

  let dappleOff = false, dappleTimer = 0;
  const dapple = document.createElement('i');
  dapple.className = 'car-dapple'; dapple.appendChild(document.createElement('b'));
  afterFirstPaint(() => car.appendChild(dapple));
  const viewWatch = window.IntersectionObserver
    ? new IntersectionObserver(list => list.forEach(e => e.target.classList.toggle('in-view', e.isIntersecting)), {rootMargin:'0px'}) : null;
  function motion() {
    moving = !reduced.matches && !broken;
    document.documentElement.classList.toggle('moving', moving);
    fallbackObserver?.disconnect();
    if (moving) {
      if (!nextEl) {
        nextEl = journey.appendChild(document.createElement('p'));
        nextEl.className = 'jnext'; nextEl.setAttribute('aria-hidden', 'true');
        nextEl.append(document.createElement('span'), document.createElement('b'));
      }
      stops.forEach(stop => { if (stop.studio.copy && !stop.studio.actionable) stop.studio.copy.inert = true; });
      plates.forEach(plate => road.append(plate));
      stops.forEach(stop => stop.studio.el && stop.screen.append(stop.studio.el));
      camera.append(car);
      preparePlate(0);
      if (document.readyState === 'complete') warmJourney();
      dirty = true;
      wake();
    } else {
      for (const animation of tracks.splice(0)) animation.cancel();
      stops.forEach(stop => {
        for (const animation of stop.cameraTracks || []) animation.cancel();
        stop.el.classList.remove('active', 'actionable', 'far');
        stop.far = undefined;
        stop.reveal = undefined;
        stop.actionable = false;
        [stop.menu, stop.landed, stop.approach, stop.descent, stop.leave, stop.meter, stop.studio.el, stop.studio.canvas, stop.studio.copy].forEach(el => el?.removeAttribute('style'));
        stop.menu.inert = false;
        if (stop.studio.copy) stop.studio.copy.inert = false;
        stop.studio.el?.classList.remove('labelled', 'actionable');
        dropStudio(stop);
      });
      active = null;
      journey.classList.remove('in-studio');
      delete journey.dataset.jstate;
      window.F1J?.progress(journey, null);
      plates.forEach((plate, i) => {
        plate.style.removeProperty('top');
        plate.style.removeProperty('height');
        plate.hidden = false;
        tiles[i].prepend(plate);
      });
      for (const stop of stops) { for (const el of [stop.landed, stop.approach, stop.descent, stop.leave, stop.smoke]) el?.classList.remove('lit'); stop.plateNow = undefined; stop.studio.el?.classList.remove('up'); }
      car.classList.remove('hid');
      nextEl?.classList.remove('on'); nextKey = null; mastEl?.classList.remove('at-hero'); atHero = null; heroEl?.classList.remove('gone'); heroGone = null;
      car.style.removeProperty('transform');
      car.style.removeProperty('opacity');
      tiles.at(-1).append(car);
      stops.forEach(stop => stop.studio.el && stop.screen.after(stop.studio.el));
      fallbackObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            materialize(entry.target);
            fallbackObserver.unobserve(entry.target);
          }
        });
      }, {rootMargin:'100% 0px'});
      [...plates, ...stops.map(stop => stop.screen), ...stops.map(stop => stop.studio.el?.querySelector('.studio-stage')).filter(Boolean)]
        .forEach(el => fallbackObserver.observe(el));
    }
  }

  document.addEventListener('focusin', event => {
    const stop = stops.find(item => item.menu.contains(event.target));
    if (stop && !stop.el.classList.contains('actionable')) goToStop(stop);
  });
  document.addEventListener('click', event => {
    if (moving && window.F1J?.jump(event, stops, goToStop)) return;
    const link = event.target.closest('a');
    if (link && link.hash && link.pathname === '/' && link.hash === location.hash) hashTarget();
  });
  addEventListener('scroll', followScroll, {passive:true});
  let scrollDir = 0, dirY = scrollY;
  addEventListener('scroll', () => {
    scrolledAt = performance.now();
    clearTimeout(checkTimer);
    checkTimer = setTimeout(laneSelfCheck, 450);
  }, {passive:true});
  let checkTimer = 0, checkFails = 0, laneMode = scrollTrack ? 'native' : 'js', lastCheck = '-';
  function laneSelfCheck() {
    if (!moving || broken || dirty || document.hidden || !lastScroll) return;
    if (Math.abs(document.documentElement.scrollHeight - innerHeight - lastScroll) > 1) { guardedResize(); return; }
    if (performance.now() - scrolledAt < 400 || frame || Math.abs(window.scrollY - paintedY) > 1) { checkTimer = setTimeout(laneSelfCheck, 300); return; }
    const y = window.scrollY, issues = [];
    if (y > 40 && y < limit - h) {
      const m = new DOMMatrixReadOnly(getComputedStyle(road).transform);
      const want = roadAt(distOfScroll(Math.min(y, limit)));
      if (Math.abs(-m.m42 - want) > 24) issues.push('road ' + Math.round(-m.m42) + '/' + Math.round(want));
    }
    const pinned = stops.find(stop => y > stop.start + 2 && y < stop.start + stop.range - 2);
    if (pinned) {
      const r = pinned.screen.getBoundingClientRect();
      if (Math.abs(r.top) > 3) issues.push('pin ' + Math.round(r.top));
    }
    lastCheck = issues.join(' ') || 'ok';
    debugPaint(y);
    if (!issues.length) { checkFails = 0; return; }
    if (++checkFails < 3) { checkTimer = setTimeout(laneSelfCheck, 400); return; }
    checkFails = 0;
    if (laneParam === 'native') return;
    if (scrollTrack && !issues.some(i => i.startsWith('pin'))) toJsPath(); else { laneMode = 'static'; fail(); debugPaint(y); }
  }
  function toJsPath() {
    laneMode = 'js';
    nativePlate = false;
    for (const animation of tracks.splice(0)) animation.cancel();
    for (const stop of stops) { for (const animation of stop.cameraTracks || []) animation.cancel(); stop.cameraTracks = []; }
    window.F1J?.progress(journey, null);
    scrollTrack = null;
    camera.style.transform = ''; road.style.transform = '';
    dirty = true; invalidate();
  }
  const debugEl = new URLSearchParams(location.search).get('lanedebug') === '1' ? document.createElement('pre') : null;
  let unitProbe = null;
  if (debugEl) {
    debugEl.setAttribute('aria-hidden', 'true');
    Object.assign(debugEl.style, {position:'fixed', left:'6px', top:'calc(env(safe-area-inset-top) + 64px)', zIndex:'99', margin:'0',
      padding:'6px 8px', font:'11px/1.35 ui-monospace,Menlo,monospace', background:'#000000d0', color:'#9fe89f', pointerEvents:'none',
      whiteSpace:'pre', borderRadius:'4px'});
    document.body.appendChild(debugEl);
    unitProbe = ['svh', 'lvh', 'dvh'].map(u => { const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:-9px;top:0;width:1px;visibility:hidden;pointer-events:none;height:100' + u; document.body.appendChild(d); return d; });
  }
  if (debugEl) window.F1DBG = {
    expect() {
      const y = window.scrollY, stop = stops.find(s => y > s.start && y < s.start + s.range);
      if (!stop || !moving) return {y, stop:null, mode:broken ? 'static' : laneMode, check:lastCheck, moving};
      const px = y - stop.start, win = stop.studio.el ? studioWindow(stop) : null;
      let plate = null;
      if (stop.order?.length && px < at(stop, SWAP.lane)) {
        const marks = {H:at(stop, SWAP.descend), A:at(stop, SWAP.approach), K:at(stop, SWAP.land), R:at(stop, SWAP.leave)};
        for (const n of stop.order) if (px >= marks[n]) plate = n;
      }
      const studio = !!win && px >= win.s0 && px < win.s1;
      const card = px >= at(stop, CARD_IN) && px < (win ? win.s0 : at(stop, SWAP.leave));
      return {y, stop:stop.el.dataset.key, plate, card, studio, px:Math.round(px), mode:laneMode, check:lastCheck};
    },
    painted() {
      const op = el => { let o = 1, n = el; while (n && n.nodeType === 1) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return 0; o *= +cs.opacity; n = n.parentElement; } return +o.toFixed(3); };
      return {y:window.scrollY, stops:stops.map(stop => ({key:stop.el.dataset.key,
        plates:Object.fromEntries(['H','A','K','R'].map(n => [n, plateEl(stop, n) ? op(plateEl(stop, n)) : null])),
        card:op(stop.menu), studio:stop.studio.el ? op(stop.studio.el) : null, studioCard:stop.studio.copy ? op(stop.studio.copy) : null})),
        caption:nextEl ? op(nextEl) : 0, captionText:nextEl?.textContent || ''};
    }
  };
  function debugPaint(y) {
    if (!debugEl) return;
    const vv = window.visualViewport, plate = active ? (active.plateNow || '-') : '-';
    debugEl.textContent = ['lane ' + (broken ? 'static' : laneMode) + '  F1LANE ' + window.F1LANE,
      'inner ' + innerWidth + 'x' + innerHeight + '  vv ' + (vv ? Math.round(vv.width) + 'x' + Math.round(vv.height) : '-'),
      'svh/lvh/dvh ' + unitProbe.map(d => d.offsetHeight).join('/') + '  h ' + Math.round(h || 0),
      'scrollY ' + Math.round(y ?? scrollY) + '  stop ' + (active ? active.el.dataset.key : '-') + '  plate ' + plate +
        '  card ' + (active ? (active.actionable ? 'lane' : active.studio.actionable ? 'inside' : '-') : '-'),
      'check ' + lastCheck].join('\n');
  }
  let touching = false, manual = false, settling = 0, restTimer = 0, direction = 0, inputY;
  function takeControl(event) {
    cancelAnimationFrame(settling);
    clearTimeout(restTimer);
    if (!manual || event.type === 'touchstart') {
      inputY = scrollY;
      direction = 0;
    }
    manual = event.type !== 'keydown' && event.type !== 'pointerdown';
    if (event.type === 'wheel' && event.deltaY && !event.ctrlKey) {
      direction = Math.sign(event.deltaY);
      scheduleRest();
    }
  }
  for (const type of ['wheel','touchstart','touchmove','pointerdown','keydown']) {
    addEventListener(type, takeControl, {passive:true});
  }
  addEventListener('touchstart', () => { touching = true; }, {passive:true});
  for (const type of ['touchend','touchcancel']) {
    addEventListener(type, event => { touching = !!event.touches?.length; scheduleRest(); }, {passive:true});
  }
  function scheduleRest() {
    clearTimeout(restTimer);
    if (touching || !manual || !moving) return;
    let idleY;
    restTimer = setTimeout(() => {
      idleY = scrollY;
      if (!touching) restTimer = setTimeout(finish, 48);
    }, 180);
    function finish() {
      if (touching || !manual || !moving || scrollY !== idleY) return;
      manual = false;
    }
  }
  addEventListener('scrollend', scheduleRest);
  addEventListener('hashchange', hashTarget);
  addEventListener('pageshow', event => {
    if (event.persisted) resize();
    if (location.hash) hashTarget();
  });
  reduced.addEventListener('change', motion);
  desktop.addEventListener('change', () => { resize(); document.querySelectorAll('canvas.leaf-drift').forEach(paintLeaf); });
  let reTimes = [];
  function guardedResize() {
    const now = performance.now();
    reTimes = reTimes.filter(t => now - t < 1000);
    if (reTimes.length >= 3) return;
    reTimes.push(now);
    resize();
  }
  addEventListener('scroll', () => { if (reTimes.length >= 3) reTimes = []; }, {passive:true});
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== w || entry.contentRect.height !== viewHeight) guardedResize();
  }).observe(view);
  new ResizeObserver(() => {
    if (moving && lastScroll && Math.abs(document.documentElement.scrollHeight - innerHeight - lastScroll) > 1) guardedResize();
  }).observe(document.body);
  motion();
  }
})();
