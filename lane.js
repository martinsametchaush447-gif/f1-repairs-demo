(() => {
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
    el, screen: el.querySelector('.stop-screen'), menu: el.querySelector('.menu'),
    meter: el.querySelector('.meter i')
  }));
  const paths = JSON.parse(document.querySelector('#drive-paths').textContent);
  const carBoxes = JSON.parse(document.querySelector('#car-boxes').textContent);
  const nativePlate = CSS.supports('animation-timeline: scroll(root block)') && CSS.supports('animation-range: 0px 100px');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width:900px), (min-width:600px) and (max-height:520px) and (orientation:landscape)');
  const clamp = (value, max = 1) => Math.max(0, Math.min(value, max));
  const ease = n => n * n * (3 - 2 * n);
  const ramp = (n, from, to) => clamp((n - from) / (to - from));
  const scrollTrack = nativePlate && window.ScrollTimeline
    ? new ScrollTimeline({source:document.scrollingElement}) : null;
  const tracks = [];
  let frame = 0, dirty = true, moving = false, lastY = NaN, shown = NaN;
  let followUntil = 0, paintedY = NaN, lastTarget = NaN;
  let h, viewHeight, w, verge, limit, unit, offsets, route, park, parkingEnd, active, fallbackObserver;
  let mast, floor, lastScroll;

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
    const loaded = () => img.decode().then(show, invalidate);
    img.addEventListener('load', loaded);
    if (img.complete && img.naturalWidth) loaded();
  }

  // step: 'plate' (landed plate and part) | 'approach' | 'move' (descent and leave, fetched at low priority).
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
    stop.part = stop.screen.querySelector('.part-group');
    for (const img of stop.screen.querySelectorAll('img')) {
      if (known.has(img)) continue;
      onDecode(img, () => {
        if (img.classList.contains('part')) img.classList.add('decoded');
        if ([stop.landed, stop.approach, stop.descent, stop.leave].includes(img)) {
          stop.el.classList.add('has-' + img.className);
          stop.el.classList.add('prepared');
          car.style.setProperty('--roof-' + stop.el.dataset.key, 'roof-fade');
          img.parentElement.classList.add('decoded');
          if (moving && stop.range) alignCameras(stop);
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
    for (const img of plate.querySelectorAll('img')) onDecode(img);
  }

  // Box coordinates use a 400-pixel-wide proof of the selected photograph.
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

  // Round 8 camera. Each stop is one descending camera told by hard swaps between stills:
  // lane sprite -> descent H (.046) -> approach A (.10) -> landed K (.16) ... K -> leave R (.84) -> lane (.954).
  // At every swap the outgoing and incoming car share centre and size (geometric mean of the car box),
  // with one uniform scale per picture, and every picture covers the stage between mast and floor.
  const SWAP = {descend:.046, approach:.10, land:.16, leave:.84, lane:.954};
  // A release below this phase stays where it is (see scheduleRest); the lane camera is still at rest there.
  const SETTLE = .03;
  // Overhead lane zoom at the leave -> lane cut (tiles stay close to native size).
  const LANE_CUT_ZOOM = 1.35;
  // A passed stop's stage is hidden (.far) once the page is this many screens below its pinned range.
  const FAR = 2;
  // Lane drift below the settle threshold (a rest there is at most this much enlarged).
  const LANE_DRIFT = .06;
  // Parked plate push before the leave cut, relative to its rest size. The rear view may start larger than the
  // parked car (a cut to a closer camera behind it); the smallest ratio that keeps the push under the cap wins.
  const PARK_CAP = 1.3, LEAVE_LARGER = [1.1, 1.25, 1.6, 2];
  // Light dip at the leave -> lane cut: darkening on the rear-view side and on the lane side, half-width in px of scroll.
  const DIP = {peak:.3, lane:0, half:20};
  const gm = box => Math.sqrt((box[2]-box[0])*(box[3]-box[1]));
  // A picture model: element of css size unit*(IW,IH) at (left,top); car box centre (bx,by) and size gm, in model units.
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
  // Smallest common car size at which both pictures can put their car on the same point and still cover.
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
  // Round 9, landed -> leave: the smallest parked push (at most PARK_CAP x its rest size when possible), the rear
  // view starting at most 2x larger, and the two cars within 3% of the screen of each other.
  // Round 9b: the rear view's whole car must also be on screen at the cut (CUT_MARGIN px inside the stage). Round 9's
  // engine rear view at 390 x 844 started at 2x and was cut by the right edge, because the parked car sits right of
  // centre and the rear car left of centre in their photographs. Only when no size meets that are the looser passes used.
  // Where the cap and the whole car cannot both be met (engine on tall phones: the parked car sits high on the right of
  // its photograph, the rear car low on the left of its own), the parked push may rise to PARK_MAX, never further.
  // Round 9c: the rear size is sampled finely (REAR_STEPS; 12 steps missed the narrow valid band, so 9b's search fell
  // back to round 9's rule on tall phones); the parked car is kept inside the stage when that costs a push of at most
  // PARK_MID; PARK_MAX is 2, so the engine rear view is whole up to 360 x 900 and 375-430 x 940.
  const CUT_MARGIN = 6, PARK_MID = 1.6, PARK_MAX = 2, REAR_STEPS = 120;
  // alignCameras runs again for every picture that finishes decoding, so the result is kept per geometry.
  const cutMemo = new Map();
  function meetCut(m1, m2, prefer, rest1) {
    const key = JSON.stringify([m1, m2, prefer, rest1, w, mast, floor]);
    if (!cutMemo.has(key)) cutMemo.set(key, searchCut(m1, m2, prefer, rest1));
    return cutMemo.get(key);
  }
  function searchCut(m1, m2, prefer, rest1) {
    const ranges = (m, s) => { const u = Math.max(s/m.gm, coverScale(m)); return [xRange(m,u), yRange(m,u)]; };
    // Car centres for which the picture covers the stage and the whole car box is inside it. A car wider or taller
    // than the stage even at the picture's cover size (engine rear view on 360 x 920 and taller) must be centred, so
    // it overflows both edges equally instead of one edge by a third of the car.
    const shown = (m, s, margin) => { const c = coverScale(m), u = Math.max(s/m.gm, c), [x,y] = ranges(m,s);
      let hw = u*m.w/2 + margin, hh = u*m.h/2 + margin;
      if (hw > w/2 || hh > (floor-mast)/2) {
        // Too large to be whole: allowed only at the cover size, and only if the car is too large even there.
        if (u > c*1.001) return [[1,0],[1,0]];
        hw = Math.min(hw, w/2); hh = Math.min(hh, (floor-mast)/2);
      }
      return [[Math.max(x[0], hw), Math.min(x[1], w-hw)], [Math.max(y[0], mast+hh), Math.min(y[1], floor-hh)]]; };
    // whole: 2 = parked and rear car whole, 1 = rear car whole, 0 = neither tested.
    // The parked car only has to stay inside the stage (it is already on screen); the rear car keeps CUT_MARGIN.
    const park = (s, whole) => whole > 1 ? shown(m1,s,0) : ranges(m1,s);
    const rear = (s, whole) => whole ? shown(m2,s,CUT_MARGIN) : ranges(m2,s);
    const fits = (s1, s2, tol, whole) => { const a = park(s1, whole), b = rear(s2, whole);
      return [0,1].every(i => a[i][0] <= a[i][1] && b[i][0] <= b[i][1] &&
        Math.max(a[i][0],b[i][0]) - Math.min(a[i][1],b[i][1]) <= tol[i]); };
    const low1 = coverScale(m1)*m1.gm, low2 = coverScale(m2)*m2.gm, cap = PARK_CAP*rest1*m1.gm,
      mid = PARK_MID*rest1*m1.gm, max = PARK_MAX*rest1*m1.gm;
    const steps = (lo, hi, n) => Array.from({length:n+1}, (_, i) => lo + (hi-lo)*i/n);
    const tight = [.03*w, .03*(floor-mast)], loose = [.04*w, .04*(floor-mast)], wide = [.049*w, .049*(floor-mast)];
    const last = [LEAVE_LARGER.at(-1)];
    // Passes in order (tolerance, whole cars, largest parked size, rear ratios tried): both cars whole with the cars
    // within 3%, then 4% (check.py's car-jump limit is 5%), under PARK_CAP and preferring the smallest ratio; both whole
    // with the push up to PARK_MID; only the rear car whole under PARK_CAP; then the smallest push up to PARK_MAX (both
    // whole, then the rear car whole); last round 9's rule without the whole-car test.
    const passes = [[tight, 2, cap, LEAVE_LARGER], [loose, 2, cap, LEAVE_LARGER], [loose, 2, mid, last],
      [tight, 1, cap, LEAVE_LARGER], [loose, 1, cap, LEAVE_LARGER], [loose, 2, max, last], [loose, 1, max, last],
      [wide, 1, max, last],
      [tight, 0, cap, LEAVE_LARGER], [tight, 0, low1*16, last]];
    let best = null, tol = tight, whole = 0;
    search: for (const [t, wh, top, limits] of passes) for (const limit of limits) {
      if (top < low1) continue;
      // Prefer the smallest rear size at least as large as the parked car, else the largest smaller one (>= 0.85x).
      // Round 9c: the band of rear sizes that is both whole and within tolerance can be narrower than 1/12 of the
      // range (engine on tall phones), so the rear size is sampled finely; the result is memoised per geometry.
      const rearSizes = s1 => steps(Math.max(low2, .85*s1), Math.max(low2, s1*limit), REAR_STEPS);
      const sizes = s1 => rearSizes(s1).filter(s2 => fits(s1, s2, t, wh));
      const any = s1 => rearSizes(s1).some(s2 => fits(s1, s2, t, wh));
      const grid = steps(low1, top, 12);
      const i = grid.findIndex(any);
      if (i < 0) continue;
      // Narrow the smallest parked size between the last grid step that failed and the first that works.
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

  // Decode-independent geometry: the sprite's car on screen and the two lane-side swaps.
  function moveGeometry(stop, held) {
    const boxes = carBoxes[stop.el.dataset.key], shape = desktop.matches ? 'l' : 'p';
    const tall = shape === 'l' ? 225 : 400*1920/1080;
    const s = carBoxes.sprite, k = car.offsetWidth*.82/s[4];
    const distance = stop.start - held, point = position(distance + .4*h);
    const cw = (s[2]-s[0])*k, ch = (s[3]-s[1])*k, ox = ((s[0]+s[2])/2-s[4]/2)*k, oy = ((s[1]+s[3])/2-s[5]/2)*k;
    const cos = Math.cos(point.angle), sin = Math.sin(point.angle);
    const sprite = {x:point.x + ox*cos - oy*sin, y:.4*h + ox*sin + oy*cos,
      w:Math.abs(cw*cos)+Math.abs(ch*sin), h:Math.abs(cw*sin)+Math.abs(ch*cos)};
    sprite.size = Math.sqrt(sprite.w*sprite.h);
    const make = box => { const m = model(400, tall, box); m.unit = coverScale(m); return m; };
    const H = make(boxes[shape].descent), R = make(boxes[shape].leave);
    const enter = place(H, sprite.x, sprite.y, 0), exit = place(R, sprite.x, sprite.y, 0);
    // The lane camera zooms and pans so the sprite arrives exactly on the still's car (ease-in descent).
    // key: [p, zoom, tx, ty, e]; e is the pan fraction and the shade.
    const keys = [];
    // Round 9c: the camera box (overflow hidden) must cover the stage both ways. Only the sideways pan was clamped,
    // and with the cut zoom at 1.35x the vertical pan left a dark band under the header on desktop.
    const panX = (Z, x) => Math.min(0, Math.max(w - Z*w, x - Z*sprite.x));
    const panY = (Z, y) => Math.min(mast, Math.max(floor - Z*viewHeight, y - Z*sprite.y));
    const lens = (p, Z, e, target) => {
      const qx = sprite.x + (target.cx - sprite.x)*e, qy = sprite.y + (target.cy - sprite.y)*e;
      keys.push([p, Z, panX(Z, qx), panY(Z, qy), e]);
    };
    // Round 9: below the settle threshold (phase .03), where a released wheel or finger rests, the lane only
    // drifts in by LANE_DRIFT around the car (so the picture never stands still while the page scrolls); the
    // real push to the still runs over .03-.046 and is never a resting frame.
    const at = t => SETTLE + (SWAP.descend - SETTLE)*t;
    const push = (t, target) => { const e = t*t; return [(1+LANE_DRIFT) + (target.size/sprite.size - 1 - LANE_DRIFT)*e, e]; };
    lens(0, 1, 0, enter);
    lens(SETTLE, 1+LANE_DRIFT, 0, enter);
    for (const t of [.35,.6,.8,.92,1]) lens(at(t), ...push(t, enter), enter);
    // Leaving, the cut to the overhead camera is a camera cut: the lane is still almost at normal size, so its car
    // is small and the change of heading reads as a new camera, not the car turning round.
    // The lane must still cover the screen, so where its pan is limited the zoom rises just enough to keep the
    // overhead car within 3% of the screen width of the rear view's car.
    // Round 9c: the same for the vertical pan (desktop: the rear car sits lower than the lane car's 0.4 h).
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

  function alignCameras(stop) {
    if (!stop.approach || !stop.move) return;
    for (const animation of stop.cameraTracks || []) animation.cancel();
    stop.cameraTracks = [];
    const A = stop.approach, K = stop.landed, D = stop.descent, R = stop.leave;
    const boxes = carBoxes[stop.el.dataset.key], shape = variantOf(A), kShape = variantOf(K);
    // Measure both CSS crops together before sizing either photograph.
    for (const img of [A,K]) for (const prop of ['width','height','left','top']) img.style.removeProperty(prop);
    const a = projectedCar(A, boxes[shape].approach, shape), k = projectedCar(K, boxes[kShape].landed, kShape);
    for (const [img,rect] of [[A,a],[K,k]]) Object.assign(img.style,{
      width:rect.width+'px',height:rect.height+'px',left:rect.left+'px',top:rect.top+'px'
    });
    const {H:hm, R:rm, enter, exit} = stop.move;
    for (const [img,m] of [[D,hm],[R,rm]]) if (img) Object.assign(img.style,{
      width:m.unit*m.IW+'px',height:m.unit*m.IH+'px',left:'0px',top:'0px'
    });
    const cap = 1.3 * (shape === 'l' ? 1920 : 1080) / (400*a.fit*devicePixelRatio);
    const centreZoom = (rect, z) => 'translate(' + (1-z)*rect.width/2 + 'px,' +
      (1-z)*rect.height/2 + 'px) scale(' + z + ')';
    // Approach to landed: align the cars first, then fit the stage inside the area shared by both photographs.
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
    // Descent to approach: the smallest shared car size, met as close as possible to the approach's cut position.
    const am = rectModel(a), km = rectModel(k);
    const [hMid, aMid] = meet(hm, am, [targetX, targetY]);
    // Landed to leave: the landed view rises a little, then the rear view takes over on the same car.
    const rest = w < 900 ? 1.016 : 1;
    const kRest = {X:k.left+(1-rest)*k.width/2, Y:k.top+(1-rest)*k.height/2, u:rest};
    const [kOut, rOut] = meetCut(km, rm, [kRest.X+rest*k.cx, kRest.Y+rest*k.cy], rest);
    stop.models = {km, rm, rest, prefer:[kRest.X+rest*k.cx, kRest.Y+rest*k.cy], w, mast, floor};
    stop.swaps = {enter, hMid, aMid, aCut:{X:originX,Y:originY,u:cutZoom}, kOut, rOut, exit};
    function track(el, frames) {
      const keys = frames.map(([p, props]) => ({...props, offset:scrollTrack ? (stop.start+p*stop.range)/lastScroll : p}));
      if (scrollTrack) {
        keys.unshift({...keys[0], offset:0});
        keys.push({...keys.at(-1), offset:1});
      }
      const anim = el.animate(keys,scrollTrack ? {timeline:scrollTrack,fill:'both'} : {duration:1000,fill:'both'});
      if (!scrollTrack) {
        anim.pause();
        anim.currentTime = 1000*clamp((scrollY-stop.start)/stop.range);
      }
      stop.cameraTracks.push(anim);
    }
    // Repeated offsets make each swap atomic in both renderers, including on a held frame.
    const present = {H:stop.el.classList.contains('has-descent'), A:stop.el.classList.contains('has-approach'),
      K:stop.el.classList.contains('has-landed'), R:stop.el.classList.contains('has-leave')};
    const spans = {H:[],A:[],K:[],R:[]};
    // A picture that has not decoded yet hands its interval to its nearest decoded neighbour.
    for (const [lo,hi,order] of [[SWAP.descend,SWAP.approach,'HAKR'],[SWAP.approach,SWAP.land,'AHKR'],
      [SWAP.land,SWAP.leave,'KARH'],[SWAP.leave,SWAP.lane,'RKAH']]) {
      const who = [...order].find(n => present[n]);
      if (!who) continue;
      const list = spans[who];
      if (list.length && list.at(-1)[1] === lo) list.at(-1)[1] = hi;
      else list.push([lo,hi]);
    }
    function exposure(img, intervals) {
      if (!img) return;
      const frames = [[0,{opacity:0}]];
      for (const [lo,hi] of intervals) frames.push([lo,{opacity:0}],[lo,{opacity:1}],[hi,{opacity:1}],[hi,{opacity:0}]);
      track(img,[...frames,[1,{opacity:0}]]);
    }
    exposure(D, spans.H); exposure(A, spans.A); exposure(K, spans.K); exposure(R, spans.R);
    const aMidT = shift(am, aMid);
    track(A,[[0,{transform:aMidT}],[SWAP.approach,{transform:aMidT}],[SWAP.land,{transform:aCut}],
      [SWAP.leave,{transform:aCut}],[1-SWAP.approach,{transform:aMidT}],[1,{transform:aMidT}]]);
    const kOutT = shift(km, kOut);
    track(K,[[0,{transform:landCut}],[.16,{transform:landCut}],[.193,{transform:centreZoom(k,rest)}],
      [.249,{transform:centreZoom(k,rest)}],[.51,{transform:centreZoom(k,rest+.025)}],
      [.751,{transform:centreZoom(k,rest)}],[.807,{transform:centreZoom(k,rest)}],[SWAP.leave,{transform:kOutT}],[1,{transform:kOutT}]]);
    if (D) {
      const start = shift(hm, enter), end = shift(hm, hMid);
      track(D,[[0,{transform:start}],[SWAP.descend,{transform:start}],[SWAP.approach,{transform:end}],[1,{transform:end}]]);
    }
    if (R) {
      const start = shift(rm, rOut), end = shift(rm, exit);
      track(R,[[0,{transform:start}],[SWAP.leave,{transform:start}],[SWAP.lane,{transform:end}],[1,{transform:end}]]);
    }
    // Round 9: a short light dip on the last rear-view frames before the leave -> lane cut (one or two frames at a normal scroll).
    let dip = stop.screen.querySelector('.cut-dip');
    if (!dip) {
      dip = stop.screen.appendChild(document.createElement('i'));
      dip.className = 'cut-dip';
    }
    Object.assign(dip.style, {top:mast+'px', height:(floor-mast)+'px'});
    const half = DIP.half/stop.range;
    // Only the bright rear view darkens: the overhead lane is already much darker (Y 40-45 against 60-85), and
    // dimming it too took the first lane frame below 60% of the hand-off's light in check.py's desktop recording.
    track(dip,[[0,{opacity:0}],[SWAP.lane-half,{opacity:0}],[SWAP.lane,{opacity:DIP.peak}],[SWAP.lane,{opacity:DIP.lane}],
      [SWAP.lane+half,{opacity:0}],[1,{opacity:0}]]);
    if (cap < 1.065) {
      const clear = {backgroundColor:'transparent'}, matte = {backgroundColor:'rgb(65,66,63)'};
      track(stop.screen,[[0,clear],[SWAP.descend,clear],[SWAP.descend,matte],[SWAP.lane,matte],[SWAP.lane,clear],[1,clear]]);
    }
  }

  function measure(y) {
    viewHeight = view.offsetHeight;
    h = stops[0].el.getBoundingClientRect().height / 3;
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
    });
    let before = 0;
    for (const stop of stops) {
      moveGeometry(stop, before);
      before += stop.range;
    }
    stops.forEach(alignCameras);
    const totalPins = stops.reduce((sum, stop) => sum + stop.range, 0);
    parkingEnd = Math.min(park, lastScroll - totalPins + .4 * h - 2);
    if (nativePlate) for (const stop of stops) {
      const start = stop.start + 'px', end = (stop.start+stop.range) + 'px';
      stop.el.style.setProperty('--pin-start',start);
      stop.el.style.setProperty('--pin-end',end);
      car.style.setProperty('--range-' + stop.el.dataset.key,start+' '+end);
    }
    document.documentElement.classList.toggle('native-pin', nativePlate);
    plates.forEach((plate, i) => {
      plate.style.top = offsets[i] + 'px';
      // Round 9: overlap the next tile by 2 px; at 0.25 px the scaled lane showed a dark line at the join.
      plate.style.height = (route[i].height * unit + 2) + 'px';
    });
    if (scrollTrack) {
      for (const animation of tracks.splice(0)) animation.cancel();
      const lanes = [], zooms = [], shades = [];
      let held = 0;
      const lane = (y, distance) => lanes.push({offset:y/lastScroll, transform:'translateY(' + (-distance) + 'px)'});
      // Translate around the parked car so the compositor only has to animate a transform.
      camera.style.transformOrigin='0 0';
      const lens = (y, [Z,tx,ty,shade]) => {
        zooms.push({offset:y/lastScroll,transform:'translate3d('+tx+'px,'+ty+'px,0) scale('+Z+')'});
        shades.push({offset:y/lastScroll,opacity:.085*shade});
      };
      lane(0,0);
      lens(0,[1,0,0,0]);
      for (const stop of stops) {
        const distance = stop.start-held, end = stop.start+stop.range;
        lane(stop.start,distance);
        lane(end,distance);
        for (const [p,...key] of stop.move.keys) lens(stop.start+p*stop.range,key);
        held += stop.range;
      }
      if (limit < lastScroll) lane(limit,limit-held);
      lane(lastScroll, Math.min(lastScroll,limit)-held);
      lens(lastScroll,[1,0,0,0]);
      for (const [layer,keys] of [[road,lanes],[camera,zooms],[dim,shades]]) {
        tracks.push(layer.animate(keys,{timeline:scrollTrack,fill:'both'}));
      }
    }
    dirty = false;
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
    // Sample the continuous route on both sides of the car, including across tile joins.
    const before = Math.max(0, distance - 60 * unit);
    const after = Math.min(park, distance + 60 * unit);
    return {x:laneX(distance), angle:-Math.atan2(laneX(after) - laneX(before), after - before)};
  }

  function titleFrame(stop, p) {
    const phase = Math.min(p, 1 - p);
    const display = ease(ramp(phase, .16, .235));
    const actionable = display > .88;
    if (actionable !== stop.actionable) {
      stop.el.classList.toggle('actionable', actionable);
      stop.actionable = actionable;
    }
    if (!scrollTrack) for (const animation of stop.cameraTracks || []) animation.currentTime = p*1000;
    if (nativePlate) return;
    const hold = ramp(p, .22, .80);
    const side = stop.el.dataset.key === 'engine' ? -1 : 1;
    const shift = (1 - display) * 105;
    if (stop.part) stop.part.style.transform = 'translate3d(calc(' + (side * shift) + '% + ' + (side * (hold - .5) * 12) + 'px),0,0)';
    if (display !== stop.reveal) {
      if (stop.part) stop.part.style.opacity = display;
      stop.menu.style.opacity = display;
      stop.menu.style.transform = 'translate3d(' + (-side * shift) + '%,0,0)';
      stop.reveal = stop.part ? display : undefined;
    }
    stop.meter.style.transform = 'scaleX(' + hold + ')';
  }

  function draw(time) {
    frame = 0;
    if (!moving) return;
    if (time < followUntil) wake();
    const y = window.scrollY;
    if (!dirty && y === paintedY && shown === lastTarget) return;
    const resized = dirty;
    if (dirty) measure(y);
    const scroll = clamp(y, limit);
    let distance = scroll, current = null, progress = 0;
    for (const stop of stops) {
      const elapsed = clamp(scroll - stop.start, stop.range);
      distance -= elapsed;
      if (elapsed > 0 && elapsed < stop.range) {
        current = stop;
        progress = elapsed / stop.range;
      }
    }
    // Round 9b: a stop left more than a screen behind hides its stage (lane.css .far; its menu stays visible to
    // keyboard focus, at opacity 0). The stage's pictures (opacity 0, held transforms)
    // otherwise stayed in the compositor's tile set, and near the end of the page at 6x CPU the GPU spent about 90% of
    // its time re-rastering the ECU and engine pictures, which delayed frames by 48-55 ms. Stops ahead stay visible:
    // hiding them too moved a 48-66 ms raster burst to the moment each was shown again.
    // Round 9c: hidden one screen later and shown again two screens below its range, a screen before it re-enters
    // the view, so scrolling back up no longer rasters it on screen (36-73 ms gaps at 6x CPU in REVIEW-8).
    for (const stop of stops) {
      const far = stop !== stops.at(-1) && y > stop.start + stop.range + FAR*h;
      if (far !== stop.far) { stop.el.classList.toggle('far', far); stop.far = far; }
    }
    const changedStop = current !== active;
    if (changedStop) {
      if (active) {
        if (!scrollTrack) for (const animation of active.cameraTracks || []) animation.currentTime = 0;
        active.el.classList.remove('active', 'actionable');
        for (const layer of [active.landed, active.approach, active.descent, active.leave, active.part, active.menu]) {
          if (layer) layer.style.opacity = '0';
        }
        active.reveal = undefined;
        active.actionable = false;
      }
      active = current;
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
        titleFrame(current, progress);
      }
      paintedY = y;
      lastY = distance;
      lastTarget = shown = at;
      return;
    }
    // On short desktop pages the last few metres of the drive coincide with the footer entering.
    const worldScroll = distance + y - scroll;
    const parking = ramp(worldScroll + .4 * h, offsets.at(-1), parkingEnd);
    const target = Math.min(park, worldScroll + .4 * h + (park - parkingEnd) * parking);
    const previousDistance = shown, gap = target - shown;
    // The camera tracks native scrolling; limit suspension lag to eight pixels on a fast flick.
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
      if (!nativePlate) car.style.opacity = current.el.classList.contains('prepared') && progress >= SWAP.descend && progress < SWAP.lane ? 0 : 1;
      dim.style.opacity = .085 * shade;
    } else if (camera.style.transform) {
      camera.style.transform = '';
      car.style.opacity = '';
      dim.style.opacity = '';
    }
    if (current) {
      if (!current.el.classList.contains('active')) current.el.classList.add('active');
      titleFrame(current, progress);
    }
    paintedY = y;
    lastTarget = target;
    lastY = distance;
    lastTime = time;
    if (shown !== target) wake();
  }

  let lastTime = performance.now();
  function wake() { if (moving && !frame) frame = requestAnimationFrame(draw); }
  function invalidate() { paintedY = NaN; wake(); }
  function followScroll() {
    followUntil = performance.now() + 80;
    if (manual && scrollY !== inputY) direction = Math.sign(scrollY-inputY);
    inputY = scrollY;
    scheduleRest();
    wake();
  }
  function resize() { dirty = true; wake(); }
  function goToStop(stop) {
    if (!moving || !stop) return;
    if (dirty) measure(window.scrollY);
    window.scrollTo(0, stop.start + stop.range * .49);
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
      performance.mark('journey-images');
      // One task per stop (plate and part, its lane tile, approach, then descent and leave at low priority), then
      // the cards and gate tiles. Round 9 tried every plate first across the page: the extra decodes landing
      // together cost 60-160 ms callback gaps on the first screen at 6x CPU, so the per-stop order stays.
      const queue = [
        ...stops.map((stop, k) => () => {
          prepare(stop, 'plate'); preparePlate(k+1); prepare(stop, 'approach'); prepare(stop, 'move');
          stop.el.classList.add('staged');
        }),
        ...plates.slice(stops.length+1).map((plate, j) => () => {
          preparePlate(j+stops.length+1);
          tiles[j+stops.length+1].querySelector('.extras,.quote')?.classList.add('staged');
        })
      ];
      function stage(i) {
        if (!moving || i >= queue.length) return;
        queue[i]();
        setTimeout(() => stage(i+1),0);
      }
      stage(0);
    })));
  }
  addEventListener('load', warmJourney, {once:true});

  function motion() {
    moving = !reduced.matches;
    document.documentElement.classList.toggle('moving', moving);
    fallbackObserver?.disconnect();
    if (moving) {
      plates.forEach(plate => road.append(plate));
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
        [stop.menu, stop.part, stop.landed, stop.approach, stop.descent, stop.leave, stop.meter].forEach(el => el?.removeAttribute('style'));
      });
      active = null;
      plates.forEach((plate, i) => {
        plate.style.removeProperty('top');
        plate.style.removeProperty('height');
        plate.hidden = false;
        tiles[i].prepend(plate);
      });
      car.style.removeProperty('transform');
      car.style.removeProperty('opacity');
      tiles.at(-1).append(car);
      fallbackObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            materialize(entry.target);
            fallbackObserver.unobserve(entry.target);
          }
        });
      }, {rootMargin:'100% 0px'});
      [...plates, ...stops.map(stop => stop.screen)].forEach(el => fallbackObserver.observe(el));
    }
  }

  document.addEventListener('focusin', event => {
    const stop = stops.find(item => item.menu.contains(event.target));
    if (stop && !stop.el.classList.contains('actionable')) goToStop(stop);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link && link.hash && link.pathname === '/' && link.hash === location.hash) hashTarget();
  });
  addEventListener('scroll', followScroll, {passive:true});

  // A released thumb settles on a complete camera view. New input takes control immediately.
  let touching = false, manual = false, settling = 0, restTimer = 0, direction = 0, inputY;
  function takeControl(event) {
    cancelAnimationFrame(settling);
    clearTimeout(restTimer);
    if (!manual || event.type === 'touchstart') {
      inputY = scrollY;
      direction = 0;
    }
    manual = event.type !== 'keydown' && event.type !== 'pointerdown';
    // A passive wheel listener can run after the compositor has already applied this delta.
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
    const idleY = scrollY;
    restTimer = setTimeout(() => {
      if (scrollY === idleY && !touching) restTimer = setTimeout(finish, 48);
    }, 180);
    function finish() {
      if (touching || !manual || !moving || scrollY !== idleY) return;
      manual = false;
      if (!active || !direction) return;
      const from = scrollY, p = (from - active.start) / active.range;
      const phase = Math.min(p, 1 - p);
      const entering = (p < .5) === (direction > 0);
      // Round 8: the lane zooms hard in the last part of the descent, so a release there also completes the move.
      if (phase < SETTLE || phase >= (entering ? .27 : .2305)) return; // 9d: leave completes up to menu 99% in
      const end = entering ? .27 : 0;
      const to = Math.round(active.start + (p < .5 ? end : 1-end)*active.range);
      if (Math.sign(to-from) !== direction) return;
      const start = performance.now();
      // Round 9: the settle takes longer for a longer distance, so each picture it passes is seen.
      const duration = Math.min(900, 300 + 1.4*Math.abs(to-from));
      let previous = from;
      function settle(now) {
        if (touching || !moving || scrollY !== previous) return;
        const t = clamp((now-start)/duration);
        scrollTo({top:from+(to-from)*(1-(1-t)**3),behavior:'instant'});
        previous = scrollY;
        if (t < 1) settling = requestAnimationFrame(settle);
      }
      settling = requestAnimationFrame(settle);
    }
  }
  addEventListener('scrollend', scheduleRest);
  addEventListener('hashchange', hashTarget);
  addEventListener('pageshow', event => {
    if (event.persisted) resize();
    if (location.hash) hashTarget();
  });
  reduced.addEventListener('change', motion);
  desktop.addEventListener('change', resize);
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== w || entry.contentRect.height !== viewHeight) resize();
  }).observe(view);
  // ?debug exposes the camera geometry for the checks; nothing is printed on the page.
  if (location.search.includes('debug')) window.F1 = {dbg:() => stops.map(stop => ({key:stop.el.dataset.key,
    start:stop.start, range:stop.range, move:stop.move, swaps:stop.swaps, models:stop.models}))};
  motion();
})();
